// Tests de la logique pure de la section « Chaînes » (web/chaines.ts) : barre des phases, résolution des tickets,
// visibilité, regroupement, décisions, bloc Questions (titre, lignes, groupes, détail, relais), disposition du graphe
// de la file. Données factices.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Question, VuePhase } from '../chaines.ts';
import type { Avancement, VueJournal } from '../suivi.ts';
import { barreSuivi, fraction, journalPrincipal, ligneEnCeMoment, lignesJournal, lignesSession, type SessionVue } from '../web/suivi.ts';
import {
  adresse,
  barre,
  contexteRelais,
  decisions,
  detail,
  disposer,
  duree,
  echeanceTexte,
  grapheFile,
  groupes,
  heure,
  ligneHypotheses,
  ligneQuestion,
  messageErreur,
  modifiableJusquau,
  ouvertParDefaut,
  parTicket,
  passees,
  resoudre,
  texteBarre,
  titreBloc,
  titreLot,
  toutesQuestions,
  urlTicket,
  visibles,
  type ChaineVue,
  type Element,
  type Tickets,
  type VueChaines,
} from '../web/chaines.ts';

const phase = (nom: string, etat: VuePhase['etat'], note: string | null = null): VuePhase => ({ nom, etat, debut: null, fin: null, note, etapes: [] });
const chaine = (id: string, o: Partial<ChaineVue> = {}): ChaineVue => ({
  id, titre: `chaîne ${id}`, ticket: null, rig: null, formule: 'build-from-requirements', ouverte: true, issue: null, debut: 1000, fin: null,
  mouvement: null, phases: null, etapes: [], enCours: null, publication: null, attentes: [], ids: [id], lien: null, ...o,
});
const element = (ref: string, o: Partial<Element> = {}): Element => ({
  ref, title: `ticket ${ref}`, url: `https://forge.test/${ref.split('#')[0]}/-/issues/${ref.split('#')[1]}`, repo: ref.split('#')[0], source: 'forge',
  nature: 'ticket', statut: 'à faire', updated: '2026-10-20T10:00:00Z', ...o,
});
const tickets = (elements: Element[]): Tickets => ({
  elements, sources: [{ nom: 'forge', type: 'gitlab', web: 'https://forge.test/' }, { nom: 'hub', type: 'github', web: 'https://hub.test' }], regles: { decision: 'décision' },
});
const question = (o: Partial<Question>): Question => ({
  cle: 'q', sorte: 'bloquante', a: 0, chaine: 'c', ticket: null, titre: 't', question: 'q', auteur: null, bloque: null, sansReponse: null, options: null,
  defaut: null, echeance: null, repondre: { genre: 'maire', citation: 'x' }, extrait: null, ...o,
});

describe('barre des phases', () => {
  it('EX-001 : huit phases faites, un signe et un mot chacune', () => {
    const noms = ['Exigences', 'Plan', 'Découpage', 'Implémentation', 'Revue', 'Finalisation', 'Publication', 'Installation'];
    const b = barre({ phases: noms.map((n) => phase(n, 'faite')) });
    assert.equal(b.length, 8);
    assert.ok(b.every((p) => p.signe === '✓' && p.mot === 'faite'));
  });
  it('EX-002 : texte de la barre, lots en cours, phases absentes retirées', () => {
    const b = barre({
      phases: [phase('Exigences', 'faite'), phase('Plan', 'faite'), phase('Découpage', 'faite'), phase('Implémentation', 'en_cours', 'lots 0/5'), phase('Revue', 'a_venir'), phase('Installation', 'absente')],
    });
    assert.equal(texteBarre(b), '✓ Exigences ✓ Plan ✓ Découpage ● Implémentation (lots 0/5) ○ Revue');
  });
  it('chaque état a son propre signe et son propre mot (jamais la couleur seule)', () => {
    const b = barre({ phases: (['faite', 'en_cours', 'a_venir', 'echec', 'attente'] as const).map((e) => phase(e, e)) });
    assert.equal(new Set(b.map((p) => p.signe)).size, 5);
    assert.equal(new Set(b.map((p) => p.mot)).size, 5);
  });
  it('EX-009 : formule hors table, pas de barre', () => {
    assert.deepEqual(barre({ phases: null }), []);
  });
});

describe('heures', () => {
  it('EX-001 : durée « 1 h 42 », « 25 min »', () => {
    assert.equal(duree((60 + 42) * 60_000), '1 h 42');
    assert.equal(duree(25 * 60_000), '25 min');
    assert.equal(duree(-5), '0 min');
  });
  it('heure locale « 3 h 38 »', () => {
    assert.equal(heure(new Date(2026, 9, 22, 3, 38).getTime()), '3 h 38');
    assert.equal(heure(new Date(2026, 9, 22, 14, 5).getTime()), '14 h 05');
  });
});

