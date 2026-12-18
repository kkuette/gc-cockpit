// Filtre de projet de la page Tickets (#95) : fonctions pures de web/filtre.ts, sous node, sans DOM. Noms factices seulement.
// Recettes : AC-16 (sources étiquetées), AC-17 (revue par projet), AC-18 (puce de forge et bandeau), vue fusionnée inchangée.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { forgeEffective, forgesDuProjet, groupeDe, projetsAujourdhui, projetsControle, SANS_PROJET, sansAucunProjet, TOUS, vueFiltree } from '../web/filtre.ts';
import { REGLES, vue, type Activite, type Ticket } from '../regles.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const A = { id: 'projet-a', nom: 'Projet A', rigs: [], maires: ['maire-1'] };
const B = { id: 'projet-b', nom: 'Projet B', rigs: [], maires: ['maire-2'] };
const PROJETS = [A, B];
const IMPLICITE = [{ id: 'principal', nom: 'cockpit', rigs: [], maires: ['maire'], implicite: true as const }];

const tk = (source: string, ref: string, labels: string[], due = ''): Ticket => ({
  nature: 'ticket', source, ref, title: 't ' + ref, url: 'u/' + ref, repo: ref.split('#')[0], labels, jalon: due ? 'J ' + due : '', due, description: '', updated: '2026-10-14T20:00:00Z',
});
const act = (source: string, ref: string, updated: string): Activite => ({ source, ref, title: 'x', url: 'u', state: 'opened', updated, kind: 'ticket' });

const rows = [
  tk('gl', 'g/a#1', ['statut::décision', 'owner::user'], '2026-10-16'),
  tk('gl', 'g/a#2', ['statut::en vol', 'owner::admin'], '2026-10-20'),
  tk('gh', 'o/d#1', ['statut::à faire', 'owner::user'], '2026-10-18'),
  tk('lab', 'l/x#9', ['statut::prêt']),
];
const activite = [act('gl', 'g/a#1', '2026-10-14T21:00:00Z'), act('gh', 'o/d#1', '2026-10-14T22:00:00Z'), act('lab', 'l/x#9', '2026-10-14T23:00:00Z')];
const today = '2026-10-15';
const sources = [
  { nom: 'gl', libelle: 'Forge L', projet: 'projet-a' },
  { nom: 'gh', libelle: 'Forge H', projet: 'projet-b' },
  { nom: 'lab', libelle: 'Forge X', projet: 'projet-b' },
];
const SEULS = ['n_open', 'parking', 'user', 'jalons', 'defauts', 'en_vol', 'grille', 'grille_owner', 'grille_nature', 'statuts', 'a_faire', 'reste'];

// ce que le serveur publie : la vue fusionnée, `sources[].projet`, `par_projet` sans les listes
function donnees(): Json {
  const pp = (noms: string[]): Json => {
    const { elements: _e, activite: _a, ...revue } = vue(rows.filter((r) => noms.includes(r.source)), activite.filter((a) => noms.includes(a.source)), today, REGLES); // eslint-disable-line @typescript-eslint/no-unused-vars
    return revue;
  };
  return {
    ...vue(rows, activite, today, REGLES), regles: { statut: 'statut::' }, releve: 1, web: 'w', sources,
    par_projet: { 'projet-a': pp(['gl']), 'projet-b': pp(['gh', 'lab']) },
  };
}

