// Identité d'un maire (#93, D-5) : les copies de la grammaire du cœur tenues par `modules/maire/identite.ts` sont égales aux
// originaux de `serveur/src`. Ce test vit ici, et non dans `modules/maire/test`, parce qu'il importe des VALEURS du cœur : un
// test de module tourne dans une copie isolée du module (outils/installation.ts), où `serveur/src` n'existe pas. Même mécanisme
// que `PALETTES` (web/test/palette.test.ts). `identite.ts` n'importe rien ; son test pur reste dans `modules/maire/test`.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { HISTORIQUE, identitesDe, estImplicite, MAIRE_IMPLICITE, PROJET_IMPLICITE, RE_ID, RE_SUJET, RESERVES_ADRESSE } from '../../modules/maire/identite.ts';
import { MAIRE_IMPLICITE as C_MAIRE, PROJET_IMPLICITE as C_PROJET, RE_ID as C_RE_ID, RESERVES_ADRESSE as C_RESERVES, normaliserProjets } from '../src/projets.ts';
import { RE_SUJET as C_RE_SUJET } from '../src/protocole.ts';

describe('copies de la grammaire du cœur (D-5)', () => {
  it('sont égales à celles du cœur', () => {
    assert.equal(RE_ID.source, C_RE_ID.source);
    assert.equal(RE_ID.flags, C_RE_ID.flags);
    assert.deepEqual([...RESERVES_ADRESSE], [...C_RESERVES]);
    assert.equal(PROJET_IMPLICITE, C_PROJET);
    assert.equal(MAIRE_IMPLICITE, C_MAIRE);
    assert.equal(RE_SUJET, C_RE_SUJET);
  });

  it("l'identité historique est celle du projet implicite du cœur", () => {
    const { projets } = normaliserProjets({});
    assert.deepEqual(identitesDe(projets), [HISTORIQUE]);
    assert.equal(estImplicite(projets), true);
  });
});
