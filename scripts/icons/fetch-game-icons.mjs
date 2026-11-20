// Downloads the selected game-icons.net icons (CC BY 3.0) through the Iconify API and writes
// packages/ui/src/game-icons-data.js with the attribution. Run from the repo root:
//   node scripts/icons/fetch-game-icons.mjs
// To change an icon, edit the maps below and run again.
import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Selo glyph (design/medal.js) → game-icons name. */
export const GLYPH_ICONS = {
  trofeu: 'trophy-cup',
  gancho: 'hook',
  espada: 'broadsword',
  medalhao: 'medal',
  aranha: 'spider-alt',
  coracao: 'hearts',
  estrela: 'round-star',
  lua: 'moon',
  folha: 'oak-leaf',
  escudo: 'round-shield',
  ocarina: 'ocarina',
  bomba: 'unlit-bomb',
  chave: 'skeleton-key',
  bau: 'open-treasure-chest',
  arco: 'bow-arrow',
  bota: 'leather-boot',
  portal: 'temple-door',
  semente: 'sprout',
  panela: 'cooking-pot',
  montanha: 'peaks',
  asa: 'feathered-wing',
  ferradura: 'horseshoe',
  armas: 'crossed-swords',
  torre: 'watchtower',
  pegada: 'paw-print',
  bandeira: 'flying-flag',
  volante: 'steering-wheel',
  raio: 'power-lightning',
  picareta: 'war-pick',
  gema: 'gems',
  bateria: 'battery-pack',
  alvo: 'archery-target',
  casa: 'house',
  peixe: 'tropical-fish',
  borboleta: 'butterfly',
  flor: 'sunflower',
  moeda: 'two-coins',
  chapeu: 'top-hat',
  mapa: 'treasure-map',
  mala: 'suitcase',
  nuvem: 'fluffy-cloud',
  pena: 'feather',
  lira: 'lyre',
  cubo: 'cube',
};

/** Crown emblem (pack crown.emblem) → game-icons name. */
export const EMBLEM_ICONS = {
  lua: 'moon',
  estrela: 'falling-star',
  espada: 'ancient-sword',
  escudo: 'shield-reflect',
  lira: 'harp',
  ocarina: 'ocarina',
  concha: 'nautilus-shell',
  bandeira: 'checkered-flag',
  banana: 'banana-bunch',
  planeta: 'ringed-planet',
  palmeira: 'island',
  fantasma: 'ghost',
  roda: 'car-wheel',
  castelo: 'castle',
  ruinas: 'ancient-ruins',
  criatura: 'dragon-head',
  ilhas: 'floating-platforms',
};

const names = [...new Set([...Object.values(GLYPH_ICONS), ...Object.values(EMBLEM_ICONS)])];
const url = `https://api.iconify.design/game-icons.json?icons=${names.join(',')}`;
const res = await fetch(url, { headers: { 'user-agent': 'trofeus-switch-icon-fetch' } });
if (!res.ok) throw new Error(`Iconify respondeu ${res.status}`);
const data = await res.json();
const size = data.width ?? data.height ?? 512;
const missing = names.filter((n) => !data.icons?.[n]);
if (missing.length) throw new Error(`ícones não encontrados: ${missing.join(', ')}`);

/** Iconify bodies are SVG fragments; keep only the path data (all game-icons are single-colour paths). */
function pathData(body) {
  const ds = [...body.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]);
  if (!ds.length) throw new Error('ícone sem path');
  return ds.join(' ');
}

const pick = (map) =>
  Object.fromEntries(
    Object.entries(map).map(([k, name]) => [k, { name, d: pathData(data.icons[name].body) }]),
  );

const out = {
  size,
  glyphs: pick(GLYPH_ICONS),
  emblems: pick(EMBLEM_ICONS),
};

const header = `/*
 * Icons from game-icons.net (https://game-icons.net), licensed under CC BY 3.0
 * (https://creativecommons.org/licenses/by/3.0/). Authors: Lorc, Delapouite and contributors
 * (https://game-icons.net/about.html#authors). Fetched with scripts/icons/fetch-game-icons.mjs
 * via the Iconify API. Only the path data is kept; drawing, colours and badges are this project's.
 * Generated file: do not edit by hand.
 */
`;
const file = join(root, 'packages', 'ui', 'src', 'game-icons-data.js');
writeFileSync(file, `${header}export const GAME_ICONS = ${JSON.stringify(out)};\n`);
console.log(`wrote ${file} (${names.length} ícones)`);
