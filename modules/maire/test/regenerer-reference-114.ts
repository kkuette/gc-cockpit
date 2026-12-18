// Régénère `fixtures/reference-114.json` : à n'exécuter QUE sur le code de `002718c` (worktree jetable, voir reference-114.ts).
//   node modules/maire/test/regenerer-reference-114.ts
// Un essai à la fois (pod de 2 cœurs, 2 Gio) : les deux variantes se capturent l'une après l'autre.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capturerReference114 } from './reference-114.ts';

const sortie = new URL('./fixtures/reference-114.json', import.meta.url);
const racine = mkdtempSync(join(tmpdir(), 'ref114-'));
try {
  const out: Record<string, unknown> = {};
  for (const v of ['base', 'acces'] as const) {
    const d = join(racine, v);
    mkdirSync(d);
    out[v] = await capturerReference114(d, v);
  }
  writeFileSync(sortie, JSON.stringify(out, null, 2) + '\n');
  console.log(`écrit : ${sortie.pathname}`);
} finally {
  rmSync(racine, { recursive: true, force: true });
}
