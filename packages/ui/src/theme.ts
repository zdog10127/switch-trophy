import type { CSSProperties } from 'react';
import { THEME_UI } from './medal.js';

/** CSS custom properties for a game theme (page colours from design/prototype.html). */
export function themeVars(theme: string): CSSProperties {
  const t = THEME_UI[theme] ?? THEME_UI.campo!;
  return {
    '--bg': t.bg,
    '--pattern': t.pattern,
    '--pattern-size': t.patternSize,
    '--ink': t.ink,
    '--sub': t.sub,
    '--accent': t.accent,
    '--accent-text': t.accentText,
    '--on-accent': t.onAccent,
    '--track': t.track,
    '--panel': t.panel,
    '--panel-border': t.panelBorder,
    '--font': t.font,
  } as CSSProperties;
}
