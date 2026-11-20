import { useEffect, useState } from 'react';

/**
 * Capture card read by the hub (docs/DETECCAO.md, "Captura no hub"). Opens the card with getUserMedia and
 * posts JPEG frames to the local server, where the detector takes them. One pump for the whole app, so it
 * keeps running while you move between pages. With MediaStreamTrackProcessor (Chrome, Edge, the Tauri
 * WebView) frames keep flowing even when the window is in the background; elsewhere a timer is used.
 */

export type PumpState =
  | { state: 'off' }
  | { state: 'starting'; label: string }
  | { state: 'on'; label: string; width: number; height: number; fps: number; background: boolean }
  | { state: 'busy'; label: string; message: string }
  | { state: 'error'; label: string; message: string };

/** Virtual cameras show whatever another program sends: the detector refuses them. */
export const VIRTUAL_CAMERA = /virtual|obs|droidcam|snap camera|xsplit|manycam|\bndi\b|vcam|splitcam/i;
const MAX_WIDTH = 1920; // the detector and the calibrator work at 1920×1080 or less
const QUALITY = 0.82;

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

export function stopPump() {
  run++;
  current = null;
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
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
  if (current && current.deviceId === deviceId && current.fps === fps && status.state === 'on') return;
  stopPump();
  const me = run;
  current = { deviceId, fps };
  set({ state: 'starting', label });
  try {
    const s = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        deviceId: { exact: deviceId },
        width: { ideal: 1920 },
        height: { ideal: 1080 },
        frameRate: { ideal: 30 },
      },
    });
    if (me !== run) return s.getTracks().forEach((t) => t.stop());
    stream = s;
    const track = s.getVideoTracks()[0]!;
    const st = track.getSettings();
    const realLabel = track.label || label;
    const every = 1000 / Math.max(1, Math.min(10, fps));
    let sent = 0;
    let since = performance.now();
    let busy = false;
    const report = () => {
      const now = performance.now();
      if (now - since < 2000) return;
      const rate = Math.round((sent * 10000) / (now - since)) / 10;
      sent = 0;
      since = now;
      set({
        state: 'on',
        label: realLabel,
        width: st.width ?? 0,
        height: st.height ?? 0,
        fps: rate,
        background: document.hidden,
      });
    };
    set({
      state: 'on',
      label: realLabel,
      width: st.width ?? 0,
      height: st.height ?? 0,
      fps: 0,
      background: document.hidden,
    });
    track.addEventListener('ended', () => {
      if (me === run)
        set({
          state: 'error',
          label: realLabel,
          message: 'A placa desconectou. Confira o cabo USB e ligue de novo.',
        });
    });

    const encode = async (source: CanvasImageSource, w: number, h: number) => {
      const scale = Math.min(1, MAX_WIDTH / Math.max(1, w));
      const cw = Math.round(w * scale);
      const ch = Math.round(h * scale);
      const canvas = new OffscreenCanvas(cw, ch);
      canvas.getContext('2d')!.drawImage(source, 0, 0, cw, ch);
      return canvas.convertToBlob({ type: 'image/jpeg', quality: QUALITY });
    };

    const Proc = (globalThis as unknown as { MediaStreamTrackProcessor?: Processor })
      .MediaStreamTrackProcessor;
    if (Proc) {
      // promise-driven: not throttled like timers when the window is hidden
      const reader = new Proc({ track }).readable.getReader();
      let last = 0;
      (async () => {
        while (me === run) {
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
            const blob = await encode(frame, frame.displayWidth, frame.displayHeight);
            frame.close();
            await post(blob, realLabel);
            sent++;
          } catch {
            frame.close();
          } finally {
            busy = false;
            report();
          }
        }
        reader.releaseLock();
      })();
    } else {
      const video = document.createElement('video');
      video.muted = true;
      video.playsInline = true;
      video.srcObject = s;
      await video.play().catch(() => undefined);
      const tick = async () => {
        if (me !== run) return;
        if (!busy && video.videoWidth) {
          busy = true;
          try {
            await post(await encode(video, video.videoWidth, video.videoHeight), realLabel);
            sent++;
          } catch {
            // server restarting: keep trying
          } finally {
            busy = false;
            report();
          }
        }
        setTimeout(tick, every);
      };
      tick();
    }
  } catch (e) {
    if (me === run) {
      current = null;
      set(describe(e, label));
    }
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
