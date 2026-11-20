import { useEffect, useState } from 'react';

/**
 * Capture card read by the hub (docs/DETECCAO.md, "Captura no hub"). Opens the card with getUserMedia and
 * posts JPEG frames to the local server, where the detector takes them. One pump for the whole app, so it
 * keeps running while you move between pages. With MediaStreamTrackProcessor (Chrome, Edge, the Tauri
 * WebView) frames keep flowing even when the window is in the background; elsewhere a timer is used.
 *
 * A card that opens but sends only black is common (OBS still holding it, no HDMI signal, a video mode the
 * card cannot deliver to a second program): the pump measures the picture, tries the other video modes by
 * itself and, if it stays black, says what to check instead of showing a black box as if all were fine.
 */

export type PumpState =
  | { state: 'off' }
  | { state: 'starting'; label: string; mode?: string }
  | {
      state: 'on';
      label: string;
      width: number;
      height: number;
      fps: number;
      background: boolean;
      mode: string;
    }
  | { state: 'black'; label: string; width: number; height: number; message: string }
  | { state: 'busy'; label: string; message: string }
  | { state: 'error'; label: string; message: string };

/** Virtual cameras show whatever another program sends: the detector refuses them. */
export const VIRTUAL_CAMERA = /virtual|obs|droidcam|snap camera|xsplit|manycam|\bndi\b|vcam|splitcam/i;
const MAX_WIDTH = 1920; // the detector and the calibrator work at 1920×1080 or less
const QUALITY = 0.82;
/** A picture this dark and this flat is "no image" (no signal, or the card hands out black). */
const DARK_MEAN = 14;
const DARK_SPREAD = 6;
/** Black for this long → try the next video mode. */
const DARK_SWITCH_MS = 3500;

/** Video modes tried in order when the card opens but the picture stays black. */
export const MODES: { name: string; video: MediaTrackConstraints }[] = [
  { name: '1080p 30', video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } },
  { name: 'padrão da placa', video: {} },
  { name: '720p 30', video: { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } } },
  { name: '1080p 60', video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } } },
];

export const BLACK_HELP =
  'A placa abriu, mas a imagem está preta em todos os formatos. Confira: (1) o OBS não pode estar com a fonte da placa (tire a fonte da cena ou feche o OBS e clique em “Trocar / religar”); (2) o Switch está ligado, fora do repouso e na base, com o HDMI na entrada da placa; (3) se a placa tem software próprio (Elgato 4K Capture, etc.), feche-o.';

type Processor = new (init: { track: MediaStreamTrack }) => { readable: ReadableStream<VideoFrame> };

let status: PumpState = { state: 'off' };
const listeners = new Set<(s: PumpState) => void>();
let stream: MediaStream | null = null;
let run = 0; // bumps on every start/stop so an old loop stops by itself
let current: { deviceId: string; fps: number } | null = null;

function set(s: PumpState) {
  status = s;
  for (const l of listeners) l(s);
}

export function pumpStatus(): PumpState {
  return status;
}

export function usePump(): PumpState {
  const [s, setS] = useState(status);
  useEffect(() => {
    listeners.add(setS);
    setS(status);
    return () => void listeners.delete(setS);
  }, []);
  return s;
}

/** The open stream, for a live preview in the Detector screen (same stream, no second open). */
export function pumpStream(): MediaStream | null {
  return stream;
}

export async function listVideoDevices(): Promise<{ id: string; label: string; virtual: boolean }[]> {
  // names and ids only show after the camera permission was granted once
  if (!stream) {
    const probe = await navigator.mediaDevices.getUserMedia({ video: true }).catch(() => null);
    probe?.getTracks().forEach((t) => t.stop());
  }
  const all = await navigator.mediaDevices.enumerateDevices();
  return all
    .filter((d) => d.kind === 'videoinput' && d.deviceId)
    .map((d, i) => ({
      id: d.deviceId,
      label: d.label || `Dispositivo ${i + 1}`,
      virtual: VIRTUAL_CAMERA.test(d.label),
    }));
}