describe('tickets', () => {
  const t = tickets([element('groupe/gc-cockpit#7'), element('groupe/outil#80'), element('autre/outil#80'), element('owner/repo#3', { source: 'hub', url: '' })]);
  it('EX-003 : un nom court est résolu vers l’unique élément ouvert', () => {
    const r = resoudre('gc-cockpit#7', t);
    assert.deepEqual(r, { ref: 'groupe/gc-cockpit#7', url: 'https://forge.test/groupe/gc-cockpit/-/issues/7', ouvert: true, titre: 'ticket groupe/gc-cockpit#7' });
  });
  it('un nom court ambigu, ou inconnu, reste tel quel', () => {
    assert.equal(resoudre('outil#80', t).ref, 'outil#80');
    assert.equal(resoudre('outil#80', t).ouvert, false);
    assert.equal(resoudre('inconnu#1', t).url, null);
  });
  it('un chemin complet est gardé', () => {
    assert.equal(resoudre('groupe/gc-cockpit#7', t).ref, 'groupe/gc-cockpit#7');
  });
  it('sans les tickets : rien de connu', () => {
    assert.deepEqual(resoudre('gc-cockpit#7', undefined), { ref: 'gc-cockpit#7', url: null, ouvert: null });
  });
  it('EX-009 : lien GitLab construit depuis le dépôt d’un autre ticket ouvert', () => {
    assert.equal(urlTicket('groupe/gc-cockpit#12', t), 'https://forge.test/groupe/gc-cockpit/-/issues/12');
    assert.equal(resoudre('groupe/gc-cockpit#12', t).ouvert, false);
  });
  it('référence GitHub : issues/<n> sans « -/ »', () => {
    assert.equal(urlTicket('owner/repo#9', t), 'https://hub.test/owner/repo/issues/9');
  });
  it('dépôt sans élément ouvert, ou web qui n’est pas http(s) : aucun lien', () => {
    assert.equal(urlTicket('groupe/vide#1', t), null);
    const piege = tickets([element('g/p#1')]);
    piege.sources[0].web = 'javascript:alert(1)';
    assert.equal(urlTicket('g/p#2', piege), null);
  });
});

describe('visibilité et regroupement', () => {
  const t = tickets([element('groupe/gc-cockpit#12')]);
  it('EX-008 : racine fermée et ticket fermé → invisible ; racine ouverte, ou ticket ouvert → visible', () => {
    const fermee = chaine('a', { ouverte: false, ticket: 'groupe/gc-cockpit#9' });
    const ouverte = chaine('b');
    const ticketOuvert = chaine('c', { ouverte: false, ticket: 'gc-cockpit#12' });
    assert.deepEqual(visibles([fermee, ouverte, ticketOuvert], t).map((c) => c.id), ['b', 'c']);
  });
  it('#38 : chaîne finie au ticket ouvert : sans limite par défaut, sort N heures après sa fin, aussitôt avec 0', () => {
    const H = 3600_000;
    const now = 100 * H;
    const finie = chaine('a', { ouverte: false, ticket: 'gc-cockpit#12', fin: now - 2 * H });
    const sansFin = chaine('b', { ouverte: false, ticket: 'gc-cockpit#12', fin: null });
    const ouverte = chaine('c', { fin: null });
    const ids = (h: number | null) => visibles([finie, sansFin, ouverte], t, h, now).map((c) => c.id);
    assert.deepEqual(ids(null), ['a', 'b', 'c']);
    assert.deepEqual(ids(3), ['a', 'c']);
    assert.deepEqual(ids(2), ['c']);
    assert.deepEqual(ids(0), ['c']);
  });
  it('sans les tickets, une chaîne fermée n’est pas visible', () => {
    assert.deepEqual(visibles([chaine('a', { ouverte: false, ticket: 'x/y#1' }), chaine('b')], undefined).map((c) => c.id), ['b']);
  });
  it('BR-001 : une ligne par ticket, la chaîne la plus récente en haut ; sans ticket, une ligne chacune', () => {
    const l = parTicket([chaine('a', { ticket: 'g/p#1', debut: 10 }), chaine('b', { debut: 30 }), chaine('c', { ticket: 'g/p#1', debut: 20 }), chaine('d', { debut: 5 })]);
    assert.deepEqual(l.map((x) => x.chaines.map((c) => c.id)), [['b'], ['c', 'a'], ['d']]);
    assert.equal(l[1].ticket, 'g/p#1');
  });
});

describe('questions', () => {
  it('EX-007 : à confirmer repliées, bloquantes et coincées ouvertes', () => {
    assert.equal(ouvertParDefaut(question({ sorte: 'confirmer' })), false);
    assert.equal(ouvertParDefaut(question({ sorte: 'bloquante' })), true);
    assert.equal(ouvertParDefaut(question({ sorte: 'coincee' })), true);
  });
  it('BR-005 : bloquantes, coincées, à confirmer ; la plus ancienne d’abord', () => {
    const d = { noeuds: [], liens: [], questions: [question({ cle: 'd', sorte: 'bloquante', a: 5 })] };
    const r = toutesQuestions([question({ cle: 'c2', sorte: 'confirmer', a: 1 }), question({ cle: 'k', sorte: 'coincee', a: 2 }), question({ cle: 'b', sorte: 'bloquante', a: 9 })], d);
    assert.deepEqual(r.map((q) => q.cle), ['d', 'b', 'k', 'c2']);
  });
});

