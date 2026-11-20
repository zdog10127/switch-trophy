// Imports the user's OWN images (crown and selo art) in bulk into packs/<dir>/arte/ (git-ignored, local only).
//
//   pnpm art:importar <pasta> [--dry-run] [--packs <pasta-de-packs>]
//
// Layouts accepted inside <pasta>:
//   luigis-mansion-3.png                     -> crown ("coroa") of that game
//   luigis-mansion-3__check-in.png           -> selo "check-in" of that game
//   luigis-mansion-3/coroa.png               -> crown, inside a folder named after the game
//   luigis-mansion-3/check-in.png            -> selo, inside the same folder
// The game name may be the pack folder, the pack id or the title (accents, case and punctuation ignored).
// Only PNG, JPEG and WebP (checked by content, not by extension), up to 3 MB, like the hub's upload.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative as pathRelative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const dry = args.includes('--dry-run');
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const packsDir = resolve(flag('--packs') ?? join(root, 'packs'));
const sourceArg = args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--packs');
if (!sourceArg) {
  console.error('Uso: pnpm art:importar <pasta com as imagens> [--dry-run]');
  process.exit(2);
}
const source = resolve(sourceArg);
if (!existsSync(source) || !statSync(source).isDirectory()) {
  console.error(`Pasta não encontrada: ${source}`);
  process.exit(2);
}

const FORMATS = [
  {
    ext: 'png',
    magic: (b: Buffer) =>
      b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  },
  { ext: 'jpg', magic: (b: Buffer) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    ext: 'webp',
    magic: (b: Buffer) =>
      b.subarray(0, 4).toString('ascii') === 'RIFF' && b.subarray(8, 12).toString('ascii') === 'WEBP',
  },
] as const;
const MAX_BYTES = 3 * 1024 * 1024;

const norm = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '');

interface PackInfo {
  dir: string;
  id: string;
  title: string;
  selos: Set<string>;
  keys: string[];
}
const packs: PackInfo[] = [];
for (const d of readdirSync(packsDir, { withFileTypes: true })) {
  const file = join(packsDir, d.name, 'pack.json');
  if (!d.isDirectory() || !existsSync(file)) continue;
  const p = JSON.parse(readFileSync(file, 'utf8')) as { id: string; title: string; selos: { id: string }[] };
  const short = p.title.replace(/^the legend of /i, '');
  packs.push({
    dir: d.name,
    id: p.id,
    title: p.title,
    selos: new Set(p.selos.map((s) => s.id)),
    keys: [...new Set([norm(d.name), norm(p.id), norm(p.title), norm(short)])].filter(Boolean),
  });
}

/** Exact match on the folder, id or title; otherwise a unique "contains" match of at least 5 characters. */
function findPack(name: string): { pack?: PackInfo; why?: string } {
  const n = norm(name);
  if (!n) return { why: 'nome vazio' };
  const exact = packs.filter((p) => p.keys.includes(n));
  if (exact.length === 1) return { pack: exact[0] };
  if (exact.length > 1) return { why: `ambíguo: ${exact.map((p) => p.dir).join(', ')}` };
  if (n.length >= 5) {
    const loose = packs.filter((p) => p.keys.some((k) => k.includes(n) || (k.length >= 5 && n.includes(k))));
    if (loose.length === 1) return { pack: loose[0] };
    if (loose.length > 1) return { why: `ambíguo: ${loose.map((p) => p.dir).join(', ')}` };
  }
  return { why: 'nenhum álbum com esse nome' };
}

interface Job {
  file: string;
  game: string;
  art: string;
}
const jobs: Job[] = [];
const IMG = new Set(['.png', '.jpg', '.jpeg', '.webp']);
for (const e of readdirSync(source, { withFileTypes: true })) {
  const full = join(source, e.name);
  if (e.isFile() && IMG.has(extname(e.name).toLowerCase())) {
    const stem = basename(e.name, extname(e.name));
    const [game, selo] = stem.split('__');
    jobs.push({ file: full, game: game!, art: selo || 'coroa' });
  } else if (e.isDirectory()) {
    for (const f of readdirSync(full, { withFileTypes: true })) {
      if (f.isFile() && IMG.has(extname(f.name).toLowerCase()))
        jobs.push({ file: join(full, f.name), game: e.name, art: basename(f.name, extname(f.name)) });
    }
  }
}

let ok = 0;
let skipped = 0;
for (const j of jobs) {
  const label = relative(j.file);
  const { pack, why } = findPack(j.game);
  if (!pack) {
    console.log(`✗ ${label}: ${why}`);
    skipped++;
    continue;
  }
  if (j.art !== 'coroa' && !pack.selos.has(j.art)) {
    console.log(`✗ ${label}: ${pack.dir} não tem o selo "${j.art}"`);
    skipped++;
    continue;
  }
  const buf = readFileSync(j.file);
  if (buf.length > MAX_BYTES) {
    console.log(`✗ ${label}: maior que 3 MB`);
    skipped++;
    continue;
  }
  const fmt = FORMATS.find((f) => f.magic(buf));
  if (!fmt) {
    console.log(`✗ ${label}: não é PNG, JPEG nem WebP de verdade`);
    skipped++;
    continue;
  }
  const outDir = join(packsDir, pack.dir, 'arte');
  if (!dry) {
    mkdirSync(outDir, { recursive: true });
    for (const f of FORMATS) rmSync(join(outDir, `${j.art}.${f.ext}`), { force: true });
    writeFileSync(join(outDir, `${j.art}.${fmt.ext}`), buf);
  }
  console.log(`✓ ${label} -> ${pack.dir}/arte/${j.art}.${fmt.ext}${dry ? ' (simulação)' : ''}`);
  ok++;
}

function relative(f: string): string {
  return pathRelative(source, f);
}

console.log(`\n${ok} imagem(ns) ${dry ? 'seriam importadas' : 'importadas'}, ${skipped} ignorada(s).`);
if (!jobs.length) console.log('Nenhuma imagem PNG, JPG ou WebP na pasta.');
if (ok && !dry) console.log('Recarregue o hub (F5) para ver a arte nova.');
process.exit(ok === 0 && jobs.length > 0 ? 1 : 0);
