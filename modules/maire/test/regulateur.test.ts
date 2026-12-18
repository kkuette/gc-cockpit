// Régulateur de publication de `maire.maires` (#101, WI-3, BR-014, EX-022). Horloge et minuteries factices : aucun délai réel.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { creerRegulateur, DELAI_PUBLICATION_MS } from '../regulateur.ts';

// Horloge factice : `avancer(ms)` fait tourner les minuteries échues, dans l'ordre, à leur instant.
function banc() {
  let t = 0;
  let id = 0;
  const minuteries = new Map<number, { a: number; fn: () => void }>();
  const publie: { t: number; v: string }[] = [];
  const r = creerRegulateur<{ v: string }>({
    publier: (x) => void publie.push({ t, v: x.v }),
    maintenant: () => t,
    planifier: (fn, ms) => {
      minuteries.set(++id, { a: t + ms, fn });
      return id;
    },
    annuler: (h) => void minuteries.delete(h as number),
  });
  const avancer = (ms: number) => {
    const fin = t + ms;
    for (;;) {
      const prochaine = [...minuteries.entries()].filter(([, m]) => m.a <= fin).sort((x, y) => x[1].a - y[1].a)[0];
      if (!prochaine) break;
      minuteries.delete(prochaine[0]);
      t = prochaine[1].a;
      prochaine[1].fn();
    }
    t = fin;
  };
  return { r, avancer, publie, minuteries, maintenant: () => t };
}

describe('régulateur de publication (BR-014)', () => {
  it('la première valeur part tout de suite', () => {
    const b = banc();
    b.r.proposer({ v: 'a' }, '');
    assert.deepEqual(b.publie, [{ t: 0, v: 'a' }]);
    assert.equal(b.minuteries.size, 0);
  });

  it('EX-022 : trente changements en 3 s donnent au plus trois publications, la dernière valeur est gardée', () => {
    const b = banc();
    for (let i = 0; i < 30; i++) {
      b.r.proposer({ v: `outil-${i}` }, '');
      if (i < 29) b.avancer(100);
    }
    // t = 2900 : publications à 0, 1000, 2000 seulement
    assert.deepEqual(b.publie.map((p) => p.t), [0, 1000, 2000]);
    assert.equal(b.minuteries.size, 1, 'une minuterie au plus');
    b.avancer(100); // t = 3000 : la dernière valeur part
    assert.equal(b.publie.at(-1)?.v, 'outil-29');
    for (let i = 1; i < b.publie.length; i++) assert.ok(b.publie[i]!.t - b.publie[i - 1]!.t >= DELAI_PUBLICATION_MS);
    assert.equal(b.minuteries.size, 0);
  });

  it('une valeur proposée après le délai part tout de suite, sans minuterie', () => {
    const b = banc();
    b.r.proposer({ v: 'a' }, '');
    b.avancer(1500);
    b.r.proposer({ v: 'b' }, '');
    assert.deepEqual(b.publie, [{ t: 0, v: 'a' }, { t: 1500, v: 'b' }]);
    assert.equal(b.minuteries.size, 0);
  });

  it('une attente nouvelle (ou levée) est publiée sans attendre, avec la valeur courante', () => {
    const b = banc();
    b.r.proposer({ v: 'a' }, '');
    b.avancer(100);
    b.r.proposer({ v: 'b' }, ''); // en attente
    b.avancer(100);
    b.r.proposer({ v: 'c' }, 'projet-a/maire-2'); // attente nouvelle : part aussitôt, la valeur en attente est remplacée
    assert.deepEqual(b.publie, [{ t: 0, v: 'a' }, { t: 200, v: 'c' }]);
    assert.equal(b.minuteries.size, 0, 'la minuterie est effacée');
    b.avancer(50);
    b.r.proposer({ v: 'd' }, 'projet-a/maire-2'); // même attente : régulée depuis la publication de 200
    b.avancer(949);
    assert.equal(b.publie.length, 2);
    b.avancer(1);
    assert.deepEqual(b.publie.at(-1), { t: 1200, v: 'd' });
    b.r.proposer({ v: 'e' }, ''); // l'attente tombe : publié aussitôt aussi
    assert.deepEqual(b.publie.at(-1), { t: 1200, v: 'e' });
  });

  it('dédup : la même valeur ne repart pas, et un retour à la valeur publiée annule celle qui attendait', () => {
    const b = banc();
    b.r.proposer({ v: 'a' }, '');
    b.avancer(2000);
    b.r.proposer({ v: 'a' }, '');
    assert.equal(b.publie.length, 1);
    b.r.proposer({ v: 'b' }, '');
    assert.equal(b.publie.length, 2);
    b.avancer(100);
    b.r.proposer({ v: 'c' }, ''); // en attente
    assert.equal(b.minuteries.size, 1);
    b.r.proposer({ v: 'b' }, ''); // retour à la valeur publiée
    assert.equal(b.minuteries.size, 0);
    b.avancer(5000);
    assert.equal(b.publie.length, 2);
  });

  it('arrêt : la minuterie est effacée, la valeur en attente jetée, plus rien ne part', () => {
    const b = banc();
    b.r.proposer({ v: 'a' }, '');
    b.avancer(10);
    b.r.proposer({ v: 'b' }, '');
    assert.equal(b.minuteries.size, 1);
    b.r.arreter();
    assert.equal(b.minuteries.size, 0);
    b.avancer(5000);
    b.r.proposer({ v: 'c' }, 'x');
    assert.deepEqual(b.publie, [{ t: 0, v: 'a' }]);
  });
});