// Les questions « à confirmer » de la chaîne `c` (ticket factice groupe/depot#1), telles que le serveur les rend.
const CODE = /\b(OQ|H|WI|BR)-\d+\b/;
const lot = (rang: number, total = 4, titre = `WI-${rang} Fournisseur de démonstration`, etat: 'a_venir' | 'en_cours' | 'faite' | 'echec' = 'a_venir'): NonNullable<Question['vise']> => ({
  lot: { rang, total, titre, etat },
});
const defaut = (id: string, o: Partial<Question> = {}): Question =>
  question({
    cle: `confirmer:c:${id}`, sorte: 'confirmer', chaine: 'c', ticket: 'groupe/depot#1', a: 1000, genre: 'defaut', titre: `${id} Place des notes`, question: 'Place des notes',
    reponse: 'sous la planche, au-dessus de la boîte de commentaire', vise: lot(3), choisi: { agent: 'redacteur', a: new Date(2026, 9, 22, 7, 10).getTime() }, source: id, passee: false, ...o,
  });
const hypothese = (id: string, o: Partial<Question> = {}): Question =>
  defaut(id, { genre: 'hypothese', question: 'Stockage des notes', reponse: 'un fichier jsonl par planche', vise: lot(2), revue: new Date(2026, 9, 22, 7, 49).getTime(), ...o });

