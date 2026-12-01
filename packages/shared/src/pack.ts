import { z } from 'zod';

// Mirrors schema/pack.schema.json. Change both together.

export const THEMES = [
  'campo',
  'ceu',
  'noite',
  'brinquedo',
  'postal',
  'retro',
  'pista',
  'selva',
  'neon',
  'aurora',
  'aconchego',
] as const;

/** Generic crown emblems drawn in design/medal.js (EMBLEMS). Keep both lists in sync. */
export const EMBLEMS = [
  'lua',
  'estrela',
  'espada',
  'escudo',
  'lira',
  'ocarina',
  'concha',
  'bandeira',
  'banana',
  'planeta',
  'palmeira',
  'fantasma',
  'roda',
  'castelo',
  'ruinas',
  'criatura',
  'ilhas',
] as const;

export const RARITIES = ['comum', 'rara', 'lendaria'] as const;
export const CATEGORIES = ['historia', 'exploracao', 'colecao', 'desafio'] as const;

export const GLYPHS = [
  'trofeu', 'gancho', 'espada', 'medalhao', 'aranha', 'coracao', 'estrela', 'lua', 'folha', 'escudo',
  'ocarina', 'bomba', 'chave', 'bau', 'arco', 'bota', 'portal', 'semente', 'panela', 'montanha', 'asa',
  'ferradura', 'armas', 'torre', 'pegada', 'bandeira', 'volante', 'raio', 'picareta', 'gema', 'bateria',
  'alvo', 'casa', 'peixe', 'borboleta', 'flor', 'moeda', 'chapeu', 'mapa', 'mala', 'nuvem', 'pena', 'lira',
  'cubo',
] as const; // prettier-ignore

const id = z.string().regex(/^[a-z0-9-]+$/);
export const regionSchema = z.tuple([
  z.number().int().min(0),
  z.number().int().min(0),
  z.number().int().min(0),
  z.number().int().min(0),
]);

const region = regionSchema;

const common = {
  cooldownSec: z.number().int().min(0).default(30),
  confirm: z.boolean().default(false),
  stableFrames: z.number().int().min(1).default(2),
};

const manualRule = z.object({ type: z.literal('manual'), ...common }).strict();
const learned = z
  .object({
    at: z.string().optional(),
    confirmations: z.number().int().min(0).optional(),
    rejections: z.number().int().min(0).optional(),
    /** Where an imported rule came from, e.g. "github:login". */
    from: z.string().max(80).optional(),
  })
  .strict();
