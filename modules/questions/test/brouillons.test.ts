// Brouillons du navigateur : restauration seulement pour la même question, purge des orphelins, stockage qui lève. Un faux `storage`, jamais le vrai.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cle, ecrire, effacer, lire, purger, type Stockage } from '../web/brouillons.ts';

const faux = (init: Record<string, string> = {}, leve = false): Stockage & { m: Map<string, string> } => {
  const m = new Map(Object.entries(init));
  const si = <T>(f: () => T): T => {
    if (leve) throw new Error('stockage refusé');
    return f();
  };
  return {
    m,
    get length() {
      return si(() => m.size);
    },
    key: (i) => si(() => [...m.keys()][i] ?? null),
    getItem: (k) => si(() => m.get(k) ?? null),
    setItem: (k, v) => si(() => void m.set(k, v)),
    removeItem: (k) => si(() => void m.delete(k)),
  };
};
const q = { n: 502, posee: 1794043800, choix: [['a', 'Oui'], ['b', 'Non']] as [string, string][] };

describe('brouillons', () => {
  it('écrit puis relit lettre et commentaire, une clé par question et par instance', () => {
    const s = faux();
    ecrire(s, 'essai', q, { lettre: 'b', commentaire: 'à voir' });
    assert.deepEqual([...s.m.keys()], ['gc-cockpit/questions/essai/502']);
    assert.deepEqual(lire(s, 'essai', q), { lettre: 'b', commentaire: 'à voir' });
    assert.equal(lire(s, 'autre', q), null); // une autre instance ne le voit pas
  });

  it('vide (ni lettre ni texte) : la clé est supprimée', () => {
    const s = faux();
    ecrire(s, 'essai', q, { lettre: 'a', commentaire: '' });
    ecrire(s, 'essai', q, { lettre: '', commentaire: '' });
    assert.equal(s.m.size, 0);
  });

  it('même `n`, `posee` différente : brouillon ignoré (fichier recréé qui repart de n = 1)', () => {
    const s = faux();
    ecrire(s, 'essai', q, { lettre: 'a', commentaire: 'x' });
    assert.equal(lire(s, 'essai', { ...q, posee: q.posee + 1 }), null);
  });

  it('lettre absente des choix : brouillon ignoré ; commentaire seul : gardé', () => {
    const s = faux();
    ecrire(s, 'essai', q, { lettre: 'z', commentaire: 'x' });
    assert.equal(lire(s, 'essai', q), null);
    ecrire(s, 'essai', q, { lettre: '', commentaire: 'x' });
    assert.deepEqual(lire(s, 'essai', q), { lettre: '', commentaire: 'x' });
  });

  it('valeurs mal formées dans le stockage : ignorées', () => {
    for (const v of ['', 'pas du json', 'null', '[]', '{"posee":1794043800}', '{"posee":1794043800,"lettre":3,"commentaire":""}']) {
      assert.equal(lire(faux({ [cle('essai', 502)]: v }), 'essai', q), null, v);
    }
  });

  it('effacer retire la clé', () => {
    const s = faux();
    ecrire(s, 'essai', q, { lettre: 'a', commentaire: '' });
    effacer(s, 'essai', 502);
    assert.equal(s.m.size, 0);
  });

  it('purge : les clés de l’instance dont le `n` n’est plus en attente, pas celles des autres instances ni des autres clés', () => {
    const s = faux({
      [cle('essai', 1)]: '{}', [cle('essai', 2)]: '{}', [cle('essai', 3)]: '{}', [cle('autre', 1)]: '{}', 'gc-cockpit/autre-chose/essai/1': '{}', 'sans-rapport': 'x',
    });
    purger(s, 'essai', [2]);
    assert.deepEqual([...s.m.keys()].sort(), [cle('autre', 1), cle('essai', 2), 'gc-cockpit/autre-chose/essai/1', 'sans-rapport'].sort());
  });

  it('un stockage qui lève, ou absent : rien ne casse', () => {
    const l = faux({}, true);
    assert.equal(lire(l, 'essai', q), null);
    assert.doesNotThrow(() => ecrire(l, 'essai', q, { lettre: 'a', commentaire: 'x' }));
    assert.doesNotThrow(() => effacer(l, 'essai', 1));
    assert.doesNotThrow(() => purger(l, 'essai', []));
    assert.equal(lire(undefined, 'essai', q), null);
    assert.doesNotThrow(() => ecrire(undefined, 'essai', q, { lettre: 'a', commentaire: '' }));
    assert.doesNotThrow(() => purger(undefined, 'essai', []));
  });
});