describe('bloc Questions', () => {
  it('EX-001, BR-001 : le titre ne compte que les bloquantes, décisions comprises', () => {
    assert.equal(titreBloc([]), "Questions · rien ne t'attend");
    assert.equal(titreBloc([defaut('OQ-1'), question({ sorte: 'coincee' })]), "Questions · rien ne t'attend");
    assert.equal(titreBloc([question({ sorte: 'bloquante' }), question({ sorte: 'coincee' }), defaut('OQ-1')]), "Questions · 1 t'attend");
    const dec = question({ cle: 'decision:groupe/depot#1:c', sorte: 'bloquante', repondre: { genre: 'ticket', ref: 'groupe/depot#1' } });
    assert.equal(titreBloc([question({ cle: 'a', sorte: 'bloquante' }), question({ cle: 'b', sorte: 'bloquante' }), dec]), "Questions · 3 t'attendent");
  });

  it('BR-002, EX-002 : « question → réponse par défaut », marquée, avec son échéance', () => {
    const q = defaut('OQ-3', { question: 'Le coin montre-t-il tout le fil ?', reponse: 'non, la dernière réponse du maire et un lien vers le fil complet' });
    assert.deepEqual(ligneQuestion(q), {
      question: 'Le coin montre-t-il tout le fil ?',
      reponse: 'non, la dernière réponse du maire et un lien vers le fil complet',
      marque: 'défaut, sans toi',
      echeance: "jusqu'au lot 3/4",
    });
  });
  it('EX-003 : une étiquette tient lieu de question ; sans défaut écrit, la ligne le dit', () => {
    const l = ligneQuestion(defaut('OQ-2'));
    assert.equal(l.question, 'Place des notes');
    assert.equal(l.reponse, 'sous la planche, au-dessus de la boîte de commentaire');
    assert.equal(ligneQuestion(defaut('OQ-4', { reponse: null })).reponse, 'pas de défaut écrit');
  });
  it('BR-002 : aucun code interne (OQ-n, H-n, WI-n, BR-n) sur la ligne', () => {
    for (const q of [defaut('OQ-3'), defaut('OQ-4', { reponse: null, vise: { phase: 'Implémentation', etat: 'a_venir' } }), hypothese('H-1')]) {
      assert.doesNotMatch(Object.values(ligneQuestion(q)).join(' '), CODE);
    }
  });
  it('échéance : le lot, ou l’implémentation ; rien sans lot visé', () => {
    assert.equal(echeanceTexte(defaut('OQ-1')), "jusqu'au lot 3/4");
    assert.equal(echeanceTexte(defaut('OQ-1', { vise: { phase: 'Implémentation', etat: 'a_venir' } })), "avant l'implémentation");
    assert.equal(echeanceTexte(question({})), null);
  });
  it('BR-005 : « modifiable jusqu’au » nomme le lot sans son rang WI-n, et son état', () => {
    assert.equal(modifiableJusquau(defaut('OQ-1')), 'lot 3/4, « Fournisseur de démonstration », à venir');
    assert.equal(modifiableJusquau(defaut('OQ-1', { vise: lot(2, 4, 'Sans rang', 'en_cours') })), 'lot 2/4, « Sans rang », en cours');
    assert.equal(modifiableJusquau(defaut('OQ-1', { vise: lot(1, 4, '') })), 'lot 1/4, à venir');
    assert.equal(modifiableJusquau(defaut('OQ-1', { vise: { phase: 'Implémentation', etat: 'a_venir' } })), 'Implémentation, à venir');
    assert.equal(modifiableJusquau(defaut('OQ-1', { vise: { phase: 'Implémentation', etat: 'absente' } })), 'Implémentation, à venir');
    assert.equal(modifiableJusquau(question({})), null);
    assert.equal(titreLot('WI-12 — Un titre'), 'Un titre');
    assert.equal(titreLot('Sans préfixe'), 'Sans préfixe');
  });

  const c1 = chaine('c', { titre: 'groupe/depot#1 : chaîne factice', ticket: 'groupe/depot#1', debut: 1000 });
  const c2 = chaine('d', { titre: 'groupe/depot#2 : autre chaîne', ticket: 'groupe/depot#2', debut: 500 });
  it('BR-003, EX-001 : un groupe par chaîne, la plus ancienne d’abord, l’échéance la plus tardive en en-tête', () => {
    const qs = [
      defaut('OQ-1', { vise: lot(2) }),
      defaut('OQ-3', { vise: lot(3) }),
      defaut('OQ-2', { vise: { phase: 'Implémentation', etat: 'a_venir' } }),
      defaut('OQ-9', { cle: 'confirmer:d:OQ-9', chaine: 'd', ticket: 'groupe/depot#2', a: 500, vise: lot(1) }),
    ];
    const g = groupes(qs, [c1, c2]);
    assert.deepEqual(g.map((x) => x.chaine), ['d', 'c']);
    assert.equal(g[0].entete, "groupe/depot#2 — autre chaîne · 1 question, réponse par défaut modifiable jusqu'au lot 1/4");
    assert.equal(g[1].entete, "groupe/depot#1 — chaîne factice · 3 questions, réponses par défaut modifiables jusqu'au lot 3/4");
    assert.deepEqual(g[1].defauts.map((q) => q.source), ['OQ-1', 'OQ-3', 'OQ-2'], 'ordre du document');
  });
  it('BR-003 : sans lot visé, l’en-tête dit « avant l’implémentation » ; un groupe d’hypothèses seules n’a pas de compte', () => {
    const g = groupes([defaut('OQ-1', { vise: { phase: 'Implémentation', etat: 'a_venir' } })], [c1]);
    assert.equal(g[0].entete, "groupe/depot#1 — chaîne factice · 1 question, réponse par défaut modifiable avant l'implémentation");
    assert.equal(groupes([hypothese('H-1')], [c1])[0].entete, 'groupe/depot#1 — chaîne factice');
  });
  it('BR-006, EX-005 : une question passée, bloquante ou coincée n’entre dans aucun groupe', () => {
    const qs = [defaut('OQ-1', { passee: true }), question({ sorte: 'bloquante', chaine: 'c' }), question({ sorte: 'coincee', chaine: 'c' })];
    assert.deepEqual(groupes(qs, [c1]), []);
  });
  it('BR-003 : le ticket est résolu ; sans ticket, le titre de la chaîne sert de nom et n’est pas répété', () => {
    const t = tickets([element('groupe/depot#1')]);
    assert.equal(groupes([defaut('OQ-1', { ticket: 'depot#1' })], [chaine('c', { titre: 'depot#1 : chaîne', ticket: 'depot#1' })], t)[0].entete.startsWith('groupe/depot#1 — chaîne · '), true);
    const sans = chaine('c', { titre: 'chaîne sans ticket', ticket: null });
    assert.equal(groupes([defaut('OQ-1', { ticket: null })], [sans])[0].entete, "chaîne sans ticket · 1 question, réponse par défaut modifiable jusqu'au lot 3/4");
  });

  it('BR-004, EX-004 : une ligne d’hypothèses, avec l’heure de la revue ou « en revue »', () => {
    const g = groupes([defaut('OQ-1'), hypothese('H-1'), hypothese('H-2')], [c1])[0];
    assert.deepEqual(g.hypotheses.map((q) => q.source), ['H-1', 'H-2']);
    assert.equal(ligneHypotheses(g), '2 hypothèses techniques du plan, revues à 7 h 49');
    const enRevue = groupes([hypothese('H-1', { revue: null }), hypothese('H-2', { revue: null })], [c1])[0];
    assert.equal(ligneHypotheses(enRevue), '2 hypothèses techniques du plan, en revue');
    assert.equal(ligneHypotheses(groupes([hypothese('H-1')], [c1])[0]), '1 hypothèse technique du plan, revue à 7 h 49');
    assert.equal(ligneHypotheses(groupes([defaut('OQ-1')], [c1])[0]), null);
  });

  it('BR-005 : le détail dit qui a choisi, jusqu’à quand, la source en petit ; ni question répétée, ni extrait, ni code ailleurs', () => {
    const q = defaut('OQ-3', { question: 'Le coin montre-t-il tout le fil ?', extrait: '- **OQ-3 — Le coin montre-t-il tout le fil ?** Défaut retenu : non.' });
    const d = detail(q, 'groupe/depot#1');
    assert.deepEqual(d.champs, [
      ['Choisi par', 'redacteur · 7 h 10'],
      ["Modifiable jusqu'au", 'lot 3/4, « Fournisseur de démonstration », à venir'],
    ]);
    assert.equal(d.source, 'source : exigences de groupe/depot#1, OQ-3');
    const lu = d.champs.flat().join(' ');
    assert.ok(!lu.includes('tout le fil') && !lu.includes('Défaut retenu'));
    assert.doesNotMatch(lu, CODE);
    assert.equal(detail(hypothese('H-1'), 'groupe/depot#1').source, 'source : plan de groupe/depot#1, H-1');
    assert.deepEqual(detail(defaut('OQ-1', { choisi: { agent: null, a: null }, vise: undefined }), 'x').champs, []);
  });
  it('BR-005 : une bloquante ou une coincée garde ses champs utiles, sans répéter son titre', () => {
    const b = question({ sorte: 'bloquante', titre: 'Il manque la clé X', question: 'Il manque la clé X', bloque: 'implement', options: 'oui / non', sansReponse: '2 h 10' });
    assert.deepEqual(detail(b, 'x').champs, [['Bloque', 'implement'], ['Sans réponse', '2 h 10'], ['Options', 'oui / non']]);
    const m = question({ sorte: 'bloquante', titre: 'Sujet du mail', question: 'Le corps du mail, qui pose la question ?' });
    assert.deepEqual(detail(m, 'x').champs, [['Question', 'Le corps du mail, qui pose la question ?']]);
    const coupe = question({ sorte: 'bloquante', titre: `${'long '.repeat(30).slice(0, 119)}…`, question: 'long '.repeat(40) });
    assert.deepEqual(detail(coupe, 'x').champs, [], 'un titre coupé n’est pas répété');
  });

  it('TS-002 : le contexte du relais, pour une chaîne avec ticket, sans ticket et pour une décision', () => {
    const q = defaut('OQ-3', { question: 'Le coin montre-t-il tout le fil ?' });
    assert.deepEqual(contexteRelais(q, [c1]), { chaine: 'groupe/depot#1', question: 'Le coin montre-t-il tout le fil ?' });
    const sans = chaine('c', { titre: 'chaîne sans ticket', ticket: null });
    assert.deepEqual(contexteRelais(defaut('OQ-1', { ticket: null }), [sans]), { chaine: 'chaîne sans ticket', question: 'Place des notes' });
    const dec = question({ sorte: 'bloquante', chaine: 'c', ticket: 'groupe/depot#1', titre: 'Choisir le fournisseur', question: 'Choisir le fournisseur', repondre: { genre: 'ticket', ref: 'groupe/depot#9' } });
    assert.deepEqual(contexteRelais(dec, [c1]), { chaine: 'groupe/depot#1', question: 'Choisir le fournisseur' });
    const mail = question({ sorte: 'bloquante', chaine: 'c', ticket: null, titre: 'Il manque la clé X, je la pose ?', question: 'corps du mail\navec des lignes' });
    assert.equal(contexteRelais(mail, [c1]).question, 'Il manque la clé X, je la pose ?', 'la ligne de la question, pas le corps');
  });
  it('TS-002 : le contexte reste dans les bornes du schéma de la commande (200 et 500 caractères), espaces repliés', () => {
    const long = question({ sorte: 'confirmer', chaine: 'c', ticket: null, question: `a\n  b ${'x'.repeat(700)}` });
    const r = contexteRelais(long, [chaine('c', { titre: 'y'.repeat(300), ticket: null })]);
    assert.equal(r.question.length, 500);
    assert.ok(r.question.startsWith('a b x') && r.question.endsWith('…'));
    assert.equal(r.chaine.length, 200);
  });

  it('AC-24, BR-29 : city.repondre reçoit `maire` quand la question en porte un, sinon le contexte est celui d’avant', () => {
    const q = defaut('OQ-3', { question: 'Le coin montre-t-il tout le fil ?', maire: 'projet-a/maire-1' });
    assert.deepEqual(contexteRelais(q, [c1]), { chaine: 'groupe/depot#1', question: 'Le coin montre-t-il tout le fil ?', maire: 'projet-a/maire-1' });
    const seul = defaut('OQ-3', { question: 'Le coin montre-t-il tout le fil ?' });
    assert.ok(!('maire' in contexteRelais(seul, [c1])), 'un seul maire : aucun champ `maire`');
    const dec = question({ sorte: 'bloquante', chaine: 'c', ticket: 'groupe/depot#1', titre: 'Choisir', question: 'Choisir', repondre: { genre: 'ticket', ref: 'groupe/depot#9' } });
    assert.ok(!('maire' in contexteRelais(dec, [c1])), 'une décision de ticket ne porte pas de maire');
  });

  it('AC-22, BR-29 : l’étiquette « <maire> · <projet> » et la pastille « maire par défaut » (texte et title, jamais la couleur seule)', () => {
    assert.deepEqual(adresse({ maire: 'projet-a/maire-2' }), { libelle: 'maire-2 · projet-a', parDefaut: null });
    assert.deepEqual(adresse({ maire: 'projet-a/maire-2', maireParDefaut: false }), { libelle: 'maire-2 · projet-a', parDefaut: null });
    const repli = adresse({ maire: 'projet-b/maire-3', maireParDefaut: true });
    assert.equal(repli?.libelle, 'maire-3 · projet-b');
    assert.equal(repli?.parDefaut?.texte, 'maire par défaut', 'le texte visible porte le sens');
    assert.ok(repli?.parDefaut?.title && repli.parDefaut.title.length > 20, 'le title explique le repli');
  });
  it('AC-22 : un seul maire (aucun champ publié) : rien d’affiché ; une valeur d’une autre forme est montrée telle quelle', () => {
    assert.equal(adresse({}), null);
    assert.equal(adresse({ maireParDefaut: true }), null, 'sans maire, pas de pastille');
    assert.equal(adresse({ maire: 'maire-1' })?.libelle, 'maire-1');
  });

  it('BR-007, EX-007 : le message d’erreur de la commande perd son code de statut', () => {
    assert.equal(messageErreur("409 le maire attend déjà une réponse dans son panneau : réponds-y d'abord"), "le maire attend déjà une réponse dans son panneau : réponds-y d'abord");
    assert.equal(messageErreur('délai dépassé'), 'délai dépassé');
    assert.equal(messageErreur('500 relayé au maire, mais pas écrit dans le fil : x'), 'relayé au maire, mais pas écrit dans le fil : x');
  });

  it('OQ-003, EX-005 : les questions passées d’une chaîne, sous Exigences ou Plan, dans l’ordre du document', () => {
    const qs = [
      defaut('OQ-1', { passee: true }),
      defaut('OQ-2'),
      hypothese('H-1', { passee: true }),
      defaut('OQ-3', { passee: true }),
      defaut('OQ-9', { cle: 'confirmer:d:OQ-9', chaine: 'd', passee: true }),
      question({ sorte: 'bloquante', chaine: 'c' }),
    ];
    const p = passees(qs, 'c');
    assert.deepEqual(p.map((x) => [x.phase, x.libelle, x.questions.map((q) => q.source)]), [
      ['Exigences', '2 réponses par défaut appliquées', ['OQ-1', 'OQ-3']],
      ['Plan', '1 hypothèse appliquée', ['H-1']],
    ]);
    assert.deepEqual(passees(qs, 'd').map((x) => x.libelle), ['1 réponse par défaut appliquée']);
    assert.deepEqual(passees(qs, 'inconnue'), []);
  });
});

