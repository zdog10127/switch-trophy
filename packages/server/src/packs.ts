import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { packSchema, withPlaytimeSelos, type Pack } from '@trofeus/shared';
import type { DB } from './db';

export interface LoadedPacks {
  packs: Map<string, Pack>;
  /** Folder name under packs/ for each pack id. */
  dirs: Map<string, string>;
  errors: { dir: string; message: string }[];
}

/** Reads and validates every packs/<dir>/pack.json. Invalid packs are skipped and reported. */
export function loadPacks(packsDir: string): LoadedPacks {
  const packs = new Map<string, Pack>();
  const dirs = new Map<string, string>();
  const errors: LoadedPacks['errors'] = [];
  if (!existsSync(packsDir))
    return { packs, dirs, errors: [{ dir: packsDir, message: 'pasta de packs não existe' }] };

  for (const d of readdirSync(packsDir, { withFileTypes: true })) {
    if (!d.isDirectory()) continue;
    const file = join(packsDir, d.name, 'pack.json');
    if (!existsSync(file)) continue;
    try {
      const parsed = packSchema.safeParse(JSON.parse(readFileSync(file, 'utf8')));
      if (!parsed.success) {
        errors.push({
          dir: d.name,
          message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
        });
      } else if (packs.has(parsed.data.id)) {
        errors.push({ dir: d.name, message: `id repetido: ${parsed.data.id}` });
      } else {
        packs.set(parsed.data.id, withPlaytimeSelos(parsed.data));
        dirs.set(parsed.data.id, d.name);
      }
    } catch (e) {
      errors.push({ dir: d.name, message: (e as Error).message });
    }
  }
  return { packs, dirs, errors };
}

/** Upserts game and selo rows from the packs. Selos missing from a pack keep their history but become inactive. */
export function syncPacks(db: DB, packs: Map<string, Pack>): void {
  const upsertGame = db.prepare(
    `INSERT INTO game (id, title, pack_version) VALUES (@id, @title, @version)
     ON CONFLICT(id) DO UPDATE SET title = excluded.title, pack_version = excluded.pack_version`,
  );
  const deactivate = db.prepare('UPDATE selo SET active = 0 WHERE game_id = ?');
  const upsertSelo = db.prepare(
    `INSERT INTO selo (game_id, id, name, description, rarity, category, glyph, hidden, active)
     VALUES (@gameId, @id, @name, @description, @rarity, @category, @glyph, @hidden, 1)
     ON CONFLICT(game_id, id) DO UPDATE SET name = excluded.name, description = excluded.description,
       rarity = excluded.rarity, category = excluded.category, glyph = excluded.glyph,
       hidden = excluded.hidden, active = 1`,
  );

  db.transaction(() => {
    for (const pack of packs.values()) {
      upsertGame.run({ id: pack.id, title: pack.title, version: pack.version });
      deactivate.run(pack.id);
      for (const s of pack.selos) {
        upsertSelo.run({
          gameId: pack.id,
          id: s.id,
          name: s.name,
          description: s.description,
          rarity: s.rarity,
          category: s.category,
          glyph: s.glyph,
          hidden: s.hidden ? 1 : 0,
        });
      }
    }
  })();
}
