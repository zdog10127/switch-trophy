import { useSyncExternalStore } from 'react';

/**
 * How built-in selos are drawn, set from the server preference:
 * 'icones' = game-icons.net icons (CC BY 3.0) on the stickers (default), 'vetor' = the original
 * hand-drawn symbols, 'pixel' = pixel-art version (kept, not offered in the UI).
 */
export type ArtStyle = 'icones' | 'vetor' | 'pixel';

let current: ArtStyle = 'icones';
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
