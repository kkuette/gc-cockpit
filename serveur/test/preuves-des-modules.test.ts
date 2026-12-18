// Preuves qui lisent des fichiers du cœur et ne peuvent donc pas vivre dans `modules/*/test` (gc-cockpit#118) : installé, un module vit loin du
// dépôt, et l'installeur rejoue ses essais dans une copie du module seul (`outils/installation.ts`, `serveur/test/modules-isoles.garde.ts`).
// Un essai de module qui a besoin d'un fichier du cœur vit donc ici, ou lit ce fichier dans un `it` qui saute, motif écrit, quand il est absent.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';

describe('preuves des modules : la recette 1 de #93 (module maire, colonne)', () => {
  // Prouvait : `modules/maire/test/colonne.test.ts` (#101), sauté hors dépôt sous le motif « vite absent » alors que cette preuve n'en dépend pas.
  // Prouve : la même chose, côté cœur, jamais sautée.
  it('la recette 1 de #93 est dans securite.test.ts, intacte (aucune ligne retirée par #101 : voir git diff 1fce26c)', () => {
    const texte = readFileSync(join(import.meta.dirname, 'securite.test.ts'), 'utf8');
    assert.match(texte, /recette 1 : envoyer, interrompre, touches, annuler_claude et modifier_claude vers maire-1 ne touchent rien chez maire-2 ni maire-3/);
  });
});

// R-3 (reprise de #118) : les fichiers du cœur que des essais de module lisent SOUS SAUT. Dans la copie du module seul que fait l'installeur, ces
// fichiers n'existent pas et l'essai se saute (motif « sources du cœur absentes : essai joué par `npm test` du dépôt »). Dans le dépôt, le même
// saut se déclenche aussi quand le fichier est renommé ou déplacé : la CI reste verte, l'essai de #106, #116 ou du lecteur disparaît en silence
// (rejoué par la première revue : 5 essais sautés, 0 échec). Ces `it` ne sautent JAMAIS : ils sont la seule preuve, dans le dépôt, que les fichiers lus existent.
// Les `import type` de `../../../serveur/src/*.ts` (contrat, protocole) ne lisent rien : le typage est retiré au chargement ; les racines vite
// (`root: ici('../../..')`) se sautent sur « vite absent », autre mécanisme ; `'../../../etc/évasion.txt'` (pieces.test.ts) est une chaîne de donnée.
const RACINE_DEPOT = join(import.meta.dirname, '..', '..');
const LECTEURS: Record<string, string[]> = {
  'maire/test/bornes.test.ts': ['serveur/src/registre.ts', 'web/src/coeur/bus.ts'],
  'maire/test/relance.test.ts': ['serveur/src/registre.ts'],
  'documents/test/web.test.ts': ['web/src/coque.css', 'web/src/coeur/filtre-projet.ts'],
};
const DONNEES = new Set(['maire/test/pieces.test.ts']); // `'../../../etc/évasion.txt'` : une chaîne que l'essai donne à `envoyer`, jamais un fichier lu

const essaisDeModules = (): string[] =>
  readdirSync(join(RACINE_DEPOT, 'modules'), { recursive: true })
    .map(String)
    .filter((f) => /^[^/]+\/test\/.+\.tsx?$/.test(f) && !f.includes('/fixtures/'))
    .sort();
// Le texte sans les lignes de commentaire entières ni les `import type …` (effacés au chargement : ils ne lisent rien).
const lu = (f: string): string =>
  readFileSync(join(RACINE_DEPOT, 'modules', f), 'utf8')
    .split('\n')
    .filter((l) => !/^\s*\/\//.test(l) && !/^\s*import type\b/.test(l))
    .join('\n');
const CHEMIN_DU_COEUR = /(?:\.\.\/\.\.\/\.\.\/|['"`])((?:serveur|web|outils)\/[\w./-]+\.[a-z]+)/g;

describe('preuves des modules : les fichiers du cœur lus sous saut existent (R-3)', () => {
  for (const [lecteur, fichiers] of Object.entries(LECTEURS)) {
    for (const f of fichiers) {
      it(`${f} existe : modules/${lecteur} le lit sous saut et se sauterait en silence sans lui`, () => {
        assert.ok(existsSync(join(RACINE_DEPOT, f)), `${f} manque : modules/${lecteur} ne le lit plus, il saute en silence (renommé ou déplacé ? mettre l'essai et cette liste d'accord)`);
      });
    }
  }

  it('aucun essai de module ne lit un fichier du cœur sans être dans la liste ci-dessus (un essai nouveau sous saut ne sort pas de la garde)', () => {
    const lecteurs = essaisDeModules().filter((f) => /\.\.\/\.\.\/\.\.\//.test(lu(f)) && !DONNEES.has(f));
    assert.deepEqual(lecteurs, Object.keys(LECTEURS).sort(), 'liste des essais de module qui lisent hors du module (`../../../`) : à mettre d\'accord avec LECTEURS');
  });

  it('chaque lecteur ne lit que les fichiers du cœur que la liste dit, et la liste n’en dit pas de trop', () => {
    for (const [lecteur, fichiers] of Object.entries(LECTEURS)) {
      const vus = [...new Set([...lu(lecteur).matchAll(CHEMIN_DU_COEUR)].map((m) => m[1]!))].sort();
      assert.deepEqual(vus, [...fichiers].sort(), `modules/${lecteur} : fichiers du cœur nommés dans l'essai et liste LECTEURS ne sont plus d'accord`);
    }
  });

  it('la déduction ne passe pas à vide : elle trouve les trois lecteurs et écarte les données et les types', () => {
    const tous = essaisDeModules();
    assert.ok(tous.length > 100, `les essais de module sont trouvés (${tous.length})`);
    for (const l of Object.keys(LECTEURS)) assert.ok(tous.includes(l), `${l} introuvable`);
    assert.ok(/\.\.\/\.\.\/\.\.\/etc\//.test(lu('maire/test/pieces.test.ts')), 'la chaîne de donnée de pieces.test.ts est toujours là : DONNEES est utile');
    assert.ok(readFileSync(join(RACINE_DEPOT, 'modules', 'city/test/projets.test.ts'), 'utf8').includes("import type { Projet } from '../../../serveur/src/contrat.ts'"), 'un import de type existe : il est écarté');
    assert.ok(!/\.\.\/\.\.\/\.\.\//.test(lu('city/test/projets.test.ts')), 'et la déduction l’écarte');
  });
});
