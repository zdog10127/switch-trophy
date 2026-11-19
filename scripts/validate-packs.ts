// Validates every packs/<dir>/pack.json against both the zod schema and schema/pack.schema.json.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import Ajv2020 from 'ajv/dist/2020.js';
import { packSchema } from '@trofeus/shared';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const packsDir = join(root, 'packs');
const jsonSchema = JSON.parse(readFileSync(join(root, 'schema/pack.schema.json'), 'utf8'));
const ajv = new Ajv2020.default({ allErrors: true, strict: false });
const validateJson = ajv.compile(jsonSchema);

let failed = 0;
const ids = new Map<string, string>();
const dirs = readdirSync(packsDir, { withFileTypes: true }).filter((d) => d.isDirectory());

for (const d of dirs) {
  const file = join(packsDir, d.name, 'pack.json');
  if (!existsSync(file)) continue;
  const data = JSON.parse(readFileSync(file, 'utf8'));
  const errors: string[] = [];

  if (!validateJson(data)) {
    for (const e of validateJson.errors ?? [])
      errors.push(`json-schema ${e.instancePath || '/'} ${e.message}`);
  }
  const z = packSchema.safeParse(data);
  if (!z.success) {
    for (const i of z.error.issues) errors.push(`zod ${i.path.join('.')}: ${i.message}`);
  }
  if (typeof data.id === 'string') {
    const other = ids.get(data.id);
    if (other) errors.push(`id "${data.id}" repetido em ${other}`);
    ids.set(data.id, d.name);
  }

  if (errors.length) {
    failed++;
    console.error(`✗ ${d.name}`);
    for (const e of errors) console.error(`    ${e}`);
  } else {
    console.log(`✓ ${d.name} (${data.id}, ${data.selos.length} selos)`);
  }
}

if (failed) {
  console.error(`\n${failed} pack(s) inválido(s).`);
  process.exit(1);
}
console.log(`\n${dirs.length} packs válidos.`);
