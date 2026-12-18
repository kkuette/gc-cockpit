// Tests de la logique pure du bloc « Orders » (web/orders.ts) : déclencheur, prochain passage, issue, en-tête,
// entretien, voie d'une prise, journal, puce d'une chaîne. Données factices ; les tests se nomment par EX-00n.
// Les heures sont locales (`new Date(a, m, j, h, min)`), comme `heure()` : les attendus ne dépendent pas du fuseau.
import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  declencheur,
  dernierPassage,
  entete,
  entretien,
  intervalle,
  issue,
  journal,
  prochain,
  puce,
  voie,
  type ActiviteVue,
  type ChaineOrders,
  type OrderVue,
  type PriseVue,
  type TicketsOrders,
} from '../web/orders.ts';
import type { Element } from '../web/chaines.ts';

const MIN = 60_000;
const local = (h: number, min: number, s = 0) => new Date(2026, 9, 23, h, min, s).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
const maintenant = local(12, 0);

const order = (nom: string, o: Partial<OrderVue> = {}): OrderVue => ({
  nom,
  scoped: nom,
  description: `description de ${nom}`,
  famille: 'city',
  trigger: 'cooldown',
  interval: '5m',
  enabled: true,
  historique: 'ok',
  prises: [],
  n_prises: 0,
  ...o,
});
const pack = (nom: string, role: OrderVue['role'], o: Partial<OrderVue> = {}) =>
  order(nom, { famille: 'pack', historique: null, role, outcome: 'success', last_run: iso(maintenant - 2 * MIN), ...o });

const prise = (n: number, o: Partial<PriseVue> = {}): PriseVue => ({
  bead: `bd-${n}`,
  ref: `atelier#${n}`,
  titre: `titre ${n}`,
  a: local(1, 40, 36),
  statut: 'closed',
  ferme_a: local(2, 10),
  ...o,
});
const chaine = (ticket: string | null, o: Partial<ChaineOrders> = {}): ChaineOrders => ({ ticket, debut: local(1, 41), ouverte: true, issue: null, enCours: null, ...o });
const element = (o: Partial<Element>): Element => ({ ref: 'x#1', title: '', url: '', repo: 'groupe/atelier', source: 's', nature: 'ticket', statut: '—', updated: null, ...o });
const activite = (o: Partial<ActiviteVue>): ActiviteVue => ({ ref: 'groupe/atelier!9', title: 'fix (#22)', state: 'merged', updated: iso(local(2, 5)), kind: 'MR', ...o });
const tickets = (o: Partial<TicketsOrders> = {}): TicketsOrders => ({ elements: [], sources: [], regles: { decision: 'statut::décision' }, ...o });

describe('déclencheur (BR-005)', () => {
  test('cooldown : l’intervalle se lit, 30s / 5m / 2h', () => {
    assert.equal(declencheur(order('a', { interval: '30s' })), 'toutes les 30 s');
    assert.equal(declencheur(order('a', { interval: '5m' })), 'toutes les 5 min');
    assert.equal(declencheur(order('a', { interval: '2h' })), 'toutes les 2 h');
  });

  test('intervalle illisible : rendu tel quel', () => {
    assert.equal(intervalle('1h30m'), '1h30m');
    assert.equal(declencheur(order('a', { interval: 'souvent' })), 'toutes les souvent');
    assert.equal(declencheur(order('a', { interval: undefined })), 'cooldown');
  });

  test('EX-005 : sur événement', () => {
    assert.equal(declencheur(order('a', { trigger: 'event', on: 'bead.updated', interval: undefined })), 'sur bead.updated');
    assert.equal(declencheur(order('a', { trigger: 'event', interval: undefined })), 'sur événement');
  });

  test('cron et schedule : un calendrier, sans expression ; un déclencheur inconnu garde son nom', () => {
    assert.equal(declencheur(order('a', { trigger: 'cron' })), 'selon un calendrier (cron)');
    assert.equal(declencheur(order('a', { trigger: 'schedule' })), 'selon un calendrier (cron)');
    assert.equal(declencheur(order('a', { trigger: 'manuel' })), 'manuel');
    assert.equal(declencheur(order('a', { trigger: '' })), '—');
  });
});

