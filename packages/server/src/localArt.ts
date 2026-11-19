import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Pack } from '@trofeus/shared';
import { HttpError } from './service';

/**
 * The user's own art for a game's crown ("coroa") or any of its selos, kept LOCALLY in
 * packs/<dir>/arte/<name>.<ext> (git-ignored, never distributed).
 * Only raster images are accepted: an SVG can carry scripts and is served from our own origin.
 */
const FORMATS = [
  {
    ext: 'png',
    type: 'image/png',
    magic: (b: Buffer) =>
      b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  { ext: 'jpg', type: 'image/jpeg', magic: (b: Buffer) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    ext: 'webp',
    type: 'image/webp',
    magic: (b: Buffer) =>
      b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
] as const;

const MAX_BYTES = 3 * 1024 * 1024;

export function createLocalArt(packsDir: string, dirs: Map<string, string>, packs: Map<string, Pack>) {
  /** Only "coroa" or a selo id that exists in the pack: names never come straight from the client. */
  const checkName = (gameId: string, name: string) => {
    if (name === 'coroa') return name;
    if (!packs.get(gameId)?.selos.some((s) => s.id === name))
      throw new HttpError(404, `selo não encontrado: ${name}`);
    return name;
  };

  const folder = (gameId: string) => {
    const d = dirs.get(gameId);
    if (!d) throw new HttpError(404, `jogo não encontrado: ${gameId}`);
    return join(packsDir, d, 'arte');
  };

  const find = (gameId: string, name: string) => {
    const dir = dirs.has(gameId) ? folder(gameId) : null;
    if (!dir) return null;
    for (const f of FORMATS) {
      const file = join(dir, `${name}.${f.ext}`);
      if (existsSync(file)) return { file, type: f.type };
    }
    return null;
  };

  return {
    /** URL for the hub/overlay, with the file time so browsers pick up a new image. */
    url(gameId: string, name: string): string | null {
      const f = find(gameId, name);
      return f
        ? `/arte/${encodeURIComponent(gameId)}/${encodeURIComponent(name)}?v=${Math.round(statSync(f.file).mtimeMs)}`
        : null;
    },

    read(gameId: string, name: string) {
      const f = find(gameId, checkName(gameId, name));
      if (!f) throw new HttpError(404, 'sem arte própria');
      return { body: readFileSync(f.file), type: f.type };
    },

    save(gameId: string, name: string, dataUrl: string) {
      checkName(gameId, name);
      const m = /^data:image\/[\w+.-]+;base64,(.+)$/s.exec(dataUrl);
      if (!m) throw new HttpError(400, 'envie a imagem como PNG, JPEG ou WebP');
      const buf = Buffer.from(m[1]!, 'base64');
      if (buf.length === 0) throw new HttpError(400, 'imagem vazia');
      if (buf.length > MAX_BYTES) throw new HttpError(413, 'imagem grande demais (máximo 3 MB)');
      const format = FORMATS.find((f) => f.magic(buf));
      if (!format) throw new HttpError(415, 'formato não aceito: use PNG, JPEG ou WebP (SVG não é aceito)');
      const dir = folder(gameId);
      mkdirSync(dir, { recursive: true });
      for (const f of FORMATS) rmSync(join(dir, `${name}.${f.ext}`), { force: true });
      writeFileSync(join(dir, `${name}.${format.ext}`), buf);
      return { url: this.url(gameId, name) };
    },

    remove(gameId: string, name: string) {
      checkName(gameId, name);
      const dir = folder(gameId);
      for (const f of FORMATS) rmSync(join(dir, `${name}.${f.ext}`), { force: true });
      return { url: null };
    },
  };
}
