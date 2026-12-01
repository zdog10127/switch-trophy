import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { GLYPHS, THEMES } from '@trofeus/shared';
import { constellation, EMBLEM_NAMES, GAME_ICONS, medal, Selo } from '../src';
import { EMBLEMS as SHARED_EMBLEMS } from '@trofeus/shared';

// The reference renderer shipped with the design handoff (UMD script, loaded as-is in a sandbox).
const sandbox: { TrofeusSelo?: { medal: typeof medal } } = {};
runInNewContext(readFileSync(resolve(__dirname, '../../../design/medal.js'), 'utf8'), sandbox);
const reference = sandbox.TrofeusSelo!;

const tiers = ['comum', 'rara', 'lendaria', 'coroa'] as const;
const states = ['obtido', 'bloqueado', 'oculto'] as const;
const themes = ['padrao', ...THEMES];

describe('Selo matches design/medal.js', () => {
  it('produces identical SVG for every tier, state, theme and both detail sizes', () => {
    let n = 0;
    for (const tier of tiers)
      for (const state of states)
        for (const theme of themes)
          for (const size of [32, 112]) {
            const props = { tier, state, theme, size, glyph: 'portal' };
            expect(medal(props)).toBe(reference.medal(props));
            n++;
          }
    expect(n).toBe(4 * 3 * 12 * 2);
  });

  it('renders every glyph identically', () => {
    for (const glyph of GLYPHS) {
      const props = { tier: 'rara' as const, glyph, theme: 'neon', size: 96 };
      expect(medal(props)).toBe(reference.medal(props));
    }
  });

  it('React <Selo /> embeds the same markup', () => {
    const props = {
      tier: 'lendaria' as const,
      glyph: 'semente',
      theme: 'campo',
      state: 'obtido' as const,
      size: 80,
    };
    const html = renderToStaticMarkup(createElement(Selo, { ...props, artStyle: 'icones' }));
    expect(html).toContain('aria-label="Selo Lendária"');
    expect(html).toContain('<svg width="80" height="80"');
  });

  it('draws the postage stamp: perforated paper, rarity, postmark only when earned', () => {
    const base = { tier: 'rara' as const, glyph: 'estrela', theme: 'campo', size: 96, artStyle: 'postal' as const };
    const got = renderToStaticMarkup(createElement(Selo, { ...base, state: 'obtido' }));
    expect(got).toContain('aria-label="Selo rara"');
    expect(got).toContain('<mask'); // the perforations are holes cut in the paper
    expect(got).toContain('stroke-opacity=".42"'); // postmark
    const cover = renderToStaticMarkup(createElement(Selo, { ...base, state: 'obtido', postmark: false }));
    expect(cover).not.toContain('stroke-opacity=".42"');
    const locked = renderToStaticMarkup(createElement(Selo, { ...base, state: 'bloqueado' }));
    expect(locked).toContain('aria-label="Selo rara, bloqueado"');
    expect(locked).toContain('stroke-dasharray'); // an empty space in the album
    expect(locked).not.toContain('stroke-opacity=".42"');
    const hidden = renderToStaticMarkup(createElement(Selo, { ...base, state: 'oculto' }));
    expect(hidden).toContain('>?</text>');
    const small = renderToStaticMarkup(createElement(Selo, { ...base, size: 32 }));
    expect(small).not.toContain('stroke-opacity=".42"'); // no postmark when too small to read
  });

  it('renders every crown emblem identically, obtained and locked, in every theme', () => {
    for (const emblem of EMBLEM_NAMES)
      for (const theme of themes)
        for (const state of states)
          for (const size of [40, 128]) {
            const props = { tier: 'coroa' as const, emblem, theme, state, size };
            const html = medal(props);
            expect(html).toBe(reference.medal(props));
            expect(html).toContain('Coroa (');
          }
  });

  it('draws the Constellate star by default: lit by rarity, dark until earned, one constellation per game', () => {
    const base = { glyph: 'estrela', theme: 'campo', size: 96 };
    const lit = renderToStaticMarkup(createElement(Selo, { ...base, tier: 'lendaria' }));
    expect(lit).toContain('aria-label="Estrela lendária"');
    const dark = renderToStaticMarkup(createElement(Selo, { ...base, tier: 'rara', state: 'bloqueado' }));
    expect(dark).toContain('aria-label="Estrela rara, ainda apagada"');
    expect(dark).toContain('stroke-dasharray');
    const hidden = renderToStaticMarkup(createElement(Selo, { ...base, tier: 'rara', state: 'oculto' }));
    expect(hidden).toContain('>?</text>');
    const crown = renderToStaticMarkup(createElement(Selo, { ...base, tier: 'coroa', emblem: 'lua' }));
    expect(crown).toContain('aria-label="Constelação"');
    expect(constellation('lua')).toEqual(constellation('lua')); // the same game always draws the same figure
    expect(constellation('lua')).not.toEqual(constellation('folha'));
    const { points } = constellation('gema');
    expect(points.length).toBeGreaterThanOrEqual(6);
    for (const [x, y] of points) expect(Math.hypot(x - 60, y - 60)).toBeLessThan(50); // inside the disc
  });

  it('keeps the emblem list in sync with the pack schema', () => {
    expect([...EMBLEM_NAMES].sort()).toEqual([...SHARED_EMBLEMS].sort());
  });

  it('ignores emblems on other tiers and unknown emblem names', () => {
    expect(medal({ tier: 'rara', glyph: 'lua', emblem: 'lua' })).toBe(medal({ tier: 'rara', glyph: 'lua' }));
    expect(medal({ tier: 'coroa', emblem: 'nao-existe' })).toBe(medal({ tier: 'coroa' }));
  });

  it('with the game-icons set, renders identically to the reference renderer', () => {
    for (const glyph of Object.keys(GAME_ICONS.glyphs))
      for (const state of states) {
        const props = { tier: 'rara' as const, glyph, theme: 'campo', state, size: 96, icons: GAME_ICONS };
        expect(medal(props)).toBe(reference.medal(props));
      }
    for (const emblem of EMBLEM_NAMES)
      for (const state of states) {
        const props = { tier: 'coroa' as const, emblem, theme: 'neon', state, size: 96, icons: GAME_ICONS };
        expect(medal(props)).toBe(reference.medal(props));
      }
  });

  it('has an icon for every selo glyph and every crown emblem', () => {
    for (const g of GLYPHS) expect(GAME_ICONS.glyphs[g], g).toBeTruthy();
    for (const e of EMBLEM_NAMES) expect(GAME_ICONS.emblems[e], e).toBeTruthy();
  });

  it('downloaded icon data is plain SVG path data (nothing injectable)', () => {
    const all = [...Object.values(GAME_ICONS.glyphs), ...Object.values(GAME_ICONS.emblems)];
    for (const icon of all) expect(icon.d).toMatch(/^[MmLlHhVvCcSsQqTtAaZz0-9.,\-\se]+$/);
  });
});
