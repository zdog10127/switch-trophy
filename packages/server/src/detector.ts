import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import {
  DEFAULT_COMPLETION_TERMS,
  type DetectorConfig,
  type DetectorState,
  type DetectorStatus,
  type ServerEvent,
} from '@trofeus/shared';
import { getSetting, setSetting, type DB } from './db';

export interface DetectorOptions {
  db: DB;
  emit: (event: ServerEvent) => void;
  /** Folder of the Python project (detector/). */
  dir: string;
  packsDir: string;
  /** URL the detector uses to reach this server. */
  serverUrl: string;
  /** Overrides the command, for tests. Defaults to the detector venv's Python. */
  command?: { cmd: string; args: string[] };
  now?: () => Date;
}

const MAX_LOG = 300;
const MAX_BACKOFF_MS = 30_000;
/** A run that lasts this long resets the backoff. */
const HEALTHY_MS = 60_000;

export function pythonPath(dir: string): string | null {
  const candidates = [join(dir, '.venv', 'Scripts', 'python.exe'), join(dir, '.venv', 'bin', 'python')];
  return candidates.find((p) => existsSync(p)) ?? null;
}

export function createDetector({
  db,
  emit,
  dir,
  packsDir,
  serverUrl,
  command,
  now = () => new Date(),
}: DetectorOptions) {
  let child: ChildProcess | null = null;
  let wanted = false;
  let restarts = 0;
  let backoff = 1000;
  let startedAt = 0;
  let restartTimer: ReturnType<typeof setTimeout> | undefined;
  const log: string[] = [];
  let status: DetectorStatus = {
    state: 'stopped',
    message: 'Detector parado',
    sourceKind: null,
    device: null,
    fps: null,
    restarts: 0,
    updatedAt: now().toISOString(),
  };

  function setStatus(patch: Partial<DetectorStatus> & { state: DetectorState }) {
    status = { ...status, ...patch, restarts, updatedAt: now().toISOString() };
    emit({ type: 'detector.status', data: status });
  }

  function pushLog(text: string) {
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      log.push(`${new Date().toLocaleTimeString('pt-BR')} ${line}`);
      if (log.length > MAX_LOG) log.shift();
    }
  }

  function resolveCommand(): { cmd: string; args: string[] } | null {
    if (command) return command;
    const py = pythonPath(dir);
    if (!py) return null;
    return {
      cmd: py,
      args: ['-m', 'trofeus_detector', 'run', '--server', serverUrl, '--packs', packsDir],
    };
  }

  function launch() {
    const c = resolveCommand();
    if (!c) {
      wanted = false;
      setStatus({
        state: 'not_installed',
        message: 'Ambiente Python não encontrado. Rode: pnpm detector:setup',
      });
      return;
    }
    setStatus({ state: 'starting', message: 'Iniciando o detector…' });
    startedAt = Date.now();
    const p = spawn(c.cmd, c.args, {
      cwd: dir,
      env: { ...process.env, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
    });
    child = p;
    p.stdout?.on('data', (d: Buffer) => pushLog(d.toString('utf8')));
    p.stderr?.on('data', (d: Buffer) => pushLog(d.toString('utf8')));
    p.on('error', (err) => pushLog(`[supervisor] erro ao iniciar: ${err.message}`));
    p.on('exit', (code, signal) => {
      if (child === p) child = null;
      pushLog(`[supervisor] detector saiu (código ${code ?? '-'}${signal ? `, sinal ${signal}` : ''})`);
      if (!wanted) {
        setStatus({
          state: 'stopped',
          message: 'Detector parado',
          sourceKind: null,
          device: null,
          fps: null,
        });
        return;
      }
      // Crashed: restart with exponential backoff, reset after a healthy run.
      if (Date.now() - startedAt > HEALTHY_MS) backoff = 1000;
      restarts++;
      const wait = backoff;
      backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
      setStatus({
        state: 'crashed',
        message: `O detector caiu. Reiniciando em ${Math.round(wait / 1000)} s…`,
      });
      restartTimer = setTimeout(() => {
        if (wanted && !child) launch();
      }, wait);
    });
  }

  function readTerms(): string[] {
    try {
      const v = JSON.parse(getSetting(db, 'detectorCompletionTerms') ?? 'null') as unknown;
      if (Array.isArray(v) && v.every((x) => typeof x === 'string')) return v as string[];
    } catch {
      // fall through to the defaults
    }
    return [...DEFAULT_COMPLETION_TERMS];
  }

  function readConfig(): DetectorConfig {
    return {
      frameSource: getSetting(db, 'frameSource') === 'obs' ? 'obs' : 'browser',
      captureDeviceId: getSetting(db, 'captureDeviceId') ?? '',
      captureDeviceLabel: getSetting(db, 'captureDeviceLabel') ?? '',
      obsHost: getSetting(db, 'obsHost') ?? '127.0.0.1',
      obsPort: Number(getSetting(db, 'obsPort') ?? 4455),
      source: getSetting(db, 'obsSource') ?? '',
      fps: Number(getSetting(db, 'detectorFps') ?? 3),
      autostart: getSetting(db, 'detectorAutostart') === '1',
      learn: getSetting(db, 'detectorLearn') === '1',
      autoGame: getSetting(db, 'detectorAutoGame') !== '0',
      autoPack: getSetting(db, 'detectorAutoPack') !== '0',
      keywords: getSetting(db, 'detectorKeywords') !== '0',
      keywordInterval: Number(getSetting(db, 'detectorKeywordInterval') ?? 1.5),
      completionTerms: readTerms(),
      aiJudge: getSetting(db, 'detectorAiJudge') !== '0',
      aiProvider: getSetting(db, 'detectorAiProvider') === 'anthropic' ? 'anthropic' : 'ollama',
      aiModel: getSetting(db, 'detectorAiModel') ?? '',
      aiInterval: Number(getSetting(db, 'detectorAiInterval') ?? 8),
      aiConfirm: getSetting(db, 'detectorAiConfirm') === '1',
      confirmLater: getSetting(db, 'detectorConfirmLater') !== '0',
      autoSaveReplay: getSetting(db, 'detectorAutoSaveReplay') === '1',
      hasPassword: getSetting(db, 'obsPasswordSet') === '1',
    };
  }

  const api = {
    status: () => status,
    logs: () => [...log],
    config: readConfig,

    start() {
      wanted = true;
      clearTimeout(restartTimer);
      backoff = 1000;
      if (!child) launch();
      return status;
    },

    stop(): Promise<DetectorStatus> {
      wanted = false;
      clearTimeout(restartTimer);
      const p = child;
      if (!p) {
        setStatus({ state: 'stopped', message: 'Detector parado' });
        return Promise.resolve(status);
      }
      return new Promise((resolve) => {
        const done = () => resolve(status);
        p.once('exit', done);
        p.kill();
        // Windows sometimes ignores the first signal; make sure it goes away.
        setTimeout(() => {
          if (p.exitCode === null) p.kill('SIGKILL');
        }, 3000);
      });
    },

    async restartIfRunning() {
      if (!wanted) return;
      await api.stop();
      api.start();
    },

    /** Called by the detector process itself (POST /api/detector/status). */
    report(r: {
      state: DetectorState;
      message: string;
      sourceKind?: string | null;
      device?: string | null;
      fps?: number | null;
    }) {
      setStatus({
        state: r.state,
        message: r.message,
        sourceKind: r.sourceKind ?? null,
        device: r.device ?? null,
        fps: r.fps ?? null,
      });
      return status;
    },

    async saveConfig(input: Partial<Omit<DetectorConfig, 'hasPassword'>> & { password?: string | null }) {
      if (input.frameSource !== undefined) setSetting(db, 'frameSource', input.frameSource);
      if (input.captureDeviceId !== undefined) setSetting(db, 'captureDeviceId', input.captureDeviceId);
      if (input.captureDeviceLabel !== undefined)
        setSetting(db, 'captureDeviceLabel', input.captureDeviceLabel);
      if (input.obsHost !== undefined) setSetting(db, 'obsHost', input.obsHost);
      if (input.obsPort !== undefined) setSetting(db, 'obsPort', String(input.obsPort));
      if (input.source !== undefined) setSetting(db, 'obsSource', input.source);
      if (input.fps !== undefined) setSetting(db, 'detectorFps', String(input.fps));
      if (input.autostart !== undefined) setSetting(db, 'detectorAutostart', input.autostart ? '1' : '0');
      if (input.learn !== undefined) setSetting(db, 'detectorLearn', input.learn ? '1' : '0');
      if (input.autoGame !== undefined) setSetting(db, 'detectorAutoGame', input.autoGame ? '1' : '0');
      if (input.autoPack !== undefined) setSetting(db, 'detectorAutoPack', input.autoPack ? '1' : '0');
      if (input.keywords !== undefined) setSetting(db, 'detectorKeywords', input.keywords ? '1' : '0');
      if (input.keywordInterval !== undefined)
        setSetting(db, 'detectorKeywordInterval', String(input.keywordInterval));
      if (input.completionTerms !== undefined)
        setSetting(db, 'detectorCompletionTerms', JSON.stringify(input.completionTerms));
      if (input.aiJudge !== undefined) setSetting(db, 'detectorAiJudge', input.aiJudge ? '1' : '0');
      if (input.aiProvider !== undefined) setSetting(db, 'detectorAiProvider', input.aiProvider);
      if (input.aiModel !== undefined) setSetting(db, 'detectorAiModel', input.aiModel);
      if (input.aiInterval !== undefined) setSetting(db, 'detectorAiInterval', String(input.aiInterval));
      if (input.aiConfirm !== undefined) setSetting(db, 'detectorAiConfirm', input.aiConfirm ? '1' : '0');
      if (input.confirmLater !== undefined)
        setSetting(db, 'detectorConfirmLater', input.confirmLater ? '1' : '0');
      if (input.autoSaveReplay !== undefined)
        setSetting(db, 'detectorAutoSaveReplay', input.autoSaveReplay ? '1' : '0');
      if (input.password !== undefined) {
        await storePassword(input.password ?? '');
        setSetting(db, 'obsPasswordSet', input.password ? '1' : '0');
      }
      await api.restartIfRunning();
      return readConfig();
    },

    shutdown() {
      wanted = false;
      clearTimeout(restartTimer);
      child?.kill();
    },
  };

  /** Hands the password to the detector, which keeps it in the OS keychain. Empty clears it. */
  function storePassword(password: string): Promise<void> {
    const py = command ? null : pythonPath(dir);
    if (command) return Promise.resolve(); // tests
    if (!py) return Promise.reject(new Error('Ambiente Python não encontrado. Rode: pnpm detector:setup'));
    return new Promise((resolve, reject) => {
      const p = spawn(py, ['-m', 'trofeus_detector', 'store-password'], {
        cwd: dir,
        env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
        windowsHide: true,
      });
      let err = '';
      p.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
      p.on('error', reject);
      p.on('exit', (code) =>
        code === 0
          ? resolve()
          : reject(new Error(err.trim() || 'não deu para salvar a senha no cofre do sistema')),
      );
      p.stdin.end(password);
    });
  }

  return api;
}

export type Detector = ReturnType<typeof createDetector>;
