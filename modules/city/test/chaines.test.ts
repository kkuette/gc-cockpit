// Lecture pure des chaînes (modules/city/chaines.ts), sur des jeux de données factices à la forme de Gas City 1.5.0 :
// phases, étapes, lots, tours, publication, heures, file d'attente, questions. Les tests se nomment par EX-00n.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';
import { chaine, duree, entreesOuvertes, file, hypotheses, indexerEvenements, lanceurDe, nouveauTemps, questions, rangDe, refTicket, reponseDefaut, type Bead, type Chaine, type Graphe, type Textes } from '../chaines.ts';
import { evenement, FORMULE, graphe, iso, manifeste, MIN, pas, racine, t0, type Etape } from './fixtures-chaines.ts';

const dir = join(import.meta.dirname, 'fixtures', 'chaines');
const json = <T>(nom: string) => JSON.parse(readFileSync(join(dir, nom), 'utf8')) as T;
const texte = (nom: string) => readFileSync(join(dir, nom), 'utf8');
type Jeu = { racine: Bead; graphe: Graphe; evenements: Record<string, unknown>[] };

function lire(nom: string, maintenant = t0 + 200 * MIN, suite?: Parameters<typeof chaine>[5]): Chaine {
  const j = json<Jeu>(nom);
  const temps = nouveauTemps();
  indexerEvenements(j.evenements, temps);
  return chaine(j.racine, j.graphe, temps, maintenant, undefined, suite);
}
const phase = (c: Chaine, nom: string) => c.phases!.find((p) => p.nom === nom)!;
const etats = (c: Chaine) => c.phases!.map((p) => p.etat);

describe('chaîne fermée (EX-001)', () => {
  const suite = { attentes: [{ id: 'ab-att1', status: 'closed' }], ouverts: [] };
  const c = lire('ex001.json', t0 + 200 * MIN, suite);

  test('EX-001 : huit phases faites, notes « 4 lots » et « 1 tour »', () => {
    assert.deepEqual(etats(c), Array(8).fill('faite'));
    assert.equal(phase(c, 'Implémentation').note, '4 lots');
    assert.equal(phase(c, 'Revue').note, '1 tour');
    assert.equal(phase(c, 'Revue').tours, 1);
    assert.deepEqual(phase(c, 'Implémentation').lots!.map((l) => [l.id, l.etat]), [['ab-lot1', 'faite'], ['ab-lot2', 'faite'], ['ab-lot3', 'faite'], ['ab-lot4', 'faite']]);
    assert.deepEqual(phase(c, 'Implémentation').lots!.map((l) => l.fin), [30, 38, 46, 54].map((m) => t0 + m * MIN));
  });

  test('EX-001 : ni enveloppe ni boucle parmi les étapes, ordre des dépendances', () => {
    assert.deepEqual(c.etapes.map((e) => e.id), Array.from({ length: 21 }, (_, i) => `ab-s${String(i + 1).padStart(2, '0')}`));
    assert.equal(c.etapes[1].step, 'requirements');
    assert.equal(c.etapes[2].step, 'prepare-plan'); // `<formule>.` retiré
  });

  test('EX-001 : publication sans clé _path, durée 1 h 42', () => {
    assert.deepEqual(c.publication, {
      statut: 'published',
      action: 'push_pr_merge',
      raison: 'merged',
      extras: [
        { cle: 'merge_sha', valeur: '0123abc' },
        { cle: 'mr_url', valeur: 'https://forge.example/groupe/depot/-/merge_requests/9' },
        { cle: 'remote_status', valeur: 'origin_forge' },
      ],
    });
    assert.equal(c.fin! - c.debut!, 102 * MIN);
    assert.equal(duree(c.fin! - c.debut!), '1 h 42');
    assert.deepEqual([c.ouverte, c.issue, c.ticket, c.rig, c.formule, c.enCours], [false, 'pass', 'groupe/depot#1', 'atelier', FORMULE, null]);
  });

  test('EX-001 : Installation suit l’attente, puis ses dépendants', () => {
    const dep = { id: 'ab-inst', status: 'open', dependencies: [{ issue_id: 'ab-inst', depends_on_id: 'ab-att1', type: 'blocks' }] };
    assert.equal(phase(lire('ex001.json', t0, { attentes: [{ id: 'ab-att1', status: 'open' }], ouverts: [] }), 'Installation').etat, 'attente');
    assert.equal(phase(lire('ex001.json', t0), 'Installation').etat, 'attente'); // attente non lue : ouverte
    assert.equal(phase(lire('ex001.json', t0, { attentes: [{ id: 'ab-att1', status: 'closed' }], ouverts: [dep] }), 'Installation').etat, 'en_cours');
    assert.equal(phase(c, 'Installation').etat, 'faite');
  });
});

describe('chaîne en cours (EX-002)', () => {
  const c = lire('ex002.json', t0 + 45 * MIN);

  test('EX-002 : faite, faite, faite, en cours (lots 0/5), à venir…', () => {
    assert.deepEqual(etats(c), ['faite', 'faite', 'faite', 'en_cours', 'a_venir', 'a_venir', 'a_venir', 'attente']);
    assert.equal(phase(c, 'Implémentation').note, 'lots 0/5');
    assert.equal(phase(c, 'Implémentation').lots!.length, 5);
    assert.deepEqual(c.enCours, { phase: 'Implémentation', etape: 'implement', agent: 'ouvrier-1', depuis: t0 + 40 * MIN });
    assert.deepEqual([c.ouverte, c.ticket, c.fin, c.publication], [true, 'groupe/depot#2', null, null]);
    assert.equal(c.debut, t0);
  });

  test('un lot qui finit passe la note à « lots 1/5 »', () => {
    const j = json<Jeu>('ex002.json');
    const rows = JSON.parse(String(j.graphe.beads.find((b) => b.metadata?.['gc.kind'] === 'drain')!.metadata!['gc.drain_manifest.v1']));
    rows.rows[0].status = 'succeeded';
    j.graphe.beads.find((b) => b.metadata?.['gc.kind'] === 'drain')!.metadata!['gc.drain_manifest.v1'] = JSON.stringify(rows);
    const temps = nouveauTemps();
    indexerEvenements([evenement(900, 'completed', t0 + 44 * MIN, 'ab-x', 'ab-lot1')], temps);
    const v = chaine(j.racine, j.graphe, temps, t0 + 45 * MIN);
    assert.equal(phase(v, 'Implémentation').note, 'lots 1/5');
    assert.equal(phase(v, 'Implémentation').lots![0].fin, t0 + 44 * MIN);
    assert.equal(v.mouvement, t0 + 44 * MIN);
  });
});

