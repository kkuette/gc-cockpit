// Régénère fixtures/reference-93.json (voir reference-93.ts : à lancer sur 9d4f632, jamais pour faire passer un test).
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capturerReference } from './reference-93.ts';

const racine = mkdtempSync(join(tmpdir(), 'maire-reference-'));
try {
  const r = await capturerReference(racine);
  const sortie = new URL('./fixtures/reference-93.json', import.meta.url);
  writeFileSync(sortie, JSON.stringify(r, null, 2) + '\n');
  process.stdout.write(`écrit ${sortie.pathname}\n`);
} finally {
  rmSync(racine, { recursive: true, force: true });
}
process.exit(0);
