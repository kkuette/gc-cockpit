import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_CELLULE, MAX_COLONNES, MAX_LIGNES } from '../bornes.ts';
import { analyser, separateur } from '../csv.ts';

describe('csv', () => {
  it('guillemets, virgules et sauts de ligne dans une cellule, guillemet doublé', () => {
    const t = analyser('a,b\n"x,1","li\ngne ""q"""\r\nz,\n', ',');
    assert.deepEqual(t.lignes, [['a', 'b'], ['x,1', 'li\ngne "q"'], ['z', '']]);
    assert.equal(t.coupe, false);
  });
  it('séparateur : extension, puis première ligne', () => {
    assert.equal(separateur('a.tsv', 'a,b'), '\t');
    assert.equal(separateur('a.csv', 'a;b;c\n1,2'), ';');
    assert.equal(separateur('a.csv', 'a\tb\tc'), '\t');
    assert.equal(separateur('a.csv', 'a,b'), ',');
  });
  it('bornes de lignes, de colonnes et de cellule', () => {
    const l = analyser('x\n'.repeat(MAX_LIGNES + 5), ',');
    assert.equal(l.lignes.length, MAX_LIGNES);
    assert.equal(l.coupe, true);
    const c = analyser(Array.from({ length: MAX_COLONNES + 3 }, () => 'a').join(','), ',');
    assert.equal(c.lignes[0]?.length, MAX_COLONNES);
    assert.equal(c.coupe, true);
    const ce = analyser('y'.repeat(MAX_CELLULE * 4), ',');
    assert.equal(ce.lignes[0]?.[0]?.length, MAX_CELLULE);
    assert.equal(ce.coupe, true);
  });
  it('vide', () => assert.deepEqual(analyser('', ','), { lignes: [], coupe: false }));
});
