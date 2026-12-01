import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

async function make(prepare?: () => void) {
  work = mkdtempSync(join(tmpdir(), 'trofeus-cal-'));
  // A private copy of packs/ and schema/ so the real files are never touched.
  cpSync(join(repo, 'packs'), join(work, 'packs'), { recursive: true });
  cpSync(join(repo, 'schema'), join(work, 'schema'), { recursive: true });
  prepare?.();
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
      // the pack's draft text rules and counters count too; the calibrated one is added on top
      const drafts = pack.selos.filter(
        (x: { rule: { type: string }; counter?: unknown; keywords?: unknown }) =>
          x.rule.type === 'ocr' || x.counter || x.keywords,
      ).length;
      // the play-time selos the server adds to every album are automatic as well
      const playtime = game.selos.filter((x: { detection: string }) => x.detection === 'playtime').length;
      expect(playtime).toBe(5);
      expect(game.automatic).toBe(drafts + playtime + 1);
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

/** These tests use Ocarina of Time as a blank pack: drop its shipped draft rules first. */
const manualOnly = (file: string) => {
  const data = JSON.parse(readFileSync(file, 'utf8'));
  for (const s of data.selos) s.rule = { type: 'manual' };
  writeFileSync(file, JSON.stringify(data, null, 2));
};

describe('learning by marking', () => {
  const frame = 'data:image/jpeg;base64,' + Buffer.from('f').toString('base64');
  const packFile = () => join(work, 'packs/zelda-ocarina-of-time/pack.json');
  const writeLearnedRule = (seloId: string) => {
    const data = JSON.parse(readFileSync(packFile(), 'utf8'));
    data.selos.find((s: { id: string }) => s.id === seloId).rule = {
      type: 'ocr',
      region: [400, 700, 900, 200],
      texts: ['Você obteve'],
      confidence: 0.7,
      stableFrames: 1,
      cooldownSec: 30,
      confirm: true,
      learned: { at: '2026-11-18T12:00:00Z', confirmations: 0, rejections: 0 },
    };
    writeFileSync(packFile(), JSON.stringify(data, null, 2));
  };

  it('queues manual unlocks while the detector runs, then promotes or disables the learned rule', async () => {
    await make(() => manualOnly(packFile()));
    await app!.inject({ method: 'PUT', url: '/api/detector/config', payload: { learn: true } }); // learning is off by default now
    const selos = (await app!.inject('/api/games/oot')).json().selos;
    const [a, b] = [selos[0].id, selos[1].id];

    // Detector off: nothing is queued.
    await post('/api/unlocks', { gameId: 'oot', seloId: a });
    expect((await app!.inject('/api/detector/learn')).json()).toEqual([]);
    const ua = (await app!.inject('/api/games/oot')).json().selos[0].unlock.id;
    await post(`/api/unlocks/${ua}/revert`, {});

    // Detector running: a manual unlock becomes a learning request (once).
    await post('/api/detector/status', { state: 'running', message: 'ok' });
    await post('/api/unlocks', { gameId: 'oot', seloId: a });
    const items = (await app!.inject('/api/detector/learn')).json();
    expect(items).toEqual([expect.objectContaining({ gameId: 'oot', seloId: a })]);
    expect((await app!.inject('/api/detector/learn')).json()).toEqual([]);

    // The detector wrote the rule and reports back: the hub sees a text rule.
    writeLearnedRule(a);
    expect(
      (await post(`/api/detector/learn/${items[0].id}`, { ok: true, text: 'Você obteve' })).statusCode,
    ).toBe(200);
    const game = (await app!.inject('/api/games/oot')).json();
    expect(game.selos.find((s: { id: string }) => s.id === a).detection).toBe('ocr');

    // Two accepted candidates promote it to automatic.
    const ua2 = game.selos.find((s: { id: string }) => s.id === a).unlock.id;
    for (let i = 0; i < 2; i++) {
      await post(`/api/unlocks/${ua2}/revert`, {}).catch(() => undefined);
      const latest = (await app!.inject('/api/games/oot'))
        .json()
        .selos.find((s: { id: string }) => s.id === a);
      if (latest.unlock) await post(`/api/unlocks/${latest.unlock.id}/revert`, {});
      const c = (await post('/api/candidates', { gameId: 'oot', seloId: a, confidence: 0.75, frame })).json();
      expect((await post(`/api/candidates/${c.id}/accept`, {})).statusCode).toBe(200);
    }
    let rule = JSON.parse(readFileSync(packFile(), 'utf8')).selos.find(
      (s: { id: string }) => s.id === a,
    ).rule;
    expect(rule).toMatchObject({ confirm: false, learned: { confirmations: 2 } });

    // Three rejections switch a learned rule back to manual.
    writeLearnedRule(b);
    await post('/api/detector/status', { state: 'running', message: 'ok' });
    for (let i = 0; i < 3; i++) {
      const c = (await post('/api/candidates', { gameId: 'oot', seloId: b, confidence: 0.75, frame })).json();
      await post(`/api/candidates/${c.id}/reject`, {});
    }
    rule = JSON.parse(readFileSync(packFile(), 'utf8')).selos.find((s: { id: string }) => s.id === b).rule;
    expect(rule).toEqual({ type: 'manual' });
  });

  it('the learning endpoints are local only', async () => {
    await make();
    const remote = { remoteAddress: '192.168.0.9', headers: { 'x-panel-token': app!.trofeus.panelToken } };
    expect((await app!.inject({ url: '/api/detector/learn', ...remote })).statusCode).toBe(403);
  });
});

describe('sharing rules', () => {
  const packFile = () => join(work, 'packs/zelda-ocarina-of-time/pack.json');
  const fingerprint = {
    box: [200, 800, 180, 90],
    hash: '0123456789abcdef0123456789abcdef',
    colors: Array(9).fill('#336699'),
  };
  const setRules = (rules: Record<number, object>) => {
    manualOnly(packFile());
    const data = JSON.parse(readFileSync(packFile(), 'utf8'));
    for (const [i, rule] of Object.entries(rules)) data.selos[Number(i)].rule = rule;
    writeFileSync(packFile(), JSON.stringify(data, null, 2));
    return data.selos.map((s: { id: string }) => s.id) as string[];
  };
  const shared = (rules: object[], gameId = 'oot') => ({
    schema: 'trofeus-switch/regras',
    version: 1,
    gameId,
    owner: 'alguem',
    exportedAt: '2026-11-18T12:00:00Z',
    rules,
  });

  it('exports only rules without game art', async () => {
    await make();
    const ids = setRules({
      0: {
        type: 'ocr',
        region: [400, 700, 900, 200],
        texts: ['Você obteve'],
        confidence: 0.75,
        confirm: false,
      },
      1: { type: 'template', ref: 'refs/a.png', region: [100, 700, 400, 300], fingerprint, confirm: false },
      2: { type: 'template', ref: 'refs/sem-impressao.png', region: [100, 700, 400, 300] },
      3: { type: 'ocr', region: [0, 0, 100, 100], pattern: 'obteve' },
    });
    const res = await app!.inject('/api/games/oot/rules/export?owner=eu');
    expect(res.statusCode).toBe(200);
    const file = res.json();
    expect(file).toMatchObject({ schema: 'trofeus-switch/regras', gameId: 'oot', owner: 'eu', skipped: 2 });
    expect(file.rules).toEqual([
      { seloId: ids[0], rule: { type: 'ocr', region: [400, 700, 900, 200], texts: ['Você obteve'], confidence: 0.75 } },
      { seloId: ids[1], rule: { type: 'template', region: [100, 700, 400, 300], fingerprint } },
    ]); // prettier-ignore
    expect(JSON.stringify(file)).not.toContain('refs/');
  }, 30_000);

  it('imports into manual selos only, asking for confirmation first', async () => {
    await make();
    const ids = setRules({ 1: { type: 'ocr', region: [0, 0, 10, 10], texts: ['minha'] } });
    const text = { type: 'ocr', region: [400, 700, 900, 200], texts: ['Você obteve'] };
    const image = { type: 'template', region: [100, 700, 400, 300], fingerprint };
    const res = await post(
      '/api/games/oot/rules/import',
      shared([
        { seloId: ids[0], rule: image },
        { seloId: ids[1], rule: text },
        { seloId: 'nao-existe', rule: text },
      ]),
    );
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      imported: [ids[0]],
      skipped: [
        { seloId: ids[1], reason: 'já tem uma regra sua' },
        { seloId: 'nao-existe', reason: 'selo não existe neste pack' },
      ],
      menuMarks: 0,
    });
    const selos = JSON.parse(readFileSync(packFile(), 'utf8')).selos;
    expect(selos[0].rule).toMatchObject({
      ...image,
      confirm: true,
      learned: { confirmations: 0, from: 'github:alguem' },
    });
    expect(selos[1].rule.texts).toEqual(['minha']); // never overwritten
    const game = (await app!.inject('/api/games/oot')).json();
    expect(game.selos[0].detection).toBe('template');
  });

  it('refuses other games, regexes from strangers and remote callers', async () => {
    await make();
    const ids = setRules({});
    const text = { type: 'ocr', region: [0, 0, 10, 10], texts: ['oi oi'] };
    expect(
      (await post('/api/games/oot/rules/import', shared([{ seloId: ids[0], rule: text }], 'mk'))).statusCode,
    ).toBe(422);
    const regex = { ...text, pattern: '(a+)+$' };
    expect(
      (await post('/api/games/oot/rules/import', shared([{ seloId: ids[0], rule: regex }]))).statusCode,
    ).toBe(422);
    const remote = { remoteAddress: '192.168.0.9', headers: { 'x-panel-token': app!.trofeus.panelToken } };
    expect((await app!.inject({ url: '/api/games/oot/rules/export', ...remote })).statusCode).toBe(403);
    expect(
      (
        await app!.inject({
          method: 'POST',
          url: '/api/games/oot/rules/import',
          payload: shared([]),
          ...remote,
        })
      ).statusCode,
    ).toBe(403);
  });
});