describe('groupes de sources', () => {
  it('groupeDe : l’id d’un projet connu, sinon « sans projet »', () => {
    assert.deepEqual([groupeDe('projet-a', PROJETS), groupeDe('inconnu', PROJETS), groupeDe(undefined, PROJETS), groupeDe(null, PROJETS), groupeDe(3, PROJETS)], ['projet-a', SANS_PROJET, SANS_PROJET, SANS_PROJET, SANS_PROJET]);
    assert.deepEqual([TOUS, SANS_PROJET], ['*', '-']); // les valeurs du cœur (web/src/coeur/filtre-projet.ts)
  });

  it('sansAucunProjet : vrai si aucune source n’a de projet connu (module d’avant), faux dès qu’une en a un', () => {
    assert.equal(sansAucunProjet([{ nom: 'a' }, { nom: 'b', projet: 'ancien' }], PROJETS), true);
    assert.equal(sansAucunProjet(sources, PROJETS), false);
    assert.equal(sansAucunProjet([{ nom: 'a' }, { nom: 'b', projet: 'projet-a' }], PROJETS), false);
    assert.equal(sansAucunProjet([], PROJETS), false);
  });

  it('AC-18 : la puce de forge ne propose que les sources du groupe ; « tous » les propose toutes', () => {
    assert.deepEqual(forgesDuProjet(sources, TOUS, PROJETS).map((s) => s.nom), ['gl', 'gh', 'lab']);
    assert.deepEqual(forgesDuProjet(sources, 'projet-a', PROJETS).map((s) => s.nom), ['gl']);
    assert.deepEqual(forgesDuProjet(sources, 'projet-b', PROJETS).map((s) => s.nom), ['gh', 'lab']);
    assert.deepEqual(forgesDuProjet([...sources, { nom: 'orpheline' }], SANS_PROJET, PROJETS).map((s) => s.nom), ['orpheline']);
    assert.deepEqual(forgesDuProjet([{ nom: 'a' }, { nom: 'b' }], 'projet-a', PROJETS).map((s) => s.nom), ['a', 'b']); // module d'avant : tout
  });

  it('AC-18 : une forge retenue hors du groupe retombe sur « toutes », sans rien effacer', () => {
    const groupe = forgesDuProjet(sources, 'projet-a', PROJETS);
    assert.equal(forgeEffective('gl', groupe), 'gl');
    assert.equal(forgeEffective('gh', groupe), ''); // forge d'un autre projet
    assert.equal(forgeEffective('inconnue', groupe), '');
    assert.equal(forgeEffective('', groupe), '');
  });
});

