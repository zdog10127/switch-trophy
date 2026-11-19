import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pack } from '@trofeus/shared';
import { pythonPath } from './detector';
import { loadPacks } from './packs';
import { HttpError } from './service';

export interface CalibrationOptions {
  dataDir: string;
  packsDir: string;
  packs: Map<string, Pack>;
  /** detector/ folder (Python project). */
  detectorDir: string;
  serverUrl: string;
  now?: () => Date;
}

type Box = [number, number, number, number];

/** Runs `python -m trofeus_detector <args>` and returns its one-line JSON answer. */
function runCli(dir: string, args: string[], timeoutMs = 45_000): Promise<Record<string, unknown>> {
  const py = pythonPath(dir);
  if (!py) return Promise.reject(new HttpError(503, 'Detector não instalado. Rode: pnpm detector:setup'));
  return new Promise((resolve, reject) => {
    const p = spawn(py, ['-m', 'trofeus_detector', ...args], {
      cwd: dir,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8' },
      windowsHide: true,
    });
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      p.kill();
      reject(new HttpError(504, 'o detector demorou demais para responder'));
    }, timeoutMs);
    p.stdout.on('data', (d: Buffer) => (out += d.toString('utf8')));
    p.stderr.on('data', (d: Buffer) => (err += d.toString('utf8')));
    p.on('error', (e) => {
      clearTimeout(timer);
      reject(new HttpError(500, e.message));
    });
    p.on('exit', () => {
      clearTimeout(timer);
      const line = out.trim().split(/\r?\n/).pop() ?? '';
      try {
        const json = JSON.parse(line) as Record<string, unknown>;
        if (typeof json.error === 'string') reject(new HttpError(422, json.error));
        else resolve(json);
      } catch {
        reject(new HttpError(500, err.trim().split(/\r?\n/).pop() || 'resposta inválida do detector'));
      }
    });
  });
}

const box = (b: Box) => b.map((n) => Math.round(n)).join(',');

export function createCalibration({
  dataDir,
  packsDir,
  packs,
  detectorDir,
  serverUrl,
  now = () => new Date(),
}: CalibrationOptions) {
  const dir = join(dataDir, 'calibration');
  mkdirSync(dir, { recursive: true });

  /** Frames live under data/calibration and are referenced by name only (no paths from the client). */
  const framePath = (name: string) => {
    if (!/^[\w-]+\.(png|jpg)$/.test(name)) throw new HttpError(400, 'nome de quadro inválido');
    return join(dir, name);
  };

  const pack = (gameId: string) => {
    const p = packs.get(gameId);
    if (!p) throw new HttpError(404, `jogo não encontrado: ${gameId}`);
    return p;
  };

  return {
    async capture(gameId: string) {
      const p = pack(gameId);
      const name = `cap-${now().getTime()}.png`;
      await runCli(detectorDir, [
        'capture',
        '--server',
        serverUrl,
        '--res',
        p.resolution.join(','),
        '--out',
        framePath(name),
      ]);
      return { frame: name, url: `calibration/${name}` };
    },

    upload(image: string) {
      const m = /^data:image\/(png|jpe?g);base64,(.+)$/.exec(image);
      if (!m) throw new HttpError(400, 'envie uma imagem PNG ou JPEG');
      const buf = Buffer.from(m[2]!, 'base64');
      if (buf.length === 0) throw new HttpError(400, 'imagem vazia');
      const name = `upl-${now().getTime()}.${m[1] === 'png' ? 'png' : 'jpg'}`;
      writeFileSync(framePath(name), buf);
      return { frame: name, url: `calibration/${name}` };
    },

    async test(input: { gameId: string; frame: string; ref: Box; region: Box; live: number }) {
      const p = pack(input.gameId);
      const args = [
        'test-rule',
        '--frame',
        framePath(input.frame),
        '--res',
        p.resolution.join(','),
        '--ref',
        box(input.ref),
        '--region',
        box(input.region),
      ];
      if (input.live > 0) args.push('--live', String(input.live), '--server', serverUrl);
      return runCli(detectorDir, args) as Promise<{ self: number; live: number[] }>;
    },

    async readText(input: { gameId: string; frame: string; region: Box }) {
      const p = pack(input.gameId);
      return runCli(detectorDir, [
        'read-text',
        '--frame',
        framePath(input.frame),
        '--res',
        p.resolution.join(','),
        '--region',
        box(input.region),
      ]) as Promise<{ text: string; confidence: number }>;
    },

    async saveText(input: {
      gameId: string;
      seloId: string;
      region: Box;
      texts: string[];
      confidence: number;
      confirm: boolean;
    }) {
      pack(input.gameId);
      const args = [
        'save-text-rule',
        '--packs',
        packsDir,
        '--game',
        input.gameId,
        '--selo',
        input.seloId,
        '--region',
        box(input.region),
        '--texts',
        JSON.stringify(input.texts),
        '--confidence',
        String(input.confidence),
      ];
      if (input.confirm) args.push('--confirm');
      const r = await runCli(detectorDir, args);
      const fresh = loadPacks(packsDir).packs.get(input.gameId);
      if (fresh) packs.set(input.gameId, fresh);
      return r;
    },

    /** Teaches what the game's own menu looks like, so the detector switches to it by itself. */
    async saveMenuMark(input: { gameId: string; frame: string; box: Box }) {
      pack(input.gameId);
      const r = await runCli(detectorDir, [
        'save-menu-mark',
        '--packs',
        packsDir,
        '--game',
        input.gameId,
        '--frame',
        framePath(input.frame),
        '--box',
        box(input.box),
      ]);
      const fresh = loadPacks(packsDir).packs.get(input.gameId);
      if (fresh) packs.set(input.gameId, fresh);
      return r;
    },

    /** Adds fingerprints to old image rules so they can be shared. */
    async fingerprintPack(gameId: string) {
      pack(gameId);
      const r = await runCli(detectorDir, ['fingerprint-pack', '--packs', packsDir, '--game', gameId]);
      const fresh = loadPacks(packsDir).packs.get(gameId);
      if (fresh) packs.set(gameId, fresh);
      return r;
    },

    async save(input: {
      gameId: string;
      seloId: string;
      frame: string;
      ref: Box;
      region: Box;
      confidence: number;
      confirm: boolean;
      stableFrames: number;
      cooldownSec: number;
    }) {
      pack(input.gameId);
      const args = [
        'save-rule',
        '--packs',
        packsDir,
        '--game',
        input.gameId,
        '--selo',
        input.seloId,
        '--frame',
        framePath(input.frame),
        '--ref',
        box(input.ref),
        '--region',
        box(input.region),
        '--confidence',
        String(input.confidence),
        '--stable',
        String(input.stableFrames),
        '--cooldown',
        String(input.cooldownSec),
      ];
      if (input.confirm) args.push('--confirm');
      const r = await runCli(detectorDir, args);
      // Refresh our copy so the hub shows the selo as automatic right away.
      const fresh = loadPacks(packsDir).packs.get(input.gameId);
      if (fresh) packs.set(input.gameId, fresh);
      return r;
    },
  };
}
