// Creates detector/.venv and installs the detector with OCR and test extras.
import { spawnSync } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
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

/** The OCR (rapidocr) needs Python 3.11 or 3.12: newer ones have no wheels yet. */
function pickPython() {
  const tries = win
    ? [['py', ['-3.11']], ['py', ['-3.12']], ['python', []]]
    : [['python3.11', []], ['python3.12', []], ['python3', []]];
  for (const [cmd, pre] of tries) {
    const r = spawnSync(cmd, [...pre, '-c', 'import sys; print(sys.version_info[:2] in ((3, 11), (3, 12)))'], {
      encoding: 'utf8',
    });
    if (r.status === 0 && r.stdout.trim() === 'True') return [cmd, pre];
  }
  console.error('Instale o Python 3.11 ou 3.12 (o OCR ainda não funciona no Python 3.13 ou mais novo).');
  process.exit(1);
}

if (existsSync(venvPy)) {
  const v = spawnSync(venvPy, ['-c', 'import sys; print(sys.version_info[:2] in ((3, 11), (3, 12)))'], {
    encoding: 'utf8',
  });
  if (v.stdout.trim() !== 'True') {
    console.log('> o .venv usa um Python sem suporte ao OCR: recriando');
    rmSync(join(dir, '.venv'), { recursive: true, force: true });
  }
}
if (!existsSync(venvPy)) {
  const [py, pre] = pickPython();
  run(py, [...pre, '-m', 'venv', '.venv']);
}
run(venvPy, ['-m', 'pip', 'install', '--upgrade', 'pip']);
run(venvPy, ['-m', 'pip', 'install', '-e', '.[ocr,dev]']);
console.log('\nDetector pronto. Configure o OBS na tela "Detector" do hub.');
