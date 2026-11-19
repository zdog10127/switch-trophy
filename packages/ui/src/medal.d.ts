export type MedalTier = 'comum' | 'rara' | 'lendaria' | 'coroa';
export type MedalState = 'obtido' | 'bloqueado' | 'oculto';

export interface MedalProps {
  tier?: MedalTier;
  glyph?: string;
  theme?: string;
  state?: MedalState;
  size?: number;
  /** Crown only: draws the game's generic emblem (see EMBLEM_NAMES) instead of the plain crown. */
  emblem?: string;
  /** Optional icon set (see game-icons-data.js): draws icons instead of the built-in symbols. */
  icons?: {
    size: number;
    glyphs: Record<string, { d: string }>;
    emblems: Record<string, { d: string }>;
  } | null;
}

export interface ThemeUi {
  name: string;
  bg: string;
  pattern: string;
  patternSize: string;
  ink: string;
  sub: string;
  accent: string;
  accentText: string;
  onAccent: string;
  track: string;
  panel: string;
  panelBorder: string;
  font: string;
  toastBg: string;
  toastInk: string;
  toastSub: string;
  toastAccent: string;
  raysColor: string;
}

export function medal(props: MedalProps): string;
export const THEME_UI: Record<string, ThemeUi>;
export const TIER: Record<'comum' | 'rara' | 'lendaria', [string, number]>;

export const EMBLEM_NAMES: string[];
export const EMBLEMS: Record<string, { label: string }>;

export interface MedalColors {
  base: string;
  deep: string;
  cut: string;
  glyph: string;
  velvet: string;
  crownCut: string;
  accent: string;
  glow: string;
  lockedCut: string;
  lockedGlyph: string;
  label: string;
}
export function medalColors(props: MedalProps): MedalColors;
