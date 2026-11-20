import { z } from 'zod';
import { CATEGORIES, EMBLEMS, GLYPHS, THEMES, packSchema, type Glyph } from './pack';

/** A pack as written to pack.json (defaults left out). */
export type PackFile = z.input<typeof packSchema>;

/**
 * Automatic pack generator (docs/DETECCAO.md, "Pack automático"). A language model (or the generic
 * fallback) proposes a draft; everything here turns that draft into a pack that always passes the
 * schema: ids, glyphs, themes and rarities outside the catalogue are mapped, never trusted.
 */

export const AUTO_PACK_SIZE = 24;
/** Same mix the hand-made packs use: 10 comuns, 9 raras, 5 lendárias. */
export const AUTO_PACK_MIX = { comum: 10, rara: 9, lendaria: 5 } as const;

/** Terms that, next to a keyword, say the goal was done (and not just mentioned in a dialogue). */
export const DEFAULT_COMPLETION_TERMS = [
  'defeated',
  'derrotado',
  'derrotada',
  'cleared',
  'concluido',
  'concluida',
  'complete',
  'completed',
  'obtained',
  'obtido',
  'obtida',
  'you got',
  'voce obteve',
  '100%',
  'new record',
  'novo recorde',
  'victory',
  'vitoria',
  'unlocked',
  'desbloqueado',
  'acquired',
  'adquirido',
] as const;

const draftSelo = z
  .object({
    name: z.string().min(1).max(60),
    description: z.string().max(200).default(''),
    rarity: z.string().default('comum'),
    category: z.string().default('historia'),
    glyph: z.string().default('trofeu'),
    keywords: z.array(z.string()).default([]),
    minKeywordsMatch: z.number().int().min(1).max(4).optional(),
    hidden: z.boolean().optional(),
  })
  .passthrough();

/** What the generator asks the model for. Loose on purpose: buildAutoPack cleans it up. */
export const autoPackDraftSchema = z
  .object({
    title: z.string().min(1).max(120),
    /** The model says whether the name is a real game; false stops the generation. */
    isGame: z.boolean().default(true),
    platform: z.string().max(60).optional(),
    theme: z.string().optional(),
    crownName: z.string().max(60).optional(),
    identifyTexts: z.array(z.string()).optional(),
    selos: z.array(draftSelo).max(60).default([]),
  })
  .passthrough();

export type AutoPackDraft = z.input<typeof autoPackDraftSchema>;

/** Lower-case, no accents, letters/digits only (same rule as the detector's normalize_text). */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function slugify(text: string, max = 40): string {
  const s = normalizeText(text).replace(/ /g, '-').slice(0, max).replace(/-+$/, '');
  return s || 'jogo';
}

const TIER: Record<string, number> = {
  comum: 0,
  common: 0,
  bronze: 0,
  rara: 1,
  raro: 1,
  rare: 1,
  epica: 2,
  epico: 2,
  epic: 2,
  lendaria: 3,
  lendario: 3,
  legendary: 3,
};

const CATEGORY_ALIAS: Record<string, (typeof CATEGORIES)[number]> = {
  historia: 'historia',
  story: 'historia',
  exploracao: 'exploracao',
  exploration: 'exploracao',
  colecao: 'colecao',
  collection: 'colecao',
  collectible: 'colecao',
  desafio: 'desafio',
  challenge: 'desafio',
};

