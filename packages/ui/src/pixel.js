/**
 * Pixel-art renderer for selos, crowns and emblems.
 *
 * The maps come from scripts/pixel/gen_pixel.py (original art, rasterised from the project's own
 * vector designs). Colours are applied here from each game's theme, with hue-shifted ramps in the
 * spirit of the Games Dev pixel library: highlights lean warm, shadows lean cool.
 *
 * pixelMedal(props) takes the same props as medal() and returns the same kind of HTML string.
 */
import { PIXEL } from './pixel-data.js';
import { EMBLEMS, medalColors } from './medal.js';

// ---------- colour helpers ----------

function hexToHsl(hex) {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255;
  const g = ((n >> 8) & 255) / 255;
  const b = (n & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  let h = 0;
  let s = 0;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
  }
  return [h, s, l];
}

function hslToHex(h, s, l) {
  const k = (n) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  const to = (v) =>
    Math.round(Math.min(1, Math.max(0, v)) * 255)
      .toString(16)
      .padStart(2, '0');
  return '#' + to(f(0)) + to(f(8)) + to(f(4));
}

/** Lighter/darker version with the hue nudged warm (light) or cool (dark). */
function shift(hex, dl) {
  if (!hex || hex[0] !== '#') return hex;
  const [h, s, l] = hexToHsl(hex);
  const target = dl > 0 ? 50 : 235;
  const nh = h + (((target - h + 540) % 360) - 180) * Math.min(0.5, Math.abs(dl)) * 0.6;
  const ns = dl > 0 ? s * 0.92 : Math.min(1, s * 1.05);
  return hslToHex((nh + 360) % 360, ns, Math.min(0.97, Math.max(0.04, l + dl)));
}

function mix(a, b, t) {
  const pa = parseInt(a.slice(1), 16);
  const pb = parseInt(b.slice(1), 16);
  const c = (sh) => Math.round(((pa >> sh) & 255) * (1 - t) + ((pb >> sh) & 255) * t);
  return '#' + ((1 << 24) + (c(16) << 16) + (c(8) << 8) + c(0)).toString(16).slice(1);
}

// ---------- drawing ----------

const GOLD = { A: '#FFF1B0', B: '#FFD45A', C: '#F7B52A', D: '#C98200', R: '#FFFBE0' };

/** Paints a list of char-map layers into merged horizontal runs of <rect>s. */
function paint(layers, size) {
  const grid = Array.from({ length: size }, () => new Array(size).fill(null));
  for (const { rows, colors, x = 0, y = 0 } of layers) {
    rows.forEach((row, j) => {
      for (let i = 0; i < row.length; i++) {
        const c = colors[row[i]];
        if (c === undefined || c === null) continue;
        const gx = i + x;
        const gy = j + y;
        if (gx >= 0 && gy >= 0 && gx < size && gy < size) grid[gy][gx] = c;
      }
    });
  }
  let out = '';
  for (let j = 0; j < size; j++) {
    let i = 0;
    while (i < size) {
      const c = grid[j][i];
      if (!c) {
        i++;
        continue;
      }
      let k = i + 1;
      while (k < size && grid[j][k] === c) k++;
      out += `<rect x="${i}" y="${j}" width="${k - i}" height="1" fill="${c}"></rect>`;
      i = k;
    }
  }
  return out;
}

/** Glyph cells shifted one pixel down-right, so the symbol looks engraved into the medal. */
function engrave(rows) {
  return rows.map((row, j) =>
    row
      .split('')
      .map((_, i) => (j > 0 && i > 0 && rows[j - 1][i - 1] === 'O' && row[i] !== 'O' ? 'S' : '.'))
      .join(''),
  );
}

function wrap(size, glow, label, body) {
  return `
<div style="width: ${size}px; height: ${size}px; display: flex; align-items: center; justify-content: center; flex-shrink: 0; filter: ${glow}">
  <svg width="${size}" height="${size}" viewBox="0 0 ${PIXEL.size} ${PIXEL.size}" shape-rendering="crispEdges" style="image-rendering: pixelated" role="img" aria-label="${label}">${body}</svg>
</div>
`;
}

