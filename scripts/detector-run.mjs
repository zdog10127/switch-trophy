// Runs the detector venv's Python with the given arguments, from detector/.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = join(dirname(fileURLToPath(import.meta.url)), '..', 'detector');
const py = join(dir, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
if (!existsSync(py)) {
  console.error('Ambiente do detector não encontrado. Rode: pnpm detector:setup');
  process.exit(1);
}
const r = spawnSync(py, process.argv.slice(2), { cwd: dir, stdio: 'inherit' });
process.exit(r.status ?? 1);
