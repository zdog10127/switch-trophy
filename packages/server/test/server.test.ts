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
  it('lists the 16 packs with progress', async () => {
    const res = await app.inject('/api/games');
    expect(res.statusCode).toBe(200);
    const games = res.json();
    expect(games).toHaveLength(16);
    expect(games.find((g: { id: string }) => g.id === 'botw')).toMatchObject({
      got: 0,
      total: 40, // 35 in the pack + 5 play-time selos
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
    expect(r.json().progress).toEqual({ got: 1, total: 40 });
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
      source: 'confirmed', // 'auto' would wait for the story order (the first selo requires another)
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
  it('completing every selo fires the crown exactly once', async () => {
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
    expect(events.filter((e) => e.type === 'selo.unlocked')).toHaveLength(selos.length + 1);
    expect(crowns).toHaveLength(2);
    // Between the two crowns there was a revert: no crown fired for the plain unlocks beyond the first completion.
    const firstCrownIdx = events.findIndex((e) => e.type === 'crown.unlocked');
    const unlockedBefore = events.slice(0, firstCrownIdx).filter((e) => e.type === 'selo.unlocked').length;
    expect(unlockedBefore).toBe(selos.length);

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
  it('defaults to the star, can switch style from this PC only', async () => {
    expect((await app.inject('/api/preferences')).json()).toEqual({ artStyle: 'estrela' });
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
    expect(data.games).toHaveLength(16);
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

describe('running totals counted by the detector', () => {
  const add = (gameId: string, seloId: string) => post(`/api/counters/${gameId}/${seloId}/add`, {});

  it('counts events, unlocks at the target with the undo flag, and starts over when undone', async () => {
    for (let i = 1; i < 100; i++) expect((await add('smo', 'cem-luas')).json()).toMatchObject({ count: i, reached: false });
    let game = (await app.inject('/api/games/smo')).json();
    expect(game.selos.find((s: { id: string }) => s.id === 'cem-luas')).toMatchObject({
      detection: 'counter',
      count: 99,
      target: 100,
      unlock: null,
    });

    const last = await add('smo', 'cem-luas');
    expect(last.json()).toMatchObject({ count: 100, reached: true });
    game = (await app.inject('/api/games/smo')).json();
    const selo = game.selos.find((s: { id: string }) => s.id === 'cem-luas');
    expect(selo.unlock).toMatchObject({ source: 'auto' });
    // once unlocked, more events change nothing
    expect((await add('smo', 'cem-luas')).json()).toMatchObject({ alreadyUnlocked: true, reached: false });

    await post(`/api/unlocks/${selo.unlock.id}/revert`);
    game = (await app.inject('/api/games/smo')).json();
    expect(game.selos.find((s: { id: string }) => s.id === 'cem-luas')).toMatchObject({ count: 0, unlock: null });
  });

  it('refuses a selo without a counter', async () => {
    expect((await add('smo', 'primeira-lua')).statusCode).toBe(404);
  });
});

describe('how each selo is detected and what an undo teaches', () => {
  it('tells what one frame can prove and whether the AI reads the selo', async () => {
    const selos = (await app.inject('/api/games/smo')).json().selos as {
      id: string;
      kind: string;
      aiReads: boolean;
    }[];
    const by = (id: string) => selos.find((s) => s.id === id)!;
    expect(by('primeira-lua')).toMatchObject({ kind: 'event', aiReads: true });
    expect(by('turista')).toMatchObject({ kind: 'progress', aiReads: true });
    expect(by('sem-dano')).toMatchObject({ kind: 'challenge', aiReads: false });
    expect(by('cem-luas')).toMatchObject({ kind: 'counted', aiReads: false });

    await app.inject({ method: 'PUT', url: '/api/detector/config', payload: { aiJudge: false } });
    const off = (await app.inject('/api/games/smo')).json().selos as { id: string; aiReads: boolean }[];
    expect(off.find((s) => s.id === 'primeira-lua')!.aiReads).toBe(false);
  });

  it('records an undone AI unlock as a lesson, and not an undone manual one', async () => {
    const un = await post('/api/unlocks', { gameId: 'smo', seloId: 'reino-do-chapeu', source: 'auto', confidence: 0.9, via: 'ai' });
    await post(`/api/unlocks/${un.json().unlockId ?? (await app.inject('/api/games/smo')).json().selos.find((s: { id: string }) => s.id === 'reino-do-chapeu').unlock.id}/revert`);
    expect((await app.inject('/api/detector/ai-feedback?gameId=smo')).json()).toEqual({ 'reino-do-chapeu': 1 });
    const game = (await app.inject('/api/games/smo')).json();
    expect(game.selos.find((s: { id: string }) => s.id === 'reino-do-chapeu')).toMatchObject({ aiMisses: 1, aiReads: true });

    const manual = await post('/api/unlocks', { gameId: 'smo', seloId: 'corrida', source: 'manual' });
    expect(manual.statusCode).toBe(201);
    const id = (await app.inject('/api/games/smo')).json().selos.find((s: { id: string }) => s.id === 'corrida').unlock.id;
    await post(`/api/unlocks/${id}/revert`);
    expect((await app.inject('/api/detector/ai-feedback?gameId=smo')).json()).toEqual({ 'reino-do-chapeu': 1 });

    // undone twice: the AI stops reading it
    const again = await post('/api/unlocks', { gameId: 'smo', seloId: 'reino-do-chapeu', source: 'auto', via: 'ai' });
    expect(again.statusCode).toBe(201);
    const id2 = (await app.inject('/api/games/smo')).json().selos.find((s: { id: string }) => s.id === 'reino-do-chapeu').unlock.id;
    await post(`/api/unlocks/${id2}/revert`);
    const muted = (await app.inject('/api/games/smo')).json().selos.find((s: { id: string }) => s.id === 'reino-do-chapeu');
    expect(muted).toMatchObject({ aiMisses: 2, aiReads: false });
  });
});

describe('story order (requires)', () => {
  const unlockAuto = (seloId: string, via = 'ai') =>
    post('/api/unlocks', { gameId: 'smo', seloId, source: 'auto', confidence: 0.9, via });

  it('refuses an automatic unlock before the selos it requires, and shows what it waits for', async () => {
    const before = (await app.inject('/api/games/smo')).json().selos.find((s: { id: string }) => s.id === 'primeira-lua');
    expect(before.requires).toEqual([{ id: 'primeiro-reino', name: 'Primeiro Reino', done: false }]);

    const refused = await unlockAuto('primeira-lua');
    expect(refused.statusCode).toBe(412);
    expect(refused.json().error).toContain('Primeiro Reino');

    // the player's own word (panel) is never blocked
    expect((await post('/api/unlocks', { gameId: 'smo', seloId: 'primeira-lua', source: 'manual' })).statusCode).toBe(201);
  });

  it('lets the detector award it once the earlier selo is unlocked', async () => {
    expect((await unlockAuto('reino-do-chapeu')).statusCode).toBe(201);
    expect((await unlockAuto('primeiro-reino')).statusCode).toBe(201); // requires reino-do-chapeu
    expect((await unlockAuto('partida')).statusCode).toBe(201); // requires primeiro-reino
    const game = (await app.inject('/api/games/smo')).json();
    expect(game.selos.find((s: { id: string }) => s.id === 'partida').requires).toEqual([
      { id: 'primeiro-reino', name: 'Primeiro Reino', done: true },
    ]);
  });
});

describe('a selo of rule all (every listed selo unlocked)', () => {
  const cups = ['copa-cogumelo', 'copa-flor', 'copa-estrela', 'copa-especial', 'copa-casco', 'copa-banana', 'copa-folha', 'copa-raio'];
  const todas = async () =>
    (await app.inject('/api/games/mkw')).json().selos.find((s: { id: string }) => s.id === 'todas-as-copas');

  it('unlocks by itself with the last cup, says how it works, and an undo keeps it off', async () => {
    expect((await todas()).detection).toBe('all');
    await post('/api/unlocks', { gameId: 'mkw', seloId: 'largada', source: 'manual' });
    await post('/api/unlocks', { gameId: 'mkw', seloId: 'primeira-copa', source: 'manual' }); // todas-as-copas requires it
    for (const c of cups.slice(0, 7)) await post('/api/unlocks', { gameId: 'mkw', seloId: c, source: 'manual' });
    expect((await todas()).unlock).toBeFalsy(); // 7 of 8
    expect((await post('/api/unlocks', { gameId: 'mkw', seloId: 'copa-raio', source: 'auto', confidence: 0.9, via: 'sequence' })).statusCode).toBe(201);
    const t = await todas();
    expect(t.unlock).toBeTruthy();

    expect((await post(`/api/unlocks/${t.unlock.id}/revert`)).statusCode).toBe(200);
    const raio = (await app.inject('/api/games/mkw')).json().selos.find((s: { id: string }) => s.id === 'copa-raio');
    await post(`/api/unlocks/${raio.unlock.id}/revert`);
    await post('/api/unlocks', { gameId: 'mkw', seloId: 'copa-raio', source: 'manual' });
    expect((await todas()).unlock).toBeFalsy(); // undone once: not awarded again by itself
  });
});

describe('adjusting a running total by hand', () => {
  const put = (gameId: string, seloId: string, count: number) =>
    app.inject({ method: 'PUT', url: `/api/counters/${gameId}/${seloId}`, payload: { count } });

  it('lets the player say how many they already have, and the detector goes on from there', async () => {
    expect((await put('smo', 'cem-luas', 40)).json()).toEqual({ count: 40, target: 100 });
    expect(
      (await app.inject('/api/games/smo')).json().selos.find((s: { id: string }) => s.id === 'cem-luas'),
    ).toMatchObject({ count: 40, target: 100 });
    expect((await post('/api/counters/smo/cem-luas/add', {})).json()).toMatchObject({ count: 41 });
  });

  it('refuses a count that is not below the target or a selo without a counter', async () => {
    expect((await put('smo', 'cem-luas', 100)).statusCode).toBe(422);
    expect((await put('smo', 'cem-luas', -1)).statusCode).toBe(400);
    expect((await put('smo', 'primeira-lua', 3)).statusCode).toBe(404);
  });
});

describe('play time and the collection-wide selos', () => {
  const report = (state = 'running') => post('/api/detector/status', { state, message: 'ok' });
  const advance = (seconds: number) => {
    clock = new Date(clock.getTime() + seconds * 1000);
  };
  const play = async (minutes: number) => {
    for (let i = 0; i < minutes * 3; i++) {
      advance(20);
      await report();
    }
  };
  const selo = async (gameId: string, id: string) =>
    (await app.inject(`/api/games/${gameId}`)).json().selos.find((s: { id: string }) => s.id === id);

  it('every album gets the play-time selos, counted while the detector reads the card', async () => {
    await post('/api/session', { gameId: 'kfl' });
    expect(await selo('kfl', 'tempo-1h')).toMatchObject({ detection: 'playtime', count: 0, target: 1, kind: 'counted' });
    await report();
    expect((await selo('kfl', 'tempo-primeira-sessao')).unlock).toMatchObject({ source: 'auto' });

    await play(59);
    expect((await selo('kfl', 'tempo-1h')).unlock).toBeNull();
    await play(2);
    expect((await selo('kfl', 'tempo-1h')).unlock).toMatchObject({ source: 'auto' });
  });

  it('does not count time while paused, and a long gap starts a new session', async () => {
    await post('/api/session', { gameId: 'mdr' });
    await report();
    advance(300);
    await report('no_frames'); // no image from the card for five minutes: nothing counts
    advance(20);
    await report();
    advance(20 * 60); // twenty minutes away: a new session
    await report();
    const s = await selo('mdr', 'tempo-10-sessoes');
    expect(s.count).toBe(2);
    expect((await selo('mdr', 'tempo-1h')).count).toBe(0);
  });

  it('an undone play-time selo is not awarded again by itself', async () => {
    await post('/api/session', { gameId: 'hw' });
    await report();
    const first = await selo('hw', 'tempo-primeira-sessao');
    await post(`/api/unlocks/${first.unlock.id}/revert`);
    await play(1);
    expect((await selo('hw', 'tempo-primeira-sessao')).unlock).toBeNull();
  });

  it('the profile shows the collection-wide selos and awards them once', async () => {
    const before = (await app.inject('/api/profile')).json();
    expect(before.global.find((g: { id: string }) => g.id === 'selos-10')).toMatchObject({ current: 0, target: 10, unlockedAt: null });
    const ids: string[] = (await app.inject('/api/games/smo')).json().selos.slice(0, 10).map((s: { id: string }) => s.id);
    for (const id of ids) await post('/api/unlocks', { gameId: 'smo', seloId: id, source: 'manual' });
    const after = (await app.inject('/api/profile')).json();
    expect(after.global.find((g: { id: string }) => g.id === 'selos-10')).toMatchObject({ current: 10 });
    expect(after.global.find((g: { id: string }) => g.id === 'selos-10').unlockedAt).not.toBeNull();
    expect(after.playHours).toBe(0);
  });
});