describe('identifying the game', () => {
  const packFile = () => join(work, 'packs/zelda-ocarina-of-time/pack.json');
  const fingerprint = {
    box: [700, 300, 520, 200],
    hash: 'fedcba9876543210fedcba9876543210',
    colors: Array(9).fill('#224466'),
  };
  const detected = (gameId: string, how = 'texto') =>
    post('/api/session/detected', { gameId, how, confidence: 0.93, detail: 'leu "Ocarina of Time"' });

  it('switches the active game when the detector recognises the menu', async () => {
    await make();
    const r = await detected('oot');
    expect(r.json()).toEqual({ switched: true });
    expect((await app!.inject('/api/session')).json()).toEqual({ gameId: 'oot' });
    expect((await detected('oot')).json()).toMatchObject({ switched: false, reason: 'já é o jogo ativo' });
    expect((await detected('botw', 'imagem')).json()).toEqual({ switched: true });
    expect((await app!.inject('/api/session')).json()).toEqual({ gameId: 'botw' });
    expect((await detected('nao-existe')).statusCode).toBe(404);
  });

  it('can be switched off in the detector settings', async () => {
    await make();
    await app!.inject({ method: 'PUT', url: '/api/detector/config', payload: { autoGame: false } });
    expect((await app!.inject('/api/detector/config')).json().autoGame).toBe(false);
    expect((await detected('oot')).json()).toMatchObject({ switched: false });
    expect((await app!.inject('/api/session')).json()).toEqual({ gameId: null });
  });

  it('edits the names and removes menu marks', async () => {
    await make();
    const v = (await app!.inject('/api/games/oot/identify')).json();
    expect(v).toMatchObject({ gameId: 'oot', customTexts: true, marks: [] });
    expect(v.texts).toContain('Ocarina of Time');
    const put = await app!.inject({
      method: 'PUT',
      url: '/api/games/oot/identify/texts',
      payload: { texts: ['  Ocarina of Time ', 'oi', 'Ocarina of Time', 'Zelda OoT'] },
    });
    expect(put.json().texts).toEqual(['Ocarina of Time', 'Zelda OoT']);
    const cleared = await app!.inject({
      method: 'PUT',
      url: '/api/games/oot/identify/texts',
      payload: { texts: [] },
    });
    expect(cleared.json()).toMatchObject({
      texts: ['The Legend of Zelda: Ocarina of Time'],
      customTexts: false,
    });

    const data = JSON.parse(readFileSync(packFile(), 'utf8'));
    data.identify = { marks: [{ region: [640, 240, 640, 320], fingerprint, from: 'github:alguem' }] };
    writeFileSync(packFile(), JSON.stringify(data, null, 2));
    expect((await app!.inject('/api/games/oot/identify')).json().marks).toEqual([
      { index: 0, at: null, from: 'github:alguem', local: false },
    ]);
    const del = await app!.inject({ method: 'DELETE', url: '/api/games/oot/identify/marks/0' });
    expect(del.json().marks).toEqual([]);
    expect(JSON.parse(readFileSync(packFile(), 'utf8')).identify).toBeUndefined();
    expect((await app!.inject({ method: 'DELETE', url: '/api/games/oot/identify/marks/0' })).statusCode).toBe(
      404,
    );
  });

  it('shares menu marks without the crop and imports them only when there are none', async () => {
    await make();
    const data = JSON.parse(readFileSync(packFile(), 'utf8'));
    data.identify.marks = [{ ref: 'refs/_menu-1.png', region: [640, 240, 640, 320], fingerprint }];
    writeFileSync(packFile(), JSON.stringify(data, null, 2));
    const exported = (await app!.inject('/api/games/oot/rules/export')).json();
    delete exported.skipped;
    const file = exported;
    expect(file.identify.marks).toEqual([{ region: [640, 240, 640, 320], fingerprint }]);
    expect(JSON.stringify(file)).not.toContain('refs/');

    // already has its own mark: theirs is not added
    const again = await post('/api/games/oot/rules/import', { ...file, owner: 'alguem' });
    expect(again.json().menuMarks).toBe(0);
    data.identify = { texts: ['Ocarina of Time'] };
    writeFileSync(packFile(), JSON.stringify(data, null, 2));
    const r = await post('/api/games/oot/rules/import', { ...file, owner: 'alguem' });
    expect(r.json().menuMarks).toBe(1);
    const marks = JSON.parse(readFileSync(packFile(), 'utf8')).identify.marks;
    expect(marks[0]).toMatchObject({ fingerprint, from: 'github:alguem' });
    expect((await app!.inject('/api/games/oot/identify')).json().marks[0].local).toBe(false);
  });

  it.skipIf(!hasPython)(
    'teaches the menu from a captured frame',
    async () => {
      await make();
      const up = (await post('/api/calibrate/upload', { image: testPng() })).json();
      const r = await post('/api/calibrate/save-menu', {
        gameId: 'oot',
        frame: up.frame,
        box: [190, 790, 200, 110],
      });
      expect(r.statusCode).toBe(200);
      expect(r.json().marks).toEqual([expect.objectContaining({ index: 0, local: true })]);
      expect(existsSync(join(work, 'packs/zelda-ocarina-of-time/refs/_menu-1.png'))).toBe(true);
    },
    30_000,
  );
});
