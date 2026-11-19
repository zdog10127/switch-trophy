import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';
import { pythonPath } from '../src/detector';

const repo = resolve(__dirname, '../../..');
const detectorDir = join(repo, 'detector');
const hasPython = !!pythonPath(detectorDir);

/** A 1920×1080 PNG with a gradient and one white-bordered square "badge" at (200, 800). */
function testPng(): string {
  const w = 1920;
  const h = 1080;
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    const row = y * (w * 3 + 1);
    raw[row] = 0;
    for (let x = 0; x < w; x++) {
      const i = row + 1 + x * 3;
      let v = 40 + Math.round((x / w) * 120) + ((x * 7 + y * 13) % 17);
      const inBadge = x >= 200 && x < 380 && y >= 800 && y < 890;
      if (inBadge) {
        const border = x < 206 || x >= 374 || y < 806 || y >= 884;
        const dot = (x - 245) ** 2 + (y - 845) ** 2 < 28 ** 2;
        v = border ? 255 : dot ? 230 : 30;
      }
      raw[i] = v;
      raw[i + 1] = inBadge ? v : Math.max(0, v - 20);
      raw[i + 2] = inBadge ? v : Math.min(255, v + 10);
    }
  }
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  return 'data:image/png;base64,' + png.toString('base64');
}

let work: string;
let app: Awaited<ReturnType<typeof buildApp>> | undefined;

afterEach(async () => {
  await app?.close();
  app = undefined;
  rmSync(work, { recursive: true, force: true });
});

async function make() {
  work = mkdtempSync(join(tmpdir(), 'trofeus-cal-'));
  // A private copy of packs/ and schema/ so the real files are never touched.
  cpSync(join(repo, 'packs'), join(work, 'packs'), { recursive: true });
  cpSync(join(repo, 'schema'), join(work, 'schema'), { recursive: true });
  app = await buildApp({
    packsDir: join(work, 'packs'),
    dataDir: join(work, 'data'),
    dbPath: ':memory:',
    detector: { dir: detectorDir, packsDir: join(work, 'packs'), serverUrl: 'http://127.0.0.1:1' },
  });
  return app;
}

const post = (url: string, payload: object) => app!.inject({ method: 'POST', url, payload });

describe('calibrator', () => {
  it('rejects bad uploads and unsafe frame names', async () => {
    await make();
    expect((await post('/api/calibrate/upload', { image: 'data:text/plain;base64,aGk=' })).statusCode).toBe(
      400,
    );
    const r = await post('/api/calibrate/test', {
      gameId: 'botw',
      frame: '../../packs/x.png',
      ref: [0, 0, 10, 10],
      region: [0, 0, 20, 20],
    });
    expect(r.statusCode).toBe(400);
  });

  it('is local only', async () => {
    await make();
    const r = await app!.inject({
      method: 'POST',
      url: '/api/calibrate/upload',
      payload: { image: testPng() },
      remoteAddress: '192.168.0.9',
      headers: { 'x-panel-token': app!.trofeus.panelToken },
    });
    expect(r.statusCode).toBe(403);
  });

  it.skipIf(!hasPython)(
    'uploads a frame, tests a crop and saves a template rule without touching JSON by hand',
    async () => {
      await make();
      const up = (await post('/api/calibrate/upload', { image: testPng() })).json();
      expect(up.frame).toMatch(/^upl-\d+\.png$/);
      expect((await app!.inject('/' + up.url)).statusCode).toBe(200);

      const ref = [200, 800, 180, 90];
      const region = [140, 740, 300, 210];
      const t = await post('/api/calibrate/test', { gameId: 'botw', frame: up.frame, ref, region });
      expect(t.statusCode).toBe(200);
      expect(t.json().self).toBeGreaterThan(0.9);

      const bad = await post('/api/calibrate/test', {
        gameId: 'botw',
        frame: up.frame,
        ref,
        region: [0, 0, 50, 50],
      });
      expect(bad.statusCode).toBe(422);

      const s = await post('/api/calibrate/save', {
        gameId: 'botw',
        seloId: 'escalador',
        frame: up.frame,
        ref,
        region,
        confidence: 0.9,
      });
      expect(s.statusCode).toBe(200);
      const packFile = join(work, 'packs/zelda-breath-of-the-wild/pack.json');
      const pack = JSON.parse(readFileSync(packFile, 'utf8'));
      const rule = pack.selos.find((x: { id: string }) => x.id === 'escalador').rule;
      expect(rule).toMatchObject({ type: 'template', ref: 'refs/escalador.png', region, confidence: 0.9 });
      expect(existsSync(join(work, 'packs/zelda-breath-of-the-wild/refs/escalador.png'))).toBe(true);

      const game = (await app!.inject('/api/games/botw')).json();
      expect(game.automatic).toBe(1);
      expect(game.selos.find((x: { id: string }) => x.id === 'escalador').detection).toBe('template');
    },
    60_000,
  );
});

