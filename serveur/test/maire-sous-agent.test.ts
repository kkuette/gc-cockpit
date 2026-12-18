// Le schéma de la commande `maire.sous_agent` : lecture seule, identifiant borné, aucune clé en plus. Ici et non dans
// modules/maire/test : un module installé n'importe du cœur que des types (ses tests tournent loin du dépôt).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import maire from '../../modules/maire/serveur.ts';
import { ajv } from '../src/modules.ts';

describe('maire.sous_agent', () => {
  it('le schéma refuse un identifiant hors motif, une clé en plus et des bornes fausses, avant toute lecture', () => {
    const valide = ajv.compile(maire.commandes.sous_agent.schema);
    assert.ok(valide({ id: 'a1b2-C_3' }) && valide({ id: 'x', avant: 5 }) && valide({ id: 'x', apres: 0 }));
    for (const mauvais of [{ id: '../x' }, { id: 'a'.repeat(65) }, { id: '' }, { id: 'x', chemin: '/etc/passwd' }, { id: 'x', avant: 0 }, { id: 'x', apres: -1 }, { id: 'x', avant: 1.5 }, {}]) {
      assert.equal(valide(mauvais), false, JSON.stringify(mauvais));
    }
  });
});