describe('dernier et prochain passage (BR-005)', () => {
  test('EX-001 : cooldown de 5 min, passé il y a 3 min, success', () => {
    const o = order('relais', { last_run: iso(maintenant - 3 * MIN), outcome: 'success' });
    assert.equal(declencheur(o), 'toutes les 5 min');
    assert.equal(dernierPassage(o, maintenant), 'il y a 3 min');
    assert.deepEqual(issue(o), { signe: '✓', etat: 'ok', mot: 'ok' });
    assert.equal(prochain(o, maintenant, true), 'dans 2 min');
  });

  test('échéance passée ou `due` : dû maintenant', () => {
    assert.equal(prochain(order('a', { last_run: iso(maintenant - 9 * MIN) }), maintenant, true), 'dû maintenant');
    assert.equal(prochain(order('a', { last_run: iso(maintenant - 1 * MIN), due: true }), maintenant, true), 'dû maintenant');
  });

  test('EX-006 : désactivé, quoi que dise le contrôle', () => {
    assert.equal(prochain(order('a', { enabled: false, due: true, last_run: iso(maintenant - 9 * MIN) }), maintenant, true), 'désactivé');
  });

  test('contrôle absent : passages inconnus ; événement : au prochain événement', () => {
    assert.equal(prochain(order('a'), maintenant, false), 'passages inconnus');
    assert.equal(prochain(order('a', { trigger: 'event', interval: undefined }), maintenant, true), 'au prochain événement');
  });

  test('last_run absent : jamais passé, et « jamais » côté dernier passage', () => {
    const o = order('a');
    assert.equal(prochain(o, maintenant, true), 'jamais passé');
    assert.equal(dernierPassage(o, maintenant), 'jamais');
  });

  test('bords : intervalle illisible, date illisible, passage à l’instant', () => {
    assert.equal(prochain(order('a', { interval: 'souvent', last_run: iso(maintenant - MIN) }), maintenant, true), '—');
    assert.equal(prochain(order('a', { interval: 'souvent', last_run: iso(maintenant - MIN), due: true }), maintenant, true), 'dû maintenant');
    assert.equal(prochain(order('a', { last_run: 'hier' }), maintenant, true), '—');
    assert.equal(dernierPassage(order('a', { last_run: 'hier' }), maintenant), '—');
    assert.equal(dernierPassage(order('a', { last_run: iso(maintenant - 20_000) }), maintenant), "à l'instant");
  });

  test('le texte libre `reason` n’est jamais lu', () => {
    const o = { ...order('a', { last_run: iso(maintenant - MIN) }), reason: 'due: cooldown elapsed' };
    assert.equal(prochain(o, maintenant, true), 'dans 4 min');
  });
});

describe('issue (BR-006)', () => {
  test('success, absent, échec avec la valeur brute en bulle', () => {
    assert.deepEqual(issue(order('a', { outcome: 'success' })), { signe: '✓', etat: 'ok', mot: 'ok' });
    assert.deepEqual(issue(order('a')), { signe: '—', etat: 'aucune', mot: 'aucune' });
    assert.deepEqual(issue(order('a', { outcome: 'failure: exit 2' })), { signe: '✗', etat: 'echec', mot: 'échec', bulle: 'failure: exit 2' });
  });

  test('EX-006 : désactivé n’est jamais un échec', () => {
    assert.deepEqual(issue(order('a', { enabled: false, outcome: 'failure' })), { signe: '—', etat: 'off', mot: 'désactivé' });
  });
});