function closeStream() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
}

export function stopPump() {
  run++;
  current = null;
  closeStream();
  set({ state: 'off' });
}

async function post(blob: Blob, label: string): Promise<void> {
  await fetch('/api/frames', {
    method: 'POST',
    headers: { 'content-type': 'image/jpeg', 'x-device-label': encodeURIComponent(label) },
    body: blob,
  });
}

function describe(e: unknown, label: string): PumpState {
  const err = e as DOMException;
  if (err?.name === 'NotReadableError' || err?.name === 'TrackStartError' || err?.name === 'AbortError')
    return {
      state: 'busy',
      label,
      message:
        'A placa está em uso por outro programa (quase sempre o OBS). Tire a fonte da placa do OBS (ou feche o OBS) e clique em “Ligar a placa”.',
    };
  if (err?.name === 'NotAllowedError')
    return {
      state: 'error',
      label,
      message:
        'O navegador bloqueou a câmera. Clique no cadeado da barra de endereço, permita a câmera e ligue de novo.',
    };
  if (err?.name === 'NotFoundError' || err?.name === 'OverconstrainedError')
    return {
      state: 'error',
      label,
      message: 'A placa escolhida não foi encontrada. Ela está ligada no USB?',
    };
  return { state: 'error', label, message: (err as Error)?.message || 'Não deu para abrir a placa.' };
}

/** Mean brightness and spread of a small copy of the picture. */
const probe = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(32, 18) : null;
export function measure(source: CanvasImageSource): { mean: number; spread: number } {
  const ctx = probe?.getContext('2d', {
    willReadFrequently: true,
  }) as OffscreenCanvasRenderingContext2D | null;
  if (!ctx) return { mean: 255, spread: 255 };
  ctx.drawImage(source, 0, 0, 32, 18);
  const px = ctx.getImageData(0, 0, 32, 18).data;
  let sum = 0;
  let sq = 0;
  const n = px.length / 4;
  for (let i = 0; i < px.length; i += 4) {
    const y = 0.299 * px[i]! + 0.587 * px[i + 1]! + 0.114 * px[i + 2]!;
    sum += y;
    sq += y * y;
  }
  const mean = sum / n;
  return { mean, spread: Math.sqrt(Math.max(0, sq / n - mean * mean)) };
}

/** Opens the card and starts sending `fps` frames per second. Calling it again with the same device is a no-op. */
export async function startPump(deviceId: string, label: string, fps: number) {
  if (!navigator.mediaDevices?.getUserMedia) {
    set({
      state: 'error',
      label,
      message: 'Este navegador não dá acesso à placa. Use o Chrome, o Edge ou o app do hub.',
    });
    return;
  }
  if (current && current.deviceId === deviceId && current.fps === fps && status.state !== 'off') {
    if (status.state === 'on' || status.state === 'starting') return;
  }
  stopPump();
  const me = run;
  current = { deviceId, fps };
  await openMode(me, deviceId, label, fps, 0);
}

