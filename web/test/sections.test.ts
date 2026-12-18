// Place des sections d'un onglet : `tete` avant le contenu, `pied` après (défaut).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { sectionsDe } from '../src/coeur/sections.ts';

const s = (id: string, onglet: string, place?: 'tete' | 'pied') => ({ id, onglet, ...(place ? { place } : {}) });
const ids = (l: { id: string }[]) => l.map((x) => x.id);

describe('sectionsDe', () => {
  const liste = [s('a', 'aujourdhui', 'tete'), s('b', 'aujourdhui'), s('c', 'aujourdhui', 'pied'), s('d', 'ailleurs', 'tete'), s('e', 'aujourdhui', 'tete')];

  it('EX-005 : tete avant, pied après ; sans place = pied ; l’ordre du manifeste est gardé', () => {
    assert.deepEqual(ids(sectionsDe(liste, 'aujourdhui', 'tete')), ['a', 'e']);
    assert.deepEqual(ids(sectionsDe(liste, 'aujourdhui', 'pied')), ['b', 'c']);
  });
  it('les sections des autres onglets sont ignorées', () => {
    assert.deepEqual(ids(sectionsDe(liste, 'ailleurs', 'tete')), ['d']);
    assert.deepEqual(sectionsDe(liste, 'ailleurs', 'pied'), []);
    assert.deepEqual(sectionsDe(liste, 'absent', 'tete'), []);
  });
  it('sans aucune place, tout reste en pied : le rendu d’avant ne change pas', () => {
    const avant = [s('x', 'o'), s('y', 'o')];
    assert.deepEqual(sectionsDe(avant, 'o', 'tete'), []);
    assert.deepEqual(ids(sectionsDe(avant, 'o', 'pied')), ['x', 'y']);
  });
});
