/**
 * "Selo postal": the selo drawn as a postage stamp (serrated paper, a framed picture, rarity marks and a postmark on
 * the obtained ones). Our own drawing; the picture is the same game-icons.net path (CC BY 3.0) the stickers use, in
 * the game's theme colours (medalColors). Returns SVG markup with no user input in it.
 */
import { medalColors, type MedalProps } from './medal.js';

type Icons = NonNullable<MedalProps['icons']>;

const NAMES: Record<string, string> = { comum: 'comum', rara: 'rara', lendaria: 'lendária', coroa: 'coroa' };
const PAPER = { comum: '#fbf6ea', rara: '#f7f3ff', lendaria: '#fff8e6', coroa: '#fff8e6' } as const;
const FOIL = '#c99a2e'; // the legendary and crown border: a warm metallic line (not a "gold trophy")

/** Holes along the four edges of a w×h sheet at (x, y): radius r, spacing step. */
function perforations(x: number, y: number, w: number, h: number, r: number, step: number): string {
  const out: string[] = [];
  const nx = Math.max(2, Math.round(w / step));
  const ny = Math.max(2, Math.round(h / step));
  for (let i = 0; i <= nx; i++) {
    const cx = (x + (w * i) / nx).toFixed(2);
    out.push(`<circle cx="${cx}" cy="${y}" r="${r}"/>`, `<circle cx="${cx}" cy="${y + h}" r="${r}"/>`);
  }
  for (let j = 1; j < ny; j++) {
    const cy = (y + (h * j) / ny).toFixed(2);
    out.push(`<circle cx="${x}" cy="${cy}" r="${r}"/>`, `<circle cx="${x + w}" cy="${cy}" r="${r}"/>`);
  }
  return out.join('');
}

function star(cx: number, cy: number, outer: number, inner: number): string {
  let d = '';
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 ? inner : outer;
    d += (i ? 'L' : 'M') + (cx + rr * Math.cos(a)).toFixed(2) + ' ' + (cy + rr * Math.sin(a)).toFixed(2);
  }
  return d + 'Z';
}

/** Rarity marks on the bottom margin: 1 dot, 2 diamonds, 3 stars, or a small crown. */
function marks(tier: string, color: string): string {
  const y = 105;
  if (tier === 'comum') return `<circle cx="60" cy="${y}" r="2.6" fill="${color}"/>`;
  if (tier === 'rara')
    return [54, 66]
      .map((x) => `<path d="M${x} ${y - 3.6}l3.6 3.6-3.6 3.6-3.6-3.6z" fill="${color}"/>`)
      .join('');
  if (tier === 'lendaria') return [50, 60, 70].map((x) => `<path d="${star(x, y, 4, 1.8)}" fill="${color}"/>`).join('');
  return `<path d="M51 108h18l2-9-5.5 4-5.5-6-5.5 6-5.5-4z" fill="${color}"/>`;
}

/** A round postmark with wavy cancel lines, in the top-right corner. */
function postmark(): string {
  const waves = [0, 6, 12]
    .map((dy) => `<path d="M18 ${22 + dy}c5-3 9 3 14 0s9 3 14 0 9 3 14 0" fill="none"/>`)
    .join('');
  return (
    `<g stroke="#1f2a44" stroke-opacity=".42" stroke-width="1.5" stroke-linecap="round">` +
    `<circle cx="86" cy="30" r="15" fill="none"/><circle cx="86" cy="30" r="10.5" fill="none" stroke-width=".9"/>` +
    `<path d="M80 30h12M86 24v12" stroke-width=".9"/>${waves}</g>`
  );
}

