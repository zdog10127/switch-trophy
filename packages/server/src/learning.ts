import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { packSchema, type Pack, type ServerEvent } from '@trofeus/shared';
import { loadPacks } from './packs';
import { HttpError } from './service';

/** A learned rule colours itself in automatically after this many accepted candidates… */
export const PROMOTE_AFTER = 2;
/** …and goes back to manual after this many rejections. */
export const DISABLE_AFTER = 3;

interface LearnItem {
  id: number;
  gameId: string;
  seloId: string;
  unlockedAt: string;
  sent: boolean;
}

export interface LearningOptions {
  packsDir: string;
  packs: Map<string, Pack>;
  dirs: Map<string, string>;
  emit: (e: ServerEvent) => void;
  /** Whether a detector is attached and learning is switched on. */
  active: () => boolean;
  now?: () => Date;
}

type RuleLike = {
  type: string;
  confirm?: boolean;
  learned?: { confirmations?: number; rejections?: number };
};

/**
 * "Learning by marking": selos unlocked by hand are queued for the detector, which looks at the last seconds
 * of the capture card and writes a text rule into pack.json. The answers given to the candidates of a learned
 * rule then promote it to automatic or switch it off.
 */
export function createLearning({
  packsDir,
  packs,
  dirs,
  emit,
  active,
  now = () => new Date(),
}: LearningOptions) {
  const queue: LearnItem[] = [];
  let nextId = 1;

  const seloName = (gameId: string, seloId: string) =>
    packs.get(gameId)?.selos.find((s) => s.id === seloId)?.name ?? seloId;

  const rule = (gameId: string, seloId: string) =>
    packs.get(gameId)?.selos.find((s) => s.id === seloId)?.rule as RuleLike | undefined;

  function reload(gameId: string) {
    const fresh = loadPacks(packsDir).packs.get(gameId);
    if (fresh) packs.set(gameId, fresh);
  }

  /**
   * Edits one selo's rule in pack.json (validated before writing). The file is the source of truth, so it is
   * read fresh every time. Returning null from `fn` leaves the file untouched.
   */
  function editRule(gameId: string, seloId: string, fn: (r: RuleLike) => RuleLike | null) {
    const dir = dirs.get(gameId);
    if (!dir) throw new HttpError(404, `jogo não encontrado: ${gameId}`);
    const file = join(packsDir, dir, 'pack.json');
    const data = JSON.parse(readFileSync(file, 'utf8')) as { selos: { id: string; rule: RuleLike }[] };
    const selo = data.selos.find((s) => s.id === seloId);
    if (!selo) throw new HttpError(404, `selo não encontrado: ${seloId}`);
    const next = fn(selo.rule);
    if (next === null) return;
    selo.rule = next;
    packSchema.parse(data);
    writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8');
    reload(gameId);
  }

  return {
    /** Called after every unlock; only manual unlocks of selos without a rule are learned. */
    onUnlock(gameId: string, seloId: string, source: string) {
      if (source !== 'manual' || !active()) return;
      if (rule(gameId, seloId)?.type !== 'manual') return;
      if (queue.some((q) => q.gameId === gameId && q.seloId === seloId)) return;
      queue.push({ id: nextId++, gameId, seloId, unlockedAt: now().toISOString(), sent: false });
      // keep the queue small: older requests have no frames left anyway
      while (queue.length > 10) queue.shift();
    },

    /** Detector side: takes the pending requests. */
    take() {
      const out = queue.filter((q) => !q.sent);
      for (const q of out) q.sent = true;
      return out.map(({ id, gameId, seloId, unlockedAt }) => ({ id, gameId, seloId, unlockedAt }));
    },

    /** Detector side: reports what it learned (it already wrote pack.json). */
    result(id: number, r: { ok: boolean; text?: string; reason?: string }) {
      const i = queue.findIndex((q) => q.id === id);
      if (i < 0) throw new HttpError(404, 'pedido de aprendizado não encontrado');
      const [item] = queue.splice(i, 1);
      if (r.ok) reload(item!.gameId);
      emit({
        type: 'rule.learned',
        data: {
          gameId: item!.gameId,
          seloId: item!.seloId,
          seloName: seloName(item!.gameId, item!.seloId),
          change: r.ok ? 'learned' : 'failed',
          text: r.text,
          reason: r.reason,
        },
      });
      return { ok: true };
    },

    /** Answers to candidates of a learned rule promote it to automatic or switch it off. */
    onAnswer(gameId: string, seloId: string, accepted: boolean) {
      let change: 'promoted' | 'disabled' | null = null;
      editRule(gameId, seloId, (r) => {
        if (!r.learned) return null; // only learned rules are promoted or switched off
        const l = { ...r.learned };
        if (accepted) l.confirmations = (l.confirmations ?? 0) + 1;
        else l.rejections = (l.rejections ?? 0) + 1;
        if (!accepted && (l.rejections ?? 0) >= DISABLE_AFTER) {
          change = 'disabled';
          return { type: 'manual' };
        }
        if (accepted && r.confirm && (l.confirmations ?? 0) >= PROMOTE_AFTER) {
          change = 'promoted';
          return { ...r, confirm: false, learned: l };
        }
        return { ...r, learned: l };
      });
      if (change) {
        emit({
          type: 'rule.learned',
          data: { gameId, seloId, seloName: seloName(gameId, seloId), change },
        });
      }
      return change;
    },

    pending: () => queue.length,
  };
}

export type Learning = ReturnType<typeof createLearning>;
