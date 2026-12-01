import { useSyncExternalStore } from 'react';

/**
 * How built-in selos are drawn, set from the server preference:
 * 'estrela' = Constellate's star on a piece of night sky (default), 'postal' = a postage stamp, 'icones' = game-icons.net
 * icons (CC BY 3.0) on the stickers, 'vetor' = the original hand-drawn symbols, 'pixel' = pixel art (kept, not offered).
 */
export type ArtStyle = 'estrela' | 'postal' | 'icones' | 'vetor' | 'pixel';

let current: ArtStyle = 'estrela';
const listeners = new Set<() => void>();

export function setArtStyle(style: ArtStyle): void {
  if (style === current) return;
  current = style;
  listeners.forEach((l) => l());
}

export function getArtStyle(): ArtStyle {
  return current;
}

export function useArtStyle(): ArtStyle {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    getArtStyle,
    getArtStyle,
  );
}