describe('en-tête (BR-001)', () => {
  test('EX-002 : 1 order de la city et 21 du pack, tous success', () => {
    const orders = [order('relais', { outcome: 'success' }), ...Array.from({ length: 21 }, (_, i) => pack(`p${String(i).padStart(2, '0')}`, 'menage'))];
    assert.deepEqual(entete(orders), { n: 22, city: 1, pack: 21, echecs: 0, texte: "22 orders (1 de la city, 21 d'entretien) · tous OK" });
    const e = entretien(orders)!;
    assert.equal(e.libelle, 'Entretien de Gas City : 21 orders, tous OK');
    assert.equal(e.rouge, false);
  });

  test('EX-003 : un order de santé du pack en échec', () => {
    const orders = [order('relais', { outcome: 'success' }), pack('b-sante', 'sante'), pack('a-sante', 'sante', { outcome: 'failure' })];
    assert.equal(entete(orders).texte, "3 orders (1 de la city, 2 d'entretien) · 1 en échec");
    const e = entretien(orders)!;
    assert.equal(e.libelle, 'Entretien de Gas City : 2 orders, 1 en échec : a-sante');
    assert.equal(e.rouge, true);
    assert.deepEqual(e.groupes.map((g) => [g.role, g.orders.map((o) => o.nom)]), [['sante', ['a-sante', 'b-sante']]]);
  });

  test('EX-006 : un order de la city désactivé compte dans N, jamais dans les échecs', () => {
    const e = entete([order('a', { enabled: false, outcome: 'failure' })]);
    assert.deepEqual([e.n, e.echecs], [1, 0]);
    assert.equal(e.texte, "1 order (1 de la city, 0 d'entretien) · tous OK");
  });

  test('un échec de la city compte aussi', () => {
    assert.equal(entete([order('a', { outcome: 'failure' }), order('b', { outcome: 'success' })]).texte, "2 orders (2 de la city, 0 d'entretien) · 1 en échec");
  });

  test('EX-009 : aucun order', () => {
    assert.deepEqual(entete([]), { n: 0, city: 0, pack: 0, echecs: 0, texte: 'aucun order dans cette city' });
    assert.equal(entretien([]), null);
    assert.equal(entretien([order('a')]), null, 'la city seule : pas de ligne d’entretien');
  });
});

describe('entretien (BR-007, BR-008)', () => {
  test('groupes dans l’ordre des rôles, vides omis, échecs en tête puis par nom', () => {
    const e = entretien([
      pack('z-menage', 'menage'),
      pack('c-base', 'base'),
      pack('b-sante', 'sante'),
      pack('a-sante', 'sante'),
      pack('d-sante', 'sante', { outcome: 'failure' }),
      pack('e-menage', 'menage', { outcome: 'boom' }),
    ])!;
    assert.deepEqual(
      e.groupes.map((g) => [g.libelle, g.orders.map((o) => o.nom)]),
      [
        ['Santé', ['d-sante', 'a-sante', 'b-sante']],
        ['Ménage', ['e-menage', 'z-menage']],
        ['Base et sauvegardes', ['c-base']],
      ],
    );
  });

  test('EX-005 : un order sur événement va dans son groupe, jamais parmi les cartes', () => {
    const o = pack('sur-maj', 'evenement', { trigger: 'event', on: 'bead.updated', interval: undefined });
    const e = entretien([o, order('relais')])!;
    assert.deepEqual(e.groupes.map((g) => g.role), ['evenement']);
    assert.equal(declencheur(o), 'sur bead.updated');
    assert.equal(entete([o, order('relais')]).city, 1);
  });

  test('rôle absent ou inconnu : « Autres », montré seulement s’il n’est pas vide ; événement sans rôle publié', () => {
    const inconnu = pack('inconnu', undefined);
    const ancien = pack('rôle-futur', 'sante');
    (ancien as { role: string }).role = 'futur';
    const evt = pack('evt', undefined, { trigger: 'event' });
    const e = entretien([inconnu, ancien, evt, pack('s', 'sante')])!;
    assert.deepEqual(e.groupes.map((g) => [g.role, g.orders.map((o) => o.nom)]), [['sante', ['s']], ['evenement', ['evt']], ['autres', ['inconnu', 'rôle-futur']]]);
    assert.ok(!entretien([pack('s', 'sante')])!.groupes.some((g) => g.role === 'autres'));
  });

  test('plus de trois échecs : trois noms puis « … »', () => {
    const ko = ['d', 'a', 'c', 'b'].map((n) => pack(n, 'menage', { outcome: 'failure' }));
    assert.equal(entretien([...ko, pack('ok', 'menage')])!.libelle, 'Entretien de Gas City : 5 orders, 4 en échec : a, b, c…');
    assert.equal(entretien(ko.slice(0, 3))!.libelle, 'Entretien de Gas City : 3 orders, 3 en échec : a, c, d');
  });

  test('un seul order : singulier', () => {
    assert.equal(entretien([pack('a', 'sante')])!.libelle, 'Entretien de Gas City : 1 order, tous OK');
  });
});

