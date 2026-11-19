// Creates detector/.venv and installs the detector with OCR and test extras.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dir = join(root, 'detector');
const win = process.platform === 'win32';
const venvPy = join(dir, '.venv', win ? 'Scripts/python.exe' : 'bin/python');

function run(cmd, args) {
  console.log(`> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { cwd: dir, stdio: 'inherit' });
  if (r.status !== 0) process.exit(r.status ?? 1);
}

if (!existsSync(venvPy)) {
  const py = win ? 'python' : 'python3';
  run(py, ['-m', 'venv', '.venv']);
}
run(venvPy, ['-m', 'pip', 'install', '--upgrade', 'pip']);
run(venvPy, ['-m', 'pip', 'install', '-e', '.[ocr,dev]']);
console.log('\nDetector pronto. Configure o OBS na tela "Detector" do hub.');
