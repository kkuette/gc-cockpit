// Fonctions pures de la conversation d'un sous-agent (modules/maire/web/fil.ts, gc-cockpit#66) : ligne, adresse, fusion
// des tranches, suivi, résultat mis en avant. Données factices.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { arbre, fusionner, idSousAgent, libelleFinis, ligneAgent, lienSousAgent, MAX_TOURS_AGENT, resultatAgent, tirerSuite, type TacheVue, type Tour } from '../web/fil.ts';

const MIN = 60_000;
const t0 = new Date(2026, 10, 10, 9, 0, 0).getTime();
const tache = (p: Partial<TacheVue> = {}): TacheVue => ({ id: 'ag1', sorte: 'sous-agent', description: 'Relire le module', etat: 'en_cours', debut: t0, ...p });
const tour = (n: number, p: Partial<Tour> = {}): Tour => ({ n, role: 'assistant', text: `tour ${n}`, tool: false, ...p });
const brut = (texte: string, p: Partial<Tour> = {}): Omit<Tour, 'n'> => ({ role: 'assistant', text: texte, tool: false, ...p });

describe('ligne d’un sous-agent', () => {
  test('type · modèle · actions, les valeurs absentes sont omises', () => {
    assert.equal(ligneAgent(tache({ agent: 'general-purpose', modele: 'claude-haiku-5-5', actions: 70 })), 'general-purpose · claude-haiku-5-5 · 70 actions');
    assert.equal(ligneAgent(tache({ agent: 'Explore', actions: 1 })), 'Explore · 1 action');
    assert.equal(ligneAgent(tache({ modele: 'opus' })), 'opus');
    assert.equal(ligneAgent(tache({ actions: 0 })), '0 action', '0 est un compte, pas une absence');
    assert.equal(ligneAgent(tache()), '');
  });
  test('la durée n’est ajoutée que là où le mot d’état n’en porte pas', () => {
    const f = { debut: t0, fin: t0 + 4 * MIN };
    assert.equal(ligneAgent(tache({ ...f, etat: 'finie', agent: 'x' })), 'x', 'finie : « en 4 min » est déjà dans l’état');
    assert.equal(ligneAgent(tache({ ...f, etat: 'echouee', code: 1 })), '', 'échouée avec code : idem');
    assert.equal(ligneAgent(tache({ ...f, etat: 'echouee' })), '4 min');
    assert.equal(ligneAgent(tache({ ...f, etat: 'arretee', agent: 'x' })), 'x · 4 min');
    assert.equal(ligneAgent(tache({ ...f, etat: 'perdue', actions: 3 })), '3 actions · 4 min');
    assert.equal(ligneAgent(tache({ etat: 'perdue' })), '', 'sans fin connue : rien d’inventé');
    assert.equal(ligneAgent(tache({ etat: 'en_cours', agent: 'x' })), 'x', 'en cours : l’âge est celui de la ligne');
  });
});

describe('adresse', () => {
  test('#maire-agent/<id> et rien d’autre', () => {
    assert.equal(idSousAgent('#maire-agent/a1b2-C_3'), 'a1b2-C_3');
    assert.equal(idSousAgent(lienSousAgent('abc')), 'abc');
    for (const mauvais of ['', '#maire-agent', '#maire-agent/', '#maire-agent/../x', '#maire-agent/a/b', '#maire-agent/' + 'a'.repeat(65), '#maire/agent1', '#documents/abc', '#maire-agent/a b', '#maire-agent/%2e%2e']) {
      assert.equal(idSousAgent(mauvais), null, mauvais);
    }
  });
  test('libellé des finis : le total, et la troncature quand il y en a plus que montrés', () => {
    assert.equal(libelleFinis(3, 3), 'sous-agents finis de la session (3)');
    assert.equal(libelleFinis(130, 100), 'sous-agents finis de la session (130) (les 100 derniers)');
  });
});

