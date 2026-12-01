/**
 * Constellate's collectible: each conquest is a star on a round piece of night sky. Rarity is the light (a small
 * sparkle, a bright eight-point star with a halo, a blazing star with long rays); the selo's own symbol sits small at
 * the bottom, like a constellation sign. The crown is the game's constellation: points and lines drawn from a seed
 * (the emblem or theme), so every game gets its own figure. Our own drawing; the symbol is the same game-icons.net
 * path (CC BY 3.0) the other styles use. Returns SVG markup with no user input in it.
 */
import { medalColors, type MedalProps } from './medal.js';

type Icons = NonNullable<MedalProps['icons']>;

const NAMES: Record<string, string> = { comum: 'comum', rara: 'rara', lendaria: 'lendária', coroa: 'coroa' };
const GOLD = '#ffd36e';

function hash(text: string): number {
  let h = 2166136261;
  for (const ch of text) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return h >>> 0;
}

/** A small deterministic random generator, so the same seed always draws the same sky. */
function rng(seed: number): () => number {
  let s = seed || 1;
  return () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10000) / 10000;
  };
}

/** n-point star (sparkle) path centred at cx, cy. */
function sparkle(cx: number, cy: number, n: number, outer: number, inner: number): string {
  let d = '';
  for (let i = 0; i < n * 2; i++) {
    const a = (Math.PI / n) * i - Math.PI / 2;
    const r = i % 2 ? inner : outer;
    d += (i ? 'L' : 'M') + (cx + r * Math.cos(a)).toFixed(2) + ' ' + (cy + r * Math.sin(a)).toFixed(2);
  }
  return d + 'Z';
}

/** Faint background stars inside the disc. */
function dust(rand: () => number, count: number, opacity: number): string {
  let out = '';
  for (let i = 0; i < count; i++) {
    const a = rand() * Math.PI * 2;
    const r = Math.sqrt(rand()) * 46;
    out += `<circle cx="${(60 + r * Math.cos(a)).toFixed(1)}" cy="${(60 + r * Math.sin(a)).toFixed(1)}" r="${(0.5 + rand() * 0.8).toFixed(2)}" fill="#fff" opacity="${(opacity * (0.4 + rand() * 0.6)).toFixed(2)}"/>`;
  }
  return out;
}

/** The game's constellation: 6 or 7 points in a loose chain with one branch, never too close to each other. */
export function constellation(seed: string): { points: [number, number][]; lines: [number, number][] } {
  const rand = rng(hash(seed));
  const n = 6 + Math.floor(rand() * 2);
  const points: [number, number][] = [];
  let tries = 0;
  while (points.length < n && tries++ < 400) {
    const a = rand() * Math.PI * 2;
    const r = 12 + rand() * 26;
    const p: [number, number] = [60 + r * Math.cos(a), 58 + r * Math.sin(a) * 0.9];
    if (points.every(([x, y]) => Math.hypot(x - p[0], y - p[1]) > 15)) points.push(p);
  }
  // chain them by walking to the nearest unvisited point, then add one branch
  const order = [0];
  const left = new Set(points.map((_, i) => i).slice(1));
  while (left.size) {
    const [lx, ly] = points[order[order.length - 1]!]!;
    let best = -1;
    let bd = Infinity;
    for (const i of left) {
      const d = Math.hypot(points[i]![0] - lx, points[i]![1] - ly);
      if (d < bd) [best, bd] = [i, d];
    }
    order.push(best);
    left.delete(best);
  }
  const lines: [number, number][] = order.slice(1).map((p, i) => [order[i]!, p]);
  if (order.length > 4) lines.push([order[1]!, order[order.length - 1]!]);
  return { points, lines };
}