// #17 : pendant le drain, les lignes du manifeste restent « wired » et le bead `drain` reste ouvert sans preneur.
describe('drain en cours, manifeste resté « wired » (#17)', () => {
  const r = racine('ab-r', {}, { statut: 'in_progress' });
  const g = graphe('ab-r', pas((i) => (i < 8 ? 'closed' : 'open'), { 'gc.drain_count': '4', 'gc.drain_manifest.v1': manifeste([1, 2, 3, 4].map((n): [string, string] => [`ab-m${n}`, 'wired'])) }));
  const lot = (id: string, statut: string, m: Record<string, unknown> = {}): Bead => ({ id, status: statut, metadata: { 'gc.kind': 'workflow', 'gc.drain_control_id': 'ab-s09', 'gc.routed_to': 'atelier/ouvrier-lot', ...m } });
  const ferme = (n: number) => lot(`ab-lot${n}`, 'closed', { 'gc.outcome': 'pass', 'gc.claimed_at': iso(t0 + (20 + 10 * n) * MIN) });
  const vue = (lots: Bead[]) => chaine(r, g, nouveauTemps(), t0 + 60 * MIN, undefined, { attentes: [], ouverts: [], lots });

  test('l’état des lots vient des racines do-work : phase en cours, lots 2/4, chaîne au lot 3', () => {
    const c = vue([ferme(1), ferme(2), lot('ab-lot3', 'in_progress', { 'gc.claimed_at': iso(t0 + 50 * MIN) }), lot('ab-lot4', 'open')]);
    const p = phase(c, 'Implémentation');
    assert.deepEqual([p.etat, p.note, p.debut], ['en_cours', 'lots 2/4', t0 + 30 * MIN]);
    assert.deepEqual(p.lots!.map((l) => l.etat), ['faite', 'faite', 'en_cours', 'a_venir']);
    assert.deepEqual(c.enCours, { phase: 'Implémentation', etape: 'implement', agent: 'ouvrier-lot', depuis: t0 + 50 * MIN });
  });

  test('entre deux lots, la chaîne reste à l’Implémentation (plus « en attente de prise »)', () => {
    const c = vue([ferme(1), ferme(2), ferme(3), lot('ab-lot4', 'open')]);
    assert.equal(phase(c, 'Implémentation').etat, 'en_cours');
    assert.deepEqual(c.enCours, { phase: 'Implémentation', etape: 'implement', agent: 'ouvrier-lot', depuis: null });
  });

  test('à défaut de racine, l’ancre ; tous les lots fermés : phase faite, « 4 lots », lot en échec', () => {
    const c = vue([ferme(1), lot('ab-lot2', 'closed', { 'gc.outcome': 'fail' }), ferme(3), { id: 'ab-m4', status: 'closed' }]);
    const p = phase(c, 'Implémentation');
    assert.deepEqual([p.etat, p.note], ['faite', '4 lots']);
    assert.deepEqual(p.lots!.map((l) => l.etat), ['faite', 'echec', 'faite', 'faite']);
    assert.equal(c.enCours, null);
  });

  test('aucun lot pris : à venir, la chaîne attend sa prise', () => {
    const c = vue([1, 2, 3, 4].map((n) => lot(`ab-lot${n}`, 'open')));
    assert.deepEqual([phase(c, 'Implémentation').etat, phase(c, 'Implémentation').note, c.enCours], ['a_venir', 'lots 0/4', null]);
  });
});

describe('ticket (EX-003)', () => {
  test('EX-003 : gc.var.ticket, sinon le préfixe du titre, sinon rien', () => {
    assert.equal(refTicket(racine('r', { 'gc.var.ticket': 'groupe/sous/depot#12' })), 'groupe/sous/depot#12');
    assert.equal(refTicket(racine('r', {}, { titre: 'depot#7 : pouls global' })), 'depot#7');
    assert.equal(refTicket(racine('r', { 'gc.var.ticket': 'pas une référence' }, { titre: 'depot#7: collé' })), 'depot#7');
    assert.equal(refTicket(racine('r', {}, { titre: 'build-from-requirements' })), null);
    assert.equal(refTicket(racine('r', {}, { titre: 'depot#1 étape 4 : kit' })), null); // le préfixe doit être la seule référence avant « : »
  });

  test('#31 : l’objet, le résumé des exigences, à défaut celui du design, coupé à 300 caractères ; sinon null', () => {
    const objet = (md: Record<string, string>) => chaine(racine('r', md), graphe('r', []), nouveauTemps(), t0).objet;
    assert.equal(objet({ 'gc.build.requirements_summary': 'lit - en octets', 'gc.build.design_summary': 'le design' }), 'lit - en octets');
    assert.equal(objet({ 'gc.build.design_summary': 'le design' }), 'le design');
    assert.equal(objet({}), null);
    assert.equal([...objet({ 'gc.build.requirements_summary': 'é'.repeat(400) })!].length, 300);
  });
  test('référence GitHub', () => {
    assert.equal(refTicket(racine('r', { 'gc.var.ticket': 'owner/repo#12' })), 'owner/repo#12');
  });
});

describe('file d’attente (EX-004)', () => {
  const chaineA = { ...lire('ex001.json'), id: 'ab-ca', attentes: ['ab-att'], ticket: 'groupe/depot#11' };
  const dep = (id: string, titre: string, ...bloqueurs: string[]): Bead => ({ id, title: titre, status: 'open', dependencies: bloqueurs.map((b) => ({ issue_id: id, depends_on_id: b, type: 'blocks' })) });
  const ouverts = [
    dep('ab-inst', 'groupe/autre#79 : installer la mise à jour', 'ab-att'),
    dep('ab-lanc', 'groupe/depot#12 : lancer la chaîne suivante', 'ab-att'),
    dep('ab-inst2', 'groupe/autre#80 : installer ensuite', 'ab-inst', 'ab-ferme'),
    { id: 'ab-sling', title: 'sling-ab-inst', status: 'open', dependencies: [{ issue_id: 'ab-sling', depends_on_id: 'ab-inst', type: 'tracks' }] },
    dep('ab-hors', 'sans rapport', 'ab-autre'),
  ];

  test('EX-004 : #11 → installation « fusion », #11 → lanceur « même dépôt », installation → installation « fin »', () => {
    const f = file([chaineA], ouverts, [{ id: 'ab-att', status: 'open' }]);
    assert.deepEqual(f.noeuds, [
      { id: 'ab-ca', sorte: 'chaine', libelle: 'groupe/depot#11' },
      { id: 'ab-inst', sorte: 'file', libelle: 'groupe/autre#79' },
      { id: 'ab-lanc', sorte: 'file', libelle: 'groupe/depot#12' },
      { id: 'ab-inst2', sorte: 'file', libelle: 'groupe/autre#80' },
    ]);
    assert.deepEqual(f.liens, [
      { de: 'ab-ca', vers: 'ab-inst', etat: 'attente', motif: 'fusion' },
      { de: 'ab-ca', vers: 'ab-lanc', etat: 'attente', motif: 'meme-depot' },
      { de: 'ab-inst', vers: 'ab-inst2', etat: 'attente', motif: 'fin' },
    ]);
  });

  test('EX-004 : l’attente fermée lève les liens de la chaîne', () => {
    const f = file([chaineA], ouverts, [{ id: 'ab-att', status: 'closed' }]);
    assert.deepEqual(f.liens.map((l) => [l.de, l.vers, l.etat]), [['ab-ca', 'ab-inst', 'levee'], ['ab-ca', 'ab-lanc', 'levee'], ['ab-inst', 'ab-inst2', 'attente']]);
  });

  test('un nom court est comparé au dernier segment du dépôt', () => {
    const f = file([chaineA], [dep('ab-l', 'depot#13 : suite', 'ab-att')], []);
    assert.equal(f.liens[0].motif, 'meme-depot');
  });

  test('trois sauts au plus ; un bloqueur ouvert hors de portée devient un nœud sans suite', () => {
    const suite = [dep('ab-1', 'un', 'ab-att'), dep('ab-2', 'deux', 'ab-1'), dep('ab-3', 'trois', 'ab-2'), dep('ab-4', 'quatre', 'ab-3')];
    assert.deepEqual(file([chaineA], suite, []).noeuds.map((n) => n.id), ['ab-ca', 'ab-1', 'ab-2', 'ab-3']);
    const f = file([chaineA], [...suite.slice(0, 3), dep('ab-5', 'cinq', 'ab-4')], []);
    assert.deepEqual(f.noeuds.map((n) => n.id), ['ab-ca', 'ab-1', 'ab-2', 'ab-3']); // ab-5 dépend d'un bead absent des ouverts : fermé
  });

  test('racine d’une rig sans autre chaîne : un nœud, aucun lien', () => {
    assert.deepEqual(file([{ ...chaineA, attentes: [] }], [], []), { noeuds: [{ id: 'ab-ca', sorte: 'chaine', libelle: 'groupe/depot#11' }], liens: [] });
  });
});

