import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  POINTS,
  REVERT_WINDOW_MS,
  levelFor,
  type DetectionType,
  type ProfileExport,
  PROFILE_SCHEMA_ID,
  profileExportSchema,
  type GameDetail,
  type GameSummary,
  type Glyph,
  type Pack,
  type Profile,
  type Progress,
  type Rarity,
  type SeloView,
  type ServerEvent,
  type Theme,
  type UnlockSource,
} from '@trofeus/shared';
import { getSetting, setSetting, type DB } from './db';

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

interface SeloRow {
  id: string;
  name: string;
  description: string;
  rarity: Rarity;
  category: SeloView['category'];
  glyph: Glyph;
  hidden: number;
}
interface UnlockRow {
  id: number;
  game_id: string;
  selo_id: string;
  unlocked_at: string;
  source: UnlockSource;
  proof_path: string | null;
  reverted_at: string | null;
}

export interface ServiceOptions {
  db: DB;
  packs: Map<string, Pack>;
  dataDir: string;
  emit: (event: ServerEvent) => void;
  now?: () => Date;
  /** URL of the user's local art for a game's crown ("coroa") or a selo, if any. */
  art?: (gameId: string, name: string) => string | null;
}

export function createService({
  db,
  packs,
  dataDir,
  emit,
  now = () => new Date(),
  art = () => null,
}: ServiceOptions) {
  const iso = () => now().toISOString();

  function pack(gameId: string): Pack {
    const p = packs.get(gameId);
    if (!p) throw new HttpError(404, `jogo não encontrado: ${gameId}`);
    return p;
  }

  function progress(gameId: string): Progress {
    const row = db
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN u.id IS NOT NULL THEN 1 ELSE 0 END) AS got
         FROM selo s
         LEFT JOIN unlock u ON u.game_id = s.game_id AND u.selo_id = s.id AND u.reverted_at IS NULL
         WHERE s.game_id = ? AND s.active = 1`,
      )
      .get(gameId) as { total: number; got: number | null };
    return { got: row.got ?? 0, total: row.total };
  }

  function crownAt(gameId: string): string | null {
    const r = db.prepare('SELECT crown_at FROM game WHERE id = ?').get(gameId) as
      { crown_at: string | null } | undefined;
    return r?.crown_at ?? null;
  }

  function summary(p: Pack): GameSummary {
    const pr = progress(p.id);
    return {
      id: p.id,
      title: p.title,
      platform: p.platform,
      theme: p.theme,
      crown: p.crown,
      got: pr.got,
      total: pr.total,
      crownAt: crownAt(p.id),
      resolution: [p.resolution[0], p.resolution[1]],
      crownArt: art(p.id, 'coroa'),
      automatic: p.selos.filter((s) => (s.rule as { type: string }).type !== 'manual').length,
    };
  }

  function isRevertible(u: { unlocked_at: string }): boolean {
    return now().getTime() - new Date(u.unlocked_at).getTime() <= REVERT_WINDOW_MS;
  }

  /** Sets or clears crown_at after progress changes. Returns true when the album was just completed. */
  function updateCrown(gameId: string): boolean {
    const pr = progress(gameId);
    const current = crownAt(gameId);
    const complete = pr.total > 0 && pr.got === pr.total;
    if (complete && !current) {
      db.prepare('UPDATE game SET crown_at = ? WHERE id = ?').run(iso(), gameId);
      return true;
    }
    if (!complete && current) db.prepare('UPDATE game SET crown_at = NULL WHERE id = ?').run(gameId);
    return false;
  }

  function saveProof(gameId: string, seloId: string, proof: string): string {
    const b64 = proof.replace(/^data:image\/\w+;base64,/, '');
    const buf = Buffer.from(b64, 'base64');
    if (buf.length === 0) throw new HttpError(400, 'prova vazia');
    const dir = join(dataDir, 'proofs');
    mkdirSync(dir, { recursive: true });
    const name = `${gameId}-${seloId}-${now().getTime()}.jpg`;
    writeFileSync(join(dir, name), buf);
    return `proofs/${name}`;
  }

  return {
    listGames(): GameSummary[] {
      return [...packs.values()].map(summary);
    },

    getGame(gameId: string): GameDetail {
      const p = pack(gameId);
      const selos = db
        .prepare(
          'SELECT id, name, description, rarity, category, glyph, hidden FROM selo WHERE game_id = ? AND active = 1',
        )
        .all(gameId) as SeloRow[];
      const unlocks = new Map(
        (
          db
            .prepare('SELECT * FROM unlock WHERE game_id = ? AND reverted_at IS NULL')
            .all(gameId) as UnlockRow[]
        ).map((u) => [u.selo_id, u]),
      );
      const order = new Map(p.selos.map((s, i) => [s.id, i]));
      const detection = new Map(p.selos.map((s) => [s.id, (s.rule as { type: DetectionType }).type]));
      selos.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
      return {
        ...summary(p),
        selos: selos.map((s) => {
          const u = unlocks.get(s.id);
          return {
            id: s.id,
            name: s.name,
            description: s.description,
            rarity: s.rarity,
            category: s.category,
            glyph: s.glyph,
            hidden: !!s.hidden,
            detection: detection.get(s.id) ?? 'manual',
            art: art(gameId, s.id),
            unlock: u
              ? {
                  id: u.id,
                  unlockedAt: u.unlocked_at,
                  source: u.source,
                  proofPath: u.proof_path,
                  revertible: isRevertible(u),
                }
              : null,
          };
        }),
      };
    },

    getSession(): { gameId: string | null } {
      const g = getSetting(db, 'activeGame');
      return { gameId: g && packs.has(g) ? g : null };
    },

    setSession(gameId: string | null): { gameId: string | null } {
      if (gameId !== null) pack(gameId);
      const prev = getSetting(db, 'activeGame');
      if (prev === gameId) return { gameId };
      const t = iso();
      db.transaction(() => {
        db.prepare('UPDATE session SET ended_at = ? WHERE ended_at IS NULL').run(t);
        if (gameId) {
          db.prepare('INSERT INTO session (game_id, started_at) VALUES (?, ?)').run(gameId, t);
          db.prepare('UPDATE game SET first_played_at = COALESCE(first_played_at, ?) WHERE id = ?').run(
            t,
            gameId,
          );
        }
        setSetting(db, 'activeGame', gameId);
      })();
      emit({ type: 'game.changed', data: { gameId } });
      return { gameId };
    },

    unlock(input: {
      gameId: string;
      seloId: string;
      source: UnlockSource;
      confidence?: number;
      proof?: string;
      /** A frame already stored under dataDir (used when accepting a candidate). */
      proofPath?: string;
    }) {
      const p = pack(input.gameId);
      const selo = p.selos.find((s) => s.id === input.seloId);
      if (!selo) throw new HttpError(404, `selo não encontrado: ${input.seloId}`);
      const existing = db
        .prepare('SELECT id FROM unlock WHERE game_id = ? AND selo_id = ? AND reverted_at IS NULL')
        .get(input.gameId, input.seloId);
      if (existing) throw new HttpError(409, 'selo já desbloqueado');

      const proofPath =
        input.proofPath ?? (input.proof ? saveProof(input.gameId, input.seloId, input.proof) : null);
      let unlockId = 0;
      let crowned = false;
      db.transaction(() => {
        const r = db
          .prepare(
            'INSERT INTO unlock (game_id, selo_id, unlocked_at, source, confidence, proof_path) VALUES (?, ?, ?, ?, ?, ?)',
          )
          .run(input.gameId, input.seloId, iso(), input.source, input.confidence ?? null, proofPath);
        unlockId = Number(r.lastInsertRowid);
        crowned = updateCrown(input.gameId);
      })();

      const pr = progress(input.gameId);
      emit({
        type: 'selo.unlocked',
        data: {
          gameId: p.id,
          unlockId,
          selo: {
            id: selo.id,
            name: selo.name,
            description: selo.description,
            rarity: selo.rarity,
            glyph: selo.glyph,
            art: art(p.id, selo.id),
          },
          theme: p.theme,
          points: POINTS[selo.rarity],
          progress: pr,
          source: input.source,
        },
      });
      emit({ type: 'progress.updated', data: { gameId: p.id, progress: pr } });
      // Candidates for a selo that is now unlocked no longer need an answer.
      const stale = db
        .prepare("SELECT id FROM candidate WHERE game_id = ? AND selo_id = ? AND status = 'pending'")
        .all(p.id, selo.id) as { id: number }[];
      for (const c of stale) {
        db.prepare("UPDATE candidate SET status = 'expired' WHERE id = ?").run(c.id);
        emit({ type: 'candidate.resolved', data: { id: c.id, status: 'expired' } });
      }
      if (crowned) {
        emit({
          type: 'crown.unlocked',
          data: {
            gameId: p.id,
            title: p.title,
            theme: p.theme,
            crown: p.crown,
            points: POINTS.coroa,
            crownArt: art(p.id, 'coroa'),
          },
        });
      }
      return { id: unlockId, progress: pr, crowned };
    },

    revert(unlockId: number) {
      const u = db.prepare('SELECT * FROM unlock WHERE id = ?').get(unlockId) as UnlockRow | undefined;
      if (!u) throw new HttpError(404, 'desbloqueio não encontrado');
      if (u.reverted_at) throw new HttpError(409, 'desbloqueio já desfeito');
      if (!isRevertible(u)) throw new HttpError(409, 'passou o prazo de 10 minutos para desfazer');
      db.transaction(() => {
        db.prepare('UPDATE unlock SET reverted_at = ? WHERE id = ?').run(iso(), unlockId);
        updateCrown(u.game_id);
      })();
      const pr = progress(u.game_id);
      emit({ type: 'selo.reverted', data: { gameId: u.game_id, seloId: u.selo_id, unlockId, progress: pr } });
      emit({ type: 'progress.updated', data: { gameId: u.game_id, progress: pr } });
      return { progress: pr };
    },

    /** The public profile file uploaded to the user's Gist (no proofs, nothing machine-specific). */
    exportProfile(): ProfileExport {
      const prof = this.profile();
      const games = [...packs.values()].map((p) => {
        const g = this.getGame(p.id);
        return {
          id: g.id,
          title: g.title,
          platform: g.platform,
          theme: g.theme,
          crown: { name: g.crown.name, ...(g.crown.emblem ? { emblem: g.crown.emblem } : {}) },
          crownAt: g.crownAt,
          selos: g.selos.map((s) => ({
            id: s.id,
            name: s.name,
            description: s.description,
            rarity: s.rarity,
            category: s.category,
            glyph: s.glyph,
            hidden: s.hidden,
            unlockedAt: s.unlock?.unlockedAt ?? null,
            source: s.unlock?.source ?? null,
          })),
        };
      });
      return profileExportSchema.parse({
        schema: PROFILE_SCHEMA_ID,
        version: 1,
        exportedAt: iso(),
        points: prof.points,
        level: prof.level,
        games,
      });
    },

    profile(): Profile {
      const rows = db
        .prepare(
          `SELECT u.game_id, u.selo_id, u.unlocked_at, s.name, s.rarity, s.glyph
           FROM unlock u JOIN selo s ON s.game_id = u.game_id AND s.id = u.selo_id
           WHERE u.reverted_at IS NULL AND s.active = 1
           ORDER BY u.unlocked_at DESC, u.id DESC`,
        )
        .all() as {
        game_id: string;
        selo_id: string;
        unlocked_at: string;
        name: string;
        rarity: Rarity;
        glyph: Glyph;
      }[];
      const crowns = (
        db
          .prepare('SELECT id, title, crown_at FROM game WHERE crown_at IS NOT NULL ORDER BY crown_at DESC')
          .all() as {
          id: string;
          title: string;
          crown_at: string;
        }[]
      )
        .filter((g) => packs.has(g.id))
        .map((g) => ({ gameId: g.id, title: g.title, name: pack(g.id).crown.name, at: g.crown_at }));

      const byRarity: Record<Rarity, number> = { comum: 0, rara: 0, lendaria: 0 };
      let points = 0;
      for (const r of rows) {
        if (!packs.has(r.game_id)) continue;
        byRarity[r.rarity]++;
        points += POINTS[r.rarity];
      }
      points += crowns.length * POINTS.coroa;
      const lv = levelFor(points);
      return {
        points,
        level: lv.level,
        levelInto: lv.into,
        levelNext: lv.next,
        byRarity,
        crowns,
        recent: rows
          .filter((r) => packs.has(r.game_id))
          .slice(0, 10)
          .map((r) => ({
            gameId: r.game_id,
            seloId: r.selo_id,
            name: r.name,
            rarity: r.rarity,
            glyph: r.glyph,
            theme: pack(r.game_id).theme as Theme,
            at: r.unlocked_at,
          })),
      };
    },
  };
}

export type Service = ReturnType<typeof createService>;
