import { createReadStream, existsSync, mkdirSync, statSync } from 'node:fs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { extname, join } from 'node:path';
import Fastify, { type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import type { WebSocket } from 'ws';
import { z } from 'zod';
import type { Preferences, ServerEvent } from '@trofeus/shared';
import { getSetting, openDb, setSetting } from './db';
import { loadPacks, syncPacks } from './packs';
import { createService, HttpError } from './service';
import { createCandidates } from './candidates';
import { createDetector, type DetectorOptions } from './detector';
import { createCalibration } from './calibration';
import { createSharing } from './sharing';
import { createLocalArt } from './localArt';
import { createLearning } from './learning';
import { createIdentify } from './identify';
import { createAutoPack, providerFromEnv, type DraftProvider } from './autoPack';
import { createReplay } from './replay';
import { createFrames } from './frames';

export interface AppOptions {
  packsDir: string;
  dataDir: string;
  /** Built static apps, e.g. { overlay: 'apps/overlay/dist', panel: 'apps/mobile-panel/dist' }. */
  apps?: Record<string, string>;
  /** Use ':memory:' in tests. Defaults to <dataDir>/trofeus.db. */
  dbPath?: string;
  now?: () => Date;
  logger?: boolean;
  /** How the server is listening, used to build the phone pairing link. */
  network?: { lan: boolean; port: number };
  /** Detector supervisor settings. Without it the hub shows the detector as not installed. */
  detector?: Omit<DetectorOptions, 'db' | 'emit' | 'now'>;
  /** Model used by the automatic pack generator. Defaults to the environment (see autoPack.ts); null = generic. */
  draftProvider?: DraftProvider | null;
}

/** IPv4 addresses of this machine on the local network. */
export function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((i) => !!i && i.family === 'IPv4' && !i.internal)
    .map((i) => i!.address);
}

const unlockBody = z.object({
  gameId: z.string(),
  seloId: z.string(),
  source: z.enum(['auto', 'confirmed', 'manual']).default('manual'),
  confidence: z.number().min(0).max(1).optional(),
  proof: z.string().optional(),
  /** "keywords" = found by the full-screen keyword reading (docs/DETECCAO.md). */
  via: z.enum(['rule', 'keywords', 'ai', 'sequence']).optional(),
});
const sessionBody = z.object({ gameId: z.string().nullable() });
const candidateBody = z.object({
  gameId: z.string(),
  seloId: z.string(),
  confidence: z.number().min(0).max(1),
  frame: z.string().min(1),
});
const detectorStates = [
  'running',
  'paused',
  'invalid_source',
  'obs_disconnected',
  'no_frames',
  'no_game',
] as const;
const detectorReport = z.object({
  state: z.enum(detectorStates),
  message: z.string(),
  sourceKind: z.string().nullable().optional(),
  device: z.string().nullable().optional(),
  fps: z.number().nullable().optional(),
});
const boxSchema = z.tuple([
  z.number().min(0),
  z.number().min(0),
  z.number().positive(),
  z.number().positive(),
]);
const calTestBody = z.object({
  gameId: z.string(),
  frame: z.string(),
  ref: boxSchema,
  region: boxSchema,
  live: z.number().int().min(0).max(12).default(0),
});
const calSaveBody = z.object({
  gameId: z.string(),
  seloId: z.string(),
  frame: z.string(),
  ref: boxSchema,
  region: boxSchema,
  confidence: z.number().min(0.5).max(0.99).default(0.88),
  confirm: z.boolean().default(false),
  stableFrames: z.number().int().min(1).max(10).default(2),
  cooldownSec: z.number().int().min(0).max(3600).default(30),
});
const preferencesBody = z.object({ artStyle: z.enum(['estrela', 'postal', 'icones', 'vetor', 'pixel']).optional() });
const detectorConfigBody = z.object({
  frameSource: z.enum(['browser', 'obs']).optional(),
  captureDeviceId: z.string().max(200).optional(),
  captureDeviceLabel: z.string().max(200).optional(),
  obsHost: z.string().min(1).optional(),
  obsPort: z.number().int().min(1).max(65535).optional(),
  source: z.string().optional(),
  fps: z.number().int().min(1).max(6).optional(),
  autostart: z.boolean().optional(),
  learn: z.boolean().optional(),
  autoGame: z.boolean().optional(),
  autoPack: z.boolean().optional(),
  keywords: z.boolean().optional(),
  keywordInterval: z.number().min(0.5).max(10).optional(),
  completionTerms: z.array(z.string().min(2).max(40)).max(40).optional(),
  aiJudge: z.boolean().optional(),
  aiProvider: z.enum(['anthropic', 'ollama']).optional(),
  aiModel: z.string().max(100).optional(),
  aiInterval: z.number().min(3).max(120).optional(),
  aiConfirm: z.boolean().optional(),
  confirmLater: z.boolean().optional(),
  autoSaveReplay: z.boolean().optional(),
  password: z.string().nullable().optional(),
});

