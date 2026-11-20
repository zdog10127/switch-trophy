import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { seloKind } from '@trofeus/shared';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../..');

// schema/selo-kinds.golden.json is made by the Python side (selo_kind in detector/trofeus_detector/ai_judge.py)
// and checked there too. After changing the rules on both sides, regenerate it with: pnpm selos:tipos
describe('seloKind', () => {
  it('classifies every selo of every pack like the detector does', () => {
    const golden = JSON.parse(readFileSync(join(root, 'schema/selo-kinds.golden.json'), 'utf8')) as Record<
      string,
      Record<string, string>
    >;
    const got: Record<string, Record<string, string>> = {};
    for (const d of readdirSync(join(root, 'packs'), { withFileTypes: true })) {
      if (!d.isDirectory()) continue;
      const pack = JSON.parse(readFileSync(join(root, 'packs', d.name, 'pack.json'), 'utf8'));
      got[pack.id] = Object.fromEntries(pack.selos.map((s: { id: string }) => [s.id, seloKind(s as never)]));
    }
    expect(got).toEqual(golden);
  });

  it('knows the four kinds', () => {
    const k = (description: string, counter?: unknown) => seloKind({ name: 'x', description, counter });
    expect(k('Derrote o chefe final')).toBe('event');
    expect(k('Junte todas as moedas')).toBe('progress');
    expect(k('Vença sem tomar dano')).toBe('challenge');
    expect(k('Pegue 100 luas', { target: 100 })).toBe('counted');
  });
});
