// Le cliquet d'entretien (gc-cockpit#123, `npm run entretien`), jouée par `npm test`.
// PROUVE : la copie du script (`entretien/cliquet.py`) est celle de la référence, à sa seconde ligne près ; `compter` ne compte qu'une fois une fonction
// au-dessus des deux seuils, refuse un message d'analyse ou d'une autre règle ; la vraie configuration `entretien/eslint.config.js` compte à 100 lignes
// et à la complexité 20 (bornes comprises) ; un outil qui n'a pas tourné ne rend pas des comptes vides.
// NE PROUVE PAS le script lui-même (il vit dans son dépôt propriétaire), ni le relevé de `entretien/comptes.json` : `npm run entretien` le joue.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { before, describe, it } from 'node:test';
import { ESLint, type Linter } from 'eslint';
import { compter, mesurer, versionVerrouillee } from '../../entretien/fonctions.ts';
import { RACINE } from './aide.ts';

// La copie ne se modifie pas ici : l'empreinte est celle du script de référence, sans sa seconde ligne (celle qui dit d'où il vient).
const EMPREINTE_COPIE = '7e35f318d297793571d187242fdca38d053f44801be0e45116461e72cac55625';
const COMMIT_ORIGINE = '855b9796fa22b1ada3d40a2d5dbd9a87c0689cbf';

describe('la copie du script de cliquet', () => {
  it('rend l\'empreinte de la référence une fois sa seconde ligne retirée, et dit son commit d\'origine', () => {
    const octets = readFileSync(join(RACINE, 'entretien', 'cliquet.py'));
    const fin1 = octets.indexOf(0x0a);
    const fin2 = octets.indexOf(0x0a, fin1 + 1);
    const sansLigne2 = Buffer.concat([octets.subarray(0, fin1 + 1), octets.subarray(fin2 + 1)]);
    assert.equal(createHash('sha256').update(sansLigne2).digest('hex'), EMPREINTE_COPIE);
    assert.equal(octets.subarray(0, fin1).toString(), '#!/usr/bin/env python3');
    const ligne2 = octets.subarray(fin1 + 1, fin2).toString();
    assert.ok(ligne2.startsWith('# ') && ligne2.includes(COMMIT_ORIGINE), ligne2);
  });
});

const message = (ruleId: string | null, line: number, extra: Partial<Linter.LintMessage> = {}): Linter.LintMessage =>
  ({ ruleId, severity: 2, message: 'm', line, column: 1, endLine: line + 5, endColumn: 2, ...extra });
const resultat = (chemin: string, messages: Linter.LintMessage[], suppressedMessages: Linter.SuppressedLintMessage[] = []): ESLint.LintResult =>
  ({ filePath: join(RACINE, chemin), messages, suppressedMessages }) as ESLint.LintResult;

describe('compter', () => {
  it('compte une fois une fonction que les deux règles signalent à la même tête, deux fois deux têtes', () => {
    const memeTete = [message('max-lines-per-function', 3), message('complexity', 3)];
    assert.deepEqual(compter([resultat('a/x.ts', memeTete)], RACINE), { 'a/x.ts': 1 });
    assert.deepEqual(compter([resultat('a/x.ts', [...memeTete, message('complexity', 40)])], RACINE), { 'a/x.ts': 2 });
    // Deux fonctions sur la même ligne ne se distinguent que par leur colonne.
    assert.deepEqual(compter([resultat('a/x.ts', [...memeTete, message('complexity', 3, { column: 30 })])], RACINE), { 'a/x.ts': 2 });
  });

  it('ne rend que les fichiers qui ont une fonction, par chemin relatif à « / » et clés triées', () => {
    const rendu = compter([resultat('b/y.ts', [message('complexity', 1)]), resultat('a/propre.ts', []), resultat('a/x.ts', [message('complexity', 1)])], RACINE);
    assert.deepEqual(Object.entries(rendu), [['a/x.ts', 1], ['b/y.ts', 1]]);
  });

  it('refuse un fichier que eslint n\'a pas pu analyser', () => {
    assert.throws(() => compter([resultat('a/x.ts', [message(null, 1, { fatal: true, message: 'Parsing error' })])], RACINE), /a\/x\.ts.*Parsing error/);
  });

  it('refuse un message d\'une autre règle, ou sans règle : la configuration n\'est pas celle qu\'on croit', () => {
    assert.throws(() => compter([resultat('a/x.ts', [message('no-unused-vars', 1)])], RACINE), /no-unused-vars/);
    assert.throws(() => compter([resultat('a/x.ts', [message(null, 1)])], RACINE), /sans règle/);
  });
});

