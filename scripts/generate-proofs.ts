// Writes a first draft of each selo's "proof" (what shows on screen when it is done) with a language model.
//
//   pnpm selos:receitas <pasta-do-pack | id> [--force] [--dry-run]
//
// The model comes from the environment like the automatic packs do (TROFEUS_LLM, ANTHROPIC_API_KEY, OPENAI_API_KEY,
// else Ollama on this PC with OLLAMA_MODEL). Only the game's title and the selo names and descriptions are sent:
// no frame, nothing about you. Without --force, selos that already have a proof are left alone. Read the result in
// pack.json: a model can be wrong about what a game writes.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { providerFromEnv } from '../packages/server/src/autoPack';
import {
  parseProofReply,
  proofPrompt,
  selosNeedingProof,
  type ProofSelo,
} from '../packages/server/src/proofs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const force = args.includes('--force');
const dry = args.includes('--dry-run');
const target = args.find((a) => !a.startsWith('--'));
if (!target) {
  console.error('Uso: pnpm selos:receitas <pasta-do-pack | id> [--force] [--dry-run]');
  process.exit(2);
}

const dirs = readdirSync(join(root, 'packs'), { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(root, 'packs', d.name, 'pack.json')))
  .map((d) => d.name);
const dir =
  dirs.find((d) => d === target) ??
  dirs.find((d) => JSON.parse(readFileSync(join(root, 'packs', d, 'pack.json'), 'utf8')).id === target);
if (!dir) {
  console.error(`Pack não encontrado: ${target}. Disponíveis: ${dirs.join(', ')}`);
  process.exit(2);
}

const file = join(root, 'packs', dir, 'pack.json');
const pack = JSON.parse(readFileSync(file, 'utf8')) as {
  title: string;
  selos: (ProofSelo & Record<string, unknown>)[];
};
const todo = selosNeedingProof(pack.selos, force);
if (!todo.length) {
  console.log(
    'Nada a fazer: todos os selos que dá para provar pela tela já têm receita (use --force para refazer).',
  );
  process.exit(0);
}

const provider = providerFromEnv();
if (!provider?.ask) {
  console.error('Nenhum modelo configurado (TROFEUS_LLM=off).');
  process.exit(1);
}
console.log(`${pack.title}: pedindo ${todo.length} receita(s) a ${provider.name}…`);
const reply = await provider.ask(proofPrompt(pack.title, todo));
const proofs = parseProofReply(reply, todo);
let n = 0;
for (const s of pack.selos) {
  const p = proofs[s.id];
  if (!p) continue;
  console.log(`- ${s.id}: ${p}`);
  if (!dry) s.proof = p;
  n++;
}
console.log(
  `\n${n} de ${todo.length} receita(s) ${dry ? 'geradas (simulação, nada gravado)' : 'gravadas em ' + file}.`,
);
if (n && !dry) writeFileSync(file, JSON.stringify(pack, null, 2) + '\n', 'utf8');
if (n < todo.length) console.log(`${todo.length - n} sem resposta confiável: ficam sem receita.`);