describe('voie d’une prise (BR-012)', () => {
  test('EX-004 : une chaîne porte le ticket, créée après la prise → B', () => {
    const v = voie(prise(22), [chaine('atelier#22')], undefined);
    assert.deepEqual(v, { voie: 'B', nom: 'chaîne', resultat: 'chaîne lancée · en attente de prise' });
  });

  test('l’état de la chaîne se lit comme la section Chaînes', () => {
    const p = prise(22);
    const enCours = { phase: 'Revue', etape: 'review', agent: 'a', depuis: null };
    assert.equal(voie(p, [chaine('atelier#22', { enCours })], undefined).resultat, 'chaîne lancée · en cours');
    assert.equal(voie(p, [chaine('atelier#22', { ouverte: false, issue: 'pass' })], undefined).resultat, 'chaîne lancée · fermée');
    assert.equal(voie(p, [chaine('atelier#22', { ouverte: false, issue: 'fail' })], undefined).resultat, 'chaîne lancée · fermée en échec');
  });

  test('la chaîne est le même ticket (nom court ou complet), lancée après la prise à 120 s près', () => {
    const p = prise(22);
    assert.equal(voie(p, [chaine('groupe/atelier#22')], undefined).voie, 'B');
    assert.equal(voie(p, [chaine('atelier#22', { debut: p.a - 119_000 })], undefined).voie, 'B');
    assert.notEqual(voie(p, [chaine('atelier#22', { debut: p.a - 121_000 })], undefined).voie, 'B');
    assert.equal(voie(p, [chaine('atelier#22', { debut: null })], undefined).voie, 'B');
    assert.notEqual(voie(p, [chaine('atelier#23')], undefined).voie, 'B', 'autre numéro');
    assert.notEqual(voie(p, [chaine(null)], undefined).voie, 'B', 'chaîne sans ticket');
  });

  test('plusieurs chaînes du ticket : la première lancée après la prise', () => {
    const p = prise(22);
    const v = voie(p, [chaine('atelier#22', { debut: local(5, 0), ouverte: false, issue: 'fail' }), chaine('atelier#22', { debut: local(1, 41), ouverte: false, issue: 'pass' })], undefined);
    assert.equal(v.resultat, 'chaîne lancée · fermée');
  });

  test('voie C : le ticket est ouvert au statut de décision', () => {
    const t = tickets({ elements: [element({ ref: 'groupe/atelier#22', statut: 'statut::décision' })] });
    assert.deepEqual(voie(prise(22, { statut: 'in_progress' }), [], t), { voie: 'C', nom: 'décision', resultat: 'décision demandée au user' });
    const autre = tickets({ elements: [element({ ref: 'groupe/atelier#22', statut: 'statut::en vol' })] });
    assert.equal(voie(prise(22, { statut: 'in_progress' }), [], autre).voie, null);
  });

  test('la chaîne l’emporte sur la décision', () => {
    const t = tickets({ elements: [element({ ref: 'groupe/atelier#22', statut: 'statut::décision' })] });
    assert.equal(voie(prise(22), [chaine('atelier#22')], t).voie, 'B');
  });

  test('voie A : une MR fusionnée cite le ticket, avec l’heure de fusion', () => {
    const t = tickets({ activite: [activite({ title: 'fix: le calcul (#22)', updated: iso(local(2, 5)) })] });
    assert.deepEqual(voie(prise(22), [], t), { voie: 'A', nom: 'correctif', resultat: 'MR !9, fusionnée à 2 h 05' });
  });

  test('voie A : la MR ouverte, citée dans les éléments', () => {
    const t = tickets({ elements: [element({ ref: 'groupe/atelier!11', nature: 'MR', title: 'atelier#22 : le correctif' })] });
    assert.deepEqual(voie(prise(22, { statut: 'in_progress' }), [], t), { voie: 'A', nom: 'correctif', resultat: 'MR !11 ouverte' });
  });

  test('la MR fusionnée l’emporte sur la MR ouverte, la plus récente des fusionnées', () => {
    const t = tickets({
      elements: [element({ ref: 'groupe/atelier!11', nature: 'MR', title: 'suite (#22)' })],
      activite: [activite({ ref: 'groupe/atelier!8', title: 'avant (#22)', updated: iso(local(1, 50)) }), activite({ ref: 'groupe/atelier!9', title: 'fix (#22)', updated: iso(local(2, 5)) })],
    });
    assert.equal(voie(prise(22), [], t).resultat, 'MR !9, fusionnée à 2 h 05');
  });

  test('une MR ne cite pas un ticket par supposition (H-2)', () => {
    const p = prise(22);
    const cas = (ref: string, title: string) => voie(p, [], tickets({ activite: [activite({ ref, title })] })).resultat;
    assert.match(cas('groupe/atelier!9', 'fix (#23)'), /^corrigé/, 'autre numéro');
    assert.match(cas('groupe/atelier!9', 'fix (#122)'), /^corrigé/, '#122 n’est pas #22');
    assert.match(cas('groupe/atelier!9', 'fix sans référence'), /^corrigé/);
    assert.match(cas('groupe/autre!9', 'fix (#22)'), /^corrigé/, '#22 nu dans une MR d’un autre dépôt');
    assert.match(cas('groupe/autre!9', 'fix (autre#22)'), /^corrigé/, 'même numéro, autre dépôt nommé');
    assert.match(cas('groupe/autre!9', 'fix (atelier#22)'), /^MR !9, fusionnée/, 'dépôt nommé : vaut pour le ticket');
    assert.match(cas('groupe/autre!9', 'fix (groupe/atelier#22)'), /^MR !9, fusionnée/, 'référence complète');
    assert.match(cas('groupe/atelier!9', 'refonte du lot-22#2'), /^corrigé/, 'un mot collé à #N n’est pas un dépôt du ticket');
  });

  test('une MR fermée sans fusion, ou un ticket cité, ne font pas une voie A', () => {
    const t = tickets({ activite: [activite({ state: 'closed' }), activite({ kind: 'ticket', ref: 'groupe/atelier#40', title: 'suite de #22' })] });
    assert.match(voie(prise(22), [], t).resultat, /^corrigé/);
  });

  test('une PR GitHub s’écrit « PR #N »', () => {
    const t = tickets({ elements: [element({ ref: 'org/atelier#30', nature: 'PR', title: 'atelier#22 : correctif' })] });
    assert.equal(voie(prise(22, { statut: 'in_progress' }), [], t).resultat, 'PR #30 ouverte');
  });

  test('EX-012 : ni chaîne, ni décision, ni MR, bead encore ouvert → pas de voie devinée', () => {
    for (const statut of ['open', 'in_progress'] as const) {
      assert.deepEqual(voie(prise(22, { statut, ferme_a: null }), [], tickets()), { voie: null, nom: '—', resultat: 'en cours' });
    }
  });

  test('bead fermé sans MR : « corrigé, bead fermé à HH h MM », sans numéro de MR', () => {
    assert.deepEqual(voie(prise(22, { ferme_a: local(2, 10) }), [], tickets()), { voie: 'A', nom: 'correctif', resultat: 'corrigé, bead fermé à 2 h 10' });
    assert.equal(voie(prise(22, { ferme_a: null }), [], tickets()).resultat, 'corrigé, bead fermé');
  });

  test('OQ-006 : tickets absent, les règles 2 et 3 sont sautées', () => {
    assert.equal(voie(prise(22, { statut: 'in_progress' }), [], undefined).resultat, 'en cours');
    assert.equal(voie(prise(22), [], undefined).resultat, 'corrigé, bead fermé à 2 h 10');
    assert.equal(voie(prise(22), [chaine('atelier#22')], undefined).voie, 'B', 'la règle 1 ne lit pas les tickets');
    assert.equal(voie(prise(22), [], { elements: [], sources: [] }).voie, 'A', 'sans `regles.decision`, pas de voie C');
  });
});

