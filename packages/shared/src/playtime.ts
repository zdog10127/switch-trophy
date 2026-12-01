import type { Pack, PackSelo } from './pack';

/**
 * Play-time selos (docs/DETECCAO.md, "Tempo de jogo"): they work for every album, with no AI and no rule, because
 * the app knows when a game is on screen. A pack that has selos with `playtime` keeps its own; the others get these.
 */
export const DEFAULT_PLAYTIME_SELOS: PackSelo[] = [
  {
    id: 'tempo-primeira-sessao',
    name: 'Primeira Partida',
    description: 'Jogue com a placa de captura ligada pela primeira vez',
    rarity: 'comum',
    category: 'desafio',
    glyph: 'bandeira',
    hidden: false,
    minKeywordsMatch: 1,
    playtime: { sessions: 1 },
    rule: { type: 'manual', cooldownSec: 30, confirm: false, stableFrames: 2 },
  },
  {
    id: 'tempo-1h',
    name: 'Uma Hora',
    description: 'Jogue uma hora no total com a placa ligada',
    rarity: 'comum',
    category: 'desafio',
    glyph: 'bateria',
    hidden: false,
    minKeywordsMatch: 1,
    playtime: { hours: 1 },
    rule: { type: 'manual', cooldownSec: 30, confirm: false, stableFrames: 2 },
  },
  {
    id: 'tempo-10-sessoes',
    name: 'Frequente',
    description: 'Volte ao jogo em 10 sessões diferentes',
    rarity: 'rara',
    category: 'desafio',
    glyph: 'pegada',
    hidden: false,
    minKeywordsMatch: 1,
    playtime: { sessions: 10 },
    rule: { type: 'manual', cooldownSec: 30, confirm: false, stableFrames: 2 },
  },
  {
    id: 'tempo-10h',
    name: 'Dez Horas',
    description: 'Jogue 10 horas no total com a placa ligada',
    rarity: 'rara',
    category: 'desafio',
    glyph: 'raio',
    hidden: false,
    minKeywordsMatch: 1,
    playtime: { hours: 10 },
    rule: { type: 'manual', cooldownSec: 30, confirm: false, stableFrames: 2 },
  },
  {
    id: 'tempo-25h',
    name: 'Vinte e Cinco Horas',
    description: 'Jogue 25 horas no total com a placa ligada',
    rarity: 'lendaria',
    category: 'desafio',
    glyph: 'trofeu',
    hidden: false,
    minKeywordsMatch: 1,
    playtime: { hours: 25 },
    rule: { type: 'manual', cooldownSec: 30, confirm: false, stableFrames: 2 },
  },
] as PackSelo[];

/** The pack with the default play-time selos added, unless it already defines its own (or an id would clash). */
export function withPlaytimeSelos(pack: Pack): Pack {
  if (pack.selos.some((s) => s.playtime)) return pack;
  const ids = new Set(pack.selos.map((s) => s.id));
  const extra = DEFAULT_PLAYTIME_SELOS.filter((s) => !ids.has(s.id));
  return { ...pack, selos: [...pack.selos, ...extra] };
}

/** Collection-wide selos shown in the profile (docs/DETECCAO.md, "Selos da coleção"). */
export type GlobalMetric = 'games' | 'hours' | 'selos' | 'crowns';
export interface GlobalSelo {
  id: string;
  name: string;
  description: string;
  metric: GlobalMetric;
  target: number;
}
export const GLOBAL_SELOS: GlobalSelo[] = [
  {
    id: 'jogos-3',
    name: 'Estante Começando',
    description: 'Jogue 3 jogos diferentes com a placa ligada',
    metric: 'games',
    target: 3,
  },
  {
    id: 'jogos-5',
    name: 'Estante Cheia',
    description: 'Jogue 5 jogos diferentes',
    metric: 'games',
    target: 5,
  },
  {
    id: 'jogos-10',
    name: 'Biblioteca',
    description: 'Jogue 10 jogos diferentes',
    metric: 'games',
    target: 10,
  },
  {
    id: 'horas-10',
    name: 'Fim de Semana',
    description: 'Some 10 horas de jogo na coleção',
    metric: 'hours',
    target: 10,
  },
  {
    id: 'horas-50',
    name: 'Maratona',
    description: 'Some 50 horas de jogo na coleção',
    metric: 'hours',
    target: 50,
  },
  {
    id: 'horas-100',
    name: 'Centenário',
    description: 'Some 100 horas de jogo na coleção',
    metric: 'hours',
    target: 100,
  },
  {
    id: 'horas-500',
    name: 'Vida de Jogador',
    description: 'Some 500 horas de jogo na coleção',
    metric: 'hours',
    target: 500,
  },
  {
    id: 'selos-10',
    name: 'Primeiras Páginas',
    description: 'Cole 10 selos em qualquer álbum',
    metric: 'selos',
    target: 10,
  },
  { id: 'selos-50', name: 'Colecionador', description: 'Cole 50 selos', metric: 'selos', target: 50 },
  { id: 'selos-100', name: 'Grande Coleção', description: 'Cole 100 selos', metric: 'selos', target: 100 },
  { id: 'selos-250', name: 'Arquivo Vivo', description: 'Cole 250 selos', metric: 'selos', target: 250 },
  {
    id: 'coroas-1',
    name: 'Primeira Coroa',
    description: 'Complete um álbum inteiro',
    metric: 'crowns',
    target: 1,
  },
  { id: 'coroas-3', name: 'Realeza', description: 'Complete três álbuns', metric: 'crowns', target: 3 },
];