describe('questions : mails et étapes (EX-005, EX-006)', () => {
  const ouverte = lire('ex002.json', t0 + 45 * MIN);
  const mails = json<Record<string, unknown>[]>('mails.json');
  const opts = { maintenant: t0 + 45 * MIN };

  test('EX-005 : mail d’un agent de la chaîne, bead cité, sans réponse → bloquante dépliable', () => {
    const q = questions([ouverte], mails, new Map(), opts);
    assert.equal(q.length, 1);
    assert.deepEqual(
      { ...q[0], extrait: undefined },
      {
        cle: 'mail:ab-ml1',
        sorte: 'bloquante',
        a: t0 + 42 * MIN,
        chaine: 'ab-r2',
        ticket: 'groupe/depot#2',
        titre: 'ab-s09 : verrou de lot reçu par un ouvrier',
        question: 'ab-s09 : verrou de lot reçu par un ouvrier',
        auteur: { agent: 'ouvrier-1', etape: 'implement', bead: 'ab-s09', canal: 'mail' },
        bloque: 'implement',
        sansReponse: null,
        options: null,
        defaut: null,
        echeance: null,
        repondre: { genre: 'maire', citation: 'ab-s09 : verrou de lot reçu par un ouvrier (mail ab-ml1)' },
        extrait: undefined,
      },
    );
    assert.equal(q[0].extrait, "Je reçois le verrou d'un lot au lieu d'une étape.\nQue dois-je faire ?");
  });

  test('EX-005 : une réponse du maire dans le même fil écarte la question', () => {
    const reponse = { id: 'ab-ml9', from: 'mayor', to: 'ouvrier-1', subject: 'Re', body: 'ok', created_at: iso(t0 + 43 * MIN), thread_id: 'th-1' };
    assert.equal(questions([ouverte], [...mails, reponse], new Map(), opts).length, 0);
  });

  test('mails écartés : autre destinataire, avant la chaîne, étranger sans citation', () => {
    const base = { from: 'ouvrier-1', to: 'mayor', subject: 'point', body: 'Où en est-on ?', created_at: iso(t0 + 20 * MIN), thread_id: '' };
    const autres = [
      { ...base, id: 'a', to: 'ouvrier-2', subject: 'ab-s09 : pour un collègue' },
      { ...base, id: 'b', subject: 'ab-s09 : trop tôt', created_at: iso(t0 - MIN) },
      { ...base, id: 'c', from: 'inconnu', subject: 'sans lien', body: 'Où en est-on ?' }, // ni cité ni agent de la chaîne
      { ...base, id: 'd', body: 'Rien de particulier.' }, // agent de la chaîne mais ni question ni blocage
    ];
    assert.deepEqual(questions([ouverte], autres, new Map(), opts), []);
    // le même mail, venu de l'agent de la chaîne et qui pose une question : retenu sans citer de bead
    assert.deepEqual(questions([ouverte], [{ ...base, id: 'e', from: 'claude-ouvrier-1', body: 'Où en est-on ?' }], new Map(), opts).map((q) => [q.cle, q.auteur?.bead]), [['mail:e', null]]);
    assert.deepEqual(questions([ouverte], [{ ...base, id: 'f', from: 'claude-ouvrier-1', body: 'Je suis bloqué sur le lot.' }], new Map(), opts).map((q) => q.cle), ['mail:f']);
  });

  test('un mail est attribué à une seule chaîne, la première qui le cite', () => {
    const autre = { ...ouverte, id: 'ab-r3', ids: ['ab-r3', 'ab-zzz'], ticket: null };
    assert.deepEqual(questions([autre, ouverte], mails, new Map(), opts).map((q) => q.chaine), ['ab-r2']);
  });

  const publish = (maintenant: number, statuts: (i: number) => string = (i) => (i < 19 ? 'closed' : i === 19 ? 'in_progress' : 'open')) => {
    const es = pas(statuts);
    const evs = es.slice(0, 20).map((e, i) => evenement(i, 'started', t0 + i * MIN, e.id, 'ab-r4'));
    const temps = nouveauTemps();
    indexerEvenements(evs, temps);
    return chaine(racine('ab-r4', {}, { statut: 'in_progress' }), graphe('ab-r4', es), temps, maintenant);
  };

  test('EX-006 : étape publish en cours, 25 min sans mouvement → coincée ; à 15 min, rien', () => {
    const dernier = t0 + 19 * MIN;
    const q = questions([publish(dernier + 25 * MIN)], [], new Map(), { maintenant: dernier + 25 * MIN });
    assert.equal(q.length, 1);
    assert.deepEqual([q[0].sorte, q[0].titre, q[0].a, q[0].auteur, q[0].bloque], ['coincee', 'sans mouvement depuis 25 min', dernier, { agent: 'ouvrier-1', etape: 'publish', bead: null, canal: 'chaine' }, 'publish']);
    assert.deepEqual(questions([publish(dernier + 15 * MIN)], [], new Map(), { maintenant: dernier + 15 * MIN }), []);
    assert.equal(questions([publish(dernier + 25 * MIN)], [], new Map(), { maintenant: dernier + 25 * MIN, seuilMs: 30 * MIN }).length, 0);
  });

  test('#40 : une chaîne `actif` (commande en cours, premier plan ou arrière-plan) n\'est pas « sans mouvement » ; le seuil ne change pas', () => {
    const dernier = t0 + 19 * MIN;
    const maintenant = dernier + 25 * MIN;
    const c = publish(maintenant);
    assert.equal(questions([c], [], new Map(), { maintenant }).length, 1);
    assert.equal(questions([{ ...c, actif: false }], [], new Map(), { maintenant }).length, 1);
    assert.deepEqual(questions([{ ...c, actif: true }], [], new Map(), { maintenant }), []);
    // un mouvement plus récent (journal, commit, fichier : posé par le serveur) repousse l'alerte comme avant
    assert.deepEqual(questions([{ ...c, mouvement: maintenant - 5 * MIN }], [], new Map(), { maintenant }), []);
    assert.equal(questions([{ ...c, actif: true }], [], new Map(), { maintenant: maintenant + 3 * 3600_000, seuilMs: MIN }).length, 0, 'actif l\'emporte sur le seuil');
  });

  test('étape prête sans preneur depuis plus que le seuil ; sans heure connue, rien', () => {
    const es = pas((i) => (i < 10 ? 'closed' : 'open')).map((e) => (e.id === 'ab-s11' ? { ...e, assignee: undefined } : e));
    const avecHeure = (fin: number | null) => {
      const temps = nouveauTemps();
      if (fin != null) indexerEvenements([evenement(1, 'completed', fin, 'ab-s10', 'ab-r5')], temps);
      return chaine(racine('ab-r5', {}, { statut: 'in_progress' }), graphe('ab-r5', es), temps, t0 + 60 * MIN);
    };
    const c = avecHeure(t0 + 30 * MIN);
    assert.deepEqual(c.etapes.filter((e) => e.etat === 'prete').map((e) => [e.id, e.pret]), [['ab-s11', t0 + 30 * MIN]]);
    const q = questions([c], [], new Map(), { maintenant: t0 + 60 * MIN });
    assert.deepEqual(q.map((x) => [x.sorte, x.cle, x.titre.includes('prête sans preneur depuis 30 min')]), [['coincee', 'sans-preneur:ab-s11', true]]);
    assert.deepEqual(questions([avecHeure(null)], [], new Map(), { maintenant: t0 + 60 * MIN }), []);
  });

  test('étape bloquée → bloquante ; publication en échec → coincée', () => {
    const bloquee = publish(t0 + 25 * MIN, (i) => (i < 19 ? 'closed' : i === 19 ? 'blocked' : 'open'));
    const q = questions([bloquee], [], new Map(), { maintenant: t0 + 25 * MIN });
    assert.deepEqual(q.map((x) => [x.sorte, x.cle, x.bloque, x.repondre]), [['bloquante', 'bloquee:ab-s20', 'publish', { genre: 'maire', citation: 'groupe/depot#1 : étape publish bloquée' }]]);
    const echec = { ...lire('ex001.json'), publication: { statut: 'failed', action: 'push_pr_merge', raison: 'conflit de fusion', extras: [] } };
    const f = questions([echec], [], new Map(), { maintenant: t0 + 500 * MIN });
    assert.deepEqual(f.map((x) => [x.sorte, x.titre, x.question]), [['coincee', 'publication en échec', 'conflit de fusion']]);
  });

  test('ordre : bloquantes, coincées, à confirmer ; la plus ancienne d’abord ; plafond de 30', () => {
    const c = { ...ouverte, mouvement: t0 + 10 * MIN };
    const textes = new Map<string, Textes>([['ab-r2', { exigences: texte('exigences.md'), plan: texte('plan.md') }]]);
    const q = questions([c], mails, textes, opts);
    assert.deepEqual(q.map((x) => x.sorte), ['bloquante', 'coincee', ...Array(6).fill('confirmer')]);
    const mailsDates = Array.from({ length: 40 }, (_, i) => ({ id: `ab-mm${i}`, from: 'ouvrier-1', to: 'mayor', subject: `ab-s09 : point ${i}`, body: 'Quoi ?', created_at: iso(t0 + (60 - i) * MIN), thread_id: '' }));
    const beaucoup = questions([ouverte], mailsDates, new Map(), { maintenant: t0 + 61 * MIN });
    assert.equal(beaucoup.length, 30);
    assert.ok(beaucoup.every((x, i) => i === 0 || beaucoup[i - 1].a <= x.a));
  });
});

