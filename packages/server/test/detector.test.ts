import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { DetectorStatus, ServerEvent } from '@trofeus/shared';
import { buildApp } from '../src/app';

const packsDir = resolve(__dirname, '../../../packs');
const frame = 'data:image/jpeg;base64,' + Buffer.from('fake-frame').toString('base64');

let dataDir: string;
let app: Awaited<ReturnType<typeof buildApp>> | undefined;

async function make(script?: string) {
  dataDir = mkdtempSync(join(tmpdir(), 'trofeus-det-'));
  app = await buildApp({
    packsDir,
    dataDir,
    dbPath: ':memory:',
    detector: script
      ? { dir: dataDir, packsDir, serverUrl: '', command: { cmd: process.execPath, args: ['-e', script] } }
      : undefined,
  });
  return app;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
  rmSync(dataDir, { recursive: true, force: true });
});

const post = (url: string, payload: object = {}) => app!.inject({ method: 'POST', url, payload });
const until = async (fn: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 25));
  }
};

describe('candidates', () => {
  it('creates, dedupes, accepts into a confirmed unlock with the frame as proof', async () => {
    await make();
    const a = await post('/api/candidates', { gameId: 'botw', seloId: 'escalador', confidence: 0.72, frame });
    expect(a.statusCode).toBe(201);
    const again = await post('/api/candidates', {
      gameId: 'botw',
      seloId: 'escalador',
      confidence: 0.8,
      frame,
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(a.json().id);

    const pending = (await app!.inject('/api/candidates?status=pending')).json();
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      seloName: 'Escalador',
      theme: 'campo',
      framePath: expect.stringMatching(/^candidates\//),
    });
    expect((await app!.inject('/' + pending[0].framePath)).body).toBe('fake-frame');

    const acc = await post(`/api/candidates/${a.json().id}/accept`);
    expect(acc.statusCode).toBe(200);
    const game = (await app!.inject('/api/games/botw')).json();
    const s = game.selos.find((x: { id: string }) => x.id === 'escalador');
    expect(s.unlock).toMatchObject({ source: 'confirmed', proofPath: pending[0].framePath });
    expect((await app!.inject('/api/candidates?status=pending')).json()).toHaveLength(0);
    expect((await post(`/api/candidates/${a.json().id}/accept`)).statusCode).toBe(409);
  });

  it('rejects, refuses already-unlocked selos, and expires pending ones on manual unlock', async () => {
    await make();
    const a = (
      await post('/api/candidates', { gameId: 'oot', seloId: await first('oot'), confidence: 0.7, frame })
    ).json();
    expect((await post(`/api/candidates/${a.id}/reject`)).statusCode).toBe(200);

    const sid = (await app!.inject('/api/games/oot')).json().selos[1].id;
    const b = (await post('/api/candidates', { gameId: 'oot', seloId: sid, confidence: 0.7, frame })).json();
    await post('/api/unlocks', { gameId: 'oot', seloId: sid });
    const all = (await app!.inject('/api/candidates')).json();
    expect(all.find((c: { id: number }) => c.id === b.id).status).toBe('expired');
    expect(
      (await post('/api/candidates', { gameId: 'oot', seloId: sid, confidence: 0.9, frame })).statusCode,
    ).toBe(409);
  });

  it('only the local detector may create candidates', async () => {
    await make();
    const token = app!.trofeus.panelToken;
    const r = await app!.inject({
      method: 'POST',
      url: '/api/candidates',
      payload: { gameId: 'botw', seloId: 'escalador', confidence: 0.7, frame },
      remoteAddress: '192.168.0.9',
      headers: { 'x-panel-token': token },
    });
    expect(r.statusCode).toBe(403);
  });
});

async function first(gameId: string) {
  return (await app!.inject(`/api/games/${gameId}`)).json().selos[0].id;
}

describe('detector supervisor', () => {
  it('reports not installed without a Python environment', async () => {
    await make();
    const s = (await post('/api/detector/start')).json();
    expect(s.state).toBe('not_installed');
  });

  it('starts, accepts status reports, and stops', async () => {
    await make('setInterval(() => {}, 1000)');
    expect((await post('/api/detector/start')).json().state).toBe('starting');
    const rep = await post('/api/detector/status', {
      state: 'invalid_source',
      message: 'Fonte inválida',
      sourceKind: 'ffmpeg_source',
    });
    expect(rep.json()).toMatchObject({ state: 'invalid_source', sourceKind: 'ffmpeg_source' });
    const stopped = (await post('/api/detector/stop')).json();
    expect(stopped.state).toBe('stopped');
  });

  it('restarts the detector when it crashes', async () => {
    await make('console.log("vou cair"); process.exit(1)');
    const states: DetectorStatus['state'][] = [];
    const orig = app!.trofeus.detector;
    await post('/api/detector/start');
    await until(() => orig.status().restarts >= 2, 8000);
    states.push(orig.status().state);
    expect(['crashed', 'starting']).toContain(states[0]);
    expect(orig.logs().some((l) => l.includes('vou cair'))).toBe(true);
    await post('/api/detector/stop');
  });

  it('saves config, but the password never lands in the database', async () => {
    await make('setInterval(() => {}, 1000)');
    const r = await app!.inject({
      method: 'PUT',
      url: '/api/detector/config',
      payload: { obsPort: 4456, source: 'Placa de captura', fps: 4, password: 'segredo' },
    });
    expect(r.json()).toMatchObject({ obsPort: 4456, source: 'Placa de captura', fps: 4, hasPassword: true });
    const rows = app!.trofeus.db.prepare('SELECT value FROM setting').all() as { value: string }[];
    expect(rows.some((x) => x.value.includes('segredo'))).toBe(false);
    expect(
      (await app!.inject({ method: 'PUT', url: '/api/detector/config', payload: { fps: 9 } })).statusCode,
    ).toBe(400);
  });

  it('detector controls are local only', async () => {
    await make();
    const token = app!.trofeus.panelToken;
    const remote = { remoteAddress: '192.168.0.9', headers: { 'x-panel-token': token } };
    expect((await app!.inject({ method: 'POST', url: '/api/detector/start', ...remote })).statusCode).toBe(
      403,
    );
    expect((await app!.inject({ url: '/api/detector/config', ...remote })).statusCode).toBe(403);
    // but the panel may read the status
    expect((await app!.inject({ url: '/api/detector/status', ...remote })).statusCode).toBe(200);
  });
});

// Keeps the type import used even if the event list changes.
export type _E = ServerEvent;