/** Perceptual hash + 3x3 average colours of the reference crop: recognises it without the picture. */
export const fingerprintSchema = z
  .object({
    box: region,
    hash: z.string().regex(/^[0-9a-f]{32}$/),
    colors: z
      .array(z.string().regex(/^#[0-9a-f]{6}$/))
      .length(9)
      .optional(),
  })
  .strict();
const templateRule = z
  .object({
    type: z.literal('template'),
    /** Reference crop on this PC (git-ignored). */
    ref: z.string().optional(),
    region,
    fingerprint: fingerprintSchema.optional(),
    confidence: z.number().min(0).max(1).default(0.88),
    learned: learned.optional(),
    ...common,
  })
  .strict()
  .refine((r) => r.ref !== undefined || r.fingerprint !== undefined, {
    message: 'regra template precisa de ref ou fingerprint',
  });
const ocrRule = z
  .object({
    type: z.literal('ocr'),
    region,
    /** Regular expression over the read text (lower-case, no accents). */
    pattern: z.string().optional(),
    /** Expected phrases (one per language), matched tolerantly against OCR errors. */
    texts: z.array(z.string().min(2).max(120)).min(1).max(8).optional(),
    confidence: z.number().min(0).max(1).default(0.8),
    learned: learned.optional(),
    ...common,
  })
  .strict()
  .refine((r) => r.pattern !== undefined || r.texts !== undefined, {
    message: 'regra ocr precisa de pattern ou texts',
  });
const counterRule = z
  .object({
    type: z.literal('counter'),
    region,
    gte: z.number().int().optional(),
    eq: z.number().int().optional(),
    ...common,
  })
  .strict();

/** Unlocks by itself when every listed selo of the album is unlocked (e.g. "all cups"). Run by the server. */
const allRule = z
  .object({
    type: z.literal('all'),
    selos: z.array(id).min(2).max(60),
    ...common,
  })
  .strict();

type SequenceRuleInput = {
  type: 'sequence';
  steps: RuleInput[];
  withinSec: number;
  gaps?: number[];
  group?: string;
  cooldownSec?: number;
  confirm?: boolean;
  stableFrames?: number;
};
type RuleInput =
  | z.input<typeof manualRule>
  | z.input<typeof templateRule>
  | z.input<typeof ocrRule>
  | z.input<typeof counterRule>
  | z.input<typeof allRule>
  | SequenceRuleInput;

export const ruleSchema: z.ZodType<unknown, z.ZodTypeDef, RuleInput> = z.lazy(() =>
  z.union([
    manualRule,
    templateRule,
    ocrRule,
    counterRule,
    allRule,
    z
      .object({
        type: z.literal('sequence'),
        steps: z.array(ruleSchema).min(2),
        withinSec: z.number().min(0.5),
        /** Longest wait before each step after the first (seconds); missing ones use withinSec. */
        gaps: z.array(z.number().min(0.5)).min(1).max(9).optional(),
        /** Sequences of the same group compete: the newest first step wins (e.g. the last cup seen in the menu). */
        group: z.string().min(1).max(40).optional(),
        ...common,
      })
      .strict(),
  ]),
);

export const seloSchema = z
  .object({
    id,
    name: z.string(),
    description: z.string(),
    rarity: z.enum(RARITIES),
    category: z.enum(CATEGORIES),
    glyph: z.enum(GLYPHS),
    hidden: z.boolean().default(false),
    /** Words or phrases (pt-BR/EN) seen anywhere on screen when the goal is done: read by full-screen OCR. */
    keywords: z.array(z.string().min(3).max(80)).min(1).max(12).optional(),
    /** How many different keywords must show in the same frame. */
    minKeywordsMatch: z.number().int().min(1).default(1),
    /**
     * Story order: the detector and the AI only award this selo after these (ids of this pack) are unlocked, so the
     * first moon cannot come before the first kingdom. The panel (manual) is never blocked. Not used on selos with a
     * `counter`: a running total counts from the start.
     */
    requires: z.array(id).min(1).max(6).optional(),
    /** What shows on screen when the goal is done (texts in EN/PT or the kind of scene): a hint for the AI. */
    proof: z.string().min(5).max(240).optional(),
    /**
     * Play time measured by the app (the game on screen with the capture card reading it): unlocks at `hours` of
     * play or at `sessions` separate sessions. Every album gets a default set (see playtime.ts) unless it has its own.
     */
    playtime: z
      .object({ hours: z.number().min(0.1).max(10000).optional(), sessions: z.number().int().min(1).max(10000).optional() })
      .strict()
      .refine((p) => (p.hours === undefined) !== (p.sessions === undefined), 'use hours ou sessions, um dos dois')
      .optional(),
    /**
     * A running total counted by the detector: each time one of `events` shows up on screen (full-screen
     * OCR, once per `gapSec`), the count goes up; at `target` the selo unlocks by itself.
     */
    counter: z
      .object({
        target: z.number().int().min(2).max(10000),
        events: z.array(z.string().min(3).max(80)).min(1).max(6),
        gapSec: z.number().int().min(2).max(60).default(6),
      })
      .strict()
      .optional(),
    rule: ruleSchema,
  })
  .strict();

/** One mark of the game's own menu, taught in the calibrator (docs/DETECCAO.md, "Identificar o jogo"). */
export const menuMarkSchema = z
  .object({
    ref: z.string().optional(),
    region,
    fingerprint: fingerprintSchema.optional(),
    at: z.string().optional(),
    from: z.string().max(80).optional(),
  })
  .strict()
  .refine((m) => m.ref !== undefined || m.fingerprint !== undefined, {
    message: 'marca do menu precisa de ref ou fingerprint',
  });

/** How the detector recognises that this game is running and switches the active game by itself. */
export const identifySchema = z
  .object({
    /** Names written on the Switch HOME menu or the title screen. Without it, the pack title is used. */
    texts: z.array(z.string().min(4).max(80)).min(1).max(6).optional(),
    marks: z.array(menuMarkSchema).max(4).optional(),
  })
  .strict();

export const packSchema = z
  .object({
    $schema: z.string().optional(),
    id,
    title: z.string().min(1),
    platform: z.string(),
    version: z.number().int().min(1),
    theme: z.enum(THEMES),
    resolution: z.tuple([z.number().int(), z.number().int()]),
    crown: z
      .object({
        id: z.string(),
        name: z.string(),
        emblem: z.enum(EMBLEMS).optional(),
        description: z.string().optional(),
      })
      .strict(),
    notes: z.string().optional(),
    /** Created by the automatic pack generator (POST /api/packs/auto-generate). */
    autoGenerated: z.boolean().default(false),
    identify: identifySchema.optional(),
    selos: z.array(seloSchema).min(1),
  })
  .strict()
  .superRefine((pack, ctx) => {
    const seen = new Set<string>();
    pack.selos.forEach((s, i) => {
      if (seen.has(s.id)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['selos', i, 'id'],
          message: `id repetido: ${s.id}`,
        });
      }
      seen.add(s.id);
    });
    // rule `all`: known ids and never itself
    pack.selos.forEach((s, i) => {
      const r = s.rule as { type?: string; selos?: string[] };
      if (r.type !== 'all') return;
      for (const x of r.selos ?? []) {
        if (x === s.id || !pack.selos.some((o) => o.id === x)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['selos', i, 'rule', 'selos'],
            message: x === s.id ? `${s.id} lista a si mesmo` : `regra all aponta para um selo que não existe: ${x}`,
          });
        }
      }
    });
    // `requires`: known ids, never itself, no cycles (a selo that waits for itself could never unlock)
    const needs = new Map(pack.selos.map((s) => [s.id, s.requires ?? []]));
    pack.selos.forEach((s, i) => {
      for (const r of s.requires ?? []) {
        if (r === s.id || !needs.has(r)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['selos', i, 'requires'],
            message: r === s.id ? `${s.id} depende de si mesmo` : `requires aponta para um selo que não existe: ${r}`,
          });
        }
      }
      const stack = [...(s.requires ?? [])];
      const visited = new Set<string>();
      while (stack.length) {
        const cur = stack.pop()!;
        if (cur === s.id) {
          ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['selos', i, 'requires'], message: `ciclo de requires em ${s.id}` });
          break;
        }
        if (visited.has(cur)) continue;
        visited.add(cur);
        stack.push(...(needs.get(cur) ?? []));
      }
    });
  });

export type Theme = (typeof THEMES)[number];
export type Rarity = (typeof RARITIES)[number];
export type Category = (typeof CATEGORIES)[number];
export type Glyph = (typeof GLYPHS)[number];
export type Emblem = (typeof EMBLEMS)[number];
export type Pack = z.output<typeof packSchema>;
export type PackSelo = z.output<typeof seloSchema>;