describe('questions à confirmer (EX-007)', () => {
  const exigences = texte('exigences.md');
  const plan = texte('plan.md');
  const ouverte = lire('ex002.json', t0 + 45 * MIN);
  const textes = new Map<string, Textes>([['ab-r2', { exigences, plan }]]);
  // la même chaîne avant l'Implémentation : rien n'est encore passé
  const avant = { ...ouverte, phases: ouverte.phases!.map((p) => (p.nom === 'Implémentation' ? { ...p, etat: 'a_venir' as const, lots: undefined } : p)) };

  test('EX-007 : quatre entrées ouvertes, défaut lu, section et puces voisines ignorées', () => {
    const es = entreesOuvertes(exigences);
    assert.deepEqual(es.map((e) => [e.id, e.titre]), [['OQ-001', 'Où vit la vue'], ['OQ-002', "Seuil d'alerte"], ['OQ-003', 'Réponse connue'], ['OQ-004', 'Citation dans la saisie']]);
    assert.equal(es[0].defaut, "Défaut retenu : le module fournit la vue, et la page l'affiche par un mécanisme générique.");
    assert.equal(es[2].defaut, "Défaut retenu : une question est répondue dès qu'un mail du maire suit dans le même fil.");
    assert.ok(es[2].texte.includes('Une note sur le bead cité compte aussi.')); // corps sur plusieurs lignes
    assert.ok(!es.some((e) => /Confidentialité|OQ-9|OQ-005/.test(e.texte + e.id)));
  });

  test('EX-007 : H-2 et H-4 seulement, avec la phrase « Si … »', () => {
    const hs = hypotheses(plan);
    assert.deepEqual(hs.map((h) => h.id), ['H-2', 'H-4']);
    assert.equal(hs[0].sansReponse, "Si le sujet manque, les références s'affichent sans lien.");
    assert.equal(hs[1].sansReponse, 'Si la racine tarde à se fermer, la chaîne reste affichée.');
    assert.equal(hs[0].defaut, null);
    assert.deepEqual(hypotheses('# Plan sans hypothèses'), []);
  });

  test('EX-007 : quatre plus deux questions « confirmer », défaut et échéance lus', () => {
    const q = questions([avant], [], textes, { maintenant: t0 + 45 * MIN });
    assert.deepEqual(q.map((x) => [x.sorte, x.cle.split(':')[2], x.echeance]), [
      ['confirmer', 'OQ-001', 'avant WI-1'],
      ['confirmer', 'OQ-002', 'avant WI-2'],
      ['confirmer', 'OQ-003', "avant l'implémentation"],
      ['confirmer', 'OQ-004', "avant l'implémentation"],
      ['confirmer', 'H-2', 'avant WI-2'],
      ['confirmer', 'H-4', 'avant WI-2'],
    ]);
    assert.equal(q[0].defaut, "Défaut retenu : le module fournit la vue, et la page l'affiche par un mécanisme générique.");
    assert.deepEqual([q[0].titre, q[0].question, q[0].auteur?.canal, q[0].repondre], ['OQ-001 Où vit la vue', 'Où vit la vue', 'exigences', { genre: 'maire', citation: 'groupe/depot#2 : OQ-001 : Où vit la vue' }]);
    assert.deepEqual([q[5].auteur?.canal, q[5].sansReponse], ['plan', 'Si la racine tarde à se fermer, la chaîne reste affichée.']);
    assert.ok(q[0].extrait!.startsWith('- **OQ-001'));
  });

  test('EX-007 : la Revue faite ne les retire plus (BR-006) ; chaîne fermée ou sans textes → rien', () => {
    const revueFaite = { ...avant, phases: avant.phases!.map((p) => (p.nom === 'Revue' ? { ...p, etat: 'faite' as const } : p)) };
    assert.equal(questions([revueFaite], [], textes, { maintenant: t0 + 45 * MIN }).length, 6);
    assert.deepEqual(questions([{ ...ouverte, ouverte: false }], [], textes, { maintenant: t0 + 45 * MIN }), []);
    assert.deepEqual(questions([ouverte], [], new Map(), { maintenant: t0 + 45 * MIN }), []);
    assert.deepEqual(questions([ouverte], [], new Map([['ab-r2', { exigences: null, plan: undefined }]]), { maintenant: t0 + 45 * MIN }), []);
  });

  test('textes de 100 Ko coupés à 1 200 caractères', () => {
    const long = `## Open Questions\n\n- **OQ-001 — Énorme.** Défaut retenu : ${'é'.repeat(100_000)}.\n`;
    const [e] = entreesOuvertes(long);
    assert.equal([...e.texte].length, 1200);
    const q = questions([ouverte], [], new Map([['ab-r2', { exigences: long }]]), { maintenant: t0 + 45 * MIN });
    assert.equal([...q[0].extrait!].length, 1200);
    const mail = { id: 'ab-big', from: 'ouvrier-1', to: 'mayor', subject: 'ab-s09 : gros', body: `${'😀'.repeat(5000)}?`, created_at: iso(t0 + 42 * MIN), thread_id: '' };
    const [m] = questions([ouverte], [mail], new Map(), { maintenant: t0 + 45 * MIN });
    assert.equal([...m.extrait!].length, 1200);
    assert.ok(!m.extrait!.includes('\ud83d$')); // aucune paire de substitution coupée en deux
  });
});