// Une fonction de `lignes` lignes (sans lignes vides ni commentaires) et de complexité 1 + `branches`.
const fonction = (lignes: number, branches: number): string =>
  [
    'export function f(x: number): number {',
    ...Array.from({ length: branches }, () => '  if (x) x++;'),
    ...Array.from({ length: lignes - 3 - branches }, () => '  x++;'),
    '  return x;',
    '}',
  ].join('\n');

describe('les seuils de entretien/eslint.config.js, contre le vrai eslint', () => {
  let eslint: ESLint;
  before(() => {
    // Une seule instance : charger la configuration du dépôt coûte.
    eslint = new ESLint({ cwd: RACINE, overrideConfigFile: join(RACINE, 'entretien', 'eslint.config.js') });
  });
  const compterTexte = async (code: string): Promise<number> =>
    compter(await eslint.lintText(code, { filePath: join(RACINE, 'modules', 'x', 'essai.ts') }), RACINE)['modules/x/essai.ts'] ?? 0;

  it('compte une fonction de complexité 21, pas de 20', async () => {
    assert.equal(await compterTexte(fonction(30, 20)), 1);
    assert.equal(await compterTexte(fonction(30, 19)), 0);
  });

  it('compte une fonction de 101 lignes, pas de 100', async () => {
    assert.equal(await compterTexte(fonction(101, 0)), 1);
    assert.equal(await compterTexte(fonction(100, 0)), 0);
  });

  it('compte une fois une fonction qui dépasse les deux seuils', async () => {
    assert.equal(await compterTexte(fonction(101, 20)), 1);
  });

  it('compte une fonction qu\'un eslint-disable fait taire : elle existe et dépasse le seuil', async () => {
    assert.equal(await compterTexte(`// eslint-disable-next-line complexity\n${fonction(30, 20)}`), 1);
    assert.equal(await compterTexte(`// eslint-disable-next-line max-lines-per-function\n${fonction(101, 0)}`), 1);
    // Le même eslint-disable sur une fonction qui dépasse les deux seuils ne la compte qu'une fois.
    assert.equal(await compterTexte(`// eslint-disable-next-line complexity, max-lines-per-function\n${fonction(101, 20)}`), 1);
  });
});

describe('un outil qui n\'a pas tourné ne rend pas des comptes vides', () => {
  it('mesurer rejette une configuration qui ne se charge pas', async () => {
    const dossier = mkdtempSync(join(tmpdir(), 'entretien-'));
    try {
      const configuration = join(dossier, 'eslint.config.js');
      writeFileSync(configuration, 'export default [');
      // Le motif exclut le rejet de la garde de version : cet essai ne passe que pour sa raison.
      await assert.rejects(mesurer(RACINE, configuration), (e: Error) => !/npm ci/.test(e.message));
    } finally {
      rmSync(dossier, { recursive: true, force: true });
    }
  });

  it('mesurer rejette un eslint installé qui n\'est pas celui du verrou', async () => {
    const dossier = mkdtempSync(join(tmpdir(), 'entretien-'));
    try {
      writeFileSync(join(dossier, 'package-lock.json'), JSON.stringify({ packages: { 'node_modules/eslint': { version: '0.0.0' } } }));
      await assert.rejects(mesurer(dossier, join(dossier, 'eslint.config.js')), /0\.0\.0.*npm ci/);
    } finally {
      rmSync(dossier, { recursive: true, force: true });
    }
  });

  it('versionVerrouillee lève quand le verrou ne donne pas eslint', () => {
    assert.throws(() => versionVerrouillee({}), /version d'eslint/);
    assert.equal(versionVerrouillee({ packages: { 'node_modules/eslint': { version: '1.2.3' } } }), '1.2.3');
  });
});
