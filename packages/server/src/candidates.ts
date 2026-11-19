import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  CandidateStatus,
  CandidateView,
  Glyph,
  Pack,
  Rarity,
  ServerEvent,
  Theme,
} from '@trofeus/shared';
import type { DB } from './db';
import { HttpError, type Service } from './service';

interface CandidateRow {
  id: number;
  game_id: string;
  selo_id: string;
  seen_at: string;
  confidence: number;
  frame_path: string;
  status: CandidateStatus;
}

export interface CandidateOptions {
  db: DB;
  packs: Map<string, Pack>;
  dataDir: string;
  service: Service;
  emit: (event: ServerEvent) => void;
  now?: () => Date;
}

/** Low-confidence (or confirm: true) detections waiting for a yes/no on the phone panel. */
export function createCandidates({
  db,
  packs,
  dataDir,
  service,
  emit,
  now = () => new Date(),
}: CandidateOptions) {
  function view(r: CandidateRow): CandidateView {
    const p = packs.get(r.game_id);
    const s = p?.selos.find((x) => x.id === r.selo_id);
    return {
      id: r.id,
      gameId: r.game_id,
      seloId: r.selo_id,
      seloName: s?.name ?? r.selo_id,
      rarity: (s?.rarity ?? 'comum') as Rarity,
      glyph: (s?.glyph ?? 'estrela') as Glyph,
      theme: (p?.theme ?? 'campo') as Theme,
      confidence: r.confidence,
      seenAt: r.seen_at,
      framePath: r.frame_path,
      status: r.status,
    };
  }

  function get(id: number): CandidateRow {
    const r = db.prepare('SELECT * FROM candidate WHERE id = ?').get(id) as CandidateRow | undefined;
    if (!r) throw new HttpError(404, 'candidato não encontrado');
    return r;
  }

  function resolve(id: number, status: CandidateStatus) {
    db.prepare('UPDATE candidate SET status = ? WHERE id = ?').run(status, id);
    emit({ type: 'candidate.resolved', data: { id, status } });
  }

  return {
    list(status?: CandidateStatus): CandidateView[] {
      const rows = (
        status
          ? db.prepare('SELECT * FROM candidate WHERE status = ? ORDER BY seen_at DESC, id DESC').all(status)
          : db.prepare('SELECT * FROM candidate ORDER BY seen_at DESC, id DESC LIMIT 100').all()
      ) as CandidateRow[];
      return rows.map(view);
    },

    /**
     * Stores a detector candidate. A selo that is already unlocked is refused (409); a selo that already
     * has a pending candidate returns that one instead of piling up duplicates.
     */
    create(input: { gameId: string; seloId: string; confidence: number; frame: string }) {
      const p = packs.get(input.gameId);
      if (!p) throw new HttpError(404, `jogo não encontrado: ${input.gameId}`);
      if (!p.selos.some((s) => s.id === input.seloId))
        throw new HttpError(404, `selo não encontrado: ${input.seloId}`);
      const unlocked = db
        .prepare('SELECT 1 FROM unlock WHERE game_id = ? AND selo_id = ? AND reverted_at IS NULL')
        .get(input.gameId, input.seloId);
      if (unlocked) throw new HttpError(409, 'selo já desbloqueado');
      const pending = db
        .prepare("SELECT * FROM candidate WHERE game_id = ? AND selo_id = ? AND status = 'pending'")
        .get(input.gameId, input.seloId) as CandidateRow | undefined;
      if (pending) return { created: false, candidate: view(pending) };

      const buf = Buffer.from(input.frame.replace(/^data:image\/\w+;base64,/, ''), 'base64');
      if (buf.length === 0) throw new HttpError(400, 'frame vazio');
      const dir = join(dataDir, 'candidates');
      mkdirSync(dir, { recursive: true });
      const name = `${input.gameId}-${input.seloId}-${now().getTime()}.jpg`;
      writeFileSync(join(dir, name), buf);

      const r = db
        .prepare(
          "INSERT INTO candidate (game_id, selo_id, seen_at, confidence, frame_path, status) VALUES (?, ?, ?, ?, ?, 'pending')",
        )
        .run(input.gameId, input.seloId, now().toISOString(), input.confidence, `candidates/${name}`);
      const c = view(get(Number(r.lastInsertRowid)));
      emit({ type: 'candidate.created', data: c });
      return { created: true, candidate: c };
    },

    /** Turns a candidate into an unlock with source "confirmed"; its frame becomes the proof. */
    accept(id: number) {
      const c = get(id);
      if (c.status !== 'pending') throw new HttpError(409, 'candidato já resolvido');
      // Unlock first: it expires every other pending candidate for this selo, including this one…
      const r = service.unlock({
        gameId: c.game_id,
        seloId: c.selo_id,
        source: 'confirmed',
        confidence: c.confidence,
        proofPath: c.frame_path,
      });
      // …so mark this one accepted afterwards.
      resolve(id, 'accepted');
      return r;
    },

    reject(id: number) {
      const c = get(id);
      if (c.status !== 'pending') throw new HttpError(409, 'candidato já resolvido');
      resolve(id, 'rejected');
      return { ok: true };
    },
  };
}

export type Candidates = ReturnType<typeof createCandidates>;
