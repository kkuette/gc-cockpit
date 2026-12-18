// Tests du module tickets : règles de revue de cap (parking, ligne Défaut, file du user,
// engageantes, tri de « À faire d'abord »), config, fournisseur GitLab face à une forge factice
// (GET seulement, pages, jeton jamais rendu), fournisseur GitHub face à une forge factice (Link
// borné et gardé à l'origine, limite de débit, redirection sans fuite du jeton), plancher de sollicitation tenu à travers un
// redémarrage, vue fusionnée de plusieurs sources (statut par défaut, panne isolée, forge lente, limite de
// débit). Aucun réseau hors de la boucle locale.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { baseWeb, LimiteDebit, lireGithub } from '../github.ts';
import { lireGitlab, PAGES_MAX } from '../gitlab.ts';
import { REGLES, vue, type Ticket } from '../regles.ts';
import type { Projet } from '../../../serveur/src/contrat.ts';
import m, { ANCIENNE_IGNOREE, DEFAUTS, lire, lireSource, oublier, reglages, relever } from '../serveur.ts';

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const today = '2026-10-15';
const JETON = 'glpat-secret-de-test-0123456789';

// contexte d'essai d'une instance : `publier` garde la dernière valeur de chaque sujet dans `pub`
type Ctx = Parameters<typeof lire>[0];
const essai = (config: Record<string, unknown>, etat: string, journal: (x: string) => void = () => {}, projets?: readonly Projet[]) => {
  const pub: Record<string, Json> = {};
  const ctx = { config, projets, instance: { nom: 'essai', port: 0, etat, theme: '' }, journal, signal: new AbortController().signal, publier: (sujet: string, v: unknown) => (pub[sujet] = v as Json) };
  return Object.assign(ctx as unknown as Ctx, { pub });
};

// un projet de config (#96) : seules `sources` et l'id comptent ici
const projet = (id: string, sources: Record<string, unknown>[], extra: Partial<Projet> = {}): Projet => ({ id, nom: id, maires: [], rigs: [], sources, racines: [], ...extra });
const IMPLICITE: Projet = projet('principal', [], { implicite: true });

const tk = (ref: string, labels: string[], due = '', description = ''): Ticket => ({
  nature: 'ticket', source: 'gl', ref, title: 't ' + ref, url: 'u/' + ref, repo: ref.split('#')[0], labels, jalon: due ? 'J ' + due : '', due, description, updated: '2026-10-14T20:00:00Z',
});

describe('module.json', () => {
  it('l’onglet d’id « tickets » s’intitule « Contrôle de source » ; Aujourd’hui reste', () => {
    const { onglets, version, titre, projets } = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'module.json'), 'utf8'));
    assert.deepEqual(onglets, [{ id: 'aujourdhui', titre: 'Aujourd\'hui' }, { id: 'tickets', titre: 'Contrôle de source' }]);
    assert.equal(version, '0.6.0');
    assert.equal(titre, 'Contrôle de source'); // titre du module, lu par le pouls (#7) : pas « Tickets »
    assert.equal(projets, true); // #95 : lit `ctx.projets`, un changement de `projets` le recharge
  });
});