describe('formule hors table et formes inconnues (EX-009)', () => {
  const es = (noms: string[], statut = 'closed'): Etape[] => noms.map((n, i) => ({ id: `ab-${n}`, step: `mol-do-work.${n}`, statut, assignee: `ag-${i}` }));
  const hors = (beads: Etape[], deps: [string, string][], formule = 'mol-do-work') =>
    chaine(racine('ab-r6', { 'gc.var.ticket': 'groupe/recherche#9' }, { formule, statut: 'in_progress' }), { beads: beads.map((e) => ({ id: e.id, title: e.step, status: e.statut, metadata: { 'gc.step_id': e.step } })), deps: deps.map(([from, to]) => ({ from, to, kind: 'blocks' })) }, nouveauTemps(), t0);

  test('EX-009 : phases = null, étapes à plat dans l’ordre topologique, référence acceptée', () => {
    const c = hors([...es(['gamma', 'beta', 'alpha'])], [['ab-alpha', 'ab-beta'], ['ab-beta', 'ab-gamma']]);
    assert.equal(c.phases, null);
    assert.deepEqual(c.etapes.map((e) => e.step), ['alpha', 'beta', 'gamma']);
    assert.equal(c.ticket, 'groupe/recherche#9');
    assert.deepEqual(questions([c], [], new Map(), { maintenant: t0 }), []);
  });

  test('un cycle n’empêche pas la lecture : toutes les étapes sortent, par id', () => {
    const c = hors(es(['b', 'a']), [['ab-a', 'ab-b'], ['ab-b', 'ab-a']]);
    assert.deepEqual(c.etapes.map((e) => e.id), ['ab-a', 'ab-b']);
  });

  test('un lien vers l’extérieur du graphe est ignoré', () => {
    const c = hors(es(['a']), [['ab-dehors', 'ab-a']]);
    assert.equal(c.etapes[0].etat, 'faite');
  });

  test('gc.drain_manifest.v1 illisible : aucun lot, la phase reste lisible', () => {
    for (const manifeste of ['pas du json', '{"rows": 3}', '[]', '']) {
      const g = graphe('ab-r7', pas((i) => (i < 8 ? 'closed' : 'in_progress'), { 'gc.drain_manifest.v1': manifeste }));
      const c = chaine(racine('ab-r7', {}, { statut: 'in_progress' }), g, nouveauTemps(), t0);
      assert.equal(phase(c, 'Implémentation').lots, undefined);
      assert.equal(phase(c, 'Implémentation').etat, 'en_cours');
    }
  });

  test('formes inconnues ignorées sans exception', () => {
    const c = chaine({} as Bead, { beads: [null, 5, {}, { id: 'x', metadata: 'texte' }] as unknown as Bead[], deps: [null, { from: 1 }] as never }, nouveauTemps(), t0);
    assert.deepEqual([c.titre, c.ticket, c.formule, c.phases, c.publication, c.debut], ['', null, '', null, null, null]);
    assert.equal(indexerEvenements([null, 'x', { type: 'execution.step_started', ts: 'hier' }, { type: 'autre', ts: iso(t0), seq: 9 }] as never, nouveauTemps()), 9);
    assert.deepEqual(questions([c], [null, 3, { to: 'mayor' }] as never, new Map(), { maintenant: t0 }), []);
    assert.deepEqual(entreesOuvertes(''), []);
    assert.deepEqual(file([c], [{ id: 'x', dependencies: 'non' }] as never, []).liens, []);
  });
});