/** A glyph for words the model used instead of the catalogue (it often says "sword", "boss"...). */
const GLYPH_HINTS: [RegExp, Glyph][] = [
  [/espada|sword|blade/, 'espada'],
  [/escudo|shield/, 'escudo'],
  [/estrela|star/, 'estrela'],
  [/lua|moon/, 'lua'],
  [/coracao|heart|vida|life/, 'coracao'],
  [/chave|key/, 'chave'],
  [/bau|chest|tesouro|treasure/, 'bau'],
  [/moeda|coin|dinheiro|money/, 'moeda'],
  [/mapa|map|area|regiao|region|world|mundo/, 'mapa'],
  [/chefe|boss|derrot|defeat|batalha|battle|luta/, 'armas'],
  [/bomba|bomb/, 'bomba'],
  [/arco|bow|flecha|arrow/, 'arco'],
  [/bota|boot/, 'bota'],
  [/portal|porta|door|gate/, 'portal'],
  [/montanha|mountain|pico|peak/, 'montanha'],
  [/torre|tower|castelo|castle/, 'torre'],
  [/corrida|race|kart|volante|car/, 'volante'],
  [/bandeira|flag|goal|chegada|finish/, 'bandeira'],
  [/recorde|record|tempo|time|rapido|speed|raio/, 'raio'],
  [/gema|gem|cristal|crystal|joia|jewel/, 'gema'],
  [/peixe|fish/, 'peixe'],
  [/flor|flower/, 'flor'],
  [/casa|home|house/, 'casa'],
  [/asa|wing|voo|fly|planar|glide/, 'asa'],
  [/alvo|target|precis/, 'alvo'],
  [/chapeu|hat/, 'chapeu'],
  [/semente|seed/, 'semente'],
  [/nuvem|cloud|ceu|sky/, 'nuvem'],
  [/musica|song|cancao|melod/, 'lira'],
];

function pickGlyph(raw: string, name: string): Glyph {
  const g = normalizeText(raw).replace(/ /g, '');
  if ((GLYPHS as readonly string[]).includes(g)) return g as Glyph;
  const words = `${normalizeText(raw)} ${normalizeText(name)}`;
  return GLYPH_HINTS.find(([re]) => re.test(words))?.[1] ?? 'trofeu';
}

/** A stable choice from a list, so the same game always gets the same theme. */
function pickBy<T>(list: readonly T[], key: string): T {
  let h = 0;
  for (const c of key) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return list[h % list.length]!;
}

/** Keywords as the detector compares them: trimmed, 3–80 chars, no repeats, at most 12. */
export function cleanKeywords(list: readonly string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const k of list) {
    const t = k.replace(/\s+/g, ' ').trim().slice(0, 80);
    const n = normalizeText(t) || t.toLowerCase();
    if (t.length < 3 || seen.has(n)) continue;
    seen.add(n);
    out.push(t);
    if (out.length === 12) break;
  }
  return out;
}

/**
 * Generic selos for when no language model is available: universal on-screen texts (EN/PT) that most
 * games show. Weaker than game-specific keywords, but the album exists and the manual path works.
 */