describe('décisions', () => {
  const c11 = chaine('c11', { ticket: 'groupe/gc-cockpit#11' });
  const file: VueChaines['file'] = {
    noeuds: [
      { id: 'c11', sorte: 'chaine', libelle: 'groupe/gc-cockpit#11' },
      { id: 'lanceur', sorte: 'file', libelle: 'gc-cockpit#12' },
    ],
    liens: [{ de: 'c11', vers: 'lanceur', etat: 'attente', motif: 'meme-depot' }],
  };
  const choix = (o: Partial<Element>) => element('groupe/pilote#40', { statut: 'décision', cites: ['gc-cockpit#12'], updated: '2026-10-21T08:00:00Z', ...o });

  it('EX-004 : une décision qui cite un lanceur retient le lanceur, et la chaîne qui le débloque est interrogée', () => {
    const d = decisions(tickets([choix({})]), [c11], file);
    assert.deepEqual(d.noeuds, [{ id: 'decision:groupe/pilote#40', sorte: 'decision', libelle: 'groupe/pilote#40' }]);
    assert.deepEqual(d.liens, [{ de: 'decision:groupe/pilote#40', vers: 'lanceur', etat: 'attente', motif: 'decision' }]);
    assert.equal(d.questions.length, 1);
    assert.equal(d.questions[0].sorte, 'bloquante');
    assert.equal(d.questions[0].chaine, 'c11');
    assert.equal(d.questions[0].a, Date.parse('2026-10-21T08:00:00Z'));
    assert.deepEqual(d.questions[0].repondre, { genre: 'ticket', ref: 'groupe/pilote#40' });
  });
  it('une décision qui cite le ticket d’une chaîne visible retient cette chaîne', () => {
    const d = decisions(tickets([choix({ cites: ['groupe/gc-cockpit#11'] })]), [c11], file);
    assert.equal(d.questions[0].chaine, 'c11');
    assert.equal(d.liens[0].vers, 'c11');
  });
  it('un ticket hors décision, une décision qui ne cite rien de connu, une MR : aucune décision', () => {
    assert.equal(decisions(tickets([choix({ statut: 'à faire' })]), [c11], file).noeuds.length, 0);
    assert.equal(decisions(tickets([choix({ cites: ['autre/projet#1'] })]), [c11], file).noeuds.length, 0);
    assert.equal(decisions(tickets([choix({ nature: 'MR' })]), [c11], file).noeuds.length, 0);
  });
  it('revue 6 : éléments sans `cites` (module tickets plus ancien) ou sans tickets → aucune décision fantôme', () => {
    const ancien = tickets([choix({})]);
    delete ancien.elements[0].cites;
    assert.deepEqual(decisions(ancien, [c11], file), { noeuds: [], liens: [], questions: [] });
    assert.deepEqual(decisions(undefined, [c11], file), { noeuds: [], liens: [], questions: [] });
    const sansRegle = tickets([choix({})]);
    delete sansRegle.regles;
    assert.equal(decisions(sansRegle, [c11], file).noeuds.length, 0);
  });
  it('grapheFile : un nœud sans lien n’est pas dessiné', () => {
    const seule = { noeuds: [...file.noeuds, { id: 'seule', sorte: 'chaine' as const, libelle: 'x' }], liens: file.liens };
    const g = grapheFile(seule, decisions(tickets([choix({})]), [c11], seule), [c11]);
    assert.deepEqual(g.noeuds.map((n) => n.id).sort(), ['c11', 'decision:groupe/pilote#40', 'lanceur']);
    assert.equal(g.liens.length, 2);
  });
  it('une chaîne qui n’est pas visible n’est pas dessinée, ni ses liens', () => {
    const g = grapheFile(file, { noeuds: [], liens: [], questions: [] }, []);
    assert.deepEqual(g, { noeuds: [], liens: [] });
  });
});