describe('phases : échec, boucle masquée, heures', () => {
  test('une étape en échec marque sa phase ; l’échec de la racine marque la première phase non faite', () => {
    const es = pas((i) => (i < 4 ? 'closed' : 'open'));
    es[3].extra = { 'gc.outcome': 'fail' };
    const c = chaine(racine('ab-r8', {}, { statut: 'in_progress' }), graphe('ab-r8', es), nouveauTemps(), t0);
    assert.deepEqual(etats(c).slice(0, 4), ['faite', 'echec', 'a_venir', 'a_venir']);
    const g = graphe('ab-r8', pas((i) => (i < 8 ? 'closed' : 'open')));
    const r = chaine(racine('ab-r8', { 'gc.outcome': 'fail' }), g, nouveauTemps(), t0);
    assert.deepEqual([r.issue, ...etats(r).slice(2, 6)], ['fail', 'faite', 'echec', 'a_venir', 'a_venir']);
  });

  test('les enveloppes et la boucle relient les étapes sans s’afficher', () => {
    const es: Etape[] = [
      { id: 'a', step: 'plan' },
      { id: 'env', step: 'review.boucle.scope-check', kind: 'scope-check' },
      { id: 'b', step: 'review.simplicity-review', statut: 'open' },
      { id: 'boucle', step: 'review', kind: 'ralph', statut: 'open' },
      { id: 'c', step: 'review.synthesize-review', statut: 'open' },
    ];
    const c = chaine(racine('ab-r9', {}, { statut: 'in_progress' }), graphe('ab-r9', es), nouveauTemps(), t0);
    assert.deepEqual(c.etapes.map((e) => [e.id, e.etat]), [['a', 'faite'], ['b', 'prete'], ['c', 'a_venir']]);
  });

  test('gc-cockpit#37 : l’étape qui suit une boucle reste bloquée tant que la racine de la boucle est ouverte', () => {
    // boucle `plan` de trois tours ; l'étape suivante est reliée au bead du premier tour, la racine au dernier
    const tour = (n: number, statut: string): Etape => ({ id: `t${n}`, step: 'plan', statut, extra: { 'gc.logical_bead_id': 'boucle', 'gc.ralph_step_id': 'plan', 'gc.iteration': String(n) } });
    const jeu = (racineBoucle: string, t3: string) => {
      const es: Etape[] = [{ id: 'p', step: 'prepare-plan' }, tour(1, 'closed'), tour(2, 'closed'), tour(3, t3), { id: 'boucle', step: 'plan', kind: 'ralph', statut: racineBoucle }, { id: 's', step: 'plan-review', statut: 'open' }];
      const g = graphe('ab-r37', es);
      g.deps = [['p', 't1'], ['p', 't2'], ['p', 't3'], ['p', 'boucle'], ['t3', 'boucle'], ['t1', 's']].map(([from, to]) => ({ from, to, kind: 'blocks' }));
      return g;
    };
    const temps = nouveauTemps();
    indexerEvenements([5, 20, 35, 43].map((m, i) => evenement(i + 1, 'completed', t0 + m * MIN, ['p', 't1', 't2', 't3'][i], 'ab-r37')), temps);
    const r = racine('ab-r37', {}, { statut: 'in_progress' });
    const pendant = chaine(r, jeu('open', 'in_progress'), temps, t0 + 60 * MIN);
    const s = pendant.etapes.find((e) => e.id === 's')!;
    assert.deepEqual([s.etat, s.pret], ['a_venir', null]);
    assert.ok(!questions([pendant], [], new Map(), { maintenant: t0 + 60 * MIN }).some((q) => q.cle === 'sans-preneur:s'));
    // racine fermée : prête depuis la fin du dernier tour (la racine n'a pas d'événement), puis depuis sa fin connue
    const apres = chaine(r, jeu('closed', 'closed'), temps, t0 + 70 * MIN).etapes.find((e) => e.id === 's')!;
    assert.deepEqual([apres.etat, apres.pret], ['prete', t0 + 43 * MIN]);
    indexerEvenements([evenement(9, 'completed', t0 + 44 * MIN, 'boucle', 'ab-r37')], temps);
    const fermee = chaine(r, jeu('closed', 'closed'), temps, t0 + 70 * MIN);
    assert.equal(fermee.etapes.find((e) => e.id === 's')!.pret, t0 + 44 * MIN);
    const [q] = questions([fermee], [], new Map(), { maintenant: t0 + 70 * MIN }).filter((x) => x.cle === 'sans-preneur:s');
    assert.equal(q.titre, 'plan-review prête sans preneur depuis 26 min');
    // les étapes de la boucle gardent leur état : un tour ne se bloque pas sur sa propre racine
    assert.equal(pendant.etapes.find((e) => e.id === 't3')!.etat, 'en_cours');
  });

  test('heures : début, fin et dernier mouvement viennent des événements ; gc.claimed_at à défaut', () => {
    const temps = nouveauTemps();
    const seq = indexerEvenements([evenement(5, 'started', t0 + 5 * MIN, 'ab-s02', 'ab-r2'), evenement(7, 'started', t0 + 2 * MIN, 'ab-s02', 'ab-r2'), evenement(6, 'completed', t0 + 9 * MIN, 'ab-s02', 'ab-r2')], temps);
    assert.equal(seq, 7);
    assert.deepEqual(temps.bead.get('ab-s02'), { debut: t0 + 2 * MIN, fin: t0 + 9 * MIN });
    assert.equal(temps.run.get('ab-r2'), t0 + 9 * MIN);
    const es = pas((i) => (i === 0 ? 'in_progress' : 'open'));
    es[0].extra = { 'gc.claimed_at': iso(t0 + 3 * MIN) };
    const c = chaine(racine('ab-r10', {}, { statut: 'in_progress' }), graphe('ab-r10', es), nouveauTemps(), t0);
    assert.deepEqual([c.etapes[0].debut, c.etapes[0].fin, c.enCours?.depuis, c.mouvement], [t0 + 3 * MIN, null, t0 + 3 * MIN, t0 + 3 * MIN]);
  });

  test('duree', () => {
    assert.deepEqual([0, 25 * MIN, 59 * MIN, 60 * MIN, 102 * MIN, 125 * MIN].map(duree), ['0 min', '25 min', '59 min', '1 h 00', '1 h 42', '2 h 05']);
  });
});

