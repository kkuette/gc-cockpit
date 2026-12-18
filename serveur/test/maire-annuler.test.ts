// Les schémas des commandes `maire.annuler_claude`, `maire.modifier_claude` et `maire.interrompre` : identifiant à motif
// strict (rang et empreinte), aucune clé en plus, aucun argument pour interrompre (Échap seul, aucun texte venu de la page).
// Ici et non dans modules/maire/test : un module installé n'importe du cœur que des types.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import maire from '../../modules/maire/serveur.ts';
import { ajv } from '../src/modules.ts';

describe('maire : annuler, modifier, interrompre', () => {
  for (const nom of ['annuler_claude', 'modifier_claude'] as const) {
    it(`${nom} : l'id est c<rang>-<8 hexa>, rien d'autre`, () => {
      const valide = ajv.compile(maire.commandes[nom].schema);
      assert.ok(valide({ id: 'c7-0123abcd' }) && valide({ id: 'c123456789012-ffffffff' }));
      for (const mauvais of [{ id: 'c7' }, { id: 'c7-0123ABCD' }, { id: 'c7-0123abc' }, { id: 'x7-0123abcd' }, { id: 'c1234567890123-0123abcd' }, { id: 'c7-0123abcd\n' }, { id: 'c7-0123abcd', texte: 'x' }, { id: 7 }, {}]) {
        assert.equal(valide(mauvais), false, JSON.stringify(mauvais));
      }
    });
  }

  it('interrompre : aucun argument', () => {
    const valide = ajv.compile(maire.commandes.interrompre.schema);
    assert.ok(valide({}));
    for (const mauvais of [{ touche: 'Escape' }, { texte: 'x' }, { id: 'c1-0123abcd' }]) assert.equal(valide(mauvais), false, JSON.stringify(mauvais));
  });
});
