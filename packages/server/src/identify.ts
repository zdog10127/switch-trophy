import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { packSchema, type GameIdentify, type Pack, type ServerEvent } from '@trofeus/shared';
import { loadPacks } from './packs';
import { HttpError } from './service';

export interface IdentifyOptions {
  packsDir: string;
  packs: Map<string, Pack>;
  dirs: Map<string, string>;
  emit: (e: ServerEvent) => void;
  /** Whether the streamer lets the detector switch the active game (Detector screen). */
  enabled: () => boolean;
  getSession: () => { gameId: string | null };
  setSession: (gameId: string) => unknown;
}

type RawMark = { ref?: string; region: number[]; fingerprint?: unknown; at?: string; from?: string };
type RawIdentify = { texts?: string[]; marks?: RawMark[] };

/**
 * "Identificar o jogo" (docs/DETECCAO.md): the detector recognises the HOME menu or the game's own menu and
 * reports it here; the server switches the active game, so the album continues by itself.
 */
export function createIdentify({
  packsDir,
  packs,
  dirs,
  emit,
  enabled,
  getSession,
  setSession,
}: IdentifyOptions) {
  const packFile = (gameId: string) => {
    const dir = dirs.get(gameId);
    if (!dir) throw new HttpError(404, `jogo não encontrado: ${gameId}`);
    return join(packsDir, dir, 'pack.json');
  };
  const read = (gameId: string) =>
    JSON.parse(readFileSync(packFile(gameId), 'utf8')) as { title: string; identify?: RawIdentify };

  function write(gameId: string, data: { identify?: RawIdentify }) {
    if (data.identify && !data.identify.texts?.length) delete data.identify.texts;
    if (data.identify && !data.identify.marks?.length) delete data.identify.marks;
    if (data.identify && Object.keys(data.identify).length === 0) delete data.identify;
    packSchema.parse(data);
    writeFileSync(packFile(gameId), JSON.stringify(data, null, 2) + '\n', 'utf8');
    const fresh = loadPacks(packsDir).packs.get(gameId);
    if (fresh) packs.set(gameId, fresh);
  }

  function view(gameId: string): GameIdentify {
    const data = read(gameId);
    const texts = data.identify?.texts;
    return {
      gameId,
      texts: texts?.length ? texts : [data.title],
      customTexts: !!texts?.length,
      marks: (data.identify?.marks ?? []).map((m, index) => ({
        index,
        at: m.at ?? null,
        from: m.from ?? null,
        local: !!m.ref,
      })),
    };
  }

  return {
    view,

    /** Detector side: "the game on screen is X". */
    detected(input: { gameId: string; how: 'texto' | 'imagem'; confidence: number; detail?: string }) {
      const p = packs.get(input.gameId);
      if (!p) throw new HttpError(404, `jogo não encontrado: ${input.gameId}`);
      if (!enabled()) return { switched: false, reason: 'troca automática desligada' };
      if (getSession().gameId === input.gameId) return { switched: false, reason: 'já é o jogo ativo' };
      setSession(input.gameId);
      emit({
        type: 'game.detected',
        data: { gameId: p.id, title: p.title, how: input.how, confidence: input.confidence },
      });
      return { switched: true };
    },

    setTexts(gameId: string, texts: string[]) {
      const data = read(gameId);
      const clean = [...new Set(texts.map((t) => t.trim()).filter((t) => t.length >= 4))].slice(0, 6);
      data.identify = { ...data.identify, texts: clean };
      write(gameId, data);
      return view(gameId);
    },

    removeMark(gameId: string, index: number) {
      const data = read(gameId);
      const marks = data.identify?.marks ?? [];
      if (!marks[index]) throw new HttpError(404, 'marca não encontrada');
      const [gone] = marks.splice(index, 1);
      // the crop lives only on this PC (git-ignored); only our own menu files are ever removed
      if (gone?.ref && /^refs\/_menu-\d+\.png$/.test(gone.ref)) {
        try {
          unlinkSync(join(packsDir, dirs.get(gameId)!, gone.ref));
        } catch {
          /* already gone */
        }
      }
      data.identify = { ...data.identify, marks };
      write(gameId, data);
      return view(gameId);
    },
  };
}

export type Identify = ReturnType<typeof createIdentify>;