describe('journal (BR-009)', () => {
  test('EX-004 : une ligne par prise, heure, ticket, titre, voie et résultat', () => {
    const o = order('relais', { prises: [prise(22)], n_prises: 1 });
    const j = journal(o, [chaine('atelier#22')], undefined, local(2, 0));
    assert.equal(j.vide, null);
    assert.equal(j.reste, 0);
    assert.deepEqual(j.lignes, [{ bead: 'bd-22', heure: '1 h 40', ref: 'atelier#22', titre: 'titre 22', voie: { voie: 'B', nom: 'chaîne', resultat: 'chaîne lancée · en attente de prise' }, nouveau: true }]);
  });

  test('la plus récente d’abord', () => {
    const o = order('relais', { prises: [prise(1, { a: local(1, 0) }), prise(2, { a: local(3, 0) }), prise(3, { a: local(2, 0) })], n_prises: 3 });
    assert.deepEqual(journal(o, [], undefined, local(4, 0)).lignes.map((l) => l.ref), ['atelier#2', 'atelier#3', 'atelier#1']);
  });

  test('pastille « nouveau » : à 59 min oui, à 61 min non', () => {
    const o = order('relais', { prises: [prise(1, { a: maintenant - 59 * MIN }), prise(2, { a: maintenant - 61 * MIN })], n_prises: 2 });
    assert.deepEqual(journal(o, [], undefined, maintenant).lignes.map((l) => l.nouveau), [true, false]);
  });

  test('25 prises : vingt lignes et « + 5 autres »', () => {
    const prises = Array.from({ length: 20 }, (_, i) => prise(i, { a: maintenant - i * MIN }));
    const j = journal(order('relais', { prises, n_prises: 25 }), [], undefined, maintenant);
    assert.equal(j.lignes.length, 20);
    assert.equal(j.reste, 5);
  });

  test('sans prise : « aucune prise ces 24 h » ; historique illisible : « journal indisponible »', () => {
    assert.equal(journal(order('relais'), [], undefined, maintenant).vide, 'aucune prise ces 24 h');
    assert.equal(journal(order('relais', { historique: 'indisponible' }), [], undefined, maintenant).vide, 'journal indisponible');
    assert.deepEqual(journal(order('relais'), [], undefined, maintenant).lignes, []);
  });

  test('chaque ligne prend sa voie : un correctif, une décision, une prise en cours', () => {
    const t = tickets({ elements: [element({ ref: 'groupe/atelier#31', statut: 'statut::décision' })] });
    const o = order('relais', {
      prises: [prise(32, { a: local(3, 0), statut: 'open', ferme_a: null }), prise(31, { a: local(2, 0), statut: 'in_progress', ferme_a: null }), prise(30, { a: local(1, 0) })],
      n_prises: 3,
    });
    assert.deepEqual(journal(o, [], t, local(4, 0)).lignes.map((l) => [l.ref, l.voie.voie, l.voie.resultat]), [
      ['atelier#32', null, 'en cours'],
      ['atelier#31', 'C', 'décision demandée au user'],
      ['atelier#30', 'A', 'corrigé, bead fermé à 2 h 10'],
    ]);
  });
});