describe('disposition de la file', () => {
  const n = (...ids: string[]) => ids.map((id) => ({ id }));
  it('EX-004 : chaîne → installation → suite sur trois rangées, déterministe', () => {
    const liens = [{ de: 'a', vers: 'b' }, { de: 'b', vers: 'c' }];
    const d = disposer(n('c', 'a', 'b'), liens, 800);
    assert.ok(d.places.a.y < d.places.b.y && d.places.b.y < d.places.c.y);
    assert.deepEqual(disposer(n('a', 'b', 'c'), liens, 800), d);
    assert.equal(d.liste, false);
  });
  it('un cycle est coupé sans boucler', () => {
    const d = disposer(n('a', 'b'), [{ de: 'a', vers: 'b' }, { de: 'b', vers: 'a' }], 600);
    assert.ok(d.places.a && d.places.b);
    assert.notEqual(d.places.a.y, d.places.b.y);
  });
  it('largeur minimale 360 px, deux nœuds par rangée sous 480 px, une rangée de plus sinon', () => {
    const six = n('a', 'b', 'c', 'd', 'e', 'f');
    const etroit = disposer(six, [], 100);
    assert.equal(etroit.largeur, 360);
    assert.equal(new Set(Object.values(etroit.places).map((p) => p.y)).size, 3);
    for (const p of Object.values(etroit.places)) assert.ok(p.x - p.w / 2 >= 0 && p.x + p.w / 2 <= 360);
    const large = disposer(six, [], 1100);
    assert.equal(new Set(Object.values(large.places).map((p) => p.y)).size, 1);
  });
  it('13 nœuds → la liste remplace le dessin', () => {
    const treize = n(...Array.from({ length: 13 }, (_, i) => `n${i}`));
    assert.equal(disposer(treize, [], 800).liste, true);
    assert.equal(disposer(treize.slice(0, 12), [], 800).liste, false);
  });
  it('un lien vers un nœud inconnu est ignoré', () => {
    const d = disposer(n('a'), [{ de: 'a', vers: 'zz' }], 600);
    assert.deepEqual(Object.keys(d.places), ['a']);
  });
});