describe('vueFiltree', () => {
  const d = donnees();

  it('« tous » : la vue fusionnée telle quelle (même objet)', () => {
    const v = vueFiltree(d, TOUS, PROJETS);
    assert.equal(v.revue, d);
    assert.deepEqual([v.elements, v.activite, v.sources], [d.elements, d.activite, d.sources]);
  });

  it('AC-17 : un projet = sa revue, ses listes filtrées par source dans l’ordre de la vue fusionnée', () => {
    for (const [id, noms] of [['projet-a', ['gl']], ['projet-b', ['gh', 'lab']]] as const) {
      const v = vueFiltree(d, id, PROJETS);
      const attendu = vue(rows.filter((r) => noms.includes(r.source as never)), activite.filter((a) => noms.includes(a.source as never)), today, REGLES);
      for (const k of SEULS) assert.deepEqual(v.revue[k], attendu[k as keyof typeof attendu], `${id} ${k}`);
      assert.deepEqual(v.elements, attendu.elements, `${id} elements`); // le tri par `updated` est stable : filtrer la liste triée = trier la sous-liste
      assert.deepEqual(v.activite, attendu.activite, `${id} activite`);
      assert.deepEqual(v.sources.map((s: Json) => s.nom), noms);
      assert.deepEqual([v.revue.elements, v.revue.activite, v.revue.sources], [v.elements, v.activite, v.sources]);
      assert.deepEqual([v.revue.regles, v.revue.releve, v.revue.web], [d.regles, 1, 'w']); // le reste de la vue fusionnée reste lisible
    }
  });

  it('un projet sans revue dans `par_projet`, ou sans source : revue vide, listes vides', () => {
    const sansRevue = { ...d, par_projet: {} };
    for (const dd of [sansRevue, { ...d, sources: [...sources, { nom: 'x', projet: 'projet-c' }] }]) {
      const projets = [...PROJETS, { id: 'projet-c', nom: 'C', rigs: [], maires: ['m'] }];
      const v = vueFiltree(dd, 'projet-c', projets);
      assert.deepEqual([v.revue.n_open, v.revue.user, v.revue.a_faire, v.revue.reste, v.revue.grille, v.revue.jalons], [0, [], [], [], {}, []]);
      assert.equal(v.revue.horizon, d.horizon);
    }
    const v = vueFiltree(sansRevue, 'projet-a', PROJETS);
    assert.deepEqual([v.revue.n_open, v.revue.statuts], [0, d.statuts]);
    assert.deepEqual(v.sources.map((s: Json) => s.nom), ['gl']); // les listes se filtrent quand même
  });

  it('« sans projet » : les sources sans projet connu, sans revue', () => {
    const dd = { ...d, sources: [...sources, { nom: 'orph', libelle: 'O' }] };
    const v = vueFiltree({ ...dd, elements: [...d.elements, { source: 'orph', ref: 'z#1' }] }, SANS_PROJET, PROJETS);
    assert.deepEqual(v.elements.map((e: Json) => e.ref), ['z#1']);
    assert.equal(v.revue.n_open, 0);
  });

  it('toutes les sources sans projet (module d’avant sous un cœur à projets) : la vue fusionnée, quel que soit le choix', () => {
    const ancien = { ...d, sources: sources.map(({ projet: _p, ...s }) => s), par_projet: undefined };
    for (const choix of [TOUS, 'projet-a', 'projet-b', SANS_PROJET]) assert.equal(vueFiltree(ancien, choix, PROJETS).revue, ancien);
  });

  it('une clé héritée d’Object ne passe pas pour un projet', () => {
    const v = vueFiltree(d, 'projet-a', PROJETS);
    assert.ok(Array.isArray(v.revue.user));
    const piege = vueFiltree({ ...d, par_projet: {} }, 'projet-a', [{ ...A, id: 'projet-a' }]);
    assert.equal(piege.revue.n_open, 0);
  });
});

describe('comptes déclarés', () => {
  const d = donnees();

  it('Contrôle de source : le projet de la source de chaque élément ouvert, MR et PR comprises', () => {
    const c = projetsControle({ ...d, elements: [...d.elements, { source: 'gl', ref: 'g/a!1', nature: 'MR' }] });
    assert.equal(c.length, d.elements.length + 1);
    assert.deepEqual([c.filter((x) => x === 'projet-a').length, c.filter((x) => x === 'projet-b').length], [3, 2]);
  });

  it('Aujourd’hui : les éléments de `a_faire ∪ reste` de la vue fusionnée, rattachés par leur source', () => {
    const c = projetsAujourdhui(d);
    assert.equal(c.length, d.a_faire.length + d.reste.length);
    const noms = [...d.a_faire, ...d.reste].map((i: Json) => i.source);
    assert.deepEqual(c, noms.map((n: string) => sources.find((s) => s.nom === n)!.projet));
  });

  it('une source inconnue ou sans projet donne `undefined` (« sans projet » côté cœur) ; rien ne lève sur des données vides', () => {
    assert.deepEqual(projetsControle({ sources: [{ nom: 'a' }], elements: [{ source: 'a' }, { source: 'b' }] }), [undefined, undefined]);
    assert.deepEqual([projetsControle({}), projetsAujourdhui({})], [[], []]);
  });

  it('projet implicite : tout est « principal », la vue fusionnée reste la seule vue', () => {
    const impl = { ...d, sources: sources.map((s) => ({ ...s, projet: 'principal' })), par_projet: undefined };
    assert.ok(projetsControle(impl).every((p) => p === 'principal'));
    assert.equal(vueFiltree(impl, TOUS, IMPLICITE).revue, impl); // la page force « tous » quand la rangée est absente (`actif` faux)
  });
});