function isLoopback(ip: string): boolean {
  return ip === '127.0.0.1' || ip === '::1' || ip === '::ffff:127.0.0.1';
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export async function buildApp(opts: AppOptions) {
  mkdirSync(opts.dataDir, { recursive: true });
  const db = openDb(opts.dbPath ?? join(opts.dataDir, 'trofeus.db'));
  const { packs, dirs, errors } = loadPacks(opts.packsDir);
  const localArt = createLocalArt(opts.packsDir, dirs, packs);
  syncPacks(db, packs);

  let panelToken = getSetting(db, 'panelToken');
  if (!panelToken) {
    panelToken = randomBytes(6).toString('hex');
    setSetting(db, 'panelToken', panelToken);
  }

  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 12 * 1024 * 1024 });
  const sockets = new Set<WebSocket>();
  // eslint-disable-next-line prefer-const
  let learning: ReturnType<typeof createLearning> | undefined;
  // eslint-disable-next-line prefer-const
  let replay: ReturnType<typeof createReplay> | undefined;
  const emit = (event: ServerEvent) => {
    if (event.type === 'selo.unlocked') {
      learning?.onUnlock(event.data.gameId, event.data.selo.id, event.data.source);
      replay?.onUnlock({
        unlockId: event.data.unlockId,
        gameId: event.data.gameId,
        seloId: event.data.selo.id,
        at: (opts.now ?? (() => new Date()))().toISOString(),
      });
    }
    if (event.type === 'selo.reverted') replay?.drop(event.data.unlockId);
    const msg = JSON.stringify(event);
    for (const s of sockets) if (s.readyState === 1) s.send(msg);
  };
  const service = createService({
    db,
    packs,
    dataDir: opts.dataDir,
    emit,
    now: opts.now,
    art: (id, name) => localArt.url(id, name),
  });
  const candidates = createCandidates({ db, packs, dataDir: opts.dataDir, service, emit, now: opts.now });
  const detector = createDetector({
    db,
    emit,
    now: opts.now,
    ...(opts.detector ?? {
      dir: join(opts.dataDir, '__no_detector__'),
      packsDir: opts.packsDir,
      serverUrl: '',
    }),
  });

  learning = createLearning({
    packsDir: opts.packsDir,
    packs,
    dirs,
    emit,
    now: opts.now,
    active: () => detector.config().learn && detector.status().state === 'running',
  });

  const calibration = createCalibration({
    dataDir: opts.dataDir,
    packsDir: opts.packsDir,
    packs,
    detectorDir: opts.detector?.dir ?? join(opts.dataDir, '__no_detector__'),
    serverUrl: opts.detector?.serverUrl ?? '',
    now: opts.now,
  });

  const identify = createIdentify({
    packsDir: opts.packsDir,
    packs,
    dirs,
    emit,
    enabled: () => detector.config().autoGame,
    getSession: () => service.getSession(),
    setSession: (id) => service.setSession(id),
  });

  const frames = createFrames({ now: opts.now });

  replay = createReplay({ enabled: () => detector.config().autoSaveReplay, now: opts.now });

  const autoPack = createAutoPack({
    db,
    packsDir: opts.packsDir,
    packs,
    dirs,
    emit,
    provider: opts.draftProvider === undefined ? providerFromEnv() : opts.draftProvider,
    setSession: (id) => service.setSession(id),
    autoEnabled: () => detector.config().autoPack,
    now: opts.now,
  });

  const sharing = createSharing({
    packsDir: opts.packsDir,
    packs,
    dirs,
    now: opts.now,
    fingerprintPack: opts.detector ? (id) => calibration.fingerprintPack(id) : undefined,
  });

  app.decorate('trofeus', {
    service,
    detector,
    packErrors: errors,
    db,
    get panelToken() {
      return panelToken!;
    },
  });
  app.addHook('onClose', async () => {
    detector.shutdown();
    db.close();
  });

  // Requests from other machines (the phone on the LAN) need the pairing token.
  const authorized = (req: FastifyRequest) => {
    if (isLoopback(req.ip)) return true;
    const q = (req.query as Record<string, unknown> | undefined)?.token;
    const given = (req.headers['x-panel-token'] as string | undefined) ?? (typeof q === 'string' ? q : '');
    return safeEqual(given, panelToken!);
  };
  app.addHook('onRequest', async (req, reply) => {
    const path = req.url.split('?')[0] ?? '';
    if (
      (path.startsWith('/api') ||
        path === '/ws' ||
        path.startsWith('/proofs') ||
        path.startsWith('/candidates') ||
        path.startsWith('/calibration') ||
        path.startsWith('/arte') ||
        path.startsWith('/clips')) &&
      !authorized(req)
    ) {
      return reply.code(401).send({ error: 'token do painel inválido' });
    }
  });

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
    if (err instanceof z.ZodError)
      return reply.code(400).send({ error: 'dados inválidos', issues: err.issues });
    const status = (err as { statusCode?: number }).statusCode ?? 500;
    if (status >= 500) app.log.error(err);
    return reply.code(status).send({ error: (err as Error).message });
  });

  await app.register(fastifyWebsocket);
  const remoteSockets = new Set<WebSocket>();
  app.get('/ws', { websocket: true }, (socket, req) => {
    sockets.add(socket);
    if (!isLoopback(req.ip)) remoteSockets.add(socket);
    socket.on('close', () => remoteSockets.delete(socket));
    socket.on('close', () => sockets.delete(socket));
  });

  app.get('/api/health', async () => ({ ok: true, packs: packs.size, packErrors: errors }));
  app.get('/api/games', async () => service.listGames());
  app.get<{ Params: { id: string } }>('/api/games/:id', async (req) => service.getGame(req.params.id));
  app.get('/api/session', async () => service.getSession());
  app.post('/api/session', async (req) => service.setSession(sessionBody.parse(req.body).gameId));
  app.post('/api/unlocks', async (req, reply) => {
    const { via, ...body } = unlockBody.parse(req.body);
    const review = (via === 'keywords' || via === 'ai') && body.source === 'auto' && detector.config().confirmLater;
    const r = service.unlock({ ...body, via, review });
    return reply.code(201).send(r);
  });
  // Running totals counted by the detector (selos with a `counter`); local only.
  app.post<{ Params: { gameId: string; seloId: string } }>(
    '/api/counters/:gameId/:seloId/add',
    async (req) => {
      localOnly(req);
      const { frame } = z.object({ frame: z.string().optional() }).parse(req.body ?? {});
      const { gameId, seloId } = req.params;
      const r = service.counterAdd(gameId, seloId);
      if (r.reached) {
        service.unlock({
          gameId,
          seloId,
          source: 'auto',
          confidence: 0.9,
          proof: frame,
          via: 'counter',
          review: detector.config().confirmLater,
        });
      }
      return r;
    },
  );
  app.put<{ Params: { gameId: string; seloId: string } }>('/api/counters/:gameId/:seloId', async (req) => {
    localOnly(req);
    const { count } = z.object({ count: z.number().int().min(0) }).parse(req.body);
    return service.counterSet(req.params.gameId, req.params.seloId, count);
  });
  app.post<{ Params: { id: string } }>('/api/unlocks/:id/revert', async (req) =>
    service.revert(Number(req.params.id)),
  );
  app.get('/api/profile', async () => service.profile());
  app.get('/api/export', async (req) => {
    if (!isLoopback(req.ip)) throw new HttpError(403, 'só disponível no próprio PC');
    return service.exportProfile();
  });

  // Display preferences shared by hub, overlay and panel.
  const preferences = (): Preferences => ({
    artStyle:
      (['estrela', 'postal', 'icones', 'vetor', 'pixel'] as const).find((s) => s === getSetting(db, 'artStyle')) ?? 'estrela',
  });
  app.get('/api/preferences', async () => preferences());
  app.put('/api/preferences', async (req) => {
    if (!isLoopback(req.ip)) throw new HttpError(403, 'só disponível no próprio PC');
    const body = preferencesBody.parse(req.body);
    if (body.artStyle) setSetting(db, 'artStyle', body.artStyle);
    const p = preferences();
    emit({ type: 'preferences.changed', data: p });
    return p;
  });

  // Things only this machine may do: read/rotate the pairing token, drive the detector.
  const localOnly = (req: FastifyRequest) => {
    if (!isLoopback(req.ip)) throw new HttpError(403, 'só disponível no próprio PC');
  };

  // Candidates: created by the detector, answered on the phone panel or the hub.
  app.get<{ Querystring: { status?: string } }>('/api/candidates', async (req) => {
    const st = req.query.status;
    if (st && !['pending', 'accepted', 'rejected', 'expired'].includes(st))
      throw new HttpError(400, 'status inválido');
    return candidates.list(st as 'pending' | undefined);
  });
  app.post('/api/candidates', async (req, reply) => {
    localOnly(req);
    const r = candidates.create(candidateBody.parse(req.body));
    return reply.code(r.created ? 201 : 200).send(r.candidate);
  });
  const candidateSelo = (id: number) =>
    db.prepare('SELECT game_id AS gameId, selo_id AS seloId FROM candidate WHERE id = ?').get(id) as
      { gameId: string; seloId: string } | undefined;
  app.post<{ Params: { id: string } }>('/api/candidates/:id/accept', async (req) => {
    const c = candidateSelo(Number(req.params.id));
    const r = candidates.accept(Number(req.params.id));
    if (c) learning!.onAnswer(c.gameId, c.seloId, true);
    return r;
  });
  app.post<{ Params: { id: string } }>('/api/candidates/:id/reject', async (req) => {
    const c = candidateSelo(Number(req.params.id));
    const r = candidates.reject(Number(req.params.id));
    if (c) learning!.onAnswer(c.gameId, c.seloId, false);
    return r;
  });

  // Identifying the game from its menu (docs/DETECCAO.md): the detector reports, the server switches.
  app.post('/api/session/detected', async (req) => {
    localOnly(req);
    return identify.detected(
      z
        .object({
          gameId: z.string(),
          how: z.enum(['texto', 'imagem']),
          confidence: z.number().min(0).max(1),
          detail: z.string().max(200).optional(),
        })
        .parse(req.body),
    );
  });
  app.get<{ Params: { id: string } }>('/api/games/:id/identify', async (req) => {
    localOnly(req);
    return identify.view(req.params.id);
  });
  app.put<{ Params: { id: string } }>('/api/games/:id/identify/texts', async (req) => {
    localOnly(req);
    const { texts } = z.object({ texts: z.array(z.string().max(80)).max(6) }).parse(req.body);
    return identify.setTexts(req.params.id, texts);
  });
  app.delete<{ Params: { id: string; index: string } }>(
    '/api/games/:id/identify/marks/:index',
    async (req) => {
      localOnly(req);
      return identify.removeMark(req.params.id, Number(req.params.index));
    },
  );
  app.post('/api/calibrate/save-menu', async (req) => {
    localOnly(req);
    const body = z.object({ gameId: z.string(), frame: z.string(), box: boxSchema }).parse(req.body);
    await calibration.saveMenuMark(body);
    return identify.view(body.gameId);
  });

  // Automatic packs (docs/DETECCAO.md, "Pack automático"): only the game name goes to the model.
  app.post('/api/packs/auto-generate', async (req, reply) => {
    localOnly(req);
    const body = z
      .object({ gameName: z.string().min(1).max(120), activate: z.boolean().default(true) })
      .parse(req.body);
    const r = await autoPack.generate(body.gameName, body.activate);
    return reply.code(r.created ? 201 : 200).send(r);
  });
  app.post('/api/packs/unknown', async (req) => {
    localOnly(req);
    return autoPack.unknownTitle(z.object({ title: z.string().min(1).max(120) }).parse(req.body).title);
  });

  // Capture card read by the hub (docs/DETECCAO.md, "Captura no hub"): latest JPEG in memory only.
  app.addContentTypeParser(
    'image/jpeg',
    { parseAs: 'buffer', bodyLimit: 4 * 1024 * 1024 },
    (_req, body, done) => done(null, body),
  );
  app.post('/api/frames', async (req, reply) => {
    localOnly(req);
    const jpeg = req.body as Buffer;
    if (!Buffer.isBuffer(jpeg) || jpeg.length < 4 || jpeg[0] !== 0xff || jpeg[1] !== 0xd8)
      throw new HttpError(400, 'envie um quadro JPEG');
    let label = '';
    try {
      label = decodeURIComponent(String(req.headers['x-device-label'] ?? '')).slice(0, 200);
    } catch {
      label = '';
    }
    frames.push(jpeg, label);
    return reply.code(204).send();
  });
  app.get('/api/frames/latest', async (req, reply) => {
    localOnly(req);
    const f = frames.latest();
    if (!f) return reply.code(204).send();
    return reply
      .type('image/jpeg')
      .header('cache-control', 'no-store')
      .header('x-device-label', encodeURIComponent(f.label))
      .header('x-frame-age', String(f.age))
      .send(f.jpeg);
  });
  app.get('/api/frames/status', async (req) => {
    localOnly(req);
    return frames.status();
  });

  // Replay Buffer clips: the detector saves them in OBS and reports the file.
  app.get('/api/detector/replay', async (req) => {
    localOnly(req);
    return replay!.take();
  });
  app.post<{ Params: { id: string } }>('/api/detector/replay/:id', async (req) => {
    localOnly(req);
    const body = z
      .object({
        ok: z.boolean(),
        path: z.string().max(1024).optional(),
        reason: z.string().max(300).optional(),
      })
      .parse(req.body);
    if (!body.ok || !body.path) return { clip: null, reason: body.reason ?? null };
    return service.setClip(Number(req.params.id), body.path);
  });
  const CLIP_TYPES: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.flv': 'video/x-flv',
    '.ts': 'video/mp2t',
  };
  app.get<{ Params: { id: string } }>('/clips/:id', async (req, reply) => {
    const file = service.clipPath(Number(req.params.id));
    const type = file ? CLIP_TYPES[extname(file).toLowerCase()] : undefined;
    if (!file || !type || !existsSync(file)) throw new HttpError(404, 'clipe não encontrado');
    const size = statSync(file).size;
    reply.header('accept-ranges', 'bytes').header('x-content-type-options', 'nosniff').type(type);
    // <video> seeks with Range requests
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    if (m && (m[1] || m[2])) {
      const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start > end || start >= size)
        return reply.code(416).header('content-range', `bytes */${size}`).send();
      return reply
        .code(206)
        .header('content-range', `bytes ${start}-${end}/${size}`)
        .header('content-length', end - start + 1)
        .send(createReadStream(file, { start, end }));
    }
    return reply.header('content-length', size).send(createReadStream(file));
  });

  // AI unlocks that were undone, per selo: the detector is stricter about those (docs/DETECCAO.md).
  app.get<{ Querystring: { gameId?: string } }>('/api/detector/ai-feedback', async (req) => {
    localOnly(req);
    return service.aiFeedback(z.string().min(1).parse(req.query.gameId));
  });

  // Learning by marking: the detector takes the requests and reports what it learned.
  app.get('/api/detector/learn', async (req) => {
    localOnly(req);
    return learning!.take();
  });
  app.post<{ Params: { id: string } }>('/api/detector/learn/:id', async (req) => {
    localOnly(req);
    const body = z
      .object({
        ok: z.boolean(),
        text: z.string().max(200).optional(),
        reason: z.string().max(300).optional(),
      })
      .passthrough()
      .parse(req.body);
    return learning!.result(Number(req.params.id), body);
  });

  // Detector: status is readable by the panel; everything else is local only.
  app.get('/api/detector/status', async () => detector.status());
  app.post('/api/detector/status', async (req) => {
    localOnly(req);
    const body = detectorReport.parse(req.body);
    service.tickPlaytime(body.state); // play time: the detector reports every few seconds while it reads the card
    return detector.report(body);
  });
  app.get('/api/detector/config', async (req) => {
    localOnly(req);
    return detector.config();
  });
  app.put('/api/detector/config', async (req) => {
    localOnly(req);
    return detector.saveConfig(detectorConfigBody.parse(req.body));
  });
  app.post('/api/detector/start', async (req) => {
    localOnly(req);
    return detector.start();
  });
  app.post('/api/detector/stop', async (req) => {
    localOnly(req);
    return detector.stop();
  });
  // Calibrator (Phase 4): local only.
  // The user's own art for the crown or a selo (local only, outside git).
  // Anyone paired may view it; only this PC changes it.
  app.get<{ Params: { id: string; name: string } }>('/arte/:id/:name', async (req, reply) => {
    const art = localArt.read(req.params.id, req.params.name);
    return reply
      .type(art.type)
      .header('cache-control', 'no-cache')
      .header('x-content-type-options', 'nosniff')
      .send(art.body);
  });
  app.put<{ Params: { id: string; name: string } }>('/api/games/:id/art/:name', async (req) => {
    localOnly(req);
    return localArt.save(
      req.params.id,
      req.params.name,
      z.object({ image: z.string() }).parse(req.body).image,
    );
  });
  app.delete<{ Params: { id: string; name: string } }>('/api/games/:id/art/:name', async (req) => {
    localOnly(req);
    return localArt.remove(req.params.id, req.params.name);
  });

  app.post('/api/calibrate/capture', async (req) => {
    localOnly(req);
    return calibration.capture(z.object({ gameId: z.string() }).parse(req.body).gameId);
  });
  app.post('/api/calibrate/upload', async (req) => {
    localOnly(req);
    return calibration.upload(z.object({ image: z.string() }).parse(req.body).image);
  });
  app.post('/api/calibrate/test', async (req) => {
    localOnly(req);
    return calibration.test(calTestBody.parse(req.body));
  });
  app.post('/api/calibrate/read-text', async (req) => {
    localOnly(req);
    return calibration.readText(
      z.object({ gameId: z.string(), frame: z.string(), region: boxSchema }).parse(req.body),
    );
  });
  app.post('/api/calibrate/save-text', async (req) => {
    localOnly(req);
    return calibration.saveText(
      z
        .object({
          gameId: z.string(),
          seloId: z.string(),
          region: boxSchema,
          texts: z.array(z.string().min(2).max(120)).min(1).max(8),
          confidence: z.number().min(0.5).max(0.99).default(0.75),
          confirm: z.boolean().default(false),
        })
        .parse(req.body),
    );
  });
  app.post('/api/calibrate/save', async (req) => {
    localOnly(req);
    return calibration.save(calSaveBody.parse(req.body));
  });

  // Sharing rules: the hub publishes/fetches the file on GitHub; here it is only built and merged.
  app.get<{ Params: { id: string }; Querystring: { owner?: string } }>(
    '/api/games/:id/rules/export',
    async (req) => {
      localOnly(req);
      const owner = z.string().max(40).optional().parse(req.query.owner);
      return sharing.exportRules(req.params.id, owner);
    },
  );
  app.post<{ Params: { id: string } }>('/api/games/:id/rules/import', async (req) => {
    localOnly(req);
    return sharing.importRules(req.params.id, req.body);
  });

  app.get('/api/detector/logs', async (req) => {
    localOnly(req);
    return detector.logs();
  });
  const pairing = () => {
    const port = opts.network?.port ?? 4777;
    const lan = opts.network?.lan ?? false;
    return {
      lan,
      token: panelToken!,
      urls: lan ? lanAddresses().map((ip) => `http://${ip}:${port}/panel/?token=${panelToken}`) : [],
    };
  };
  app.get('/api/pairing', async (req) => {
    localOnly(req);
    return pairing();
  });
  app.post('/api/pairing/rotate', async (req) => {
    localOnly(req);
    panelToken = randomBytes(6).toString('hex');
    setSetting(db, 'panelToken', panelToken);
    // Phones paired with the old token are disconnected and must scan again.
    for (const s of remoteSockets) s.close(4001, 'token revogado');
    return pairing();
  });

  const proofsDir = join(opts.dataDir, 'proofs');
  mkdirSync(proofsDir, { recursive: true });
  await app.register(fastifyStatic, { root: proofsDir, prefix: '/proofs/', decorateReply: false });
  const candidatesDir = join(opts.dataDir, 'candidates');
  mkdirSync(candidatesDir, { recursive: true });
  await app.register(fastifyStatic, { root: candidatesDir, prefix: '/candidates/', decorateReply: false });
  const calibrationDir = join(opts.dataDir, 'calibration');
  mkdirSync(calibrationDir, { recursive: true });
  await app.register(fastifyStatic, { root: calibrationDir, prefix: '/calibration/', decorateReply: false });

  if (detector.config().autostart) detector.start();

  for (const [name, dir] of Object.entries(opts.apps ?? {})) {
    if (!existsSync(dir)) {
      app.get(`/${name}`, async (_req, reply) =>
        reply
          .code(503)
          .type('text/plain; charset=utf-8')
          .send(`"${name}" ainda não foi compilado. Rode: pnpm build:apps`),
      );
      continue;
    }
    await app.register(fastifyStatic, { root: dir, prefix: `/${name}/`, decorateReply: false });
    app.get(`/${name}`, async (req, reply) => reply.redirect(`/${name}/${req.url.slice(name.length + 1)}`));
  }
  app.get('/', async (_req, reply) => reply.redirect('/hub/'));

  return app;
}

declare module 'fastify' {
  interface FastifyInstance {
    trofeus: {
      service: ReturnType<typeof createService>;
      packErrors: { dir: string; message: string }[];
      panelToken: string;
      db: ReturnType<typeof openDb>;
      detector: ReturnType<typeof createDetector>;
    };
  }
}
