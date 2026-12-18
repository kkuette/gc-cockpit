// Marque de vérification de l'image (#87) : l'empreinte suit le contenu des sources jugées par les tests, pas les dates ni le reste du dépôt.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { ecrireMarque, empreinteSources, FICHIER_MARQUE, marqueValide } from '../../outils/marque.ts';

const racine = mkdtempSync(join(tmpdir(), 'gc-marque-'));
after(() => rmSync(racine, { recursive: true, force: true }));
const CLI = join(import.meta.dirname, '..', '..', 'outils', 'marque.ts');

function depot(nom: string): string {
  const d = join(racine, nom);
  for (const [f, t] of [['package.json', '{}'], ['serveur/src/a.ts', 'a'], ['modules/m/test/t.test.ts', 't'], ['node_modules/x/i.js', 'x'], ['README.md', 'r']]) {
    mkdirSync(join(d, f, '..'), { recursive: true });
    writeFileSync(join(d, f), t);
  }
  return d;
}
const cli = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, NODE_TEST_CONTEXT: undefined } });

describe('marque de vérification (gc-cockpit#87)', () => {
  it('écrite puis relue : valable ; absente, illisible ou au mauvais format : pas de marque', () => {
    const d = depot('a');
    assert.equal(marqueValide(d), undefined);
    const m = ecrireMarque(d);
    assert.equal(marqueValide(d), m.empreinte);
    assert.deepEqual(Object.keys(JSON.parse(readFileSync(join(d, FICHIER_MARQUE), 'utf8'))).sort(), ['empreinte', 'node', 'tests']);
    writeFileSync(join(d, FICHIER_MARQUE), '{"empreinte":"abc"}');
    assert.equal(marqueValide(d), undefined);
    writeFileSync(join(d, FICHIER_MARQUE), '[]');
    assert.equal(marqueValide(d), undefined);
  });

  it('l’empreinte suit le contenu des sources et des tests ; pas les dates, node_modules, coque, README ni la marque elle-même', () => {
    const d = depot('b');
    const e = empreinteSources(d);
    utimesSync(join(d, 'serveur/src/a.ts'), new Date(0), new Date(0));
    writeFileSync(join(d, 'node_modules/x/i.js'), 'autre');
    mkdirSync(join(d, 'coque'), { recursive: true });
    writeFileSync(join(d, 'coque/index.html'), 'x');
    writeFileSync(join(d, 'README.md'), 'autre');
    ecrireMarque(d);
    assert.equal(empreinteSources(d), e);
    writeFileSync(join(d, 'modules/m/test/t.test.ts'), 'T');
    assert.notEqual(empreinteSources(d), e);
    writeFileSync(join(d, 'modules/m/test/t.test.ts'), 't');
    assert.equal(empreinteSources(d), e);
    // un même contenu sous un autre nom n'est pas le même dépôt
    rmSync(join(d, 'serveur/src/a.ts'));
    writeFileSync(join(d, 'serveur/src/b.ts'), 'a');
    assert.notEqual(empreinteSources(d), e);
  });

  it('ligne de commande : ecrire, lire (code 0), source changée (code 1), usage (code 2)', () => {
    const d = depot('c');
    assert.equal(cli('lire', d).status, 1);
    const w = cli('ecrire', d);
    assert.equal(w.status, 0);
    assert.match(w.stdout, /^marque écrite : [0-9a-f]{12}\n$/);
    assert.equal(cli('lire', d).status, 0);
    writeFileSync(join(d, 'serveur/src/a.ts'), 'changé');
    const r = cli('lire', d);
    assert.equal(r.status, 1);
    assert.match(r.stdout, /marque absente ou périmée/);
    assert.equal(cli('autre').status, 2);
  });
});