const TIER_LABEL = { comum: 'Comum', rara: 'Rara', lendaria: 'Lendária', coroa: 'Coroa' };

export function pixelMedal(props) {
  const p = props || {};
  const tier = p.tier || 'lendaria';
  const state = p.state || 'obtido';
  const locked = state !== 'obtido';
  const size = Number(p.size || 128) || 128;
  const col = medalColors({ ...p, tier: tier === 'coroa' ? 'lendaria' : tier });
  const G = PIXEL.size;
  const glyphOff = Math.round((G - PIXEL.glyphSize) / 2);
  const shadow = 'rgba(0,0,0,0.35)';
  const outline = shift(col.deep, -0.12);

  // Crown: with an emblem, the emblem map; otherwise the plain pixel crown.
  if (tier === 'coroa') {
    const emblem = p.emblem && PIXEL.emblems[p.emblem] ? p.emblem : null;
    const map = emblem ? PIXEL.emblems[emblem] : PIXEL.crown;
    const label = emblem
      ? `Coroa (${(EMBLEMS[emblem] && EMBLEMS[emblem].label) || emblem})${locked ? ', bloqueada' : ''}`
      : `Selo Coroa${locked ? ', bloqueado' : ''}`;
    if (locked) {
      const layers = [{ rows: map.off, colors: { d: col.lockedCut } }];
      if (!emblem)
        layers.push({
          rows: PIXEL.glyphs.trofeu,
          colors: { O: col.lockedGlyph },
          x: glyphOff,
          y: glyphOff + 2,
        });
      return wrap(size, 'none', label, paint(layers, G));
    }
    const vel = col.velvet;
    const acc = col.accent;
    const colors = {
      ...GOLD,
      E: vel,
      F: shift(vel, -0.12),
      G: acc,
      H: shift(acc, -0.14),
      I: '#6CC24A',
      J: '#3E8E2E',
      K: '#FFFFFF',
      L: '#D7DCE3',
      M: '#2B2B2B',
      N: '#8A5300',
      P: '#FFF6D6',
      c: col.crownCut,
      k: '#5A3A00',
      s: shadow,
    };
    return wrap(size, col.glow, label, paint([{ rows: map.on, colors }], G));
  }

  // Regular selo: body shape per rarity + glyph.
  const shape = PIXEL.shapes[tier] || PIXEL.shapes.lendaria;
  const glyphRows = PIXEL.glyphs[state === 'oculto' ? 'oculto' : p.glyph] || PIXEL.glyphs.estrela;
  const label = `Selo ${TIER_LABEL[tier] || ''}${locked ? ', bloqueado' : ''} (pixel art)`;

  if (locked) {
    const layers = [
      { rows: shape.off, colors: { d: col.lockedCut } },
      { rows: glyphRows, colors: { O: col.lockedGlyph }, x: glyphOff, y: glyphOff },
    ];
    return wrap(size, 'none', label, paint(layers, G));
  }

  const base = col.base;
  const bodyColors = {
    s: shadow,
    k: outline,
    c: col.cut,
    0: shift(base, 0.08),
    1: base,
    2: shift(base, -0.08),
    3: shift(base, -0.16),
    r: shift(base, 0.18),
    e: shift(base, -0.2),
    h: mix(base, '#FFFFFF', 0.5),
  };
  const glyphColors = {
    O: col.glyph,
    F: mix(col.glyph, base, 0.62),
    D: mix(col.glyph, base, 0.35),
  };
  const layers = [
    { rows: shape.on, colors: bodyColors },
    { rows: engrave(glyphRows), colors: { S: shift(base, -0.2) }, x: glyphOff, y: glyphOff },
    { rows: glyphRows, colors: glyphColors, x: glyphOff, y: glyphOff },
  ];
  return wrap(size, col.glow, label, paint(layers, G));
}