export function genericDraft(title: string): AutoPackDraft {
  const s = (
    name: string,
    rarity: string,
    category: string,
    glyph: string,
    description: string,
    keywords: string[],
  ) => ({ name, rarity, category, glyph, description, keywords });
  return {
    title,
    isGame: true,
    selos: [
      s('Primeiro salvamento', 'comum', 'historia', 'casa', 'Salve o jogo pela primeira vez', [
        'game saved',
        'jogo salvo',
        'progress saved',
        'progresso salvo',
      ]),
      s('Primeira vitória', 'comum', 'desafio', 'trofeu', 'Vença a primeira batalha ou fase', [
        'victory',
        'vitória',
        'you win',
        'você venceu',
      ]),
      s('Subiu de nível', 'comum', 'desafio', 'raio', 'Suba de nível pela primeira vez', [
        'level up',
        'subiu de nível',
      ]),
      s('Missão cumprida', 'comum', 'historia', 'bandeira', 'Conclua a primeira missão', [
        'mission complete',
        'missão concluída',
        'quest complete',
        'missão cumprida',
      ]),
      s('Nova área', 'comum', 'exploracao', 'mapa', 'Descubra uma área nova', [
        'new area',
        'nova área',
        'area unlocked',
        'área desbloqueada',
      ]),
      s('Primeiro chefe', 'comum', 'desafio', 'armas', 'Derrote o primeiro chefe', [
        'boss defeated',
        'chefe derrotado',
      ]),
      s('Item novo', 'comum', 'colecao', 'bau', 'Ganhe um item importante', [
        'you got',
        'você obteve',
        'item obtained',
        'item obtido',
      ]),
      s('Habilidade nova', 'comum', 'historia', 'estrela', 'Aprenda uma habilidade nova', [
        'new ability',
        'nova habilidade',
        'skill unlocked',
        'habilidade desbloqueada',
      ]),
      s('Capítulo 1', 'comum', 'historia', 'pena', 'Termine o primeiro capítulo', [
        'chapter 1 complete',
        'capítulo 1 concluído',
        'chapter 1 clear',
      ]),
      s('Novo recorde', 'comum', 'desafio', 'raio', 'Bata um recorde', ['new record', 'novo recorde']),
      s('Capítulo 3', 'rara', 'historia', 'pena', 'Termine o terceiro capítulo', [
        'chapter 3 complete',
        'capítulo 3 concluído',
        'chapter 3 clear',
      ]),
      s('Mundo 2', 'rara', 'exploracao', 'mapa', 'Chegue ao segundo mundo', ['world 2', 'mundo 2']),
      s('Mundo 3', 'rara', 'exploracao', 'mapa', 'Chegue ao terceiro mundo', ['world 3', 'mundo 3']),
      s('Perfeito', 'rara', 'desafio', 'alvo', 'Termine algo sem erros', ['perfect', 'perfeito', 'flawless']),
      s('Rank S', 'rara', 'desafio', 'medalhao', 'Tire a nota máxima numa fase', ['rank s', 's rank']),
      s('Desafio concluído', 'rara', 'desafio', 'alvo', 'Conclua um desafio opcional', [
        'challenge complete',
        'desafio concluído',
      ]),
      s('Conquista', 'rara', 'colecao', 'medalhao', 'Desbloqueie uma conquista do jogo', [
        'achievement unlocked',
        'conquista desbloqueada',
      ]),
      s('Fase completa', 'rara', 'colecao', 'gema', 'Complete uma fase em 100%', [
        '100%',
        'all collected',
        'tudo coletado',
      ]),
      s('Contra o relógio', 'rara', 'desafio', 'raio', 'Vença um desafio de tempo', [
        'time trial',
        'contra o relógio',
      ]),
      s('Capítulo final', 'lendaria', 'historia', 'torre', 'Chegue ao capítulo final', [
        'final chapter',
        'capítulo final',
      ]),
      s('Chefe final', 'lendaria', 'desafio', 'armas', 'Derrote o chefe final', [
        'final boss',
        'chefe final',
      ]),
      s('Créditos', 'lendaria', 'historia', 'estrela', 'Veja os créditos finais', [
        'the end',
        'credits',
        'créditos',
        'thank you for playing',
        'obrigado por jogar',
      ]),
      s('Parabéns', 'lendaria', 'historia', 'trofeu', 'Termine a história principal', [
        'congratulations',
        'parabéns',
      ]),
      s('Cem por cento', 'lendaria', 'colecao', 'gema', 'Complete o jogo em 100%', [
        '100% complete',
        '100% concluído',
      ]),
    ],
  };
}

export interface BuildOptions {
  /** Pack ids already installed: the new id gets a suffix instead of clashing. */
  existingIds?: Iterable<string>;
  /** Where the draft came from, written into notes (e.g. "ollama:llama3.1", "genérico"). */
  source?: string;
}

/**
 * Turns a draft into a valid pack: 24 selos in the 10/9/5 mix, catalogue glyphs, keywords on every selo.
 * Missing selos are filled from the generic set; "épico" counts as rara (the project has three rarities).
 */
