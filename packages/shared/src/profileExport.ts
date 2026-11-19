import { z } from 'zod';
import { CATEGORIES, EMBLEMS, GLYPHS, RARITIES, THEMES } from './pack';

/**
 * The public profile file (trofeus-switch.json) that the hub uploads to the user's GitHub Gist and
 * the site reads. It holds no proofs, no tokens and nothing from the local machine besides the
 * achievements themselves. Anything read back from a gist is untrusted: always parse with this schema.
 */
export const PROFILE_FILE = 'trofeus-switch.json';
export const PROFILE_SCHEMA_ID = 'trofeus-switch/perfil';

const iso = z.string().datetime();

export const exportSeloSchema = z.object({
  id: z.string().max(80),
  name: z.string().max(120),
  description: z.string().max(300),
  rarity: z.enum(RARITIES),
  category: z.enum(CATEGORIES),
  glyph: z.enum(GLYPHS),
  hidden: z.boolean(),
  unlockedAt: iso.nullable(),
  source: z.enum(['auto', 'confirmed', 'manual']).nullable(),
});

export const exportGameSchema = z.object({
  id: z.string().max(80),
  title: z.string().max(160),
  platform: z.string().max(40),
  theme: z.enum(THEMES),
  crown: z.object({
    name: z.string().max(120),
    emblem: z.enum(EMBLEMS).optional(),
  }),
  crownAt: iso.nullable(),
  selos: z.array(exportSeloSchema).max(500),
});

export const profileExportSchema = z.object({
  schema: z.literal(PROFILE_SCHEMA_ID),
  version: z.literal(1),
  exportedAt: iso,
  /** GitHub login of the owner, filled in by the hub when uploading. */
  owner: z.string().max(60).optional(),
  displayName: z.string().max(80).optional(),
  points: z.number().int().min(0),
  level: z.number().int().min(0),
  games: z.array(exportGameSchema).max(200),
});

export type ProfileExport = z.infer<typeof profileExportSchema>;
export type ExportGame = z.infer<typeof exportGameSchema>;
export type ExportSelo = z.infer<typeof exportSeloSchema>;