describe('questions lisibles (gc-cockpit#18, WI-1)', () => {
  const MS = (m: number) => t0 + m * MIN;

  test('EX-002, EX-003 : la réponse par défaut, sans préfixe ni point ; sans défaut, null', () => {
    assert.equal(reponseDefaut('Défaut retenu : non, la dernière réponse du maire et un lien vers le fil complet.'), 'non, la dernière réponse du maire et un lien vers le fil complet');
    assert.equal(reponseDefaut('Défaut retenu : sous la planche, au-dessus de la boîte de commentaire.'), 'sous la planche, au-dessus de la boîte de commentaire');
    assert.equal(reponseDefaut('Défaut : oui. Si le sujet manque, rien ne change.'), 'oui'); // première phrase seulement
    assert.equal(reponseDefaut('Défaut retenu : à la fin'), 'à la fin'); // sans point final
    assert.equal(reponseDefaut('Aucune réponse écrite. Si rien ne vient, on continue.'), null);
    assert.equal(reponseDefaut('Défaut retenu :'), null);
    const [oq] = entreesOuvertes('## Open Questions\n\n- **OQ-003 — Le coin montre-t-il tout le fil ?** Défaut retenu : non,\n  la dernière réponse.\n');
    assert.equal(oq.corps, 'Défaut retenu : non, la dernière réponse.'); // espaces repliés, titre en gras retiré
    assert.equal(oq.titre, 'Le coin montre-t-il tout le fil ?');
  });

  // chaîne à quatre lots, `titres` = titre de la racine de chaque lot, `etats` = leur statut Gas City
  const exigences = (n: number) => `## Open Questions\n\n${Array.from({ length: n }, (_, i) => `- **OQ-${String(i + 1).padStart(3, '0')} — Question ${i + 1} ?** Défaut retenu : réponse ${i + 1}.`).join('\n')}\n`;
  const planDe = (cites: Record<string, string>, hypotheses = '') => `# Plan\n\n### Hypothèses\n\n${hypotheses}\n## Questions restantes\n\n${Object.entries(cites).map(([id, c]) => `- ${id} : ${c}.`).join('\n')}\n`;
  const drain = (titres: string[], etats: string[], statutPlan = 'closed') => {
    const r = racine('ab-r', {}, { statut: 'in_progress' });
    const m = titres.map((_, i): [string, string] => [`ab-m${i + 1}`, 'wired']);
    const g = graphe('ab-r', pas((i) => (i < 8 ? (i === 4 ? statutPlan : 'closed') : 'open'), { 'gc.drain_count': String(titres.length), 'gc.drain_manifest.v1': manifeste(m) }));
    const lots: Bead[] = titres.map((t, i) => ({ id: `ab-lot${i + 1}`, status: etats[i], title: t, metadata: { 'gc.kind': 'workflow', 'gc.drain_control_id': 'ab-s09', ...(etats[i] === 'closed' ? { 'gc.outcome': 'pass' } : {}) } }));
    return chaine(r, g, nouveauTemps(), MS(60), undefined, { attentes: [], ouverts: [], lots });
  };
  const QUATRE = ['WI-1 Premier', 'WI-2 Second', 'WI-3 Troisième', 'WI-4 Dernier'];
  const cites = { 'OQ-001': 'en WI-3', 'OQ-002': 'en WI-4', 'OQ-003': 'à confirmer' };
  const lesQuestions = (c: Chaine, p: string, n = 3) => questions([c], [], new Map([['ab-r', { exigences: exigences(n), plan: p }]]), { maintenant: MS(60) });
  const parId = (qs: ReturnType<typeof questions>) => Object.fromEntries(qs.map((q) => [q.source, q]));

  test('vise : « WI-3 » donne le lot 3/4 avec son titre et son état ; EX-005 : lot 3 en cours → passée, lot 4 non', () => {
    const q = parId(lesQuestions(drain(QUATRE, ['closed', 'closed', 'in_progress', 'open']), planDe(cites)));
    assert.deepEqual(q['OQ-001'].vise, { lot: { rang: 3, total: 4, titre: 'WI-3 Troisième', etat: 'en_cours' } });
    assert.deepEqual(q['OQ-002'].vise, { lot: { rang: 4, total: 4, titre: 'WI-4 Dernier', etat: 'a_venir' } });
    assert.deepEqual([q['OQ-001'].passee, q['OQ-002'].passee], [true, false]);
    assert.equal(q['OQ-001'].echeance, 'avant WI-3'); // le texte de l'échéance ne change pas
  });

  test('vise : des titres sans WI-n → le rang du manifeste ; un titre WI-n gagne sur le rang', () => {
    const q = parId(lesQuestions(drain(['do-work', 'do-work', 'do-work', 'do-work'], ['open', 'open', 'open', 'open']), planDe(cites)));
    assert.deepEqual(q['OQ-001'].vise, { lot: { rang: 3, total: 4, titre: 'do-work', etat: 'a_venir' } });
    // titres décalés : « WI-3 » est le deuxième lot du manifeste
    const decale = parId(lesQuestions(drain(['WI-1 A', 'WI-3 B', 'WI-2 C', 'WI-4 D'], ['open', 'open', 'open', 'open']), planDe(cites)));
    assert.deepEqual(decale['OQ-001'].vise, { lot: { rang: 2, total: 4, titre: 'WI-3 B', etat: 'a_venir' } });
    const lots = (titres: string[]) => titres.map((titre, i) => ({ id: `l${i}`, membre: `m${i}`, titre, etat: 'a_venir' as const, agent: null, debut: null, fin: null }));
    assert.equal(rangDe(lots(['x', 'y']), 'WI-3'), null);
    assert.equal(rangDe(lots(['x', 'y']), 'WI-0'), null);
    assert.equal(rangDe(lots(['WI-10 x', 'WI-1 y']), 'WI-1')!.rang, 2); // \b : WI-10 n'est pas WI-1
  });

  test('vise : sans « WI-n », ou sans drain, c\'est la phase Implémentation ; passée dès qu\'elle est commencée', () => {
    const c = drain(QUATRE, ['open', 'open', 'open', 'open']);
    const q = parId(lesQuestions(c, planDe(cites)));
    assert.deepEqual(q['OQ-003'].vise, { phase: 'Implémentation', etat: 'a_venir' });
    assert.equal(q['OQ-003'].passee, false);
    const en = (etat: 'en_cours' | 'faite' | 'echec' | 'attente' | 'absente' | 'a_venir') => ({ ...c, phases: c.phases!.map((p) => (p.nom === 'Implémentation' ? { ...p, etat } : p)) });
    const passee = (etat: Parameters<typeof en>[0]) => parId(lesQuestions(en(etat), planDe(cites)))['OQ-003'].passee;
    assert.deepEqual((['en_cours', 'faite', 'echec'] as const).map(passee), [true, true, true]);
    assert.deepEqual((['attente', 'absente', 'a_venir'] as const).map(passee), [false, false, false]); // revue 2 : pas `attente`
    // sans drain : l'Implémentation n'a pas de lots, « WI-3 » n'a donc pas de lot
    const sans = chaine(racine('ab-r', {}, { statut: 'in_progress' }), graphe('ab-r', pas((i) => (i < 8 ? 'closed' : 'open'))), nouveauTemps(), MS(60));
    assert.deepEqual(parId(lesQuestions(sans, planDe(cites)))['OQ-001'].vise, { phase: 'Implémentation', etat: 'a_venir' });
    assert.deepEqual(parId(lesQuestions({ ...sans, phases: null }, planDe(cites)))['OQ-001'].vise, { phase: 'Implémentation', etat: 'absente' }); // formule hors table
  });

  test('passées : triées après les autres, plafond propre de 30 (aucune question du bloc perdue)', () => {
    const c = drain(QUATRE, ['closed', 'in_progress', 'open', 'open']);
    const citesToutes = Object.fromEntries(Array.from({ length: 37 }, (_, i) => [`OQ-${String(i + 1).padStart(3, '0')}`, i < 5 ? 'en WI-1' : 'en WI-4']));
    const qs = lesQuestions(c, planDe(citesToutes), 37);
    assert.equal(qs.length, 35); // 32 non passées → 30 ; 5 passées
    assert.deepEqual([qs.filter((q) => !q.passee).length, qs.filter((q) => q.passee).length], [30, 5]);
    assert.ok(qs.slice(0, 30).every((q) => !q.passee) && qs.slice(30).every((q) => q.passee));
    assert.deepEqual(qs.slice(30).map((q) => q.source), ['OQ-001', 'OQ-002', 'OQ-003', 'OQ-004', 'OQ-005']); // ordre du document
    const toutes = lesQuestions(drain(QUATRE, ['closed', 'open', 'open', 'open']), planDe(Object.fromEntries(Object.keys(citesToutes).map((k) => [k, 'en WI-1']))), 37);
    assert.equal(toutes.length, 30);
  });

  test('EX-002 : OQ en question → réponse sans préfixe ; EX-003 : sans défaut → null ; clés et ordre inchangés (BR-009)', () => {
    const sansDefaut = '## Open Questions\n\n- **OQ-001 — Où ?** Défaut retenu : ici.\n- **OQ-002 — Place des notes.** Défaut retenu : sous la planche.\n- **OQ-003 — Sans réponse écrite.** À voir.\n';
    const qs = questions([drain(QUATRE, ['open', 'open', 'open', 'open'])], [], new Map([['ab-r', { exigences: sansDefaut, plan: planDe(cites) }]]), { maintenant: MS(60) });
    assert.deepEqual(qs.map((q) => [q.cle, q.genre, q.reponse, q.question]), [
      ['confirmer:ab-r:OQ-001', 'defaut', 'ici', 'Où ?'],
      ['confirmer:ab-r:OQ-002', 'defaut', 'sous la planche', 'Place des notes'],
      ['confirmer:ab-r:OQ-003', 'defaut', null, 'Sans réponse écrite'],
    ]);
    assert.deepEqual(qs.map((q) => q.defaut), ['Défaut retenu : ici.', 'Défaut retenu : sous la planche.', null]); // champ existant intact
  });

  test('EX-004 : choisi (agent, fin de requirements ou de plan) et revue (fin de plan-review, null sinon) ; hypothèse = corps coupé', () => {
    const longue = `${'mot '.repeat(100)}fin.`;
    const hs = `- **H-1 — Mécanisme.** Le manifeste nomme l'onglet visé. Une surcharge n'est pas prévue.\n- **H-2 — Long.** ${longue}\n`;
    const plan = planDe({ 'H-1': 'à confirmer avant WI-4', 'H-2': 'à vérifier' }, hs);
    const evs = (c: ReturnType<typeof drain>) => c;
    const base = evs(drain(QUATRE, ['open', 'open', 'open', 'open']));
    const sansEvenements = parId(lesQuestions(base, plan, 1));
    assert.deepEqual(sansEvenements['OQ-001'].choisi, { agent: 'ouvrier-1', a: null }); // `pas` : requirements est l'étape 2, assignée à ouvrier-1
    assert.equal(sansEvenements['OQ-001'].revue, undefined); // OQ : pas de revue
    assert.equal(sansEvenements['H-1'].genre, 'hypothese');
    assert.equal(sansEvenements['H-1'].reponse, "Le manifeste nomme l'onglet visé. Une surcharge n'est pas prévue.");
    assert.equal(sansEvenements['H-2'].reponse, `${('mot '.repeat(100) + 'fin.').slice(0, 300)}…`);
    assert.equal(sansEvenements['H-1'].revue, null); // plan-review : fermée mais sans heure connue
    // avec les événements d'étape : heure de fin (à défaut, de début)
    const g = graphe('ab-r', pas((i) => (i < 8 ? 'closed' : 'open'), { 'gc.drain_count': '1', 'gc.drain_manifest.v1': manifeste([['ab-m1', 'wired']]) }));
    const temps = nouveauTemps();
    indexerEvenements([evenement(1, 'started', MS(1), 'ab-s02', 'ab-r'), evenement(2, 'completed', MS(9), 'ab-s02', 'ab-r'), evenement(3, 'started', MS(10), 'ab-s04', 'ab-r'), evenement(4, 'completed', MS(19), 'ab-s04', 'ab-r'), evenement(5, 'started', MS(20), 'ab-s05', 'ab-r'), evenement(6, 'completed', MS(24), 'ab-s05', 'ab-r')], temps);
    const c = chaine(racine('ab-r', {}, { statut: 'in_progress' }), g, temps, MS(60));
    const q = parId(lesQuestions(c, plan, 1));
    assert.deepEqual(q['OQ-001'].choisi, { agent: 'ouvrier-1', a: MS(9) });
    assert.deepEqual(q['H-1'].choisi, { agent: 'maitre', a: MS(19) });
    assert.equal(q['H-1'].revue, MS(24));
    assert.deepEqual([q['OQ-001'].source, q['H-1'].source], ['OQ-001', 'H-1']);
    // plan-review pas faite → null (la ligne dit « en revue »)
    const enRevue = parId(lesQuestions(drain(QUATRE, ['open', 'open', 'open', 'open'], 'open'), plan, 1));
    assert.equal(enRevue['H-1'].revue, null);
  });

  test('titre du lot : la racine, ou l\'ancre quand la racine n\'a pas de WI-n (revue 1)', () => {
    const r = racine('ab-r', {}, { statut: 'in_progress' });
    const g = graphe('ab-r', pas((i) => (i < 8 ? 'closed' : 'open'), { 'gc.drain_count': '4', 'gc.drain_manifest.v1': manifeste([1, 2, 3, 4].map((n): [string, string] => [`ab-m${n}`, 'wired'])) }));
    const noeud = (id: string, title?: string): Bead => ({ id, status: 'open', ...(title ? { title } : {}), metadata: { 'gc.kind': 'workflow' } });
    const lots = [noeud('ab-lot1', 'do-work'), noeud('ab-m1', 'WI-1 Ancre'), noeud('ab-lot2', 'WI-2 Racine'), noeud('ab-m2', 'Autre ancre'), noeud('ab-lot3', 'do-work'), noeud('ab-m3', 'ancre sans code'), noeud('ab-m4', 'WI-4 Ancre seule')];
    const c = chaine(r, g, nouveauTemps(), MS(60), undefined, { attentes: [], ouverts: [], lots });
    assert.deepEqual(phase(c, 'Implémentation').lots!.map((l) => l.titre), ['WI-1 Ancre', 'WI-2 Racine', 'do-work', 'WI-4 Ancre seule']);
    assert.equal(phase(c, 'Implémentation').total, 4);
    const vide = chaine(r, g, nouveauTemps(), MS(60));
    assert.deepEqual(phase(vide, 'Implémentation').lots!.map((l) => l.titre), ['', '', '', '']);
  });

  test('EX-009, BR-008 : « lot 2 fini » n\'est pas une question ; « … je la pose ? » est bloquant', () => {
    const ouverte = lire('ex002.json', t0 + 45 * MIN);
    const mail = (id: string, body: string) => ({ id, from: 'inconnu', to: 'mayor', subject: `groupe/depot#2 : ${body}`, body, created_at: iso(t0 + 42 * MIN), thread_id: '' });
    const q = questions([ouverte], [mail('i1', 'lot 2 fini'), mail('i2', 'il manque la clé X, je la pose ?')], new Map(), { maintenant: t0 + 45 * MIN });
    assert.deepEqual(q.map((x) => [x.cle, x.sorte]), [['mail:i2', 'bloquante']]);
    // même cité par son ticket, un mail d'agent de la chaîne qui ne pose rien n'est plus attribué
    const info = { ...mail('i3', 'revue approuvée'), from: 'claude-ouvrier-1' };
    assert.deepEqual(questions([ouverte], [info], new Map(), { maintenant: t0 + 45 * MIN }), []);
  });
});