export function buildAutoPack(input: AutoPackDraft, opts: BuildOptions = {}): PackFile {
  const draft = autoPackDraftSchema.parse(input);
  const title = draft.title.trim();
  const taken = new Set(opts.existingIds ?? []);
  const base = slugify(title);
  let id = base;
  for (let n = 2; taken.has(id); n++) id = `${base.slice(0, 36)}-${n}`;

  // the model's selos first, then generic ones to complete the 24
  const pool = [...draft.selos, ...autoPackDraftSchema.parse(genericDraft(title)).selos];
  const ids = new Set<string>();
  const picked: (z.output<typeof draftSelo> & { id: string; tier: number; order: number })[] = [];
  for (const s of pool) {
    if (picked.length === AUTO_PACK_SIZE) break;
    const sid = slugify(s.name, 40);
    const keywords = cleanKeywords(s.keywords.length ? s.keywords : [s.name]);
    if (ids.has(sid) || keywords.length === 0) continue;
    ids.add(sid);
    picked.push({
      ...s,
      id: sid,
      keywords,
      tier: TIER[normalizeText(s.rarity).replace(/ /g, '')] ?? 0,
      order: picked.length,
    });
  }

  // rebalance: keep the model's ordering of how hard each one is, then cut into 10/9/5
  const byTier = [...picked].sort((a, b) => a.tier - b.tier || a.order - b.order);
  const rarityOf = new Map<string, keyof typeof AUTO_PACK_MIX>();
  byTier.forEach((s, i) =>
    rarityOf.set(
      s.id,
      i < AUTO_PACK_MIX.comum ? 'comum' : i < AUTO_PACK_MIX.comum + AUTO_PACK_MIX.rara ? 'rara' : 'lendaria',
    ),
  );

  const texts = cleanKeywords([title, ...(draft.identifyTexts ?? [])])
    .filter((t) => t.length >= 4)
    .slice(0, 6);
  const theme = (THEMES as readonly string[]).includes(draft.theme ?? '')
    ? (draft.theme as (typeof THEMES)[number])
    : pickBy(THEMES, id);

  const pack: PackFile = {
    id,
    title,
    platform: draft.platform?.trim() || 'Nintendo Switch',
    version: 1,
    theme,
    resolution: [1920, 1080],
    autoGenerated: true,
    notes:
      `Pack gerado automaticamente (${opts.source ?? 'genérico'}). Os selos usam palavras-chave lidas na tela ` +
      'inteira; revise nomes e palavras no álbum. Nenhuma arte do jogo foi usada.',
    crown: {
      id: 'coroa',
      name: (draft.crownName?.trim() || `Coroa de ${title}`).slice(0, 60),
      emblem: pickBy(EMBLEMS, id),
    },
    ...(texts.length ? { identify: { texts } } : {}),
    selos: picked.map((s) => ({
      id: s.id,
      name: s.name.trim(),
      description: s.description.trim() || s.name.trim(),
      rarity: rarityOf.get(s.id)!,
      category: CATEGORY_ALIAS[normalizeText(s.category).replace(/ /g, '')] ?? 'historia',
      glyph: pickGlyph(s.glyph, s.name),
      hidden: s.hidden ?? false,
      keywords: s.keywords,
      minKeywordsMatch: Math.min(s.minKeywordsMatch ?? 1, s.keywords.length),
      rule: { type: 'manual' as const },
    })),
  };
  packSchema.parse(pack); // throws if anything above slipped
  return pack;
}

/** Pulls the first JSON object out of a model reply (some wrap it in ``` fences or add a sentence). */
export function parseDraftReply(text: string): AutoPackDraft {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('a resposta do modelo não tem JSON');
  return autoPackDraftSchema.parse(JSON.parse(text.slice(start, end + 1)));
}

/** The request sent to the model. Only the game name leaves the PC: never frames or the album. */
export function draftPrompt(gameName: string): string {
  return [
    `You are building an achievement album ("selos") for the video game named: "${gameName}".`,
    'Reply with ONE JSON object and nothing else, in this shape:',
    '{"title": string (official title), "isGame": boolean (false if this is not a real video game),',
    ' "platform": string, "crownName": string (pt-BR, name of the reward for completing the album),',
    ' "identifyTexts": string[] (how the title is written on the Nintendo Switch HOME menu and title screen),',
    ' "selos": [{"name": string (pt-BR, short), "description": string (pt-BR, one sentence),',
    '   "rarity": "comum"|"rara"|"epico"|"lendaria", "category": "historia"|"exploracao"|"colecao"|"desafio",',
    `   "glyph": one of ${GLYPHS.join(', ')},`,
    '   "keywords": string[] (2-6 EXACT texts the game prints on screen when this goal is reached,',
    '     in English and in the Portuguese release if it exists: item names, area names, boss names,',
    '     result banners), "minKeywordsMatch": 1 or 2}]}',
    `Write exactly ${AUTO_PACK_SIZE} selos, ordered from easiest to hardest: main story beats, key items,`,
    'bosses, areas and the ending. Prefer texts shown on big banners or result screens over names said in',
    'dialogue. Do not invent texts you are not sure the game shows. No trophy/platinum vocabulary.',
  ].join('\n');
}
