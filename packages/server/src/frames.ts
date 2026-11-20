/**
 * Frames of the capture card read by the hub in the browser (docs/DETECCAO.md, "Captura no hub").
 * The hub opens the card with getUserMedia and posts JPEGs here; the detector takes the latest one.
 * Only the newest frame is kept, in memory: nothing is written to disk and nothing leaves the PC.
 */
export interface Frame {
  jpeg: Buffer;
  /** Name of the video device as the browser reports it (used by the source guard). */
  label: string;
  at: number;
}

/** A frame older than this means the hub stopped sending (tab closed, card unplugged). */
export const FRAME_STALE_MS = 3000;

export function createFrames(o: { now?: () => Date } = {}) {
  const now = () => (o.now ?? (() => new Date()))().getTime();
  let last: Frame | null = null;
  let count = 0;
  let since = now();
  return {
    push(jpeg: Buffer, label: string) {
      last = { jpeg, label, at: now() };
      count++;
    },
    latest(): (Frame & { age: number }) | null {
      if (!last) return null;
      const age = now() - last.at;
      return age > FRAME_STALE_MS ? null : { ...last, age };
    },
    /** For the hub: is the card arriving, from which device, at what rate. */
    status() {
      const t = now();
      const fps = t > since ? Math.round((count * 1000 * 10) / (t - since)) / 10 : 0;
      count = 0;
      since = t;
      const l = this.latest();
      return { receiving: !!l, label: l?.label ?? last?.label ?? null, ageMs: l?.age ?? null, fps };
    },
  };
}

export type Frames = ReturnType<typeof createFrames>;
