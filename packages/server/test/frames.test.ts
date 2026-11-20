import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app';

const packsDir = resolve(__dirname, '../../../packs');
/** Smallest thing that starts like a JPEG (the server only checks the SOI marker). */
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9]);

let dataDir: string;
let clock: Date;
let app: Awaited<ReturnType<typeof buildApp>>;

beforeEach(async () => {
  dataDir = mkdtempSync(join(tmpdir(), 'trofeus-frames-'));
  clock = new Date('2026-11-20T20:00:00Z');
  app = await buildApp({ packsDir, dataDir, dbPath: ':memory:', now: () => clock, draftProvider: null });
});
afterEach(async () => {
  await app.close();
  rmSync(dataDir, { recursive: true, force: true });
});

const push = (body: Buffer, label = 'USB3.0 HD Video Capture', remoteAddress?: string) =>
  app.inject({
    method: 'POST',
    url: '/api/frames',
    payload: body,
    headers: { 'content-type': 'image/jpeg', 'x-device-label': encodeURIComponent(label) },
    ...(remoteAddress ? { remoteAddress } : {}),
  });

describe('capture card read by the hub', () => {
  it('reading from the hub is the default, OBS is the old mode', async () => {
    const c = (await app.inject('/api/detector/config')).json();
    expect(c).toMatchObject({ frameSource: 'browser', captureDeviceId: '', captureDeviceLabel: '' });
    const saved = (
      await app.inject({
        method: 'PUT',
        url: '/api/detector/config',
        payload: { captureDeviceId: 'abc123', captureDeviceLabel: 'Placa Elgato' },
      })
    ).json();
    expect(saved).toMatchObject({
      frameSource: 'browser',
      captureDeviceId: 'abc123',
      captureDeviceLabel: 'Placa Elgato',
    });
    const obs = (
      await app.inject({ method: 'PUT', url: '/api/detector/config', payload: { frameSource: 'obs' } })
    ).json();
    expect(obs.frameSource).toBe('obs');
  });

  it('keeps only the newest frame and hands it to the detector with the device name', async () => {
    expect((await app.inject('/api/frames/latest')).statusCode).toBe(204);
    expect((await push(JPEG, 'Placa Ação ✓')).statusCode).toBe(204);
    const r = await app.inject('/api/frames/latest');
    expect(r.statusCode).toBe(200);
    expect(r.headers['content-type']).toBe('image/jpeg');
    expect(decodeURIComponent(String(r.headers['x-device-label']))).toBe('Placa Ação ✓');
    expect(r.rawPayload.equals(JPEG)).toBe(true);
    expect((await app.inject('/api/frames/status')).json()).toMatchObject({
      receiving: true,
      label: 'Placa Ação ✓',
    });
  });

  it('a frame older than 3 s counts as no frame (hub closed)', async () => {
    await push(JPEG);
    clock = new Date(clock.getTime() + 3500);
    expect((await app.inject('/api/frames/latest')).statusCode).toBe(204);
    expect((await app.inject('/api/frames/status')).json()).toMatchObject({ receiving: false });
  });

  it('refuses anything that is not a JPEG', async () => {
    expect((await push(Buffer.from('not a picture'))).statusCode).toBe(400);
  });

  it('only this PC can send or read frames', async () => {
    expect((await push(JPEG, 'x', '192.168.0.20')).statusCode).toBe(401);
    expect((await app.inject({ url: '/api/frames/latest', remoteAddress: '192.168.0.20' })).statusCode).toBe(
      401,
    );
  });

  it('the detector can report that the hub is not sending the card', async () => {
    const r = await app.inject({
      method: 'POST',
      url: '/api/detector/status',
      payload: { state: 'no_frames', message: 'O hub não está mandando a imagem da placa' },
    });
    expect(r.json()).toMatchObject({ state: 'no_frames' });
  });
});