export function stampSvg(props: MedalProps, icons: Icons | null, opts: { postmark?: boolean } = {}): string {
  const tier = (props.tier ?? 'comum') as keyof typeof PAPER;
  const state = props.state ?? 'obtido';
  const locked = state !== 'obtido';
  const hidden = state === 'oculto';
  const size = Number(props.size ?? 128) || 128;
  const detail = size >= 48;
  const c = medalColors(props);
  const crown = tier === 'coroa';

  const sheet = crown ? { x: 6, y: 6, w: 108, h: 108 } : { x: 12, y: 6, w: 96, h: 108 };
  const pic = crown ? { x: 16, y: 16, w: 88, h: 78 } : { x: 20, y: 14, w: 80, h: 80 };
  const paper = locked ? '#ece9e3' : PAPER[tier];
  const holes = perforations(sheet.x, sheet.y, sheet.w, sheet.h, crown ? 3.4 : 3, crown ? 9 : 8.6);
  const id = `stp-${tier}-${locked ? 'l' : 'o'}-${(props.theme ?? 'x').replace(/[^a-z0-9]/gi, '')}`;

  const path = props.emblem && crown ? icons?.emblems[props.emblem]?.d : icons?.glyphs[props.glyph ?? '']?.d;
  const box = crown ? 56 : 52;
  const cx = pic.x + pic.w / 2;
  const cy = pic.y + pic.h / 2;
  const scale = box / (icons?.size ?? 512);
  const picture = hidden
    ? `<text x="${cx}" y="${cy + 12}" text-anchor="middle" font-family="system-ui, sans-serif" font-weight="800" font-size="36" fill="#9a958c">?</text>`
    : path
      ? `<path d="${path}" transform="translate(${cx - box / 2} ${cy - box / 2}) scale(${scale.toFixed(5)})" fill="${locked ? '#a8a39a' : '#fff'}"${locked ? '' : ` stroke="${c.deep}" stroke-width="${(18).toFixed(0)}" paint-order="stroke"`}/>`
      : `<path d="${star(cx, cy, 22, 9)}" fill="${locked ? '#a8a39a' : '#fff'}"/>`;

  const frame = locked
    ? `<rect x="${pic.x}" y="${pic.y}" width="${pic.w}" height="${pic.h}" rx="3" fill="#f6f4ef" stroke="#b9b3a8" stroke-width="1.6" stroke-dasharray="4 3"/>`
    : `<rect x="${pic.x}" y="${pic.y}" width="${pic.w}" height="${pic.h}" rx="3" fill="url(#${id}-g)"/>` +
      (tier === 'lendaria' || crown
        ? `<rect x="${pic.x - 3}" y="${pic.y - 3}" width="${pic.w + 6}" height="${pic.h + 6}" rx="4.5" fill="none" stroke="${FOIL}" stroke-width="1.6"/>` +
          (detail ? `<path d="M${pic.x + 8} ${pic.y + pic.h}L${pic.x + 38} ${pic.y}h12L${pic.x + 20} ${pic.y + pic.h}z" fill="#fff" fill-opacity=".16"/>` : '')
        : tier === 'rara'
          ? `<rect x="${pic.x + 3}" y="${pic.y + 3}" width="${pic.w - 6}" height="${pic.h - 6}" rx="2" fill="none" stroke="#fff" stroke-opacity=".55" stroke-width="1"/>`
          : '');

  const label = `${crown ? 'Coroa' : 'Selo ' + NAMES[tier]}${hidden ? ', oculto' : locked ? ', bloqueado' : ''}`;
  return (
    `<div><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="${size}" height="${size}" role="img" aria-label="${label}">` +
    `<defs><mask id="${id}-m"><rect width="120" height="120" fill="#fff"/><g fill="#000">${holes}</g></mask>` +
    `<linearGradient id="${id}-g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.base}"/><stop offset="1" stop-color="${c.deep}"/></linearGradient></defs>` +
    (locked ? '' : `<rect x="${sheet.x + 2.5}" y="${sheet.y + 3}" width="${sheet.w}" height="${sheet.h}" fill="#000" fill-opacity=".18" mask="url(#${id}-m)"/>`) +
    `<rect x="${sheet.x}" y="${sheet.y}" width="${sheet.w}" height="${sheet.h}" fill="${paper}" mask="url(#${id}-m)"${locked ? ' opacity=".9"' : ''}/>` +
    (crown && !locked
      ? `<rect x="${sheet.x + 5}" y="${sheet.y + 5}" width="${sheet.w - 10}" height="${sheet.h - 10}" fill="none" stroke="${FOIL}" stroke-width="1.2"/>`
      : '') +
    frame +
    picture +
    marks(tier, locked ? '#b9b3a8' : tier === 'lendaria' || crown ? FOIL : c.deep) +
    (!locked && detail && opts.postmark !== false ? postmark() : '') +
    `</svg></div>`
  );
}