describe('règles', () => {
  const rows = [
    tk('g/a#1', ['statut::décision', 'owner::user', 'décision::engageante'], '2026-10-16'),
    tk('g/a#2', ['statut::décision', 'owner::user', 'décision::réversible'], '2026-10-16', 'contexte\n**Défaut** : reco A le 2026-10-20\n'),
    tk('g/b#3', ['statut::en vol', 'owner::admin'], '2026-11-05'),
    tk('g/b#4', ['statut::à faire', 'owner::user']),
    tk('g/b#5', ['statut::attente', 'owner::admin', 'décision::réversible'], '2026-11-05', '**Défaut** 2026-11-30'), // hors horizon
    tk('g/c#6', ['owner::admin', 'décision::réversible'], '', '**Défaut** : 2026-10-17'), // parking : pas de défaut compté
  ];
  const v = vue(rows, [
    { source: 'gl', ref: 'g/b#3', title: 'x', url: 'u', state: 'opened', updated: '2026-10-14T20:00:00Z', kind: 'ticket' },
    { source: 'gl', ref: 'g/b!9', title: 'm', url: 'u', state: 'merged', updated: '2026-10-14T21:00:00Z', kind: 'MR' },
  ], today, REGLES);

  it('parking : sans jalon daté, hors des jalons, des défauts et du travail en vol', () => {
    assert.ok(v.n_open === 6 && v.parking === 2);
    assert.deepEqual(v.jalons.map((j) => [j.due, j.n, j.user, j.j]), [['2026-10-16', 2, 2, 1], ['2026-11-05', 2, 0, 21]]);
  });

  it('ligne Défaut : date lue dans le corps, réversibles seulement, sous l’horizon', () => {
    assert.deepEqual(v.defauts.map((i) => [i.ref, i.defaut]), [['g/a#2', '2026-10-20']]);
    assert.equal(vue(rows, [], today, { ...REGLES, horizon: 60 }).defauts.length, 2);
    assert.ok(!JSON.stringify(v).includes('contexte'), 'le corps ne part pas');
  });

  it('file du user (parking compris), engageante en tête à échéance égale', () => {
    assert.deepEqual(v.user.map((i) => i.ref), ['g/a#1', 'g/a#2', 'g/b#4']);
    assert.deepEqual(v.user.filter((i) => i.engageante).map((i) => i.ref), ['g/a#1']);
  });

  it('en vol, carte de chaleur, colonnes dans l’ordre de la config, activité récente d’abord', () => {
    assert.deepEqual(v.en_vol.map((i) => i.ref), ['g/b#3']);
    assert.deepEqual(v.grille, { 'gl:g/a': { décision: 2 }, 'gl:g/b': { 'en vol': 1, 'à faire': 1, attente: 1 }, 'gl:g/c': { '—': 1 } });
    assert.deepEqual(v.grille_owner.user, { 'gl:g/a': { décision: 2 }, 'gl:g/b': { 'à faire': 1 } });
    assert.deepEqual(v.statuts, ['décision', 'attente', 'à faire', 'prêt', 'en vol', '—']);
    assert.deepEqual(v.activite.map((a) => a.kind), ['MR', 'ticket']);
  });

  it('À faire d’abord : 5 au plus, échéance ou défaut le plus proche, engageante d’abord ; le reste avec le travail en vol', () => {
    const file = [
      tk('p/x#1', ['owner::user'], '2026-10-30'),
      tk('p/x#2', ['owner::user', 'décision::réversible'], '2026-10-30', '**Défaut** 2026-10-18'), // le défaut passe devant
      tk('p/x#3', ['owner::user'], '2026-10-25'),
      tk('p/x#4', ['owner::user', 'décision::engageante'], '2026-10-25'),
      tk('p/x#5', ['owner::user']), // parking : dernier
      tk('p/x#6', ['owner::user'], '2026-11-02'),
      tk('p/x#7', ['owner::admin', 'statut::en vol'], '2026-11-02'),
      tk('p/x#8', ['owner::admin', 'décision::réversible'], '2026-10-29', '**Défaut** 2026-10-19'),
    ];
    const w = vue(file, [], today, REGLES);
    assert.deepEqual(w.a_faire.map((i) => i.ref), ['p/x#2', 'p/x#8', 'p/x#4', 'p/x#3', 'p/x#1']);
    assert.deepEqual(w.reste.map((i) => i.ref), ['p/x#6', 'p/x#5', 'p/x#7']);
  });

  it('les MR et PR ouvertes n’entrent pas dans la revue de cap, mais dans la carte de chaleur et la liste', () => {
    const mr = (ref: string, nature: 'MR' | 'PR'): Ticket => ({ ...tk(ref, ['statut::en vol', 'owner::user'], '2026-10-16'), nature, repo: ref.split(/[#!]/)[0] });
    const w = vue([...rows, mr('g/a!1', 'MR'), mr('org/d#9', 'PR')], [], today, REGLES);
    const { grille, grille_owner, grille_nature, elements, activite: _, ...cap } = w; // eslint-disable-line @typescript-eslint/no-unused-vars
    const cap0 = Object.fromEntries(Object.entries(v).filter(([k]) => !['grille', 'grille_owner', 'grille_nature', 'elements', 'activite'].includes(k)));
    const e0 = v.elements;
    assert.deepEqual(cap, cap0);
    assert.ok(!JSON.stringify(cap).includes('g/a!1') && !JSON.stringify(cap).includes('org/d#9'));
    assert.equal(grille['gl:g/a']['en vol'], 1); // la MR : tous les éléments ouverts
    assert.equal(grille_owner.user['gl:org/d']['en vol'], 1);
    assert.deepEqual([grille_nature['gl:g/a'], grille_nature['gl:org/d'], grille_nature['gl:g/b']], [{ tickets: 2, mr: 1 }, { tickets: 0, mr: 1 }, { tickets: 3, mr: 0 }]);
    assert.deepEqual([elements.length, e0.length], [8, 6]);
  });

  it('statut par défaut : « — » pour GitLab, « ouvert » pour GitHub, sans label de statut ; un label gagne', () => {
    const gh = (ref: string, labels: string[]): Ticket => ({ ...tk(ref, labels), source: 'gh', type: 'github' });
    const w = vue([{ ...tk('g/a#1', []), type: 'gitlab' }, gh('o/d#1', []), gh('o/d#2', ['statut::à faire'])], [], today, REGLES);
    assert.deepEqual(w.elements.map((e) => [e.ref, e.statut]).sort(), [['g/a#1', '—'], ['o/d#1', 'ouvert'], ['o/d#2', 'à faire']]);
    assert.deepEqual(w.statuts, ['décision', 'attente', 'à faire', 'prêt', 'en vol', 'ouvert', '—']);
  });

  it('statut par table de labels (#26) : un label entier donne son statut, la première valeur de `statuts` l’emporte ; sans table, rien ne change', () => {
    const r = { ...REGLES, statut_etiquettes: { 'A faire': 'à faire', 'Work in progress': 'en vol', 'En attente': 'attente', blocker: 'bloqué' }, statuts: ['bloqué', 'attente', 'à faire', 'en vol'] };
    const rows = [tk('g/a#1', ['A faire', 'bot']), tk('g/a#2', ['Work in progress']), tk('g/a#3', ['En attente', 'blocker']), tk('g/a#4', ['statut::prêt']), tk('g/a#5', ['fleet', 'constructor'])];
    const w = vue(rows, [], today, r);
    assert.deepEqual(w.elements.map((e) => [e.ref, e.statut]).sort(), [['g/a#1', 'à faire'], ['g/a#2', 'en vol'], ['g/a#3', 'bloqué'], ['g/a#4', 'prêt'], ['g/a#5', '—']]);
    assert.deepEqual(w.statuts, ['bloqué', 'attente', 'à faire', 'en vol', 'prêt', '—']);
    assert.deepEqual(vue(rows, [], today, REGLES).elements.map((e) => e.statut).sort(), ['prêt', '—', '—', '—', '—']);
  });

  it('owners (#29) : le label owner gagne, sinon les assignés (un ou plusieurs), sinon « — » ; la carte par owner et la file du user les suivent', () => {
    const a = (ref: string, labels: string[], assignes?: string[], due = ''): Ticket => ({ ...tk(ref, labels, due), ...(assignes ? { assignes } : {}) });
    const rows = [a('g/a#1', ['owner::admin'], ['ana']), a('g/a#2', [], ['ana', 'bob']), a('g/a#3', [], []), a('g/a#4', []), a('g/a#5', [], ['user'], '2026-10-20')];
    const w = vue(rows, [], today, REGLES);
    assert.deepEqual(w.elements.map((e) => [e.ref, e.owner, e.owners]).sort(), [
      ['g/a#1', 'admin', ['admin']], ['g/a#2', '', ['ana', 'bob']], ['g/a#3', '', []], ['g/a#4', '', []], ['g/a#5', '', ['user']],
    ]);
    assert.deepEqual(Object.keys(w.grille_owner).sort(), ['admin', 'ana', 'bob', 'user', '—']);
    assert.deepEqual([w.grille_owner.ana['gl:g/a']['—'], w.grille_owner.bob['gl:g/a']['—'], w.grille_owner['—']['gl:g/a']['—']], [1, 1, 2]);
    assert.deepEqual([w.user.map((i) => i.ref), w.jalons.map((j) => j.user)], [['g/a#5'], [1]]);
  });

  it('un même ref dans deux sources ne s’écrase pas : unicité par source + ref, y compris dans À faire d’abord', () => {
    const w = vue([tk('o/d#1', ['owner::user'], '2026-10-20'), { ...tk('o/d#1', ['owner::user'], '2026-10-21'), source: 'gh' }], [], today, REGLES);
    assert.deepEqual(w.a_faire.map((i) => [i.source, i.ref]), [['gl', 'o/d#1'], ['gh', 'o/d#1']]);
    assert.deepEqual(Object.keys(w.grille).sort(), ['gh:o/d', 'gl:o/d']);
  });

  it('elements : tout l’ouvert, sans le corps, le plus récent d’abord', () => {
    const vieux = { ...tk('g/z#9', [], '', 'corps secret'), updated: '2026-10-10T00:00:00Z' };
    const w = vue([vieux, ...rows], [], today, REGLES);
    assert.equal(w.elements.length, 7);
    assert.equal(w.elements.at(-1)!.ref, 'g/z#9');
    assert.deepEqual(Object.keys(w.elements[0]).filter((k) => k !== 'cites').sort(), ['due', 'jalon', 'nature', 'owner', 'owners', 'ref', 'repo', 'source', 'statut', 'title', 'updated', 'url']);
    assert.ok(!JSON.stringify(w.elements).includes('secret'));
  });

  it('BR-005 : une décision porte `cites`, les références de son titre et de son corps, sans elle-même ni doublon ; le corps ne sort pas', () => {
    const corps = 'Voir gc-cockpit#12 et groupe/outil#80, puis gc-cockpit#12 encore.\nAussi g/a#7 (elle-même) et a#7.\nsecret-du-corps';
    const d = { ...tk('g/a#7', ['statut::décision', 'owner::user']), title: 'Choix après groupe/sous/outil#3', description: corps };
    const w = vue([d, tk('g/b#8', ['statut::en vol'], '', 'cite gc-cockpit#12')], [], today, REGLES);
    const e = w.elements.find((x) => x.ref === 'g/a#7')!;
    assert.deepEqual('cites' in e && e.cites, ['groupe/sous/outil#3', 'gc-cockpit#12', 'groupe/outil#80']);
    assert.ok(!JSON.stringify(w).includes('secret-du-corps'));
    const hors = w.elements.find((x) => x.ref === 'g/b#8')!;
    assert.ok(!('cites' in hors)); // hors décision : la clé n'existe pas
  });

  it('BR-005 : 20 références au plus ; une décision sans référence a `cites` vide ; la valeur de statut vient de la config', () => {
    const beaucoup = Array.from({ length: 30 }, (_, k) => `o/p#${k + 1}`).join(' ');
    const w = vue([tk('g/a#1', ['statut::décision'], '', beaucoup), tk('g/a#2', ['statut::décision'])], [], today, REGLES);
    const cites = (ref: string) => (w.elements.find((x) => x.ref === ref) as { cites?: string[] }).cites;
    assert.equal(cites('g/a#1')!.length, 20);
    assert.deepEqual(cites('g/a#2'), []);
    const r = { ...REGLES, decision: 'choix' };
    const v = vue([tk('g/a#1', ['statut::décision'], '', 'x/y#2'), tk('g/a#3', ['statut::choix'], '', 'x/y#2')], [], today, r);
    assert.deepEqual(v.elements.map((x) => [x.ref, 'cites' in x]).sort(), [['g/a#1', false], ['g/a#3', true]]);
  });

  it('labels, valeur owner, ligne Défaut et statut en vol passent par la config', () => {
    const r = { ...REGLES, statut: 'state/', owner: 'who/', user: 'moi', engageante: 'hard', reversible: 'soft', defaut: 'Default: (\\d{4}-\\d\\d-\\d\\d)', en_vol: 'doing', statuts: ['doing'] };
    const w = vue([
      tk('q/r#1', ['state/doing', 'who/moi', 'soft'], '2026-10-20', 'Default: 2026-10-16'),
      tk('q/r#2', ['state/review', 'who/moi', 'hard'], '2026-10-20'),
    ], [], today, r);
    assert.deepEqual(w.user.map((i) => [i.ref, i.engageante]), [['q/r#2', true], ['q/r#1', false]]);
    assert.deepEqual(w.defauts.map((i) => i.defaut), ['2026-10-16']);
    assert.deepEqual(w.en_vol.map((i) => i.ref), ['q/r#1']);
    assert.deepEqual(w.statuts, ['doing', 'review', '—']); // statut inconnu de la config : gardé, après elle
  });
});

describe('config', () => {
  it('aucun défaut ne nomme un groupe, un projet ni une forge', () => {
    assert.deepEqual([DEFAUTS.gitlab.url, DEFAUTS.gitlab.groupes, DEFAUTS.gitlab.projets, DEFAUTS.sources], ['', [], [], []]);
    assert.deepEqual(m.defauts, DEFAUTS);
    const [g] = reglages({ sources: [{ nom: 'gh', type: 'github' }] }).sources;
    assert.deepEqual([g.url, g.organisations, g.utilisateurs, g.depots], ['', [], [], []]);
  });

  it('EX-001 : l’ancienne forme (fournisseur + section gitlab) donne une source unique « gitlab », regles fusionnées clé par clé', () => {
    const r = reglages({ ...DEFAUTS, gitlab: { url: 'https://f', groupes: ['g'] }, regles: { horizon: 30 }, cadence: 30 });
    assert.deepEqual(r.sources, [{ nom: 'gitlab', type: 'gitlab', libelle: 'GitLab', url: 'https://f', jeton: '~/.config/gitlab/token', groupes: ['g'], projets: [], cadence: 30, plancher: 60, projet: 'principal' }]);
    assert.ok(r.regles.horizon === 30 && r.regles.user === 'user');
    assert.deepEqual(reglages({}).sources.map((s) => s.nom), ['gitlab']); // sans rien : une source sans url, qui échouera à son relevé
  });

  it('BR-001 : `sources` fait foi sur l’ancienne forme ; libellé, cadence et plancher par source héritent du haut', () => {
    const r = reglages({
      gitlab: { url: 'https://ignoree' }, cadence: 90, plancher: 20,
      sources: [{ nom: 'a', type: 'gitlab', url: 'https://f', groupes: ['g'] }, { nom: 'b', type: 'github', libelle: 'B', depots: ['o/d'], cadence: 5, plancher: 0 }],
    });
    assert.deepEqual(r.sources.map((s) => [s.nom, s.type, s.libelle, s.cadence, s.plancher]), [['a', 'gitlab', 'a', 90, 20], ['b', 'github', 'B', 5, 0]]);
    assert.deepEqual([r.sources[0].url, r.sources[0].projets, r.sources[1].depots, r.sources[1].jeton], ['https://f', [], ['o/d'], '~/.config/github/token']);
  });

  it('config invalide : regex sans groupe, invalide, fournisseur, nom, doublon, réservé, type, cadence ; aucun message ne porte de jeton', () => {
    const src = (...s: Record<string, unknown>[]) => ({ sources: s });
    const ok = { nom: 'a', type: 'gitlab' };
    assert.throws(() => reglages({ regles: { defaut: 'Défaut \\d+' } }), /groupe/);
    assert.throws(() => reglages({ regles: { defaut: '(' } }), SyntaxError);
    for (const statut_etiquettes of [null, [], 'A faire', { 'A faire': 3 }, { 'A faire': '' }])
      assert.throws(() => reglages({ regles: { statut_etiquettes } }), /statut_etiquettes/);
    assert.deepEqual(reglages({ regles: { statut_etiquettes: { 'A faire': 'à faire' } } }).regles.statut_etiquettes, { 'A faire': 'à faire' });
    assert.throws(() => reglages({ fournisseur: 'autre' }), /fournisseur inconnu/);
    assert.throws(() => reglages(src(ok, ok)), /en double : a/);
    for (const nom of ['vue', 'donnees']) assert.throws(() => reglages(src({ ...ok, nom })), /réservé/);
    for (const nom of ['A', '1a', 'a.b', 'a/b', '', 7, undefined]) assert.throws(() => reglages(src({ ...ok, nom })), /\.nom/);
    assert.throws(() => reglages(src({ nom: 'a', type: 'svn', jeton: JETON })), (e: Error) => /type/.test(e.message) && !e.message.includes(JETON));
    assert.throws(() => reglages(src({ ...ok, cadence: '10' })), /cadence/);
    assert.throws(() => reglages(src({ ...ok, plancher: -1 })), /plancher/);
    assert.throws(() => reglages({ sources: ['gitlab'] }), /objet attendu/);
  });

  it('sources(config) : `vue` puis une source tickets.<nom> par entrée ; ne lève jamais, une config invalide ne laisse que `vue`', () => {
    const noms = (c: Record<string, unknown>) => m.sources(c).map((s) => [s.nom, s.libelle, s.cadence]);
    assert.deepEqual(noms({ ...DEFAUTS }), [['vue', 'Contrôle de source', 10], ['gitlab', 'GitLab', 10]]);
    assert.deepEqual(noms({ sources: [{ nom: 'a', type: 'gitlab' }, { nom: 'b', type: 'github', libelle: 'Dépôts B' }] }), [['vue', 'Contrôle de source', 10], ['a', 'a', 10], ['b', 'Dépôts B', 10]]);
    for (const c of [{ sources: [{ nom: 'a', type: 'gitlab' }, { nom: 'a', type: 'gitlab' }] }, { sources: [{ nom: 'vue', type: 'gitlab' }] }, { sources: [{ nom: 'a', type: 'x' }] }, { sources: [null] }, { fournisseur: 'x' }])
      assert.deepEqual(noms(c), [['vue', 'Contrôle de source', 10]]);
  });

  it('config invalide : `vue.lire` lève un message explicite, sans rien publier', async () => {
    for (const [sources, motif] of [[[{ nom: 'a', type: 'gitlab' }, { nom: 'a', type: 'gitlab' }], /en double/], [[{ nom: 'vue', type: 'gitlab' }], /réservé/], [[{ nom: 'a', type: 'x' }], /type/]] as const) {
      const ctx = essai({ ...DEFAUTS, sources }, '');
      await assert.rejects(lire(ctx), motif);
      assert.deepEqual(ctx.pub, {});
    }
  });

  // ── #95 : sources dans les projets ─────────────────────────────────────────────────────────────
  it('AC-13 : projets explicites, les sources viennent de `projets[].sources`, étiquetées de leur projet, dans l’ordre de la config', () => {
    const projets = [
      projet('projet-a', [{ nom: 'a1', type: 'gitlab', groupes: ['g'] }, { nom: 'a2', type: 'github', depots: ['o/d'], libelle: 'A deux' }]),
      projet('projet-b', [{ nom: 'b1', type: 'gitlab', projet: 'projet-a' }]), // une entrée ne se donne pas un autre projet
      projet('projet-c', []),
    ];
    const r = reglages({ ...DEFAUTS, cadence: 90 }, projets);
    assert.deepEqual(r.sources.map((s) => [s.nom, s.projet, s.libelle, s.cadence]), [['a1', 'projet-a', 'a1', 90], ['a2', 'projet-a', 'A deux', 90], ['b1', 'projet-b', 'b1', 90]]);
    assert.equal(r.ancienneIgnoree, false);
  });

  it('AC-13 : une liste vide de sources donne zéro source, jamais la source `gitlab` fabriquée ; l’ancienne forme est ignorée', () => {
    assert.deepEqual(reglages({ ...DEFAUTS }, [projet('projet-a', []), projet('projet-b', [])]).sources, []);
    const r = reglages({ ...DEFAUTS, gitlab: { url: 'https://ignoree', groupes: ['g'] } }, [projet('projet-a', [{ nom: 'a', type: 'gitlab' }])]);
    assert.deepEqual(r.sources.map((s) => [s.nom, s.url]), [['a', '']]); // pas l'url de l'ancienne section
    assert.deepEqual(m.sources({ ...DEFAUTS }, [projet('projet-a', [])]).map((s) => s.nom), ['vue']);
  });

  it('AC-13 : mêmes refus sous les projets, le message nomme le projet et le rang, jamais une valeur', () => {
    const avec = (...sources: Record<string, unknown>[]) => reglages({ ...DEFAUTS }, [projet('projet-a', [{ nom: 'ok', type: 'gitlab' }]), projet('projet-b', sources)]);
    const ok = { nom: 'b', type: 'gitlab' };
    assert.throws(() => avec('x' as never), /^Error: projets\.projet-b\.sources\[0\] : objet attendu$/);
    for (const nom of ['A', 7, undefined, '']) assert.throws(() => avec({ ...ok, nom }), /projets\.projet-b\.sources\[0\]\.nom/);
    assert.throws(() => avec(ok, { ...ok, nom: 'vue' }), /projets\.projet-b\.sources\[1\]\.nom : « vue » est réservé/);
    assert.throws(() => avec(ok, ok), /projets\.sources : nom en double : b/);
    assert.throws(() => avec({ nom: 'ok', type: 'gitlab' }), /nom en double : ok/); // aussi d'un projet à l'autre
    assert.throws(() => avec({ nom: 'b', type: 'svn', jeton: JETON }), (e: Error) => /projets\.projet-b\.sources\.b\.type/.test(e.message) && !e.message.includes(JETON));
    assert.throws(() => avec({ ...ok, cadence: '10' }), /projets\.projet-b\.sources\.b\.cadence/);
    assert.throws(() => avec({ ...ok, plancher: -1 }), /projets\.projet-b\.sources\.b\.plancher/);
  });

  it('AC-14 : sans `projets` ou sur le projet implicite, comportement d’avant ; chaque source, la `gitlab` fabriquée comprise, est du projet implicite', () => {
    const sans = reglages({ ...DEFAUTS });
    assert.deepEqual(sans.sources.map((s) => [s.nom, s.projet]), [['gitlab', 'principal']]);
    assert.deepEqual(reglages({ ...DEFAUTS }, [IMPLICITE]).sources, sans.sources);
    const dessus = reglages({ ...DEFAUTS, sources: [{ nom: 'a', type: 'gitlab', projet: 'autre' }, { nom: 'b', type: 'github' }] }, [IMPLICITE]);
    assert.deepEqual(dessus.sources.map((s) => [s.nom, s.projet]), [['a', 'principal'], ['b', 'principal']]);
    assert.equal(dessus.ancienneIgnoree, false);
    assert.throws(() => reglages({ ...DEFAUTS, sources: ['x'] }, [IMPLICITE]), /^Error: tickets\.sources\[0\] : objet attendu$/); // préfixe d'avant
    assert.throws(() => reglages({ ...DEFAUTS, fournisseur: 'autre' }, [IMPLICITE]), /fournisseur inconnu/);
  });

  it('remarque de revue 2 : `fournisseur` ou `gitlab` à côté de projets explicites sont ignorés et signalés ; les défauts seuls ne signalent rien', () => {
    const p = [projet('projet-a', [{ nom: 'a', type: 'gitlab' }])];
    assert.equal(reglages({ ...DEFAUTS }, p).ancienneIgnoree, false);
    assert.equal(reglages({ ...DEFAUTS, gitlab: { url: 'https://f', groupes: ['g'] } }, p).ancienneIgnoree, true);
    assert.equal(reglages({ ...DEFAUTS, fournisseur: 'autre' }, p).ancienneIgnoree, true); // ignoré, pas refusé
    assert.equal(reglages({ ...DEFAUTS, gitlab: { url: 'https://f' } }, [IMPLICITE]).ancienneIgnoree, false); // sans projets explicites, elle sert
  });

  it('sources(config, projets) : une source du cœur par source des projets ; une fonction à un argument marche encore', () => {
    const p = [projet('projet-a', [{ nom: 'a', type: 'gitlab' }]), projet('projet-b', [{ nom: 'b', type: 'github', libelle: 'B' }])];
    assert.deepEqual(m.sources({ ...DEFAUTS }, p).map((s) => [s.nom, s.libelle]), [['vue', 'Contrôle de source'], ['a', 'a'], ['b', 'B']]);
    assert.deepEqual(m.sources({ ...DEFAUTS }).map((s) => s.nom), ['vue', 'gitlab']);
    assert.deepEqual(m.sources({ ...DEFAUTS }, [projet('projet-a', [{ nom: 'a', type: 'gitlab' }, { nom: 'a', type: 'gitlab' }])]).map((s) => s.nom), ['vue']); // config invalide : seule `vue`
  });

  it('config invalide sous projets : `vue.lire` lève le message de projet, sans rien publier', async () => {
    const ctx = essai({ ...DEFAUTS }, '', undefined, [projet('projet-a', [{ nom: 'vue', type: 'gitlab' }])]);
    await assert.rejects(lire(ctx), /projets\.projet-a\.sources\[0\]\.nom/);
    assert.deepEqual(ctx.pub, {});
  });

  it('remarque de revue 2 : une seule ligne de journal par chargement, sans valeur de config', async () => {
    const lignes: string[] = [];
    const ctx = essai({ ...DEFAUTS, gitlab: { url: 'https://secret.exemple', jeton: JETON, groupes: ['g'] } }, '', (x) => lignes.push(x), [projet('projet-a', [])]);
    oublier();
    for (let k = 0; k < 3; k++) await lire(ctx, k).catch(() => {}); // aucune source : la vue lève « aucun relevé », mais la ligne est écrite
    assert.deepEqual(lignes, [ANCIENNE_IGNOREE]);
    assert.ok(!lignes[0].includes('secret.exemple') && !lignes[0].includes(JETON));
    oublier(); // un autre chargement
    await lire(ctx, 0).catch(() => {});
    assert.equal(lignes.length, 2);
    const propre: string[] = [];
    await lire(essai({ ...DEFAUTS }, '', (x) => propre.push(x), [projet('projet-a', [])]), 0).catch(() => {});
    assert.deepEqual(propre, []);
  });

  it('le module déclare le sujet d’état `donnees`', () => {
    assert.deepEqual(m.sujets, { donnees: { genre: 'etat' } });
  });
});

// Forge factice : deux pages de tickets ouverts pour le groupe, un projet hors groupe, des MR.
function forge() {
  const vus: { methode: string; url: string; jeton: string | undefined }[] = [];
  let panne = 0;
  let pagesLongues = 0;
  const iss = (ref: string, extra: Json = {}): Json => ({
    references: { full: ref }, title: 't ' + ref, web_url: 'https://f/' + ref, labels: ['statut::prêt'], description: '', state: 'opened',
    updated_at: '2026-10-14T20:00:00Z', milestone: { title: 'J', due_date: '2026-10-20' }, ...extra,
  });
  const s = createServer((req: IncomingMessage, r) => {
    const u = new URL(req.url ?? '', 'http://x');
    vus.push({ methode: req.method ?? '', url: req.url ?? '', jeton: req.headers['private-token'] as string | undefined });
    if (panne) {
      panne -= 1;
      return r.writeHead(401).end(JSON.stringify({ message: `401 Unauthorized ${req.headers['private-token']}` }));
    }
    if (u.pathname.endsWith('/redir/issues')) return r.writeHead(302, { location: 'http://127.0.0.2:1/vol' }).end();
    const page = u.searchParams.get('page');
    let corps: Json[] = [];
    if (u.pathname === '/api/v4/groups/g/issues' && u.searchParams.get('state') === 'opened') {
      corps = page === '1' ? [iss('g/a#1'), iss('g/a#2')] : [iss('g/b#3'), iss('h/p#7', { assignees: [{ username: 'ana' }, { username: 'bob' }] })];
      if (page === '1') r.setHeader('x-next-page', '2');
    } else if (u.pathname === '/api/v4/projects/h%2Fp/issues' && u.searchParams.get('state') === 'opened') corps = [iss('h/p#7', { assignees: [{ username: 'ana' }, { username: 'bob' }] })]; // aussi vu par le groupe
    else if (u.pathname === '/api/v4/groups/g/issues') corps = [iss('g/a#1', { state: 'closed', updated_at: '2026-10-14T22:00:00Z' })];
    else if (u.pathname === '/api/v4/groups/g/merge_requests' && u.searchParams.get('state') === 'opened')
      corps = [iss('g/a!4', { labels: ['statut::en vol'], milestone: null }), iss('g/b!5', { labels: [] })];
    else if (u.pathname === '/api/v4/groups/g/merge_requests') corps = [{ references: { full: 'g/a!3' }, title: 'm', web_url: 'https://f/m', state: 'merged', updated_at: '2026-10-14T23:00:00Z' }];
    else if (u.pathname === '/api/v4/projects/long/issues' && u.searchParams.get('state') === 'opened') {
      // liste sans fin : une page de plus à chaque fois
      pagesLongues += 1;
      corps = [iss(`l/p#${pagesLongues}`)];
      r.setHeader('x-next-page', String(Number(page) + 1));
    }
    r.setHeader('content-type', 'application/json');
    r.end(JSON.stringify(corps));
  });
  return { s, vus, panne: (n: number) => (panne = n), pagesLongues: () => pagesLongues };
}

describe('fournisseur GitLab', () => {
  const f = forge();
  const tmp = mkdtempSync(join(tmpdir(), 'tickets-'));
  const jeton = join(tmp, 'jeton');
  let url = '';
  before(async () => {
    writeFileSync(jeton, JETON + '\n');
    await new Promise<void>((ok) => f.s.listen(0, '127.0.0.1', ok));
    url = `http://127.0.0.1:${(f.s.address() as AddressInfo).port}`;
  });
  after(() => {
    f.s.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('GET seulement, jeton en en-tête, toutes les pages, groupes et projets, un ticket une seule fois', async () => {
    const r = await lireGitlab({ url: url + '/', jeton, groupes: ['g'], projets: ['h/p'] }, Date.parse('2026-10-15T00:00:00Z'));
    assert.ok(f.vus.every((q) => q.methode === 'GET' && q.jeton === JETON));
    assert.ok(f.vus.every((q) => q.url.includes('per_page=100')));
    assert.ok(f.vus.some((q) => q.url.includes('updated_after=2026-10-14T00%3A00%3A00.000Z')));
    assert.deepEqual(r.tickets.map((i) => i.ref), ['g/a#1', 'g/a#2', 'g/b#3', 'h/p#7', 'g/a!4', 'g/b!5']);
    assert.deepEqual(r.tickets.map((i) => i.nature), ['ticket', 'ticket', 'ticket', 'ticket', 'MR', 'MR']);
    assert.equal(r.tronque, false);
    assert.deepEqual(r.tickets[3], { nature: 'ticket', source: '', ref: 'h/p#7', title: 't h/p#7', url: 'https://f/h/p#7', repo: 'h/p', labels: ['statut::prêt'], assignes: ['ana', 'bob'], jalon: 'J', due: '2026-10-20', description: '', updated: '2026-10-14T20:00:00Z' });
    assert.deepEqual(r.activite.map((a) => a.source), ['', '']);
    assert.deepEqual(r.activite.map((a) => [a.kind, a.ref, a.state]), [['ticket', 'g/a#1', 'closed'], ['MR', 'g/a!3', 'merged']]);
    assert.deepEqual(r.tickets[0].assignes, []);
    assert.deepEqual([r.web, r.liste.base, r.liste.assigne], [url, `${url}/{repo}/-/issues?state=opened`, '&assignee_username={u}']);
    assert.ok(!JSON.stringify(r).includes(JETON));
  });

  it('MR ouvertes : ref en « ! », dépôt sans le marqueur, labels et jalon repris, demandées en GET state=opened', async () => {
    const n = f.vus.length;
    const r = await lireGitlab({ url, jeton, groupes: ['g'], projets: [] });
    const mr = r.tickets.filter((i) => i.nature === 'MR');
    assert.deepEqual(mr.map((i) => [i.ref, i.repo, i.labels, i.jalon, i.due]), [['g/a!4', 'g/a', ['statut::en vol'], '', ''], ['g/b!5', 'g/b', [], 'J', '2026-10-20']]);
    assert.ok(mr.every((i) => i.source === '' && i.url.startsWith('https://f/')));
    const demandes = f.vus.slice(n).filter((q) => q.url.includes('/groups/g/merge_requests?') && q.url.includes('state=opened'));
    assert.equal(demandes.length, 1);
    assert.ok(demandes.every((q) => q.methode === 'GET' && q.jeton === JETON));
  });

  it('pagination bornée : PAGES_MAX pages par liste, puis relevé tronqué au lieu de boucler', async () => {
    const r = await lireGitlab({ url, jeton, groupes: [], projets: ['long'] });
    assert.equal(r.tronque, true);
    assert.equal(f.pagesLongues(), PAGES_MAX);
    assert.equal(r.tickets.filter((i) => i.repo === 'l/p').length, PAGES_MAX);
  });

  it('erreurs nommées sans le jeton : HTTP, redirection non suivie, jeton absent, config incomplète', async () => {
    f.panne(9);
    const e = await lireGitlab({ url, jeton, groupes: ['g'], projets: [] }).catch((x: Error) => x);
    assert.match(String(e), /HTTP 401 sur \/groups\/g\//);
    assert.ok(!String(e).includes(JETON));
    f.panne(0);
    const n = f.vus.length;
    await assert.rejects(lireGitlab({ url, jeton, groupes: [], projets: ['redir'] }), (x: Error) => /injoignable sur \/projects\/redir\/issues : .*redirect/.test(x.message) && !x.message.includes(JETON));
    assert.ok(f.vus.slice(n).every((q) => !q.url.includes('vol')));
    await assert.rejects(lireGitlab({ url, jeton: join(tmp, 'absent'), groupes: ['g'], projets: [] }), /jeton GitLab illisible/);
    await assert.rejects(lireGitlab({ url: '', jeton, groupes: ['g'], projets: [] }), /url manquante/);
    await assert.rejects(lireGitlab({ url, jeton, groupes: [], projets: [] }), /aucun groupe ni projet/);
  });

  it('plancher tenu à travers un redémarrage, panne rendue jusqu’au relevé suivant, rien du jeton dans la vue ni le journal', async () => {
    const etat = join(tmp, 'etat');
    const journal: string[] = [];
    const ctx = essai({ ...DEFAUTS, gitlab: { url, jeton, groupes: ['g'], projets: [] }, cadence: 30, plancher: 60 }, etat, (x) => journal.push(x));
    const t0 = Date.parse('2026-10-15T08:00:00Z');
    oublier();
    const n = f.vus.length;
    await lire(ctx, t0);
    const v = ctx.pub.donnees;
    const appels = f.vus.length - n;
    assert.ok(v.n_open === 4 && v.releve === t0 && appels > 0);
    // les règles que la page lit (#30 : sans la table, Contrôle de source plantait sur Object.keys(undefined))
    assert.deepEqual(v.regles, { statut: 'statut::', owner: 'owner::', user: 'user', decision: 'décision', statut_etiquettes: {} });
    assert.equal(statSync(join(etat, 'tickets', 'sources', 'gitlab.json')).mode & 0o777, 0o600);
    oublier(); // redémarrage : le relevé du disque sert, la forge n'est pas sollicitée
    assert.equal((await lire(ctx, t0 + 59_000)).releve, t0);
    assert.equal(f.vus.length - n, appels);
    f.panne(99);
    await assert.rejects(lire(ctx, t0 + 61_000), /HTTP 401/);
    const k = f.vus.length;
    await assert.rejects(lire(ctx, t0 + 62_000), /HTTP 401/); // pas de nouvelle sollicitation avant le plancher
    assert.equal(f.vus.length, k);
    f.panne(0);
    assert.equal((await lire(ctx, t0 + 122_000)).releve, t0 + 122_000);
    assert.ok(![JSON.stringify(v), ...journal].some((x) => x.includes(JETON)));
    assert.ok(!readFileSync(join(etat, 'tickets', 'sources', 'gitlab.json'), 'utf8').includes(JETON));
  });

  // contexte d'une instance d'essai : config du module, dossier d'état à part
  const instance = essai;
  const t0 = Date.parse('2026-10-15T08:00:00Z');

  it('EX-001 : l’ancienne config et la nouvelle forme équivalente donnent la même vue', async () => {
    const gitlab = { url, jeton, groupes: ['g'], projets: [] };
    oublier();
    const a = instance({ ...DEFAUTS, gitlab }, join(tmp, 'ex1-a'));
    await lire(a, t0);
    oublier();
    const b = instance({ ...DEFAUTS, sources: [{ nom: 'gitlab', type: 'gitlab', libelle: 'GitLab', ...gitlab }] }, join(tmp, 'ex1-b'));
    await lire(b, t0);
    assert.deepEqual(b.pub.donnees, a.pub.donnees);
    assert.equal(a.pub.donnees.n_open, 4);
    assert.deepEqual(Object.keys(a.pub.donnees.grille).sort(), ['gitlab:g/a', 'gitlab:g/b', 'gitlab:h/p']);
    assert.deepEqual(a.pub.donnees.sources.map((x: Json) => [x.nom, x.libelle, x.type, x.ancien, x.tronque]), [['gitlab', 'GitLab', 'gitlab', false, false]]);
  });

  it('une source par entrée : relevée et résumée à part, cache par source en 0600 ; la forge est GET seulement', async () => {
    const etat = join(tmp, 'sources');
    const ctx = instance({ ...DEFAUTS, sources: [{ nom: 'a', type: 'gitlab', url, jeton, groupes: ['g'] }, { nom: 'b', type: 'gitlab', libelle: 'B', url, jeton, projets: ['h/p'] }] }, etat);
    oublier();
    const a = await lireSource(ctx, 'a', t0);
    const b = await lireSource(ctx, 'b', t0);
    assert.deepEqual(a, { type: 'gitlab', libelle: 'a', releve: t0, n_tickets: 4, n_mr: 2, tronque: false });
    assert.deepEqual([b.libelle, b.n_tickets, b.n_mr], ['B', 1, 0]);
    for (const nom of ['a', 'b']) assert.equal(statSync(join(etat, 'tickets', 'sources', nom + '.json')).mode & 0o777, 0o600);
    assert.ok(!JSON.stringify([a, b]).includes(JETON));
    await assert.rejects(lireSource(ctx, 'c', t0), /absente de la config/);
  });

  it('plancher par source : tenu par chacune, y compris à travers un redémarrage', async () => {
    const etat = join(tmp, 'plancher');
    const ctx = instance({ ...DEFAUTS, cadence: 0, plancher: 60, sources: [{ nom: 'lent', type: 'gitlab', url, jeton, projets: ['h/p'] }, { nom: 'vif', type: 'gitlab', url, jeton, projets: ['h/p'], plancher: 5 }] }, etat);
    const avant = f.vus.filter((q) => q.url.includes('/projects/h%2Fp/issues?state=opened')).length;
    const visites = () => f.vus.filter((q) => q.url.includes('/projects/h%2Fp/issues?state=opened')).length - avant; // une par relevé
    oublier();
    await Promise.all([lireSource(ctx, 'lent', t0), lireSource(ctx, 'vif', t0)]);
    const n = visites();
    assert.equal(n, 2);
    await lireSource(ctx, 'lent', t0 + 10_000);
    assert.equal(visites(), n); // sous le plancher de 60 s
    await lireSource(ctx, 'vif', t0 + 10_000);
    assert.equal(visites(), n + 1); // 10 s ≥ 5 s
    oublier(); // redémarrage : les caches tiennent le plancher de chacune
    await lireSource(ctx, 'lent', t0 + 30_000);
    assert.equal(visites(), n + 1);
    await lireSource(ctx, 'lent', t0 + 61_000);
    assert.equal(visites(), n + 2);
  });

  it('R-B : cache présent et forge en panne après un redémarrage, les éléments sont gardés, l’échec est rendu sans jeton', async () => {
    const etat = join(tmp, 'rb');
    const ctx = instance({ ...DEFAUTS, gitlab: { url, jeton, groupes: ['g'], projets: [] } }, etat);
    const s = reglages(ctx.config).sources[0];
    oublier();
    await lireSource(ctx, 'gitlab', t0);
    oublier(); // redémarrage pendant la panne
    f.panne(99);
    const memo = await relever(ctx, s, t0 + 200_000);
    f.panne(0);
    assert.match(memo.erreur ?? '', /HTTP 401 sur \/groups\/g\//);
    assert.ok(!memo.erreur!.includes(JETON));
    assert.deepEqual(memo.releve!.tickets.map((t) => t.ref), ['g/a#1', 'g/a#2', 'g/b#3', 'h/p#7', 'g/a!4', 'g/b!5']);
    assert.equal(memo.releve!.a, t0); // données du cache, donc anciennes
    await assert.rejects(lireSource(ctx, 'gitlab', t0 + 201_000), /HTTP 401/);
  });

  it('BR-008 : jeton absent, la source en erreur nomme le fichier sans contenu', async () => {
    const ctx = instance({ ...DEFAUTS, sources: [{ nom: 'a', type: 'gitlab', url, jeton: join(tmp, 'absent'), groupes: ['g'] }] }, join(tmp, 'br8'));
    oublier();
    await assert.rejects(lireSource(ctx, 'a', t0), (e: Error) => e.message === `jeton GitLab illisible : ${join(tmp, 'absent')}`);
  });

  it('appels concurrents d’une même source : une seule sollicitation de la forge', async () => {
    const ctx = instance({ ...DEFAUTS, sources: [{ nom: 'a', type: 'gitlab', url, jeton, projets: ['h/p'] }] }, join(tmp, 'conc'));
    oublier();
    const n = f.vus.filter((q) => q.url.includes('/projects/h%2Fp/issues?state=opened')).length;
    await Promise.all([lireSource(ctx, 'a', t0), lireSource(ctx, 'a', t0), lireSource(ctx, 'a', t0)]);
    assert.equal(f.vus.filter((q) => q.url.includes('/projects/h%2Fp/issues?state=opened')).length - n, 1);
  });
});

// Forge GitHub factice (préfixe /api/v3 admis) et une seconde forge qui ne doit jamais être visitée.
function forgeGithub() {
  type Vu = { methode: string; url: string; auth: string | undefined };
  const vus: Vu[] = [];
  const ailleurs: Vu[] = [];
  let pagesLongues = 0;
  let nUrl = '';
  let autre = '';
  let panne = false; // org/depot répond 500
  let lenteur = 0; // ms avant la réponse d'org/depot
  let lentesRendues = 0; // réponses lentes enfin envoyées : l'état que les tests observent, plutôt qu'une durée mesurée
  const item = (n: number, extra: Json = {}): Json => ({
    number: n, title: `t ${n}`, html_url: `https://w/${n}`, state: 'open', updated_at: '2026-10-14T20:00:00Z', labels: [{ name: 'statut::prêt' }, 'brut'],
    milestone: { title: 'J', due_on: '2026-10-20T00:00:00Z' }, body: 'corps', ...extra,
  });
  const pr = (n: number, extra: Json = {}) => item(n, { pull_request: { url: 'x' }, ...extra });
  const s = createServer((req: IncomingMessage, r) => {
    const u = new URL(req.url ?? '', 'http://x');
    const pref = u.pathname.startsWith('/api/v3/') ? '/api/v3' : '';
    const p = u.pathname.slice(pref.length);
    vus.push({ methode: req.method ?? '', url: req.url ?? '', auth: req.headers.authorization });
    const page = u.searchParams.get('page') ?? '1';
    const ouvert = u.searchParams.get('state') === 'open';
    r.setHeader('content-type', 'application/json');
    const rend = (corps: Json[]) => r.end(JSON.stringify(corps));
    if (p === '/orgs/org/repos') {
      if (page === '1') {
        r.setHeader('link', `<${nUrl}${pref}/orgs/org/repos?type=all&per_page=100&page=2>; rel="next", <${nUrl}${pref}/orgs/org/repos?page=2>; rel="last"`);
        return rend([{ full_name: 'org/depot' }, { full_name: 'org/vieux', archived: true }, { full_name: 'org/sans', has_issues: false }]);
      }
      return rend([{ full_name: 'org/autre' }]);
    }
    if (p === '/users/moi/repos') return rend([{ full_name: 'moi/perso' }, { full_name: 'Org/Depot' }]); // déjà vu, casse près
    if (p === '/repos/org/depot/issues') {
      if (panne) return r.writeHead(500).end('boom');
      const corps = ouvert ? [item(1, { assignees: [{ login: 'ana' }] }), item(2, { labels: [] }), item(3), pr(4), pr(5)] : [item(1, { state: 'closed' }), pr(5, { state: 'closed' })];
      return lenteur
        ? void setTimeout(() => {
            lentesRendues += 1;
            rend(corps);
          }, lenteur)
        : rend(corps);
    }
    if (p === '/repos/dep/long/issues' && ouvert) {
      pagesLongues += 1;
      r.setHeader('link', `<${nUrl}${pref}/repos/dep/long/issues?state=open&page=${Number(page) + 1}>; rel="next"`);
      return rend([item(pagesLongues)]);
    }
    if (p === '/repos/lim/ite/issues') return r.writeHead(403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1792600000' }).end('{"message":"rate limit"}');
    if (p === '/repos/ret/ard/issues') return r.writeHead(429, { 'retry-after': '30' }).end('{}');
    if (p === '/repos/pays/ok/issues') return r.writeHead(200, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '1792600000' }).end(JSON.stringify(ouvert ? [item(8)] : []));
    if (p === '/repos/red/ir/issues') return r.writeHead(302, { location: `${autre}/vol` }).end();
    if (p === '/repos/pie/ge/issues') {
      r.setHeader('link', `<${autre}/piege?page=2>; rel="next"`);
      return rend([item(9)]);
    }
    if (p === '/repos/err/or/issues') return r.writeHead(500).end(`boom ${req.headers.authorization}`);
    rend([]);
  });
  const piege = createServer((req: IncomingMessage, r) => {
    ailleurs.push({ methode: req.method ?? '', url: req.url ?? '', auth: req.headers.authorization });
    r.end('[]');
  });
  const ecoute = async () => {
    await Promise.all([s, piege].map((x) => new Promise<void>((ok) => x.listen(0, '127.0.0.1', ok))));
    nUrl = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
    autre = `http://127.0.0.1:${(piege.address() as AddressInfo).port}`;
    return { url: nUrl, autre };
  };
  return { s, piege, vus, ailleurs, ecoute, pagesLongues: () => pagesLongues, panne: (b: boolean) => (panne = b), lenteur: (ms: number) => (lenteur = ms), lentesRendues: () => lentesRendues };
}

describe('fournisseur GitHub', () => {
  const f = forgeGithub();
  const tmp = mkdtempSync(join(tmpdir(), 'tickets-gh-'));
  const jeton = join(tmp, 'jeton');
  const JETON_GH = 'github_pat_secret-de-test-0123456789';
  const maintenant = Date.parse('2026-10-15T00:00:00Z');
  let url = '';
  const cfg = (o: Partial<Parameters<typeof lireGithub>[0]> = {}) => ({ url, jeton, organisations: [], utilisateurs: [], depots: [], ...o });
  before(async () => {
    writeFileSync(jeton, JETON_GH + '\n');
    ({ url } = await f.ecoute());
  });
  after(() => {
    f.s.close();
    f.piege.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('tickets et PR séparés par nature, ref « org/depot#n », labels, jalon et corps repris', async () => {
    const r = await lireGithub(cfg({ depots: ['org/depot'] }), maintenant);
    assert.deepEqual(r.tickets.map((i) => [i.ref, i.nature]), [['org/depot#1', 'ticket'], ['org/depot#2', 'ticket'], ['org/depot#3', 'ticket'], ['org/depot#4', 'PR'], ['org/depot#5', 'PR']]);
    assert.deepEqual(r.tickets[0], { nature: 'ticket', source: '', ref: 'org/depot#1', title: 't 1', url: 'https://w/1', repo: 'org/depot', labels: ['statut::prêt', 'brut'], assignes: ['ana'], jalon: 'J', due: '2026-10-20', description: 'corps', updated: '2026-10-14T20:00:00Z' });
    assert.deepEqual(r.tickets[1].labels, []);
    assert.deepEqual(r.activite.map((a) => [a.kind, a.ref, a.state, a.source]), [['ticket', 'org/depot#1', 'closed', ''], ['PR', 'org/depot#5', 'closed', '']]);
    assert.deepEqual(r.tickets[1].assignes, []);
    assert.deepEqual([r.web, r.liste.base, r.liste.label, r.liste.assigne, r.tronque, r.reprise], [url, `${url}/{repo}/issues?q=is%3Aopen`, '+label%3A%22{label}%22', '+assignee%3A{u}', false, undefined]);
    assert.ok(f.vus.some((q) => q.url.includes('since=2026-10-14T00%3A00%3A00.000Z') && q.url.includes('state=all')));
    assert.ok(!JSON.stringify(r).includes(JETON_GH));
  });

  it('GET seulement, jeton dans le seul en-tête authorization, lisible malgré le préfixe /api/v3', async () => {
    const n = f.vus.length;
    const r = await lireGithub(cfg({ url: url + '/api/v3/', depots: ['org/depot'] }), maintenant);
    assert.equal(r.tickets.length, 5);
    assert.equal(r.web, url);
    const vus = f.vus.slice(n);
    assert.ok(vus.length >= 2 && vus.every((q) => q.methode === 'GET' && q.auth === `Bearer ${JETON_GH}` && q.url.startsWith('/api/v3/') && !q.url.includes(JETON_GH)));
    assert.equal(baseWeb('https://api.github.com'), 'https://github.com');
    assert.equal(baseWeb('https://forge.exemple/api/v3/'), 'https://forge.exemple');
    assert.equal(baseWeb('http://127.0.0.1:9'), 'http://127.0.0.1:9');
  });

  it('organisation paginée par Link, utilisateur, archivés et sans tickets ignorés, dépôt vu une seule fois', async () => {
    const n = f.vus.length;
    const r = await lireGithub(cfg({ organisations: ['org'], utilisateurs: ['moi'], depots: ['org/depot'] }), maintenant);
    const vus = f.vus.slice(n).map((q) => q.url);
    assert.ok(vus.some((q) => q.startsWith('/orgs/org/repos?type=all&per_page=100&page=2')), 'page 2 suivie par Link');
    assert.ok(vus.some((q) => q.startsWith('/users/moi/repos?type=owner&per_page=100')));
    const depots = new Set(vus.flatMap((q) => /^\/repos\/([^/]+\/[^/]+)\/issues/.exec(q)?.[1] ?? []));
    assert.deepEqual([...depots].sort(), ['moi/perso', 'org/autre', 'org/depot']);
    assert.equal(r.tickets.length, 5, 'org/depot, listé trois fois, compte une fois');
  });

  it('pagination bornée : PAGES_MAX pages par liste, puis relevé tronqué', async () => {
    const r = await lireGithub(cfg({ depots: ['dep/long'] }), maintenant);
    assert.equal(r.tronque, true);
    assert.equal(f.pagesLongues(), PAGES_MAX);
    assert.equal(r.tickets.length, PAGES_MAX);
  });

  it('Link vers une autre origine : refusé sans requête, le jeton ne part pas', async () => {
    await assert.rejects(lireGithub(cfg({ depots: ['pie/ge'] }), maintenant), (x: Error) => /pagination hors de la source refusée/.test(x.message) && !x.message.includes(JETON_GH));
    assert.deepEqual(f.ailleurs, []);
  });

  it('redirection 302 vers une autre forge : non suivie, source en erreur, aucune requête chez l’autre', async () => {
    await assert.rejects(lireGithub(cfg({ depots: ['red/ir'] }), maintenant), (x: Error) => /injoignable sur \/repos\/red\/ir\/issues : .*redirect/.test(x.message) && !x.message.includes(JETON_GH));
    assert.deepEqual(f.ailleurs, []);
    assert.ok(f.vus.every((q) => q.auth === `Bearer ${JETON_GH}`));
  });

  it('limite de débit : 403 quota épuisé, 429 retry-after, quota épuisé par un 2xx suspend après le relevé', async () => {
    const e1 = await lireGithub(cfg({ depots: ['lim/ite'] }), maintenant).catch((x: Error) => x);
    assert.ok(e1 instanceof LimiteDebit && e1.reprise === 1792600000 * 1000);
    assert.ok(!String(e1).includes(JETON_GH) && !String(e1).includes('rate limit'));
    const e2 = await lireGithub(cfg({ depots: ['ret/ard'] }), maintenant).catch((x: Error) => x);
    assert.ok(e2 instanceof LimiteDebit && e2.reprise === maintenant + 30_000);
    const r = await lireGithub(cfg({ depots: ['pays/ok'] }), maintenant);
    assert.deepEqual([r.tickets.map((i) => i.ref), r.reprise], [['pays/ok#8'], 1792600000 * 1000]);
  });

  it('erreurs nommées sans chemin de requête ni corps ni jeton : HTTP, jeton absent ou vide, config incomplète', async () => {
    const e = await lireGithub(cfg({ depots: ['err/or'] }), maintenant).catch((x: Error) => x);
    assert.match(String(e), /HTTP 500 sur \/repos\/err\/or\/issues$/);
    assert.ok(!String(e).includes(JETON_GH) && !String(e).includes('boom') && !String(e).includes('?'));
    await assert.rejects(lireGithub(cfg({ jeton: join(tmp, 'absent'), depots: ['org/depot'] })), (x: Error) => x.message === `jeton GitHub illisible : ${join(tmp, 'absent')}`);
    writeFileSync(join(tmp, 'vide'), '\n');
    await assert.rejects(lireGithub(cfg({ jeton: join(tmp, 'vide'), depots: ['org/depot'] })), /jeton GitHub vide : /);
    await assert.rejects(lireGithub(cfg({ url: '', depots: ['org/depot'] })), /url manquante/);
    await assert.rejects(lireGithub(cfg()), /aucune organisation/);
    await assert.rejects(lireGithub(cfg({ depots: ['sans-slash'] })), /dépôt invalide/);
  });
});

describe('source GitHub : limite de débit', () => {
  const f = forgeGithub();
  const tmp = mkdtempSync(join(tmpdir(), 'tickets-lim-'));
  const jeton = join(tmp, 'jeton');
  let url = '';
  const reset = 1_792_600_000_000; // ms, l'instant que la fausse forge annonce
  const avant = reset - 3_600_000;
  const ctx = (depots: string[]) => essai({ ...DEFAUTS, sources: [{ nom: 'gh', type: 'github', url, jeton, depots }] }, join(tmp, depots[0].replace('/', '-')));
  before(async () => {
    writeFileSync(jeton, 'github_pat_secret-de-test\n');
    ({ url } = await f.ecoute());
  });
  after(() => {
    f.s.close();
    f.piege.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('quota épuisé sans relevé : pas une panne mais « jamais », la forge n’est plus sollicitée avant la reprise', async () => {
    const c = ctx(['lim/ite']);
    oublier();
    await assert.rejects(lireSource(c, 'gh', avant), /limite de débit atteinte, reprise à 2026-/);
    const n = f.vus.length;
    assert.ok(n > 0);
    await assert.rejects(lireSource(c, 'gh', avant + 60_000), /limite de débit/);
    assert.equal(f.vus.length, n);
    assert.equal((await relever(c, reglages(c.config).sources[0], avant + 120_000)).erreur, undefined);
    await assert.rejects(lire(c, avant + 120_000), /aucun relevé/);
    await assert.rejects(lireSource(c, 'gh', reset + 1_000), /limite de débit/);
    assert.ok(f.vus.length > n, 'sollicitée de nouveau après la reprise');
  });

  it('quota épuisé par un 2xx : le relevé est gardé et rendu avec `limite`, puis la forge attend la reprise', async () => {
    const c = ctx(['pays/ok']);
    oublier();
    const v = await lireSource(c, 'gh', avant);
    assert.deepEqual([v.n_tickets, v.limite], [1, reset]);
    const n = f.vus.length;
    const w = await lireSource(c, 'gh', avant + 3_000_000);
    assert.deepEqual([w.releve, w.limite, f.vus.length], [avant, reset, n]);
    assert.equal((await lireSource(c, 'gh', reset + 1_000)).limite, undefined);
  });
});

describe('vue fusionnée : GitLab et GitHub', () => {
  const gl = forge();
  const gh = forgeGithub();
  const tmp = mkdtempSync(join(tmpdir(), 'tickets-vue-'));
  const jetonGl = join(tmp, 'jeton-gl');
  const jetonGh = join(tmp, 'jeton-gh');
  const JETON_GH = 'github_pat_secret-de-test-0123456789';
  const t0 = Date.parse('2026-10-15T08:00:00Z');
  let urlGl = '';
  let urlGh = '';
  const config = (extra: Json = {}) => ({
    ...DEFAUTS, cadence: 0, plancher: 0,
    sources: [{ nom: 'gl', type: 'gitlab', libelle: 'Forge L', url: urlGl, jeton: jetonGl, groupes: ['g'] }, { nom: 'gh', type: 'github', libelle: 'Forge H', url: urlGh, jeton: jetonGh, depots: ['org/depot'], ...extra }],
  });
  const visitesGh = () => gh.vus.filter((q) => q.url.startsWith('/repos/org/depot/issues') && q.url.includes('state=open')).length;
  before(async () => {
    writeFileSync(jetonGl, JETON + '\n');
    writeFileSync(jetonGh, JETON_GH + '\n');
    await new Promise<void>((ok) => gl.s.listen(0, '127.0.0.1', ok));
    urlGl = `http://127.0.0.1:${(gl.s.address() as AddressInfo).port}`;
    ({ url: urlGh } = await gh.ecoute());
  });
  after(() => {
    gl.s.close();
    gh.s.close();
    gh.piege.close();
    rmSync(tmp, { recursive: true, force: true });
  });
  const entree = (ctx: ReturnType<typeof essai>, nom: string) => (ctx.pub.donnees.sources as Json[]).find((x) => x.nom === nom)!;

  it('EX-002 : les deux sources fusionnées, chaque élément porte sa source et sa nature, comptes par source', async () => {
    const ctx = essai(config(), join(tmp, 'ex2'));
    oublier();
    const r = await lire(ctx, t0);
    const d = ctx.pub.donnees;
    assert.deepEqual(r, { releve: t0, n: 2 });
    assert.equal(d.n_open, 7); // 4 tickets GitLab + 3 tickets GitHub ; les MR et PR n'y entrent pas
    assert.equal(d.regles.decision, 'décision'); // BR-005 : la page sait quel statut est une décision
    const el = d.elements as Json[];
    assert.deepEqual(['ticket', 'MR', 'PR'].map((n) => el.filter((e) => e.nature === n).length), [7, 2, 2]);
    assert.deepEqual(['gl', 'gh'].map((n) => el.filter((e) => e.source === n).length), [6, 5]);
    assert.ok(el.every((e) => ['gl', 'gh'].includes(e.source) && e.url));
    assert.equal(el.find((e) => e.ref === 'org/depot#2')!.statut, 'ouvert'); // GitHub sans label de statut
    assert.equal(el.find((e) => e.ref === 'g/b!5')!.statut, '—'); // GitLab : inchangé
    assert.deepEqual([d.grille_nature['gh:org/depot'], d.grille_nature['gl:g/a'], d.grille_nature['gl:h/p']], [{ tickets: 3, mr: 2 }, { tickets: 2, mr: 1 }, { tickets: 1, mr: 0 }]);
    assert.deepEqual((d.sources as Json[]).map((x) => [x.nom, x.libelle, x.type, x.releve, x.ancien, x.tronque, x.erreur, x.limite]), [
      ['gl', 'Forge L', 'gitlab', t0, false, false, undefined, undefined], ['gh', 'Forge H', 'github', t0, false, false, undefined, undefined],
    ]);
    assert.deepEqual([d.web, d.liste.base], [urlGl, `${urlGl}/{repo}/-/issues?state=opened`]);
    assert.ok(!JSON.stringify(d).includes('corps'), 'le corps ne part pas');
  });

  it('EX-004 : GitHub en 500, le relevé GitLab avance, les éléments GitHub restent `ancien`, la vue lève avec le libellé', async () => {
    const ctx = essai(config(), join(tmp, 'ex4'));
    oublier();
    await lire(ctx, t0);
    gh.panne(true);
    await assert.rejects(lire(ctx, t0 + 1_000), (e: Error) => /^Forge H : HTTP 500 sur \/repos\/org\/depot\/issues$/.test(e.message) && !e.message.includes('Forge L'));
    const d = ctx.pub.donnees;
    assert.deepEqual([entree(ctx, 'gl').releve, entree(ctx, 'gl').ancien], [t0 + 1_000, false]);
    assert.deepEqual([entree(ctx, 'gh').releve, entree(ctx, 'gh').ancien, entree(ctx, 'gh').erreur], [t0, true, 'HTTP 500 sur /repos/org/depot/issues']);
    assert.equal((d.elements as Json[]).filter((e) => e.source === 'gh').length, 5);
    assert.equal(d.n_open, 7);
    // la source seule lève aussi, et la vue se rétablit au relevé suivant
    await assert.rejects(lireSource(ctx, 'gh', t0 + 1_500), /HTTP 500/);
    gh.panne(false);
    await lire(ctx, t0 + 2_000);
    assert.equal(entree(ctx, 'gh').ancien, false);
  });

  it('EX-004 : jeton GitHub supprimé, l’erreur nomme le fichier sans contenu, GitLab suit', async () => {
    const ctx = essai(config({ jeton: join(tmp, 'absent') }), join(tmp, 'ex4b'));
    oublier();
    const e = await lire(ctx, t0).catch((x: Error) => x);
    assert.equal((e as Error).message, `Forge H : jeton GitHub illisible : ${join(tmp, 'absent')}`);
    assert.equal(ctx.pub.donnees.n_open, 4); // GitLab seul, publié malgré l'échec
    assert.ok(!JSON.stringify(ctx.pub).includes(JETON_GH));
  });

  it('R-A : une forge lente, sans être en panne, ne retient pas les autres ; son relevé reste en vol et se partage', async () => {
    const ctx = essai(config(), join(tmp, 'ra'));
    oublier();
    await lire(ctx, t0);
    // Marges larges : sur un nœud chargé (le pod d'installation), GitLab peut mettre plus de 100 ms à répondre. Le délai borne la
    // lecture, la lenteur de GitHub le dépasse de loin. On ne mesure pas une durée : on observe que la vue est rendue AVANT que
    // la forge lente ait répondu (l'état, pas l'horloge).
    gh.lenteur(3_000);
    const n = visitesGh();
    const rendues = gh.lentesRendues();
    const r = await lire(ctx, t0 + 1_000, 500); // ne lève pas : la source lente n'est pas en échec
    assert.equal(gh.lentesRendues(), rendues, 'la vue n’attend pas la forge lente');
    assert.deepEqual(r, { releve: t0 + 1_000, n: 2 }); // GitLab a avancé
    assert.deepEqual([entree(ctx, 'gl').releve, entree(ctx, 'gl').ancien], [t0 + 1_000, false]);
    assert.deepEqual([entree(ctx, 'gh').releve, entree(ctx, 'gh').ancien, entree(ctx, 'gh').erreur], [t0, true, undefined]);
    assert.equal((ctx.pub.donnees.elements as Json[]).filter((e) => e.source === 'gh').length, 5);
    await lire(ctx, t0 + 1_500, 100); // le relevé en vol est partagé
    assert.equal(visitesGh() - n, 1);
    const m = await relever(ctx, reglages(ctx.config).sources[1], t0 + 1_600); // attend la fin du relevé en vol
    gh.lenteur(0);
    assert.deepEqual([m.releve!.a, m.erreur], [t0 + 1_000, undefined]); // le relevé tardif est servi, sans nouvelle sollicitation
    assert.equal(visitesGh() - n, 1);
  });

  it('limite de débit : la source suspendue n’est pas sollicitée avant le reset et ne met pas la vue en erreur', async () => {
    const reset = 1_792_600_000_000;
    const avant = reset - 3_600_000;
    const sources = (depots: string[]) => ({ ...config(), sources: [{ nom: 'gl', type: 'gitlab', url: urlGl, jeton: jetonGl, groupes: ['g'] }, { nom: 'gh', type: 'github', url: urlGh, jeton: jetonGh, depots }] });
    const visites = (depot: string) => gh.vus.filter((q) => q.url.startsWith(`/repos/${depot}/issues`)).length;
    for (const depot of ['pays/ok', 'lim/ite']) {
      const ctx = essai(sources([depot]), join(tmp, 'lim-' + depot.replace('/', '-')));
      oublier();
      await lire(ctx, avant); // ne lève pas
      const n = visites(depot);
      assert.ok(n > 0);
      assert.deepEqual([entree(ctx, 'gh').ancien, entree(ctx, 'gh').limite, entree(ctx, 'gh').erreur], [true, reset, undefined]);
      assert.equal(entree(ctx, 'gl').ancien, false);
      await lire(ctx, avant + 60_000);
      assert.equal(visites(depot), n, 'pas de sollicitation avant le reset');
      await lire(ctx, reset + 1_000);
      assert.ok(visites(depot) > n, 'sollicitée de nouveau après le reset');
    }
  });

  it('rien n’a jamais réussi : la vue lève (« jamais »), et publie quand même l’état de chaque source', async () => {
    const ctx = essai({ ...DEFAUTS, sources: [{ nom: 'gh', type: 'github', url: urlGh, jeton: jetonGh, depots: ['lim/ite'] }] }, join(tmp, 'jamais'));
    oublier();
    await assert.rejects(lire(ctx, 1_792_600_000_000 - 3_600_000), /aucun relevé/);
    assert.deepEqual([ctx.pub.donnees.n_open, entree(ctx, 'gh').releve, entree(ctx, 'gh').ancien], [0, 0, true]);
  });

  describe('#95 : sources dans les projets', () => {
    const projets = () => [
      projet('projet-a', [{ nom: 'gl', type: 'gitlab', libelle: 'Forge L', url: urlGl, jeton: jetonGl, groupes: ['g'] }]),
      projet('projet-b', [{ nom: 'gh', type: 'github', libelle: 'Forge H', url: urlGh, jeton: jetonGh, depots: ['org/depot'] }]),
      projet('projet-c', []),
    ];
    const base = { ...DEFAUTS, cadence: 0, plancher: 0 };
    // les champs de la revue : tout ce que `vue()` publie, sauf les listes que la page filtre elle-même
    const CHAMPS_REVUE = ['today', 'n_open', 'parking', 'user', 'jalons', 'defauts', 'horizon', 'en_vol', 'grille', 'grille_owner', 'grille_nature', 'statuts', 'a_faire', 'reste'];

    it('AC-16 : chaque source publiée porte son `projet` ; la vue fusionnée est celle d’avant', async () => {
      const ctx = essai(base, join(tmp, 'p-fus'), undefined, projets());
      oublier();
      await lire(ctx, t0);
      assert.deepEqual((ctx.pub.donnees.sources as Json[]).map((x) => [x.nom, x.projet]), [['gl', 'projet-a'], ['gh', 'projet-b']]);
      const avant = essai(config(), join(tmp, 'p-avant'));
      oublier();
      await lire(avant, t0);
      for (const k of ['n_open', 'grille', 'grille_nature', 'a_faire', 'reste', 'elements', 'activite', 'user'])
        assert.deepEqual(ctx.pub.donnees[k], avant.pub.donnees[k], k);
    });

    it('AC-17 : la revue de chaque projet égale celle d’une instance à ses seules sources, sans les listes ; un projet sans source est vide', async () => {
      const ctx = essai(base, join(tmp, 'p-rev'), undefined, projets());
      oublier();
      await lire(ctx, t0);
      const pp = ctx.pub.donnees.par_projet as Record<string, Json>;
      assert.deepEqual(Object.keys(pp), ['projet-a', 'projet-b', 'projet-c']);
      for (const r of Object.values(pp)) assert.ok(!('elements' in r) && !('activite' in r), 'les listes ne sont pas dupliquées');
      for (const [id, nom] of [['projet-a', 'gl'], ['projet-b', 'gh']]) {
        const solo = essai({ ...base, sources: [config().sources.find((x) => x.nom === nom)] }, join(tmp, 'p-solo-' + nom));
        oublier();
        await lire(solo, t0);
        const attendu = Object.fromEntries(CHAMPS_REVUE.map((k) => [k, solo.pub.donnees[k]]));
        assert.deepEqual(pp[id], attendu, id);
      }
      assert.equal(pp['projet-a'].n_open, 4);
      assert.equal(pp['projet-b'].n_open, 3);
      assert.deepEqual([pp['projet-c'].n_open, pp['projet-c'].user, pp['projet-c'].grille, pp['projet-c'].a_faire], [0, [], {}, []]);
    });

    it('sans projets explicites (config d’avant, projet implicite), `par_projet` n’est pas publié et les sources sont du projet implicite', async () => {
      for (const p of [undefined, [IMPLICITE]]) {
        const ctx = essai(config(), join(tmp, 'p-impl-' + (p ? 'i' : 'a')), undefined, p);
        oublier();
        await lire(ctx, t0);
        assert.ok(!('par_projet' in ctx.pub.donnees));
        assert.deepEqual((ctx.pub.donnees.sources as Json[]).map((x) => x.projet), ['principal', 'principal']);
      }
    });

    it('AC-15 : le cache d’une source de l’ancienne forme est relu sous projets, sans solliciter la forge', async () => {
      const etat = join(tmp, 'p-cache');
      const gitlab = { url: urlGl, jeton: jetonGl, groupes: ['g'], projets: [] };
      oublier();
      await lire(essai({ ...DEFAUTS, gitlab }, etat), t0);
      statSync(join(etat, 'tickets', 'sources', 'gitlab.json'));
      const n = gl.vus.length;
      oublier(); // le module redémarre : plus de mémoire, seulement le cache
      const ctx = essai({ ...DEFAUTS }, etat, undefined, [projet('projet-a', [{ nom: 'gitlab', type: 'gitlab', url: urlGl, jeton: jetonGl, groupes: ['g'] }])]);
      await lire(ctx, t0 + 1_000);
      assert.equal(gl.vus.length, n, 'cadence et plancher tenus à travers la migration');
      assert.deepEqual([ctx.pub.donnees.n_open, entree(ctx, 'gitlab').projet, entree(ctx, 'gitlab').releve], [4, 'projet-a', t0]);
    });

    it('AC-19 : deux jetons distincts, chacun ne part qu’à sa forge ; aucun jeton ni chemin de jeton dans `donnees` ni dans l’état des sources', async () => {
      const ctx = essai(base, join(tmp, 'p-jetons'), undefined, projets());
      oublier();
      await lire(ctx, t0);
      const resume = await lireSource(ctx, 'gl', t0 + 1);
      assert.ok(gl.vus.length > 0 && gl.vus.every((q) => q.jeton === JETON), 'GitLab ne voit que son jeton');
      assert.ok(gh.vus.length > 0 && gh.vus.every((q) => !(q.auth ?? '').includes(JETON) && (q.auth ?? '').includes(JETON_GH)), 'GitHub ne voit que le sien');
      const publie = JSON.stringify([ctx.pub, resume]);
      for (const secret of [JETON, JETON_GH, jetonGl, jetonGh, tmp]) assert.ok(!publie.includes(secret), secret);
    });
  });
});