describe('puce d’une chaîne (BR-013)', () => {
  const relais = order('relais', { prises: [prise(22)], n_prises: 1 });

  test('la chaîne d’un ticket pris par un order : « ⚙ order · pris à HH h MM »', () => {
    assert.equal(puce(chaine('atelier#22'), [relais]), '⚙ order · pris à 1 h 40');
    assert.equal(puce(chaine('groupe/atelier#22'), [relais]), '⚙ order · pris à 1 h 40');
  });

  test('EX-007 : chaîne lancée à la main, aucune prise de ce ticket', () => {
    assert.equal(puce(chaine('atelier#30'), [relais]), null);
    assert.equal(puce(chaine(null), [relais]), null);
    assert.equal(puce(chaine('atelier#22'), []), null);
    assert.equal(puce(chaine('atelier#22'), [order('vide')]), null);
  });

  test('une prise postérieure au lancement de la chaîne (au-delà de 120 s) ne compte pas', () => {
    const tard = order('relais', { prises: [prise(22, { a: local(3, 0) })], n_prises: 1 });
    assert.equal(puce(chaine('atelier#22', { debut: local(1, 41) }), [tard]), null);
    assert.equal(puce(chaine('atelier#22', { debut: local(2, 59) }), [tard]), '⚙ order · pris à 3 h 00', 'à 120 s près');
    assert.equal(puce(chaine('atelier#22', { debut: null }), [tard]), '⚙ order · pris à 3 h 00', 'début inconnu');
  });

  test('plusieurs prises du ticket : la plus récente qui précède la chaîne', () => {
    const o = order('relais', { prises: [prise(22, { a: local(5, 0) }), prise(22, { bead: 'bd-b', a: local(2, 0) }), prise(22, { bead: 'bd-c', a: local(1, 0) })], n_prises: 3 });
    assert.equal(puce(chaine('atelier#22', { debut: local(2, 30) }), [o]), '⚙ order · pris à 2 h 00');
  });
});
