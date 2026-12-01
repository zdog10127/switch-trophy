import Database from 'better-sqlite3';

export type DB = Database.Database;

// Schema from docs/DADOS.md, plus selo.active (see docs/DECISOES.md).
const SCHEMA = `
CREATE TABLE IF NOT EXISTS game (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  pack_version INTEGER NOT NULL,
  first_played_at TEXT,
  crown_at TEXT
);

CREATE TABLE IF NOT EXISTS selo (
  game_id TEXT NOT NULL REFERENCES game(id),
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT NOT NULL,
  rarity TEXT NOT NULL CHECK (rarity IN ('comum','rara','lendaria')),
  category TEXT NOT NULL CHECK (category IN ('historia','exploracao','colecao','desafio')),
  glyph TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (game_id, id)
);

CREATE TABLE IF NOT EXISTS unlock (
  id INTEGER PRIMARY KEY,
  game_id TEXT NOT NULL,
  selo_id TEXT NOT NULL,
  unlocked_at TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('auto','confirmed','manual')),
  confidence REAL,
  proof_path TEXT,
  reverted_at TEXT,
  FOREIGN KEY (game_id, selo_id) REFERENCES selo(game_id, id)
);
CREATE UNIQUE INDEX IF NOT EXISTS unlock_active ON unlock(game_id, selo_id) WHERE reverted_at IS NULL;

CREATE TABLE IF NOT EXISTS candidate (
  id INTEGER PRIMARY KEY,
  game_id TEXT NOT NULL,
  selo_id TEXT NOT NULL,
  seen_at TEXT NOT NULL,
  confidence REAL NOT NULL,
  frame_path TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','accepted','rejected','expired'))
);

CREATE TABLE IF NOT EXISTS session (
  id INTEGER PRIMARY KEY,
  game_id TEXT NOT NULL,
  started_at TEXT NOT NULL,
  ended_at TEXT,
  capture_device TEXT
);

CREATE TABLE IF NOT EXISTS counter (
  game_id TEXT NOT NULL,
  selo_id TEXT NOT NULL,
  count INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (game_id, selo_id)
);

-- Time the app saw each game on screen (docs/DETECCAO.md, "Tempo de jogo").
CREATE TABLE IF NOT EXISTS playtime (
  game_id TEXT PRIMARY KEY,
  seconds REAL NOT NULL DEFAULT 0,
  sessions INTEGER NOT NULL DEFAULT 0,
  last_seen TEXT
);

-- Collection-wide selos (profile) and when they were earned.
CREATE TABLE IF NOT EXISTS global_unlock (id TEXT PRIMARY KEY, at TEXT NOT NULL);

-- Selos the player undid that the app must not award again by itself (play time keeps growing).
CREATE TABLE IF NOT EXISTS muted_selo (game_id TEXT NOT NULL, selo_id TEXT NOT NULL, PRIMARY KEY (game_id, selo_id));

-- An AI unlock that was undone: the detector reads these to be stricter (or silent) about that selo.
CREATE TABLE IF NOT EXISTS ai_feedback (
  id INTEGER PRIMARY KEY,
  game_id TEXT NOT NULL,
  selo_id TEXT NOT NULL,
  at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS setting (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

export function openDb(path: string): DB {
  const db = new Database(path);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.exec(SCHEMA);
  // unlock.clip_path: the OBS Replay Buffer file saved at the unlock (docs/DADOS.md). Older databases lack it.
  const cols = db.prepare('PRAGMA table_info(unlock)').all() as { name: string }[];
  if (!cols.some((c) => c.name === 'clip_path')) db.exec('ALTER TABLE unlock ADD COLUMN clip_path TEXT');
  // unlock.via: what found it (rule, keywords, ai, counter, sequence, playtime); older databases lack it.
  if (!cols.some((c) => c.name === 'via')) db.exec('ALTER TABLE unlock ADD COLUMN via TEXT');
  return db;
}

export function getSetting(db: DB, key: string): string | null {
  const row = db.prepare('SELECT value FROM setting WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(db: DB, key: string, value: string | null): void {
  if (value === null) db.prepare('DELETE FROM setting WHERE key = ?').run(key);
  else
    db.prepare(
      'INSERT INTO setting (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
    ).run(key, value);
}