describe('fusion des tranches', () => {
  test('« voir plus haut » : numéros avant le premier, ordre conservé', () => {
    const r = fusionner([tour(1), tour(2)], [brut('a'), brut('b'), brut('c')], 'avant');
    assert.deepEqual(r.tours.map((t) => [t.n, t.text]), [[-2, 'a'], [-1, 'b'], [0, 'c'], [1, 'tour 1'], [2, 'tour 2']]);
    assert.equal(r.plein, false);
    assert.deepEqual(fusionner([], [brut('x')], 'avant').tours.map((t) => t.n), [0], 'sans tour : le premier numéro est 0');
  });
  test('suivi : numéros à la suite du dernier', () => {
    const r = fusionner([tour(-1), tour(0)], [brut('a'), brut('b')], 'apres');
    assert.deepEqual(r.tours.map((t) => t.n), [-1, 0, 1, 2]);
    assert.deepEqual(fusionner([], [brut('a')], 'apres').tours.map((t) => t.n), [1]);
  });
  test('la borne de la page : le suivi n’ajoute plus au-delà, et le dit', () => {
    const pleins = Array.from({ length: MAX_TOURS_AGENT }, (_, i) => tour(i + 1));
    const r = fusionner(pleins, [brut('de trop')], 'apres');
    assert.deepEqual([r.tours.length, r.plein], [MAX_TOURS_AGENT, true]);
    const presque = fusionner(pleins.slice(0, MAX_TOURS_AGENT - 1), [brut('a'), brut('b')], 'apres');
    assert.deepEqual([presque.tours.length, presque.plein], [MAX_TOURS_AGENT, true]);
    assert.equal(fusionner(pleins.slice(0, 10), [brut('a')], 'apres').plein, false);
    assert.equal(fusionner(pleins, [brut('a')], 'avant').plein, false, '« voir plus haut » reste permis : c’est un geste de la personne');
  });
});

describe('suivi d’un agent en cours', () => {
  test('un tirage à chaque tic tant qu’il tourne, un dernier après sa fin, puis plus aucun', () => {
    const etats = [true, true, true, false, false, false];
    let avant: boolean | null = null;
    const tirages = etats.map((e) => {
      const tirer = tirerSuite(avant, e);
      avant = e;
      return tirer;
    });
    assert.deepEqual(tirages, [true, true, true, true, false, false]);
  });
  test('un agent déjà fini à l’ouverture : aucun tirage', () => {
    let avant: boolean | null = null;
    const tirages = [false, false].map((e) => {
      const tirer = tirerSuite(avant, e);
      avant = e;
      return tirer;
    });
    assert.deepEqual(tirages, [false, false]);
  });
});

describe('résultat rendu au maire', () => {
  test('le dernier message de l’agent en texte, une fois fini ; jamais pendant qu’il tourne', () => {
    const fin = tour(3, { text: 'Il manque un test.' });
    const tours = [tour(1), tour(2, { tool: true }), fin];
    assert.equal(resultatAgent(tours, false), fin);
    assert.equal(resultatAgent(tours, true), undefined);
  });
  test('rien si le dernier tour est un outil, un message système, vide, ou du maire', () => {
    assert.equal(resultatAgent([tour(1), tour(2, { tool: true })], false), undefined);
    assert.equal(resultatAgent([tour(1), tour(2, { sys: 'démarrage' })], false), undefined);
    assert.equal(resultatAgent([tour(1), tour(2, { text: '  ' })], false), undefined);
    assert.equal(resultatAgent([tour(1), tour(2, { role: 'user' })], false), undefined);
    assert.equal(resultatAgent([], false), undefined);
  });
});

describe('sous-agents imbriqués : l’arbre des lignes', () => {
  const ids = (ns: ReturnType<typeof arbre>): unknown[] => ns.map((n) => (n.enfants.length ? [n.t.id, ids(n.enfants)] : n.t.id));
  test('un enfant paraît sous son parent, l’ordre de la liste est gardé', () => {
    const l = [tache({ id: 'a' }), tache({ id: 'b', parent: 'a' }), tache({ id: 'c' }), tache({ id: 'd', parent: 'b' }), tache({ id: 'e', parent: 'a' })];
    assert.deepEqual(ids(arbre(l)), [['a', [['b', ['d']], 'e']], 'c']);
  });
  test('un parent absent de la liste, ou soi-même : la ligne reste à la racine', () => {
    assert.deepEqual(ids(arbre([tache({ id: 'a', parent: 'ailleurs' }), tache({ id: 'b', parent: 'b' })])), ['a', 'b']);
  });
  test('une parenté qui boucle ne fait disparaître personne', () => {
    const l = [tache({ id: 'a', parent: 'b' }), tache({ id: 'b', parent: 'a' }), tache({ id: 'c' })];
    assert.deepEqual(ids(arbre(l)).sort(), ['a', 'b', 'c']);
  });
  test('liste vide', () => {
    assert.deepEqual(arbre([]), []);
  });
});
