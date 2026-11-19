import type { Rarity } from './pack';

export const POINTS: Record<Rarity | 'coroa', number> = {
  comum: 15,
  rara: 30,
  lendaria: 90,
  coroa: 180,
};

export const RARITY_LABEL: Record<Rarity | 'coroa', string> = {
  comum: 'Comum',
  rara: 'Rara',
  lendaria: 'Lendária',
  coroa: 'Coroa',
};

export const CATEGORY_LABEL = {
  historia: 'História',
  exploracao: 'Exploração',
  colecao: 'Coleção',
  desafio: 'Desafio',
} as const;

/** Minutes after an unlock during which it can still be undone. */
export const REVERT_WINDOW_MS = 10 * 60 * 1000;

/**
 * Level 1 needs 60 points; each following level needs 10% more than the previous (rounded).
 * Returns the current level (0 until the first 60 points), progress inside it and the size of the next step.
 */
export function levelFor(points: number): { level: number; into: number; next: number } {
  let level = 0;
  let step = 60;
  let remaining = points;
  while (remaining >= step) {
    remaining -= step;
    level += 1;
    step = Math.round(step * 1.1);
  }
  return { level, into: remaining, next: step };
}