export function starSvg(props: MedalProps, icons: Icons | null): string {
  const tier = props.tier ?? 'comum';
  const state = props.state ?? 'obtido';
  const locked = state !== 'obtido';
  const hidden = state === 'oculto';
  const size = Number(props.size ?? 128) || 128;
  const detail = size >= 44;
  const crown = tier === 'coroa';
  const c = medalColors(props);
  const theme = (props.theme ?? 'x').replace(/[^a-z0-9]/gi, '');
  const id = `cst-${tier}-${locked ? 'l' : 'o'}-${theme}`;
  const rand = rng(hash(`${props.glyph ?? ''}${tier}${theme}`));

  // the sky: a deep disc tinted with the game's colour
  const sky =
    `<radialGradient id="${id}-sky" cx=".38" cy=".3" r=".85">` +
    `<stop offset="0" stop-color="${locked ? '#2a2f45' : crown ? '#2c2a6e' : c.deep}"/>` +
    `<stop offset=".55" stop-color="${locked ? '#151829' : '#0d1233'}"/>` +
    `<stop offset="1" stop-color="${locked ? '#0d0f1a' : '#070a1a'}"/></radialGradient>`;
  const glowColor = tier === 'lendaria' || crown ? GOLD : tier === 'rara' ? '#7fe3ff' : '#a9c4ff';
  const glow =
    `<radialGradient id="${id}-glow" cx=".5" cy=".5" r=".5">` +
    `<stop offset="0" stop-color="#fffbe9"/><stop offset=".3" stop-color="${glowColor}" stop-opacity=".75"/>` +
    `<stop offset="1" stop-color="${glowColor}" stop-opacity="0"/></radialGradient>`;

  const ring = locked
    ? `<circle cx="60" cy="60" r="55" fill="none" stroke="#3a3f58" stroke-width="2" stroke-dasharray="3 4"/>`
    : `<circle cx="60" cy="60" r="55" fill="none" stroke="${tier === 'lendaria' || crown ? GOLD : tier === 'rara' ? '#7fe3ff' : '#4a5490'}" stroke-width="${tier === 'comum' ? 1.6 : 2.4}"${tier === 'rara' ? ' stroke-opacity=".8"' : ''}/>`;

  let body = '';
  if (hidden) {
    body = `<text x="60" y="72" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="800" font-size="34" fill="#5d6488">?</text>`;
  } else if (crown) {
    const seed = props.emblem || props.theme || 'coroa';
    const { points, lines } = constellation(seed);
    const lineCol = locked ? '#3a3f58' : GOLD;
    body =
      `<g fill="none" stroke="${lineCol}" stroke-width="1.6" stroke-linecap="round"${locked ? ' stroke-dasharray="3 3"' : ' stroke-opacity=".9"'}>` +
      lines.map(([a, b]) => `<path d="M${points[a]![0].toFixed(1)} ${points[a]![1].toFixed(1)}L${points[b]![0].toFixed(1)} ${points[b]![1].toFixed(1)}"/>`).join('') +
      `</g>` +
      points
        .map(([x, y], i) =>
          locked
            ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2" fill="#4a5070"/>`
            : (i === 0 ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="url(#${id}-glow)"/>` : '') +
              `<path d="${sparkle(x, y, 4, i === 0 ? 6 : 3.6, i === 0 ? 1.8 : 1.2)}" fill="#fff6d6"/>`,
        )
        .join('') +
      (locked ? '' : `<path d="M47 22 l3.4 -7 4.3 5 5.3 -7 5.3 7 4.3 -5 3.4 7z" fill="${GOLD}"/>`);
  } else if (locked) {
    body =
      `<circle cx="60" cy="52" r="3.2" fill="#5d6488"/>` +
      `<circle cx="60" cy="52" r="13" fill="none" stroke="#3a3f58" stroke-width="1.4" stroke-dasharray="2.5 3.5"/>`;
  } else if (tier === 'comum') {
    body =
      `<circle cx="60" cy="52" r="24" fill="url(#${id}-glow)" opacity=".7"/>` +
      `<path d="${sparkle(60, 52, 4, 17, 4.2)}" fill="#f2f6ff"/>`;
  } else if (tier === 'rara') {
    body =
      `<circle cx="60" cy="52" r="30" fill="url(#${id}-glow)" opacity=".8"/>` +
      `<circle cx="60" cy="52" r="21" fill="none" stroke="#7fe3ff" stroke-opacity=".55" stroke-width="1.2"/>` +
      `<path d="${sparkle(60, 52, 8, 21, 6)}" fill="#e3fbff"/>` +
      `<path d="${sparkle(60, 52, 4, 12, 3.4)}" fill="#fff"/>`;
  } else {
    body =
      `<circle cx="60" cy="52" r="40" fill="url(#${id}-glow)"/>` +
      (detail
        ? `<path d="M60 8 L61.2 50.8 L104 52 L61.2 53.2 L60 96 L58.8 53.2 L16 52 L58.8 50.8Z" fill="#fff3c4" opacity=".85"/>` +
          `<path d="M36 28 L60.8 51.2 L84 28 L60.8 52.8 L84 76 L59.2 52.8 L36 76 L59.2 51.2Z" fill="#fff3c4" opacity=".35"/>`
        : '') +
      `<path d="${sparkle(60, 52, 4, 19, 5)}" fill="#fff"/>`;
  }

  // the selo's own symbol, small at the bottom of the disc (not on the crown or hidden stars)
  const path = !crown && !hidden ? icons?.glyphs[props.glyph ?? '']?.d : undefined;
  const box = 20;
  const sign =
    path && detail
      ? `<path d="${path}" transform="translate(${60 - box / 2} ${88 - box / 2}) scale(${(box / (icons?.size ?? 512)).toFixed(5)})" fill="${locked ? '#4a5070' : '#dfe6ff'}" opacity="${locked ? 0.9 : 0.85}"/>`
      : '';

  const label = `${crown ? 'Constelação' : 'Estrela ' + NAMES[tier]}${hidden ? ', oculta' : locked ? ', ainda apagada' : ''}`;
  return (
    `<div><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="${size}" height="${size}" role="img" aria-label="${label}">` +
    `<defs>${sky}${glow}</defs>` +
    (locked ? '' : `<circle cx="60" cy="61.5" r="55" fill="#000" opacity=".25"/>`) +
    `<circle cx="60" cy="60" r="55" fill="url(#${id}-sky)"/>` +
    (detail ? dust(rand, crown ? 14 : 10, locked ? 0.25 : 0.55) : '') +
    ring +
    body +
    sign +
    `</svg></div>`
  );
}