describe('maire qui a lancé la chaîne (#94, BR-24)', () => {
  const lanceur = (meta: Record<string, unknown>, extra: Partial<Bead> = {}) => lanceurDe({ ...racine('ab-m', meta), ...extra });

  test('gc.var.maire valide : la valeur brute ; absent, vide, non textuelle, trop longue, à caractère de contrôle : null', () => {
    assert.equal(lanceur({ 'gc.var.maire': 'mayor-1' }), 'mayor-1');
    assert.equal(lanceur({ 'gc.var.maire': 'rig-a/mayor-1' }), 'rig-a/mayor-1');
    assert.equal(lanceur({ 'gc.var.maire': 'm'.repeat(128) }), 'm'.repeat(128));
    for (const v of [undefined, '', 42, null, ['mayor-1'], { a: 1 }, 'm'.repeat(129), 'mayor\n1', 'mayor\u00071']) assert.equal(lanceur(v === undefined ? {} : { 'gc.var.maire': v }), null, JSON.stringify(v));
  });

  test('created_by n’est jamais lu : ce n’est pas un maire', () => {
    assert.equal(lanceur({}, { created_by: 'mayor-1' } as Partial<Bead>), null);
    assert.equal(lanceur({ 'gc.var.maire': 'mayor-2' }, { created_by: 'mayor-1' } as Partial<Bead>), 'mayor-2');
  });

  test('la chaîne porte son lanceur', () => {
    const r = racine('ab-m', { 'gc.var.maire': 'mayor-1' }, { statut: 'in_progress' });
    const c = chaine(r, graphe('ab-m', pas((i) => (i < 2 ? 'closed' : 'open'))), nouveauTemps(), t0 + 10 * MIN);
    assert.equal(c.lanceur, 'mayor-1');
    assert.equal(chaine(racine('ab-n', {}, { statut: 'in_progress' }), graphe('ab-n', pas(() => 'open')), nouveauTemps(), t0).lanceur, null);
  });
});
