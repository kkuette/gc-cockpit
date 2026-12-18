// Bus : reprise sans perte ni doublon, en mémoire puis de bout en bout.
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Bus } from '../src/bus.ts';
import type { Evenement, MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';
import { client, lancer } from './aide.ts';

const noter = () => {
  const recus: MessageServeur[] = [];
  return { recus, a: (m: MessageServeur) => void recus.push(m) };
};

describe('bus en mémoire', () => {
  it('état : rien à renvoyer à un curseur à jour, la valeur sinon', () => {
    const b = new Bus();
    b.declarer('m.e', 'etat');
    b.publier('m.e', 1);
    const n = noter();
    b.abonner('m.e', n.a);
    const m = n.recus[0];
    assert.ok(m.t === 'etat' && m.valeur === 1);
    const n2 = noter();
    b.abonner('m.e', n2.a, { epoque: m.epoque, seq: m.seq });
    assert.deepEqual(n2.recus, []);
    b.abonner('m.e', n2.a, { epoque: 'autre', seq: m.seq });
    assert.equal(n2.recus.length, 1);
  });

  it('journal : la suite seule, une page si le curseur est trop vieux ou d’une autre époque', () => {
    const b = new Bus();
    b.declarer('m.j', 'journal', 3);
    for (let i = 1; i <= 5; i++) b.ajouter('m.j', i);
    const n = noter();
    b.abonner('m.j', n.a);
    const p = n.recus[0];
    assert.ok(p.t === 'page');
    assert.deepEqual(p.evs.map((e) => e.ev), [3, 4, 5]);
    const suite = noter();
    b.abonner('m.j', suite.a, { epoque: p.epoque, seq: 3 });
    assert.ok(suite.recus[0].t === 'ajouts');
    assert.deepEqual((suite.recus[0] as { evs: Evenement[] }).evs.map((e) => e.seq), [4, 5]);
    const vieux = noter();
    b.abonner('m.j', vieux.a, { epoque: p.epoque, seq: 1 });
    assert.equal(vieux.recus[0].t, 'page');
    const ailleurs = noter();
    b.abonner('m.j', ailleurs.a, { epoque: 'x', seq: 4 });
    assert.equal(ailleurs.recus[0].t, 'page');
  });

  it('redéclaration (module rechargé) : nouvelle époque, page vide aux abonnés ; retrait : fin', () => {
    const b = new Bus();
    b.declarer('m.j', 'journal');
    b.ajouter('m.j', 'a');
    const n = noter();
    b.abonner('m.j', n.a);
    b.declarer('m.j', 'journal');
    const [p1, p2] = n.recus;
    assert.ok(p1.t === 'page' && p2.t === 'page' && p1.epoque !== p2.epoque && p2.evs.length === 0);
    b.retirer('m.j');
    assert.deepEqual(n.recus[2], { t: 'fin', sujet: 'm.j' });
    assert.equal(b.existe('m.j'), false);
  });
});

describe('reprise de bout en bout', () => {
  let c: Cockpit;
  let port: number;
  before(async () => ({ c, port } = await lancer()));
  after(() => c.arreter());

  it('après une coupure, le client reçoit exactement les événements manqués', async () => {
    const a = await client(port);
    a.envoyer({ t: 'abonner', sujet: 'demo.journal' });
    await a.attendre((m) => m.t === 'page');
    for (const [i, texte] of ['un', 'deux', 'trois'].entries()) {
      a.envoyer({ t: 'commande', id: `n${i}`, nom: 'demo.noter', args: { texte } });
      await a.attendre((m) => m.t === 'reponse' && m.id === `n${i}`);
    }
    const vus = a.recus.flatMap((m) => (m.t === 'ajouts' || m.t === 'page' ? m.evs.map((e) => ({ ...e, epoque: m.epoque })) : []));
    const dernier = vus[vus.length - 1];
    assert.equal(dernier.seq, 3);
    a.ws.close();
    await a.fermeture;

    const b = await client(port);
    for (const texte of ['quatre', 'cinq']) {
      b.envoyer({ t: 'commande', id: texte, nom: 'demo.noter', args: { texte } });
      await b.attendre((m) => m.t === 'reponse' && m.id === texte);
    }
    const a2 = await client(port);
    a2.envoyer({ t: 'abonner', sujet: 'demo.journal', depuis: { epoque: dernier.epoque, seq: dernier.seq } });
    const r = await a2.attendre((m) => m.t === 'ajouts' || m.t === 'page');
    assert.equal(r.t, 'ajouts');
    assert.deepEqual(
      (r as { evs: Evenement[] }).evs.map((e) => [e.seq, (e.ev as { titre: string }).titre]),
      [
        [4, 'quatre'],
        [5, 'cinq'],
      ],
    );
    b.ws.close();
    a2.ws.close();
  });
});
