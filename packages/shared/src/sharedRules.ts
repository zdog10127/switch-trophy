import { z } from 'zod';
import { fingerprintSchema, regionSchema } from './pack';

/**
 * Detection rules shared between people (docs/DETECCAO.md, "Compartilhar regras"). Only rules without
 * game art travel: text rules (the phrase on screen) and image rules reduced to their fingerprint.
 * The file lives in a Gist or a GitHub repository; whoever imports it gets the rules asking for
 * confirmation first.
 */
export const RULES_SCHEMA_ID = 'trofeus-switch/regras';
export const RULES_FILE_PREFIX = 'trofeus-regras-';
export const rulesFileName = (gameId: string) => `${RULES_FILE_PREFIX}${gameId}.json`;

const tuning = {
  confidence: z.number().min(0.5).max(0.99).optional(),
  stableFrames: z.number().int().min(1).max(10).optional(),
  cooldownSec: z.number().int().min(0).max(3600).optional(),
};

/** Text rules travel without `pattern`: a regex from a stranger could hang the detector. */
export const sharedTextRuleSchema = z
  .object({
    type: z.literal('ocr'),
    region: regionSchema,
    texts: z.array(z.string().min(2).max(120)).min(1).max(8),
    ...tuning,
  })
  .strict();

export const sharedImageRuleSchema = z
  .object({
    type: z.literal('template'),
    region: regionSchema,
    fingerprint: fingerprintSchema,
    ...tuning,
  })
  .strict();

export const sharedRuleSchema = z.discriminatedUnion('type', [sharedTextRuleSchema, sharedImageRuleSchema]);
export type SharedRule = z.infer<typeof sharedRuleSchema>;

/** How to recognise the game's menu: names and fingerprints only, never the crop itself. */
export const sharedIdentifySchema = z
  .object({
    texts: z.array(z.string().min(4).max(80)).min(1).max(6).optional(),
    marks: z
      .array(z.object({ region: regionSchema, fingerprint: fingerprintSchema }).strict())
      .max(4)
      .optional(),
  })
  .strict();

export const sharedRulesSchema = z
  .object({
    schema: z.literal(RULES_SCHEMA_ID),
    version: z.literal(1),
    gameId: z.string().regex(/^[a-z0-9-]{1,60}$/),
    owner: z.string().max(40).optional(),
    exportedAt: z.string().max(40),
    rules: z
      .array(z.object({ seloId: z.string().regex(/^[a-z0-9-]{1,60}$/), rule: sharedRuleSchema }).strict())
      .max(100),
    identify: sharedIdentifySchema.optional(),
  })
  .strict();
export type SharedRules = z.infer<typeof sharedRulesSchema>;
