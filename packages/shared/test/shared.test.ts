import { describe, expect, it } from 'vitest';
import { levelFor, packSchema } from '../src';

describe('levelFor', () => {
  it('starts at level 0 and needs 60 points for level 1', () => {
    expect(levelFor(0)).toEqual({ level: 0, into: 0, next: 60 });
    expect(levelFor(59).level).toBe(0);
    expect(levelFor(60)).toEqual({ level: 1, into: 0, next: 66 });
  });
  it('grows each step by 10% rounded', () => {
    // 60 + 66 + 73 = 199
    expect(levelFor(199)).toEqual({ level: 3, into: 0, next: 80 });
  });
});

describe('packSchema', () => {
  const base = {
    id: 'x',
    title: 'X',
    platform: 'Switch',
    version: 1,
    theme: 'campo',
    resolution: [1920, 1080],
    crown: { id: 'coroa', name: 'C' },
    selos: [
      {
        id: 'a',
        name: 'A',
        description: 'd',
        rarity: 'comum',
        category: 'historia',
        glyph: 'estrela',
        rule: { type: 'manual' },
      },
    ],
  };
  it('accepts a minimal pack and fills rule defaults', () => {
    const p = packSchema.parse(base);
    expect(p.selos[0]?.rule).toEqual({ type: 'manual', cooldownSec: 30, confirm: false, stableFrames: 2 });
  });
  it('rejects unknown glyphs and duplicated ids', () => {
    expect(packSchema.safeParse({ ...base, selos: [{ ...base.selos[0], glyph: 'logo' }] }).success).toBe(
      false,
    );
    expect(packSchema.safeParse({ ...base, selos: [base.selos[0], base.selos[0]] }).success).toBe(false);
  });
  it('accepts nested sequence rules', () => {
    const rule = {
      type: 'sequence',
      withinSec: 5,
      steps: [
        { type: 'ocr', region: [0, 0, 10, 10], pattern: 'A' },
        { type: 'template', ref: 'refs/a.png', region: [0, 0, 10, 10] },
      ],
    };
    expect(packSchema.safeParse({ ...base, selos: [{ ...base.selos[0], rule }] }).success).toBe(true);
  });
});