// ---------------------------------------------------------------------------------------------- suivi des agents (#40)

describe('textes du suivi (web/suivi.ts, #40)', () => {
  const NOW = 1_000_000_000;
  const MIN = 60_000;
  const a = (faits: number, total: number, courant: number | null = faits): Avancement => ({
    points: Array.from({ length: total }, (_, i) => ({ fait: i < faits, texte: `point ${i + 1}` })), enCeMoment: null, courant: courant !== null && courant < total ? courant : null,
  });
  const j = (o: Partial<VueJournal> = {}): VueJournal => ({ phrase: null, commande: null, fond: [], recentes: [], ecrit: null, ...o });
  const suivi = (av: Avancement | null, maj: number | null = NOW, sessions: ChaineVue['suivi'] extends infer S ? (S extends { sessions: infer T } ? T : never) : never = []) => ({ avancement: av, maj, sessions });

  it('barre d\'une tâche : « Faire · 3 points sur 7 · en cours : point 4 » ; 1 point au singulier ; tout fait sans « en cours »', () => {
    const c = chaine('c', { enCours: { phase: 'Implémentation', etape: 'faire', agent: null, depuis: 0 }, suivi: suivi(a(3, 7)) });
    assert.equal(barreSuivi(c), 'Faire · 3 points sur 7 · en cours : point 4');
    assert.equal(barreSuivi({ ...c, suivi: suivi(a(1, 3)) }), 'Faire · 1 point sur 3 · en cours : point 2');
    assert.equal(barreSuivi({ ...c, suivi: suivi(a(3, 3)) }), 'Faire · 3 points sur 3');
    assert.equal(fraction(a(3, 6)), 0.5);
  });
  it('barre d\'une chaîne de pack : ses lots (pas d\'heure de fichier), sous le nom de la phase', () => {
    const c = chaine('c', { enCours: { phase: 'Implémentation', etape: 'implement', agent: null, depuis: 0 }, suivi: suivi(a(2, 5), null) });
    assert.equal(barreSuivi(c), 'Implémentation · 2 lots sur 5 · en cours : point 3');
  });
  it('sans liste : pas de barre', () => {
    assert.equal(barreSuivi(chaine('c')), null);
    assert.equal(barreSuivi(chaine('c', { suivi: suivi(null) })), null);
    assert.equal(barreSuivi(chaine('c', { suivi: suivi({ points: [], enCeMoment: 'x', courant: null }) })), null);
  });
  it('« En ce moment » par priorité : la ligne de l\'agent, la commande, l\'arrière-plan, la dernière phrase datée', () => {
    const cmd = { texte: 'Lancer les tests', depuis: NOW - 12 * MIN };
    const fond = [{ texte: 'Simulation longue', depuis: NOW - 90 * MIN }, { texte: 'Construire', depuis: NOW - 5 * MIN }];
    const avec = { ...a(1, 2), enCeMoment: "j'écris le serveur." };
    assert.equal(ligneEnCeMoment(avec, j({ commande: cmd }), NOW), "En ce moment : j'écris le serveur.");
    assert.equal(ligneEnCeMoment(avec, j({ commande: cmd, fond }), NOW), "En ce moment : j'écris le serveur. · 2 en arrière-plan");
    assert.equal(ligneEnCeMoment(a(1, 2), j({ commande: cmd, fond: [fond[0]] }), NOW), 'En ce moment : Lancer les tests · depuis 12 min · 1 en arrière-plan');
    assert.equal(ligneEnCeMoment(null, j({ fond }), NOW), 'En ce moment : Simulation longue (en arrière-plan) · depuis 1 h 30 · 1 autre');
    assert.equal(ligneEnCeMoment(null, j({ phrase: { texte: 'Les tests passent.', a: NOW - 3 * 60 * MIN } }), NOW), 'Dernier message, il y a 3 h 00 : Les tests passent.');
    assert.equal(ligneEnCeMoment(null, j(), NOW), null);
    assert.equal(ligneEnCeMoment(null, null, NOW), null);
  });
  it('journal principal : la session qui a une commande qui tourne, sinon celle qui a parlé en dernier', () => {
    const vieux = j({ phrase: { texte: 'vieux', a: 1 } });
    const neuf = j({ phrase: { texte: 'neuf', a: 9 } });
    const tourne = j({ commande: { texte: 'x', depuis: 5 } });
    assert.equal(journalPrincipal([vieux, neuf, tourne]), tourne);
    assert.equal(journalPrincipal([vieux, null, neuf]), neuf);
    assert.equal(journalPrincipal([null, undefined]), null);
  });
  it('lignes retenues du journal, au clic', () => {
    const l = lignesJournal(j({ phrase: { texte: 'Je vérifie.', a: NOW - MIN }, commande: { texte: 'Vérifier la CI', depuis: NOW - 2 * MIN }, fond: [{ texte: 'Simulation', depuis: NOW - 60 * MIN }], recentes: ['Edit', 'Vérifier la CI'] }), NOW);
    assert.deepEqual(l, ['Dernier message, il y a 1 min : Je vérifie.', 'Commande en cours : Vérifier la CI · depuis 2 min', 'En arrière-plan : Simulation · depuis 1 h 00', 'Dernières commandes : Edit → Vérifier la CI']);
    assert.deepEqual(lignesJournal(null, NOW), []);
  });

  describe('lignes de l\'onglet City', () => {
    const s = (id: string, o: Partial<SessionVue> = {}): SessionVue => ({ id, alias: `rig/${id}`, template: 'worker', title: id, activity: 'idle', active_bead: null, suivi: null, ...o });
    const c = chaine('c1', { ticket: 'groupe/depot#40', enCours: { phase: 'Implémentation', etape: 'faire', agent: null, depuis: 0 }, suivi: suivi({ ...a(2, 4), enCeMoment: 'je lis' }, NOW, [{ id: 'w1', journal: j({ commande: { texte: 'Lancer les tests', depuis: NOW - 3 * MIN } }) }]) });
    const sessions = [
      s('maire', { template: 'mayor', alias: 'mayor', activity: 'idle', suivi: j({ phrase: { texte: 'Ancienne phrase.', a: NOW - 2 * 60 * MIN } }) }),
      s('w1', { activity: 'in-turn', active_bead: 'e1', suivi: j({ commande: { texte: 'Lancer les tests', depuis: NOW - 3 * MIN } }) }),
      s('w2', { activity: 'in-turn', active_bead: 'b2' }),
      s('dispatcher', { activity: null }),
      s('repos', { activity: 'idle' }),
      s('fond', { activity: 'idle', suivi: j({ fond: [{ texte: 'Simulation', depuis: NOW - 30 * MIN }] }) }),
    ];
    const lignes = lignesSession(sessions, [c], [{ id: 'b2', title: 'Réparer le robinet' }], [], NOW);
    it('une ligne par session active, le maire toujours ; un dispatcher et une session au repos sans rien, non', () => {
      assert.deepEqual(lignes.map((l) => l.id), ['maire', 'w1', 'w2', 'fond']);
    });
    it('ce qu\'elle porte : la chaîne et son étape, sinon le titre du bead, sinon « maire »', () => {
      assert.deepEqual(lignes.map((l) => l.porte), ['maire', 'groupe/depot#40 · faire', 'Réparer le robinet', 'aucun bead']);
    });
    it('avancement et « en ce moment » : ceux de la chaîne ; le maire au repos n\'affiche pas une vieille phrase', () => {
      assert.equal(lignes[1].barre, 'Faire · 2 points sur 4 · en cours : point 3');
      assert.equal(lignes[1].moment, 'En ce moment : je lis');
      assert.equal(lignes[0].moment, 'au repos');
      assert.equal(lignes[2].moment, 'au travail'); // en tour, sans journal : l'état de la city
      assert.match(lignes[3].moment ?? '', /^En ce moment : Simulation \(en arrière-plan\)/);
      assert.deepEqual(lignes.map((l) => l.actif), [false, true, true, true]);
    });
    it('un bead d\'étape de formule : le titre de la racine et l\'étape', () => {
      const l = lignesSession([s('w3', { activity: 'in-turn', active_bead: 'e9' })], [], [], [{ id: 'e9', step: 'review', title: 'Review', titre_racine: 'do-work : exemple' }], NOW);
      assert.equal(l[0].porte, 'do-work : exemple · review');
    });
  });
});
