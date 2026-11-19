import type { Category, Emblem, Glyph, Rarity, Theme } from './pack';

export type DetectionType = 'manual' | 'template' | 'ocr' | 'counter' | 'sequence';

export type UnlockSource = 'auto' | 'confirmed' | 'manual';

export interface SeloView {
  id: string;
  name: string;
  description: string;
  rarity: Rarity;
  category: Category;
  glyph: Glyph;
  hidden: boolean;
  /** How the detector finds this selo; "manual" means only the panel can unlock it. */
  detection: DetectionType;
  /** URL of the user's own image for this selo (local, outside git), or null. */
  art: string | null;
  unlock: null | {
    id: number;
    unlockedAt: string;
    source: UnlockSource;
    proofPath: string | null;
    /** Whether the unlock is still inside the undo window. */
    revertible: boolean;
  };
}

export interface GameSummary {
  id: string;
  title: string;
  platform: string;
  theme: Theme;
  crown: { id: string; name: string; emblem?: Emblem; description?: string };
  got: number;
  total: number;
  crownAt: string | null;
  /** Resolution the pack's regions are written in, e.g. [1920, 1080]. */
  resolution: [number, number];
  /** Selos with an automatic rule. */
  automatic: number;
  /** URL of the user's own crown image (kept locally, outside git), or null for the built-in emblem. */
  crownArt: string | null;
}

export interface GameDetail extends GameSummary {
  selos: SeloView[];
}

export interface SessionView {
  gameId: string | null;
}

export interface Profile {
  points: number;
  level: number;
  levelInto: number;
  levelNext: number;
  byRarity: Record<Rarity, number>;
  crowns: { gameId: string; title: string; name: string; at: string }[];
  recent: {
    gameId: string;
    seloId: string;
    name: string;
    rarity: Rarity;
    glyph: Glyph;
    theme: Theme;
    at: string;
  }[];
}

export interface Progress {
  got: number;
  total: number;
}

export type ServerEvent =
  | {
      type: 'selo.unlocked';
      data: {
        gameId: string;
        unlockId: number;
        selo: {
          id: string;
          name: string;
          description: string;
          rarity: Rarity;
          glyph: Glyph;
          art: string | null;
        };
        theme: Theme;
        points: number;
        progress: Progress;
        source: UnlockSource;
      };
    }
  | { type: 'selo.reverted'; data: { gameId: string; seloId: string; unlockId: number; progress: Progress } }
  | {
      type: 'crown.unlocked';
      data: {
        gameId: string;
        title: string;
        theme: Theme;
        crown: { id: string; name: string; emblem?: Emblem };
        points: number;
        crownArt: string | null;
      };
    }
  | { type: 'progress.updated'; data: { gameId: string; progress: Progress } }
  | { type: 'game.changed'; data: { gameId: string | null } }
  | {
      /** The detector recognised the game's menu and switched the active game. */
      type: 'game.detected';
      data: { gameId: string; title: string; how: 'texto' | 'imagem'; confidence: number };
    }
  | { type: 'candidate.created'; data: CandidateView }
  | { type: 'candidate.resolved'; data: { id: number; status: CandidateStatus } }
  | { type: 'detector.status'; data: DetectorStatus }
  | { type: 'preferences.changed'; data: Preferences }
  | {
      type: 'rule.learned';
      data: {
        gameId: string;
        seloId: string;
        seloName: string;
        /** learned = new text rule; failed = nothing found; promoted = now automatic; disabled = back to manual */
        change: 'learned' | 'failed' | 'promoted' | 'disabled';
        text?: string;
        reason?: string;
      };
    };

export interface Preferences {
  /** How built-in selos are drawn everywhere (hub, overlay, panel). */
  artStyle: 'icones' | 'vetor' | 'pixel';
}

export type CandidateStatus = 'pending' | 'accepted' | 'rejected' | 'expired';

export interface CandidateView {
  id: number;
  gameId: string;
  seloId: string;
  seloName: string;
  rarity: Rarity;
  glyph: Glyph;
  theme: Theme;
  confidence: number;
  seenAt: string;
  /** Relative URL of the frame that triggered the rule, e.g. "candidates/x.jpg". */
  framePath: string;
  status: CandidateStatus;
}

/**
 * Detector lifecycle as seen by the hub. The first four come from the supervisor in the server,
 * the rest are reported by the detector itself (docs/DETECCAO.md).
 */
export type DetectorState =
  | 'stopped'
  | 'starting'
  | 'crashed'
  | 'not_installed'
  | 'running'
  | 'paused'
  | 'invalid_source'
  | 'obs_disconnected'
  | 'no_game';

export interface DetectorStatus {
  state: DetectorState;
  message: string;
  /** OBS input kind of the configured source, e.g. "dshow_input". */
  sourceKind: string | null;
  device: string | null;
  fps: number | null;
  restarts: number;
  updatedAt: string;
}

export interface DetectorConfig {
  obsHost: string;
  obsPort: number;
  /** Name of the OBS input that holds the capture card. */
  source: string;
  fps: number;
  autostart: boolean;
  /** Learn a text rule when a selo is marked by hand (docs/DETECCAO.md). */
  learn: boolean;
  /** Switch the active game by itself when the game's menu shows up (docs/DETECCAO.md). */
  autoGame: boolean;
  /** The password itself lives in the OS keychain, never in the database. */
  hasPassword: boolean;
}

/** How a game is recognised on screen (GET /api/games/:id/identify). */
export interface GameIdentify {
  gameId: string;
  /** Names looked for on the HOME menu / title screen (the pack title when none were set). */
  texts: string[];
  customTexts: boolean;
  marks: { index: number; at: string | null; from: string | null; local: boolean }[];
}
