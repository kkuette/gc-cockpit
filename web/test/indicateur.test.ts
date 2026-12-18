// Garde de l'indicateur du bandeau (web/src/indicateur.ts) : la valeur vient d'un module.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { lireIndicateur } from '../src/indicateur.ts';

const bon = { compte: 2, texte: '⚙ 2 en fond', titre: '2 tâches de fond' };

describe('lireIndicateur', () => {
  it('valeur bien formée : rendue telle quelle', () => {
    assert.deepEqual(lireIndicateur(bon), bon);
  });
  it('compte à 0, négatif ou non entier : rien', () => {
    for (const compte of [0, -1, 1.5, NaN, '2']) assert.equal(lireIndicateur({ ...bon, compte }), null);
  });
  it('texte vide, trop long ou pas une chaîne : rien', () => {
    for (const texte of ['', 'x'.repeat(41), 3]) assert.equal(lireIndicateur({ ...bon, texte }), null);
    assert.ok(lireIndicateur({ ...bon, texte: 'x'.repeat(40) }));
  });
  it('titre absent, vide ou trop long : rien', () => {
    assert.equal(lireIndicateur({ compte: 1, texte: 'a' }), null);
    for (const titre of ['', 'x'.repeat(201)]) assert.equal(lireIndicateur({ ...bon, titre }), null);
    assert.ok(lireIndicateur({ ...bon, titre: 'x'.repeat(200) }));
  });
  it('null, tableau, chaîne, undefined : rien', () => {
    for (const v of [null, [], [bon], 'x', undefined, 3]) assert.equal(lireIndicateur(v), null);
  });
});