async function openMode(
  me: number,
  deviceId: string,
  label: string,
  fps: number,
  index: number,
): Promise<void> {
  const mode = MODES[index]!;
  set({ state: 'starting', label, mode: mode.name });
  closeStream();
  let s: MediaStream;
  try {
    s = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { deviceId: { exact: deviceId }, ...mode.video },
    });
  } catch (e) {
    if (me !== run) return;
    // a mode the card does not offer: try the next one before giving up
    if ((e as DOMException)?.name === 'OverconstrainedError' && index + 1 < MODES.length)
      return openMode(me, deviceId, label, fps, index + 1);
    current = null;
    set(describe(e, label));
    return;
  }
  if (me !== run) {
    s.getTracks().forEach((t) => t.stop());
    return;
  }
  stream = s;
  const track = s.getVideoTracks()[0]!;
  const realLabel = track.label || label;
  const every = 1000 / Math.max(1, Math.min(10, fps));
  const live = () => me === run && stream === s;
  let sent = 0;
  let since = performance.now();
  let busy = false;
  let darkSince: number | null = null;
  let black = false;
  const size = () => {
    const st = track.getSettings();
    return { width: st.width ?? 0, height: st.height ?? 0 };
  };

  const show = (rate: number) => {
    if (black) set({ state: 'black', label: realLabel, ...size(), message: BLACK_HELP });
    else
      set({
        state: 'on',
        label: realLabel,
        ...size(),
        fps: rate,
        background: document.hidden,
        mode: mode.name,
      });
  };
  const report = () => {
    const now = performance.now();
    if (now - since < 2000) return;
    const rate = Math.round((sent * 10000) / (now - since)) / 10;
    sent = 0;
    since = now;
    show(rate);
  };
  show(0);
  track.addEventListener('ended', () => {
    if (live())
      set({
        state: 'error',
        label: realLabel,
        message: 'A placa desconectou. Confira o cabo USB e ligue de novo.',
      });
  });

  /** Returns true when this mode gave up (black too long) and the next one was started. */
  const watch = (source: CanvasImageSource): boolean => {
    const { mean, spread } = measure(source);
    const dark = mean < DARK_MEAN && spread < DARK_SPREAD;
    const now = performance.now();
    if (!dark) {
      darkSince = null;
      if (black) {
        black = false; // the signal came back
        show(0);
      }
      return false;
    }
    darkSince ??= now;
    if (now - darkSince < DARK_SWITCH_MS) return false;
    if (index + 1 < MODES.length) {
      void openMode(me, deviceId, label, fps, index + 1);
      return true;
    }
    if (!black) {
      black = true; // last mode: keep sending (the Switch may wake up) but say what is wrong
      show(0);
    }
    return false;
  };

  const encode = async (source: CanvasImageSource, w: number, h: number) => {
    const scale = Math.min(1, MAX_WIDTH / Math.max(1, w));
    const cw = Math.round(w * scale);
    const ch = Math.round(h * scale);
    const canvas = new OffscreenCanvas(cw, ch);
    canvas.getContext('2d')!.drawImage(source, 0, 0, cw, ch);
    return canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
  };

  const Proc = (globalThis as unknown as { MediaStreamTrackProcessor?: Processor }).MediaStreamTrackProcessor;
  if (Proc) {
    // promise-driven: not throttled like timers when the window is hidden
    const reader = new Proc({ track }).readable.getReader();
    let last = 0;
    void (async () => {
      while (live()) {
        const { value: frame, done } = await reader.read().catch(() => ({ value: undefined, done: true }));
        if (done || !frame) break;
        const now = performance.now();
        if (busy || now - last < every) {
          frame.close();
          continue;
        }
        last = now;
        busy = true;
        try {
          if (watch(frame)) {
            frame.close();
            break;
          }
          const blob = await encode(frame, frame.displayWidth, frame.displayHeight);
          frame.close();
          await post(blob, realLabel);
          sent++;
        } catch {
          frame.close();
        } finally {
          busy = false;
          if (live()) report();
        }
      }
      reader.cancel().catch(() => undefined);
    })();
  } else {
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.srcObject = s;
    await video.play().catch(() => undefined);
    const tick = async () => {
      if (!live()) return;
      if (!busy && video.videoWidth) {
        busy = true;
        try {
          if (watch(video)) return;
          await post(await encode(video, video.videoWidth, video.videoHeight), realLabel);
          sent++;
        } catch {
          // server restarting: keep trying
        } finally {
          busy = false;
          if (live()) report();
        }
      }
      setTimeout(tick, every);
    };
    void tick();
  }
}

/** Follows the detector settings: hub source with a chosen device → pump on; otherwise off. */
export function applyCaptureConfig(c: {
  frameSource: string;
  captureDeviceId: string;
  captureDeviceLabel: string;
  fps: number;
}) {
  if (c.frameSource === 'browser' && c.captureDeviceId) {
    // send a little faster than the detector reads, so it always finds a fresh frame
    void startPump(c.captureDeviceId, c.captureDeviceLabel, c.fps + 1);
  } else stopPump();
}
