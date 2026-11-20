/**
 * "Clipe do selo" (docs/DETECCAO.md): every unlock (automatic or manual) asks OBS to save the Replay
 * Buffer. The detector owns the obs-websocket connection, so it takes the requests from this queue,
 * waits a few seconds (the pop-up is in the program output, so it ends up in the clip) and reports the
 * file OBS wrote.
 */
export interface ReplayRequest {
  unlockId: number;
  gameId: string;
  seloId: string;
  /** ISO time of the unlock; the detector saves a few seconds after it. */
  at: string;
}

/** A request nobody took in this long is dropped (detector off, OBS closed). */
const EXPIRE_MS = 60_000;

export function createReplay(o: { enabled: () => boolean; now?: () => Date }) {
  const now = o.now ?? (() => new Date());
  let queue: ReplayRequest[] = [];
  return {
    onUnlock(r: ReplayRequest) {
      if (o.enabled()) queue.push(r);
    },
    /** GET /api/detector/replay: hands the pending requests over once. */
    take(): ReplayRequest[] {
      const t = now().getTime();
      const fresh = queue.filter((r) => t - new Date(r.at).getTime() <= EXPIRE_MS);
      queue = [];
      return fresh;
    },
    /** A request whose unlock was undone before the detector took it. */
    drop(unlockId: number) {
      queue = queue.filter((r) => r.unlockId !== unlockId);
    },
  };
}
