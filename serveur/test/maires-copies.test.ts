// `maires.ts` (#94, D-11) : les trois copies (planches, questions, city) sont égales à l'octet, et leurs constantes sont celles du
// cœur (`serveur/src/projets.ts`) et du module maire (`modules/maire/identite.ts`, modèle par défaut de `serveur.ts`). Ce test vit
// ici, et non dans `modules/*/test`, parce qu'il importe des VALEURS du cœur et d'autres modules : un test de module tourne dans
// une copie isolée du module (outils/installation.ts). Même mécanisme que `maire-identite.test.ts`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { HISTORIQUE as M_HISTORIQUE, RE_ID as M_RE_ID, RE_IDENTITE as M_RE_IDENTITE, RESERVES_ADRESSE as M_RESERVES } from '../../modules/maire/identite.ts';
import * as planches from '../../modules/planches/maires.ts';
import * as questions from '../../modules/questions/maires.ts';
import * as city from '../../modules/city/maires.ts';
import { MAIRE_IMPLICITE as C_MAIRE, PROJET_IMPLICITE as C_PROJET, RE_ID as C_RE_ID, RESERVES_ADRESSE as C_RESERVES, normaliserProjets } from '../src/projets.ts';

const lire = (module: string): Buffer => readFileSync(new URL(`../../modules/${module}/maires.ts`, import.meta.url));

describe('maires.ts : trois copies égales (D-11)', () => {
  it('planches, questions et city : identiques à l’octet près', () => {
    const reference = lire('planches');
    assert.ok(reference.length > 0);
    assert.equal(Buffer.compare(reference, lire('questions')), 0, 'modules/questions/maires.ts diffère de modules/planches/maires.ts');
    assert.equal(Buffer.compare(reference, lire('city')), 0, 'modules/city/maires.ts diffère de modules/planches/maires.ts');
  });

  it('n’importe rien (ni le cœur, ni un autre module, ni node:)', () => {
    const source = lire('planches').toString('utf8').replace(/\/\/.*$/gm, ''); // hors commentaires
    assert.doesNotMatch(source, /^\s*import\b/m);
    assert.doesNotMatch(source, /\brequire\(|\bimport\(|\bprocess\b|\bDate\b|node:/);
  });

  for (const [nom, copie] of [['planches', planches], ['questions', questions], ['city', city]] as const) {
    it(`les constantes de la copie ${nom} sont celles du cœur et du module maire`, () => {
      for (const [source, flags] of [[C_RE_ID.source, C_RE_ID.flags], [M_RE_ID.source, M_RE_ID.flags]] as const) {
        assert.equal(copie.RE_ID.source, source);
        assert.equal(copie.RE_ID.flags, flags);
      }
      assert.equal(copie.RE_IDENTITE.source, M_RE_IDENTITE.source);
      assert.equal(copie.RE_IDENTITE.flags, M_RE_IDENTITE.flags);
      assert.deepEqual([...copie.RESERVES_ADRESSE], [...C_RESERVES]);
      assert.deepEqual([...copie.RESERVES_ADRESSE], [...M_RESERVES]);
      assert.equal(copie.PROJET_IMPLICITE, C_PROJET);
      assert.equal(copie.MAIRE_IMPLICITE, C_MAIRE);
      assert.equal(copie.HISTORIQUE, M_HISTORIQUE);
    });

    it(`le modèle par défaut de la copie ${nom} est celui du module maire`, () => {
      const source = readFileSync(new URL('../../modules/maire/serveur.ts', import.meta.url), 'utf8');
      const defauts = /const DEFAUTS = \{([\s\S]*?)\} satisfies/.exec(source)?.[1] ?? '';
      assert.equal(/\bmodele: '([^']*)'/.exec(defauts)?.[1], copie.MODELE_DEFAUT);
    });

    it(`le projet implicite du cœur se lit comme celui de la copie ${nom}`, () => {
      const { projets } = normaliserProjets({});
      assert.deepEqual(copie.identites(projets), [copie.HISTORIQUE]);
      assert.deepEqual(copie.identites(copie.projetsDeConfig({})), [copie.HISTORIQUE]);
      // Une config à deux maires : la lecture tolérante de la CLI et la normalisation du cœur donnent les mêmes identités.
      const config = { projets: [{ id: 'projet-a', maires: [{ id: 'maire-1' }, { id: 'maire-2', modele: 'mayor-2' }], rigs: ['rig-a1'] }, { id: 'projet-b', maires: [{ id: 'maire-3', modele: 'mayor-3' }] }] };
      const cœur = normaliserProjets(config);
      assert.deepEqual(cœur.erreurs, []);
      assert.deepEqual(copie.identites(cœur.projets), copie.identites(copie.projetsDeConfig(config)));
      assert.deepEqual(copie.rapprocher('mayor-2', cœur.projets), copie.rapprocher('mayor-2', copie.projetsDeConfig(config)));
    });
  }
});
