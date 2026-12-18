// Contributions au graphe de la city : le cœur valide chaque nœud, écarte les mauvais avec une
// ligne de journal (jamais la valeur), agrège le reste dans coeur.graphe et le retire quand le
// module est déchargé ou meurt. Le cœur ignore la city : rig et agent inconnus ne sont pas jugés ici.
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { GrapheAgrege, MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';
import { client, lancer, type Client } from './aide.ts';

const FIXTURES = join(import.meta.dirname, 'modules');
const SECRET = 'valeur-qui-ne-doit-pas-sortir';
const bon = { id: 'n1', libelle: 'Nœud un', rig: 'rig-01', detail: 'détail' };

describe('graphe de la city : contributions', () => {
  let c: Cockpit;
  let port: number;
  let k: Client;
  const journal: string[] = [];
  const agrege = () => c.bus.lire('coeur.graphe') as GrapheAgrege;
  const contribuer = async (valeur: unknown, id: string) => {
    k.envoyer({ t: 'commande', id, nom: 'contributeur.contribuer', args: { valeur } });
    const r = await k.attendre((m) => m.t === 'reponse' && m.id === id);
    assert.ok(r.t === 'reponse' && r.ok, JSON.stringify(r));
  };

  before(async () => {
    ({ c, port } = await lancer({ config: { modules: ['contributeur'] }, chemins: [FIXTURES], journal: (m) => journal.push(m) }));
    k = await client(port);
  });
  after(async () => {
    k.ws.close();
    await c.arreter();
  });

  it('coeur.graphe existe, vide, avant toute contribution', () => {
    assert.deepEqual(agrege(), []);
  });

  it('nœud valide accepté, mal formés écartés un par un, journal sans valeur', async () => {
    const mal = [{ id: 'mal 1', libelle: SECRET, rig: 'rig-01' }, { id: 'm2', libelle: 'sans rattachement' }, { id: 'm3', libelle: 'deux', rig: 'a', agent: 'b' }, { ...bon, id: 'm4', extra: SECRET }];
    await contribuer({ noeuds: [bon, ...mal] }, 'a');
    assert.deepEqual(c.bus.lire('contributeur.graphe'), { noeuds: [bon] });
    assert.deepEqual(agrege(), [{ module: 'contributeur', noeuds: [bon] }]);
    const lignes = journal.filter((l) => l.startsWith('contributeur : graphe'));
    assert.equal(lignes.length, 1);
    assert.match(lignes[0], /4 écarté\(s\)/);
    assert.ok(!journal.some((l) => l.includes(SECRET)), 'le journal ne contient pas la valeur écartée');
  });

  it('enveloppe hors schéma = contribution vide, retirée de coeur.graphe', async () => {
    for (const [i, v] of [null, 'texte', [], { noeuds: 'non' }, { noeuds: [], autre: 1 }, { noeuds: Array.from({ length: 201 }, (_, j) => ({ ...bon, id: `n${j}` })) }].entries()) {
      await contribuer({ noeuds: [bon] }, `b${i}`);
      assert.equal(agrege().length, 1);
      await contribuer(v, `c${i}`);
      assert.deepEqual(c.bus.lire('contributeur.graphe'), { noeuds: [] }, JSON.stringify(v).slice(0, 40));
      assert.deepEqual(agrege(), []);
    }
  });

  it('abonné à coeur.graphe : reçoit l’agrégat', async () => {
    k.envoyer({ t: 'abonner', sujet: 'coeur.graphe' });
    await contribuer({ noeuds: [bon] }, 'd');
    const m = await k.attendre((x: MessageServeur) => x.t === 'etat' && x.sujet === 'coeur.graphe' && (x.valeur as GrapheAgrege).length === 1);
    assert.ok(m.t === 'etat' && (m.valeur as GrapheAgrege)[0].module === 'contributeur');
  });

  it('module mort : ses nœuds disparaissent, le cœur reste debout', { timeout: 15_000 }, async () => {
    assert.equal(agrege().length, 1);
    k.envoyer({ t: 'commande', id: 'p', nom: 'contributeur.planter', args: {} });
    await k.attendre((m) => m.t === 'reponse' && m.id === 'p');
    assert.deepEqual(agrege(), []);
    assert.ok(c.registre.modules.has('contributeur'));
  });

  it('déchargement : entrée retirée de coeur.graphe', async () => {
    // attente bornée de la relance : une contribution qui passe prouve que le module est revenu
    for (let i = 0; ; i++) {
      assert.ok(i < 100, 'module non relancé');
      k.envoyer({ t: 'commande', id: `r${i}`, nom: 'contributeur.contribuer', args: { valeur: { noeuds: [bon] } } });
      const r = await k.attendre((m) => m.t === 'reponse' && m.id === `r${i}`);
      if (r.t === 'reponse' && r.ok) break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    assert.equal(agrege().length, 1);
    c.registre.decharger('contributeur');
    assert.deepEqual(agrege(), []);
  });
});
