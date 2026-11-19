import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  RULES_SCHEMA_ID,
  packSchema,
  sharedRuleSchema,
  sharedRulesSchema,
  type Pack,
  type SharedRule,
  type SharedRules,
} from '@trofeus/shared';
import { loadPacks } from './packs';
import { HttpError } from './service';

export interface SharingOptions {
  packsDir: string;
  packs: Map<string, Pack>;
  dirs: Map<string, string>;
  /** Fills in fingerprints for image rules calibrated before they existed (runs the detector CLI). */
  fingerprintPack?: (gameId: string) => Promise<unknown>;
  now?: () => Date;
}

type RawRule = Record<string, unknown> & { type: string };

/** The part of a local rule that can be shared, or null (manual, counters, regex, image without fingerprint). */
export function shareable(rule: RawRule): SharedRule | null {
  const tuning = {
    confidence:
      typeof rule.confidence === 'number' ? Math.min(0.99, Math.max(0.5, rule.confidence)) : undefined,
    stableFrames: rule.stableFrames,
    cooldownSec: rule.cooldownSec,
  };
  const candidate =
    rule.type === 'ocr' && Array.isArray(rule.texts)
      ? { type: 'ocr', region: rule.region, texts: rule.texts, ...tuning }
      : rule.type === 'template' && rule.fingerprint
        ? { type: 'template', region: rule.region, fingerprint: rule.fingerprint, ...tuning }
        : null;
  if (!candidate) return null;
  const parsed = sharedRuleSchema.safeParse(JSON.parse(JSON.stringify(candidate)));
  return parsed.success ? parsed.data : null;
}

/**
 * Export / import of detection rules between people. Nothing here touches the network: the hub fetches
 * and publishes the file on GitHub, the server only turns pack.json into the shared file and back.
 */
export function createSharing({
  packsDir,
  packs,
  dirs,
  fingerprintPack,
  now = () => new Date(),
}: SharingOptions) {
  const packFile = (gameId: string) => {
    const dir = dirs.get(gameId);
    if (!dir) throw new HttpError(404, `jogo não encontrado: ${gameId}`);
    return join(packsDir, dir, 'pack.json');
  };
  type RawMark = { ref?: string; region: number[]; fingerprint?: unknown; at?: string; from?: string };
  const read = (gameId: string) =>
    JSON.parse(readFileSync(packFile(gameId), 'utf8')) as {
      selos: { id: string; rule: RawRule }[];
      identify?: { texts?: string[]; marks?: RawMark[] };
    };

  return {
    async exportRules(gameId: string, owner?: string): Promise<SharedRules & { skipped: number }> {
      packFile(gameId);
      if (fingerprintPack) {
        try {
          await fingerprintPack(gameId);
        } catch {
          /* detector not installed: export what already has a fingerprint */
        }
      }
      const data = read(gameId);
      const rules: SharedRules['rules'] = [];
      let skipped = 0;
      for (const s of data.selos) {
        if (s.rule.type === 'manual') continue;
        const r = shareable(s.rule);
        if (r) rules.push({ seloId: s.id, rule: r });
        else skipped++;
      }
      const marks = (data.identify?.marks ?? [])
        .filter((m) => m.fingerprint)
        .map((m) => ({ region: m.region, fingerprint: m.fingerprint }));
      const texts = data.identify?.texts;
      const identify =
        marks.length || texts?.length
          ? { ...(texts?.length ? { texts } : {}), ...(marks.length ? { marks } : {}) }
          : undefined;
      const file = sharedRulesSchema.parse({
        schema: RULES_SCHEMA_ID,
        version: 1,
        gameId,
        owner,
        exportedAt: now().toISOString(),
        rules,
        ...(identify ? { identify } : {}),
      });
      return { ...file, skipped };
    },

    /**
     * Adds someone else's rules to selos that are still manual (never overwrites a rule made here).
     * They start asking for confirmation and go through the same promotion as learned rules.
     */
    importRules(gameId: string, input: unknown) {
      const parsed = sharedRulesSchema.safeParse(input);
      if (!parsed.success) throw new HttpError(422, 'arquivo de regras em formato desconhecido');
      const file = parsed.data;
      if (file.gameId !== gameId) throw new HttpError(422, `essas regras são de outro jogo (${file.gameId})`);
      const path = packFile(gameId);
      const data = read(gameId);
      const from = file.owner ? `github:${file.owner}` : 'importada';
      const imported: string[] = [];
      const skipped: { seloId: string; reason: string }[] = [];
      for (const { seloId, rule } of file.rules) {
        const selo = data.selos.find((s) => s.id === seloId);
        if (!selo) skipped.push({ seloId, reason: 'selo não existe neste pack' });
        else if (selo.rule.type !== 'manual') skipped.push({ seloId, reason: 'já tem uma regra sua' });
        else {
          selo.rule = {
            ...rule,
            confirm: true,
            learned: { at: now().toISOString(), confirmations: 0, rejections: 0, from },
          };
          imported.push(seloId);
        }
      }
      // The menu marks of someone else only fill in when this PC has none of its own.
      let menuMarks = 0;
      const theirs = file.identify;
      if (theirs?.marks?.length && !data.identify?.marks?.length) {
        data.identify = {
          ...data.identify,
          marks: theirs.marks.map((m) => ({ ...m, at: now().toISOString(), from })),
        };
        menuMarks = theirs.marks.length;
      }
      const textsAdded = !!theirs?.texts?.length && !data.identify?.texts?.length;
      if (textsAdded) data.identify = { ...data.identify, texts: theirs!.texts };
      if (imported.length > 0 || menuMarks > 0 || textsAdded) {
        packSchema.parse(data);
        writeFileSync(path, JSON.stringify(data, null, 2) + '\n', 'utf8');
        const fresh = loadPacks(packsDir).packs.get(gameId);
        if (fresh) packs.set(gameId, fresh);
      }
      return { imported, skipped, menuMarks };
    },
  };
}