describe('local crown art', () => {
  it('saves, serves, lists and removes the user image, outside git', async () => {
    await make();
    const put = (payload: object, extra: object = {}) =>
      app!.inject({ method: 'PUT', url: '/api/games/botw/art/coroa', payload, ...extra });

    expect((await app!.inject('/api/games/botw')).json().crownArt).toBeNull();
    const r = await put({ image: testPng() });
    expect(r.statusCode).toBe(200);
    expect(r.json().url).toMatch(/^\/arte\/botw\/coroa\?v=\d+$/);
    expect(existsSync(join(work, 'packs/zelda-breath-of-the-wild/arte/coroa.png'))).toBe(true);

    const img = await app!.inject(r.json().url);
    expect(img.statusCode).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(
      (await app!.inject('/api/games')).json().find((g: { id: string }) => g.id === 'botw').crownArt,
    ).toBe(r.json().url);

    const del = await app!.inject({ method: 'DELETE', url: '/api/games/botw/art/coroa' });
    expect(del.json().url).toBeNull();
    expect((await app!.inject('/arte/botw/coroa')).statusCode).toBe(404);
  });

  it('refuses SVG and anything that is not a real PNG, JPEG or WebP', async () => {
    await make();
    const svg = 'data:image/svg+xml;base64,' + Buffer.from('<svg onload="alert(1)"/>').toString('base64');
    const fake = 'data:image/png;base64,' + Buffer.from('not really a png').toString('base64');
    for (const image of [svg, fake]) {
      const r = await app!.inject({ method: 'PUT', url: '/api/games/botw/art/coroa', payload: { image } });
      expect(r.statusCode).toBe(415);
    }
  });

  it('only this PC can change it; a paired phone can view it', async () => {
    await make();
    const remote = { remoteAddress: '192.168.0.9', headers: { 'x-panel-token': app!.trofeus.panelToken } };
    const put = await app!.inject({
      method: 'PUT',
      url: '/api/games/botw/art/coroa',
      payload: { image: testPng() },
      ...remote,
    });
    expect(put.statusCode).toBe(403);
    await app!.inject({ method: 'PUT', url: '/api/games/botw/art/coroa', payload: { image: testPng() } });
    expect((await app!.inject({ url: '/arte/botw/coroa', ...remote })).statusCode).toBe(200);
    expect((await app!.inject({ url: '/arte/botw/coroa', remoteAddress: '192.168.0.9' })).statusCode).toBe(
      401,
    );
  });
});

describe('local selo art', () => {
  it('works per selo and only for names that exist in the pack', async () => {
    await make();
    const r = await app!.inject({
      method: 'PUT',
      url: '/api/games/botw/art/escalador',
      payload: { image: testPng() },
    });
    expect(r.statusCode).toBe(200);
    expect(r.json().url).toMatch(/^\/arte\/botw\/escalador\?v=\d+$/);
    expect(existsSync(join(work, 'packs/zelda-breath-of-the-wild/arte/escalador.png'))).toBe(true);
    const game = (await app!.inject('/api/games/botw')).json();
    expect(game.selos.find((s: { id: string }) => s.id === 'escalador').art).toBe(r.json().url);
    expect(game.selos.find((s: { id: string }) => s.id === 'despertar').art).toBeNull();

    for (const name of ['nao-existe', '..%2F..%2Fpack', 'pack.json']) {
      const bad = await app!.inject({
        method: 'PUT',
        url: `/api/games/botw/art/${name}`,
        payload: { image: testPng() },
      });
      expect(bad.statusCode).toBe(404);
    }
    expect((await app!.inject('/arte/botw/..%2Fpack.json')).statusCode).toBe(404);
  });
});
