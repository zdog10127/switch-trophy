import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import type { ServerEvent } from '@trofeus/shared';
import { buildApp } from '../src/app';

const packsDir = resolve(__dirname, '../../../packs');

let dataDir: string;
let clock: Date;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'trofeus-'));
  clock = new Date('2026-11-10T20:00:00Z');
  app = await buildApp({ packsDir, dataDir, dbPath: ':memory:', now: () => clock });
});
afterEach(async () => {
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const post = (url: string, payload?: object) => app.inject({ method: 'POST', url, payload: payload ?? {} });

describe('games and session', () => {
  it('lists the 11 packs with progress', async () => {
    const res = await app.inject('/api/games');
    expect(res.statusCode).toBe(200);
    const games = res.json();
    expect(games).toHaveLength(11);
    expect(games.find((g: { id: string }) => g.id === 'botw')).toMatchObject({
      got: 0,
      total: 24,
      theme: 'campo',
    });
  });

  it('sets the active game', async () => {
    expect((await app.inject('/api/session')).json()).toEqual({ gameId: null });
    expect((await post('/api/session', { gameId: 'oot' })).statusCode).toBe(200);
    expect((await app.inject('/api/session')).json()).toEqual({ gameId: 'oot' });
    expect((await post('/api/session', { gameId: 'nope' })).statusCode).toBe(404);
  });
});

describe('unlocks', () => {
  it('unlocks once and rejects duplicates', async () => {
    const r = await post('/api/unlocks', { gameId: 'botw', seloId: 'despertar' });
    expect(r.statusCode).toBe(201);
    expect(r.json().progress).toEqual({ got: 1, total: 24 });
    expect((await post('/api/unlocks', { gameId: 'botw', seloId: 'despertar' })).statusCode).toBe(409);
    expect((await post('/api/unlocks', { gameId: 'botw', seloId: 'nao-existe' })).statusCode).toBe(404);
  });

  it('undo works inside 10 minutes and is refused after', async () => {
    const a = (await post('/api/unlocks', { gameId: 'botw', seloId: 'despertar' })).json();
    clock = new Date(clock.getTime() + 9 * 60 * 1000);
    const rev = await post(`/api/unlocks/${a.id}/revert`);
    expect(rev.statusCode).toBe(200);
    expect(rev.json().progress.got).toBe(0);

    const b = (await post('/api/unlocks', { gameId: 'botw', seloId: 'despertar' })).json();
    clock = new Date(clock.getTime() + 11 * 60 * 1000);
    expect((await post(`/api/unlocks/${b.id}/revert`)).statusCode).toBe(409);
  });

  it('saves a proof frame', async () => {
    const proof = 'data:image/jpg;base64,' + Buffer.from('fake-jpeg').toString('base64');
    await post('/api/unlocks', {
      gameId: 'smo',
      seloId: await firstSelo('smo'),
      proof,
      source: 'auto',
      confidence: 0.95,
    });
    const game = (await app.inject('/api/games/smo')).json();
    const got = game.selos.find((s: { unlock: unknown }) => s.unlock);
    expect(got.unlock.proofPath).toMatch(/^proofs\/smo-/);
    expect((await app.inject('/' + got.unlock.proofPath)).body).toBe('fake-jpeg');
  });
});

async function firstSelo(gameId: string): Promise<string> {
  return (await app.inject(`/api/games/${gameId}`)).json().selos[0].id;
}

describe('crown and websocket', () => {
  it('completing all 24 selos fires the crown exactly once', async () => {
    await app.listen({ port: 0, host: '127.0.0.1' });
    const addr = app.server.address() as { port: number };
    const ws = new WebSocket(`ws://127.0.0.1:${addr.port}/ws`);
    const events: ServerEvent[] = [];
    ws.on('message', (m) => events.push(JSON.parse(String(m))));
    await new Promise((r) => ws.once('open', r));

    const selos: { id: string }[] = (await app.inject('/api/games/mdr')).json().selos;
    const ids: number[] = [];
    for (const s of selos) ids.push((await post('/api/unlocks', { gameId: 'mdr', seloId: s.id })).json().id);

    // Undo one, redo it: crown is cleared then set again (one per completion, never duplicated).
    await post(`/api/unlocks/${ids[3]}/revert`);
    const game = (await app.inject('/api/games/mdr')).json();
    expect(game.crownAt).toBeNull();
    await post('/api/unlocks', { gameId: 'mdr', seloId: selos[3]!.id });

    await new Promise((r) => setTimeout(r, 100));
    ws.close();
    const crowns = events.filter((e) => e.type === 'crown.unlocked');
    expect(events.filter((e) => e.type === 'selo.unlocked')).toHaveLength(25);
    expect(crowns).toHaveLength(2);
    // Between the two crowns there was a revert: no crown fired for the 24 plain unlocks beyond the first completion.
    const firstCrownIdx = events.findIndex((e) => e.type === 'crown.unlocked');
    const unlockedBefore = events.slice(0, firstCrownIdx).filter((e) => e.type === 'selo.unlocked').length;
    expect(unlockedBefore).toBe(24);

    const profile = (await app.inject('/api/profile')).json();
    expect(profile.crowns).toHaveLength(1);
    expect(profile.points).toBeGreaterThan(180);
  });
});

describe('pairing', () => {
  it('is only readable from this machine, even with the token', async () => {
    const token = app.trofeus.panelToken;
    const remote = { remoteAddress: '192.168.0.50', headers: { 'x-panel-token': token } };
    expect((await app.inject({ url: '/api/pairing', ...remote })).statusCode).toBe(403);
    const local = (await app.inject('/api/pairing')).json();
    expect(local).toMatchObject({ lan: false, token, urls: [] });
  });

  it('rotating the token revokes the old one', async () => {
    const old = app.trofeus.panelToken;
    const r = (await post('/api/pairing/rotate')).json();
    expect(r.token).not.toBe(old);
    expect(app.trofeus.panelToken).toBe(r.token);
    const remote = (token: string) => ({
      remoteAddress: '192.168.0.50',
      headers: { 'x-panel-token': token },
    });
    expect((await app.inject({ url: '/api/games', ...remote(old) })).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/games', ...remote(r.token) })).statusCode).toBe(200);
  });
});

describe('panel token', () => {
  it('requires the token for requests that are not from this machine', async () => {
    const remote = { remoteAddress: '192.168.0.50' };
    expect((await app.inject({ url: '/api/games', ...remote })).statusCode).toBe(401);
    const token = app.trofeus.panelToken;
    expect(
      (await app.inject({ url: '/api/games', headers: { 'x-panel-token': token }, ...remote })).statusCode,
    ).toBe(200);
    expect((await app.inject({ url: `/api/games?token=${token}`, ...remote })).statusCode).toBe(200);
  });
});

describe('preferences', () => {
  it('defaults to icons, can switch style from this PC only', async () => {
    expect((await app.inject('/api/preferences')).json()).toEqual({ artStyle: 'icones' });
    const r = await app.inject({ method: 'PUT', url: '/api/preferences', payload: { artStyle: 'vetor' } });
    expect(r.json()).toEqual({ artStyle: 'vetor' });
    expect((await app.inject('/api/preferences')).json()).toEqual({ artStyle: 'vetor' });
    expect(
      (await app.inject({ method: 'PUT', url: '/api/preferences', payload: { artStyle: 'outro' } }))
        .statusCode,
    ).toBe(400);
    const remote = await app.inject({
      method: 'PUT',
      url: '/api/preferences',
      payload: { artStyle: 'icones' },
      remoteAddress: '192.168.0.9',
      headers: { 'x-panel-token': app.trofeus.panelToken },
    });
    expect(remote.statusCode).toBe(403);
  });
});

describe('profile export', () => {
  it('produces a valid public profile file without proofs', async () => {
    const proof = 'data:image/jpg;base64,' + Buffer.from('frame').toString('base64');
    await app.inject({
      method: 'POST',
      url: '/api/unlocks',
      payload: { gameId: 'smo', seloId: (await app.inject('/api/games/smo')).json().selos[0].id, proof },
    });
    const r = await app.inject('/api/export');
    expect(r.statusCode).toBe(200);
    const data = r.json();
    const { profileExportSchema } = await import('@trofeus/shared');
    expect(profileExportSchema.safeParse(data).success).toBe(true);
    expect(data.games).toHaveLength(11);
    const smo = data.games.find((g: { id: string }) => g.id === 'smo');
    expect(smo.crown.emblem).toBe('lua');
    expect(smo.selos[0].unlockedAt).toBeTruthy();
    expect(JSON.stringify(data)).not.toContain('proofs/');
    const remote = await app.inject({
      url: '/api/export',
      remoteAddress: '192.168.0.9',
      headers: { 'x-panel-token': app.trofeus.panelToken },
    });
    expect(remote.statusCode).toBe(403);
  });
});
