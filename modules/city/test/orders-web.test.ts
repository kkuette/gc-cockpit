// Rendu du bloc « Orders » (web/orders.tsx), de la puce et du suivi de la section Chaînes (web/chaines.tsx), des sessions
// actives de l'onglet City (web/index.tsx) et de la section Lots (web/lots.tsx), sous node, sans navigateur. Node ne lit pas le JSX : les composants sont réunis par Vite en un module ES, le cœur est remplacé par
// fixtures/coeur-factice.tsx, puis React rend en HTML statique. Données factices ; les tests se nomment par EX-00n.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ReactElement } from 'react';
import type { ChaineVue, VueChaines } from '../web/chaines.ts';
import type { OrderVue, PriseVue, VueOrders } from '../web/orders.ts';
import { vueCity } from '../serveur.ts';

// vite est une dépendance du dépôt : la copie installée du module n'a que ses propres fichiers, les tests de rendu y sont
// sautés (le dépôt, lui, les joue : `npm test`).
const build = await import('vite').then((m) => m.build).catch(() => null);
const saute = { skip: !build };

type Rendu = {
  createElement: (type: unknown, props?: unknown) => ReactElement;
  renderToStaticMarkup: (e: ReactElement) => string;
  BlocOrders: unknown;
  Carte: unknown;
  BlocOrdersVue: (p: Record<string, unknown>) => ReactElement;
  SectionChaines: unknown;
  SectionLots: unknown;
  SessionsActives: unknown;
  GrapheVue: unknown;
  construire: (vue: unknown, contributions: null) => unknown;
};

const ici = (p: string) => fileURLToPath(new URL(p, import.meta.url));
let dossier = '';
let m: Rendu;

before(async () => {
  if (!build) return;
  const sortie = await build({
    configFile: false,
    logLevel: 'silent',
    root: ici('../../..'),
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: { alias: { '@gc-cockpit/coeur': ici('./fixtures/coeur-factice.tsx') } },
    build: { write: false, minify: false, lib: { entry: ici('./fixtures/entree-rendu.tsx'), formats: ['es'], fileName: () => 'rendu.js' } },
  });
  const res = Array.isArray(sortie) ? sortie[0] : sortie;
  assert.ok('output' in res, 'bundle de rendu');
  dossier = mkdtempSync(join(tmpdir(), 'orders-web-'));
  for (const o of res.output) if (o.type === 'chunk') writeFileSync(join(dossier, o.fileName), o.code);
  // Le build navigateur de react-dom/server ouvre un MessageChannel à l'import (réservé à son rendu en flux) ; un port
  // ouvert garderait le processus de test en vie. Le rendu statique n'en a pas besoin : un faux le temps de l'import.
  const vrai = globalThis.MessageChannel;
  globalThis.MessageChannel = class {
    port1 = {};
    port2 = {};
  } as unknown as typeof MessageChannel;
  try {
    m = (await import(pathToFileURL(join(dossier, 'rendu.js')).href)) as Rendu;
  } finally {
    globalThis.MessageChannel = vrai;
  }
});
after(() => dossier && rmSync(dossier, { recursive: true, force: true }));

const MIN = 60_000;
const local = (h: number, min: number, s = 0) => new Date(2026, 9, 23, h, min, s).getTime();
const iso = (ms: number) => new Date(ms).toISOString();
const maintenant = local(12, 0);

const order = (nom: string, o: Partial<OrderVue> = {}): OrderVue => ({
  nom, scoped: nom, description: `description de ${nom}`, famille: 'city', trigger: 'cooldown', interval: '5m', enabled: true,
  last_run: iso(maintenant - 3 * MIN), outcome: 'success', historique: 'ok', prises: [], n_prises: 0, ...o,
});
const pack = (nom: string, o: Partial<OrderVue> = {}) => order(nom, { famille: 'pack', historique: null, role: 'sante', ...o });
const prise = (n: number, o: Partial<PriseVue> = {}): PriseVue => ({
  bead: `bd-${n}`, ref: `atelier#${n}`, titre: `titre ${n}`, a: local(9, 30), statut: 'closed', ferme_a: local(9, 50), ...o,
});
const vue = (orders: OrderVue[], o: Partial<VueOrders> = {}): VueOrders => ({ orders, controle: true, ...o });
const bloc = (v: VueOrders | undefined, extra: Record<string, unknown> = {}) =>
  m.renderToStaticMarkup(m.BlocOrdersVue({ v, chaines: [], maintenant, ...extra }));
const sujets = (s: Record<string, unknown>) => {
  (globalThis as { __sujets?: unknown }).__sujets = s;
};
const entete = (html: string) => /<h2>.*?<\/h2>/s.exec(html)?.[0];

describe('carte d’un order de la city (US-001, US-002)', saute, () => {
  test('EX-001 : nom, déclencheur, dernier passage et signe, prochain passage, journal', () => {
    const html = bloc(vue([order('relais', { prises: [prise(22)], n_prises: 1 })]));
    assert.match(html, /<article class="order"><b>relais<\/b>/);
    assert.match(html, /toutes les 5 min/);
    assert.match(html, /dernier il y a 3 min <span class="ok">✓ ok<\/span>/);
    assert.match(html, /prochain dans 2 min/);
    assert.match(html, /<ol class="journal"><li>.*atelier#22.*titre 22.*<\/li><\/ol>/s);
    assert.doesNotMatch(html, /nouveau/); // prise de 2 h 30
  });

  test('une prise de moins d’une heure porte la pastille « nouveau » (EX-003)', () => {
    const html = bloc(vue([order('relais', { prises: [prise(22, { a: maintenant - 20 * MIN }), prise(21, { a: maintenant - 90 * MIN })], n_prises: 2 })]));
    assert.equal(html.match(/<span class="badge">nouveau<\/span>/g)?.length, 1);
  });

  test('l’échec garde son signe, sa classe et la valeur brute en infobulle (EX-002)', () => {
    const html = bloc(vue([order('relais', { outcome: 'failure: exit 2' })]));
    assert.match(html, /<span class="ko" title="failure: exit 2">✗ échec<\/span>/);
    assert.match(html, /<span class="ko">✗ 1 order \(1 de la city, 0 d&#x27;entretien\) · 1 en échec<\/span>/);
  });

  test('journal vide, indisponible, et « + N autres » (EX-005)', () => {
    assert.match(bloc(vue([order('a')])), /aucune prise ces 24 h/);
    assert.match(bloc(vue([order('a', { historique: 'indisponible' })])), /journal indisponible/);
    assert.match(bloc(vue([order('a', { prises: [prise(1)], n_prises: 25 })])), /\+ 24 autres/);
  });

  test('BR-002 : description et titre de prise rendus en texte, jamais en balise', () => {
    const html = bloc(vue([order('a', { description: '<b>x</b>', prises: [prise(1, { titre: '<img src=x onerror=alert(1)>' })], n_prises: 1 })]));
    assert.ok(html.includes('&lt;b&gt;x&lt;/b&gt;'));
    assert.ok(!html.includes('<b>x</b>'));
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(!html.includes('<img'));
  });

  test('lecture seule : aucun bouton sur une carte (ni lancer, ni suspendre, ni relancer)', () => {
    assert.doesNotMatch(bloc(vue([order('a'), order('b', { enabled: false })])), /<button/);
  });
});

describe('ligne d’entretien (US-003, BR-007)', saute, () => {
  const orders = [order('relais'), pack('veille', { role: 'sante' }), pack('menage', { role: 'menage' })];

  test('EX-004 : repliée par défaut, puis dépliée ; l’en-tête de la carte ne change pas', () => {
    const replie = bloc(vue(orders));
    const deplie = bloc(vue(orders), { entretienOuvert: true });
    assert.match(replie, /aria-expanded="false" aria-controls="orders-entretien"/);
    assert.match(replie, /<div id="orders-entretien" hidden="">/);
    assert.match(replie, /Entretien de Gas City : 2 orders, tous OK/);
    assert.match(deplie, /aria-expanded="true" aria-controls="orders-entretien"/);
    assert.match(deplie, /<div id="orders-entretien">/);
    assert.match(deplie, /<h4>Santé<\/h4>.*veille.*<h4>Ménage<\/h4>.*menage/s);
    assert.ok(entete(replie));
    assert.equal(entete(replie), entete(deplie));
    assert.match(entete(replie)!, /3 orders \(1 de la city, 2 d&#x27;entretien\) · tous OK/);
  });

  test('un seul bouton : celui de la ligne d’entretien', () => {
    assert.equal(bloc(vue(orders)).match(/<button/g)?.length, 1);
  });

  test('EX-002 : un échec d’entretien passe la ligne en rouge, signe compris', () => {
    const html = bloc(vue([pack('veille', { outcome: 'failure' }), pack('menage', { role: 'menage' })]));
    assert.match(html, /<div class="entretien rouge"><button[^>]*><span aria-hidden="true">▸<\/span> ✗ Entretien de Gas City : 2 orders, 1 en échec : veille/);
    assert.match(entete(html)!, /1 en échec/);
  });

  test('sans order du pack, pas de ligne d’entretien', () => {
    assert.doesNotMatch(bloc(vue([order('a')])), /class="entretien|orders-entretien/);
  });
});

describe('« en rafraîchissement » (#111, BR-11)', saute, () => {
  const carte = (source?: Record<string, unknown>) => m.renderToStaticMarkup(m.createElement(m.Carte, { titre: 'City', source, children: 'corps' }));
  const source = { nom: 'city.etat', libelle: 'city', etat: 'ok', a: maintenant };

  test('Carte : le mot suit l’heure des données quand la source est en rafraîchissement', () => {
    assert.match(carte({ ...source, rafraichit: true }), /données <time>\d+<\/time> · en rafraîchissement/);
  });

  test('Carte : sans le champ, le rendu est celui d’avant (aucun mot ajouté)', () => {
    const html = carte(source);
    assert.doesNotMatch(html, /rafraîchissement/);
    assert.equal(html, carte({ ...source, rafraichit: undefined }));
  });

  test('Orders passe par Carte : le mot y figure, et il n’y est pas sans le champ', () => {
    assert.match(bloc(vue([order('a')]), { source: { ...source, nom: 'city.orders', rafraichit: true } }), /en rafraîchissement/);
    assert.doesNotMatch(bloc(vue([order('a')]), { source: { ...source, nom: 'city.orders' } }), /rafraîchissement/);
  });

  test('Lots : la section le dit, et ne dit rien sans le champ', () => {
    const lotsVue = { configure: true, now: maintenant, maj: maintenant, lots: [], ecartes: 0 };
    sujets({ 'city.lots': lotsVue, 'coeur.sources': [{ nom: 'city.lots', libelle: 'Lots', etat: 'ok', a: maintenant, rafraichit: true }] });
    assert.match(m.renderToStaticMarkup(m.createElement(m.SectionLots)), /en rafraîchissement/);
    sujets({ 'city.lots': lotsVue, 'coeur.sources': [{ nom: 'city.lots', libelle: 'Lots', etat: 'ok', a: maintenant }] });
    assert.doesNotMatch(m.renderToStaticMarkup(m.createElement(m.SectionLots)), /rafraîchissement/);
  });
});

describe('états dégradés (BR-014)', saute, () => {
  test('EX-008 : l’erreur de la source s’affiche, avec les dernières données', () => {
    const source = { nom: 'city.orders', libelle: 'orders', etat: 'erreur', a: maintenant, erreur: 'connexion refusée' };
    const html = bloc(vue([order('a')]), { source });
    assert.ok(html.includes('⚠ source injoignable : connexion refusée'));
    assert.ok(html.includes('dernières données bonnes affichées'));
    assert.match(html, /<article class="order">/);
  });

  test('contrôle absent : « passages inconnus » sur la carte et sur les lignes d’entretien', () => {
    const html = bloc(vue([order('a'), pack('veille')], { controle: false }), { entretienOuvert: true });
    assert.equal(html.match(/passages inconnus/g)?.length, 2);
    assert.doesNotMatch(html, /dernier il y a/);
  });

  test('lacunes : une ligne « lectures incomplètes »', () => {
    assert.match(bloc(vue([order('a')], { lacunes: ['historique'] })), /lectures incomplètes : historique/);
  });

  test('aucun order : l’en-tête le dit, pas de carte', () => {
    const html = bloc(vue([]));
    assert.match(entete(html)!, /aucun order dans cette city/);
    assert.doesNotMatch(html, /<article/);
  });

  test('en attente de la première vue', () => {
    assert.match(bloc(undefined), /en attente des orders…/);
  });

  test('BlocOrders lit les sujets ; module ancien (ni vue, ni source) : pas de bloc', () => {
    sujets({});
    assert.equal(m.renderToStaticMarkup(m.createElement(m.BlocOrders)), '');
  });
});

describe('puce « order » de la section Chaînes (US-004, BR-013)', saute, () => {
  const chaine = (id: string, ticket: string | null, o: Partial<ChaineVue> = {}): ChaineVue => ({
    id, titre: `chaîne ${id}`, ticket, rig: null, formule: 'build-from-requirements', ouverte: true, issue: null, debut: local(11, 31), fin: null,
    mouvement: null, phases: null, etapes: [], enCours: null, publication: null, attentes: [], ids: [id], lien: null, ...o,
  });
  const chaines = (cs: ChaineVue[]): VueChaines => ({ now: maintenant, tickets: null, chaines: cs, file: { noeuds: [], liens: [] }, questions: [] });
  const section = () => m.renderToStaticMarkup(m.createElement(m.SectionChaines));

  test('EX-007 : présente sur la chaîne prise par un order, absente sur une chaîne lancée à la main', () => {
    sujets({
      'city.chaines': chaines([chaine('c1', 'atelier#22'), chaine('c2', 'atelier#23')]),
      'city.orders': vue([order('relais', { prises: [prise(22)], n_prises: 1 })]),
    });
    const html = section();
    assert.equal(html.match(/⚙ order/g)?.length, 1);
    assert.match(html, /<span class="badge">⚙ order · pris à 9 h 30<\/span>/);
    assert.match(html.slice(html.indexOf('atelier#22')), /^atelier#22.*?⚙ order.*?atelier#23/s);
    assert.ok(html.indexOf('⚙ order') < html.indexOf('atelier#23'));
  });

  test('city.orders absent (module ancien, source en erreur) : zéro puce, la section se rend', () => {
    sujets({ 'city.chaines': chaines([chaine('c1', 'atelier#22')]) });
    const html = section();
    assert.match(html, /atelier#22/);
    assert.doesNotMatch(html, /⚙/);
  });

  test('#31 : la ligne dit pour quoi (titre du ticket) et ce qui attend (la phase) ; le détail commence par l’objet', () => {
    const phase = (nom: string, etat: 'faite' | 'a_venir') => ({ nom, etat, debut: null, fin: null, note: null, etapes: [] });
    const c = chaine('c1', 'atelier#22', { phases: [phase('Exigences', 'faite'), phase('Plan', 'a_venir'), phase('Revue', 'a_venir')], objet: 'lire - en octets, décodé en UTF-8 strict' });
    const tickets = { elements: [{ ref: 'atelier#22', title: 'le refus en locale C', url: 'https://forge.test/atelier/-/issues/22', repo: 'atelier', source: 'forge', nature: 'ticket', statut: 'à faire', updated: null }], sources: [] };
    sujets({ 'city.chaines': { ...chaines([c]), tickets: 'tickets.donnees' }, 'tickets.donnees': tickets });
    const html = section();
    assert.match(html, /<span class="ch-titre">le refus en locale C<\/span>/);
    assert.match(html, /Plan · en attente de prise/);
    assert.match(html, /<p class="ch-objet">lire - en octets, décodé en UTF-8 strict<\/p>/);
    sujets({ 'city.chaines': chaines([chaine('c2', null)]) }); // sans ticket ni phases : le titre de la racine, l’attente seule
    assert.match(section(), /chaîne c2.*?en attente de prise/s);
    assert.doesNotMatch(section(), /ch-titre|ch-objet|· en attente/);
  });

  test('l’ordre et le tri des lignes ne changent pas avec la puce', () => {
    const cs = [chaine('c1', 'atelier#22', { debut: local(11, 31) }), chaine('c2', 'atelier#23', { debut: local(11, 40) })];
    sujets({ 'city.chaines': chaines(cs) });
    const sans = section().replace(/<span class="badge">[^<]*<\/span>/g, '');
    sujets({ 'city.chaines': chaines(cs), 'city.orders': vue([order('relais', { prises: [prise(22)], n_prises: 1 })]) });
    assert.equal(section().replace(/<span class="badge">[^<]*<\/span>/g, ''), sans);
  });
});

describe('graphe de l’onglet City (#33)', saute, () => {
  test('deux agents d’un même rig ont deux noms : leur rôle, sans le rig ni le pack', () => {
    const sessions = ['atelier/superpowers.implementer', 'atelier/core.control-dispatcher'].map((t, i) => ({ id: `s${i}`, title: t, alias: t, rig: 'atelier', running: true, state: 'active' }));
    const vue = vueCity({ name: 'essai', agents: {}, work: {} }, sessions, [], []);
    const html = m.renderToStaticMarkup(m.createElement(m.GrapheVue, { graphe: m.construire(vue, null) }));
    assert.match(html, />implement…</);
    assert.match(html, />control-d…</);
    assert.doesNotMatch(html, />atelier…</);
  });
});

describe('section Lots (#36)', saute, () => {
  const lot = (id: string, etat: string, debut: number | null, fin: number | null = null, o: Record<string, unknown> = {}) => ({
    id, etat, debut, fin, titre: null, ticket: null, modele: null, resume: null, ...o,
  });
  const lots = (l: unknown[], o: Record<string, unknown> = {}) => sujets({ 'city.lots': { configure: true, now: maintenant, maj: maintenant, lots: l, ecartes: 0, ...o } });
  const section = () => m.renderToStaticMarkup(m.createElement(m.SectionLots));

  test('sans lots_fichier ou sans vue, rien ne paraît', () => {
    sujets({});
    assert.equal(section(), '');
    lots([], { configure: false });
    assert.equal(section(), '');
  });

  test('les lots en cours d’abord, puis les finis et tombés, chacun avec son état', () => {
    lots([
      lot('fini-1', 'fini', maintenant - 90 * MIN, maintenant - 60 * MIN, { modele: 'opus', resume: 'rapport écrit' }),
      lot('cours-1', 'en_cours', maintenant - 12 * MIN, null, { ticket: 'atelier#7', titre: 'un lot' }),
      lot('tombe-1', 'tombe', maintenant - 20 * MIN, maintenant - 5 * MIN),
      lot('vieux', 'fini', maintenant - 30 * 60 * MIN, maintenant - 25 * 60 * MIN),
    ]);
    const html = section();
    const ordre = ['cours-1', 'Finis depuis 24 h', 'tombe-1', 'fini-1'].map((t) => html.indexOf(t));
    assert.ok(ordre.every((i, k) => i >= 0 && (k === 0 || i > ordre[k - 1])), html);
    assert.doesNotMatch(html, /vieux/);
    assert.match(html, /<span class="badge cours">en cours<\/span> <b>cours-1<\/b>.*atelier#7.*un lot.*depuis 12 min/s);
    assert.match(html, /<span class="badge ko">tombé<\/span> <b>tombe-1<\/b>.*en 15 min/s);
    assert.match(html, /<span class="badge ok">fini<\/span> <b>fini-1<\/b>.*en 30 min, fin \d+ h \d{2} · opus.*rapport écrit/s);
    assert.doesNotMatch(html, /n’a pas bougé|n'a pas bougé|invalide/);
  });

  test('fichier périmé, entrées écartées, liste vide : la section le dit', () => {
    lots([], { maj: maintenant - 15 * MIN, ecartes: 2 });
    const html = section();
    assert.match(html, /l&#x27;état des lots n&#x27;a pas bougé depuis 15 min/);
    assert.match(html, /2 entrées invalides, écartées/);
    assert.match(html, /aucun lot en cours ni fini depuis 24 h/);
  });

  test('source en erreur (fichier disparu) : la section le dit et garde ses dernières données', () => {
    sujets({
      'city.lots': { configure: true, now: maintenant, maj: maintenant, lots: [lot('cours-1', 'en_cours', maintenant - MIN)], ecartes: 0 },
      'coeur.sources': [{ nom: 'city.lots', libelle: 'Lots', etat: 'erreur', erreur: 'fichier des lots introuvable' }],
    });
    const html = section();
    assert.match(html, /⚠ source injoignable : fichier des lots introuvable — dernières données affichées/);
    assert.match(html, /cours-1/);
    sujets({ 'coeur.sources': [{ nom: 'city.lots', libelle: 'Lots', etat: 'erreur', erreur: 'fichier des lots introuvable' }] }); // absent dès le départ
    assert.match(section(), /<h2 id="lots-titre">Lots<\/h2><p class="down">⚠ source injoignable : fichier des lots introuvable<\/p>/);
  });
});

describe('suivi des agents : carte d\'une chaîne et sessions actives de City (#40)', saute, () => {
  const j = (o: Record<string, unknown> = {}) => ({ phrase: null, commande: null, fond: [], recentes: [], ecrit: null, ...o });
  const cible = (o: Partial<ChaineVue> = {}): ChaineVue => ({
    id: 'c1', titre: 'chaîne c1', ticket: 'atelier#40', rig: null, formule: 'tache', ouverte: true, issue: null, debut: local(11, 31), fin: null, mouvement: null, phases: null, etapes: [],
    enCours: { phase: 'Implémentation', etape: 'faire', agent: 'agent-1', depuis: maintenant - 20 * MIN }, publication: null, attentes: [], ids: ['c1'], lien: null,
    suivi: {
      avancement: { points: [{ fait: true, texte: 'Lire la consigne' }, { fait: false, texte: 'Écrire le serveur' }, { fait: false, texte: 'Les tests' }], enCeMoment: "j'écris le serveur.", courant: 1 },
      maj: maintenant - MIN,
      sessions: [{ id: 'w1', journal: j({ phrase: { texte: 'Je vérifie la CI.', a: maintenant - 2 * MIN }, commande: { texte: 'Lancer les tests', depuis: maintenant - 4 * MIN }, fond: [{ texte: 'Simulation', depuis: maintenant - 40 * MIN }], recentes: ['Edit', 'Lancer les tests'] }) }],
    },
    ...o,
  });
  const vueChaines = (cs: ChaineVue[]): VueChaines => ({ now: maintenant, tickets: null, chaines: cs, file: { noeuds: [], liens: [] }, questions: [] });
  const section = () => m.renderToStaticMarkup(m.createElement(m.SectionChaines));

  test('sous la chaîne : la barre « étape · n points sur N · en cours » et la ligne « En ce moment », dans le résumé', () => {
    sujets({ 'city.chaines': vueChaines([cible()]) });
    const html = section();
    const resume = /<summary>.*?<\/summary>/s.exec(html)![0];
    assert.match(resume, /<span class="ch-avance"><span class="barbox" aria-hidden="true"><i style="width:33%"><\/i><\/span>Faire · 1 point sur 3 · en cours : Écrire le serveur<\/span>/);
    assert.match(resume, /<span class="ch-moment">En ce moment : j&#x27;écris le serveur\. · 1 en arrière-plan<\/span>/);
  });

  test('dépliée : la liste des points (✓, ●, ○) et les lignes retenues du journal', () => {
    sujets({ 'city.chaines': vueChaines([cible()]) });
    const detail = /<div class="ch-detail-suivi">.*?<\/div>/s.exec(section())![0];
    assert.match(detail, /<li class="e-faite"><span aria-hidden="true">✓<\/span> Lire la consigne<\/li>/);
    assert.match(detail, /<li class="e-en_cours"><span aria-hidden="true">●<\/span> Écrire le serveur<\/li>/);
    assert.match(detail, /<li class="e-a_venir"><span aria-hidden="true">○<\/span> Les tests<\/li>/);
    for (const ligne of ['Dernier message, il y a 2 min : Je vérifie la CI.', 'Commande en cours : Lancer les tests · depuis 4 min', 'En arrière-plan : Simulation · depuis 40 min', 'Dernières commandes : Edit → Lancer les tests']) assert.ok(detail.includes(ligne), ligne);
  });

  test('livrables (#65) : une ligne « Livrables » de liens #documents/…, rien quand la liste est vide ou absente', () => {
    sujets({ 'city.chaines': vueChaines([cible({ livrables: [{ nom: 'plan', lien: '#documents/%2Fs%2Fplan.md' }, { nom: 'rapport', lien: '#documents/%2Fs%2Frapport.md' }] })]) });
    assert.match(section(), /<p class="ch-livrables">Livrables :(?: |&nbsp;)<span><a href="#documents\/%2Fs%2Fplan\.md">plan<\/a><\/span><span> · <a href="#documents\/%2Fs%2Frapport\.md">rapport<\/a><\/span><\/p>/);
    sujets({ 'city.chaines': vueChaines([cible({ livrables: [] })]) });
    assert.doesNotMatch(section(), /ch-livrables/);
    sujets({ 'city.chaines': vueChaines([cible()]) });
    assert.doesNotMatch(section(), /ch-livrables/);
  });

  test('sans suivi (autre fournisseur, première lecture) ou chaîne fermée : la carte est celle d\'avant', () => {
    sujets({ 'city.chaines': vueChaines([cible({ suivi: undefined })]) });
    const sans = section();
    assert.doesNotMatch(sans, /ch-suivi|ch-detail-suivi|En ce moment/);
    sujets({ 'city.chaines': vueChaines([cible({ ouverte: false, issue: 'pass', enCours: null })]) });
    assert.doesNotMatch(section(), /ch-suivi|ch-detail-suivi/);
  });

  test('le texte du journal et de la liste est rendu en nœuds, jamais en balise', () => {
    const c = cible();
    c.suivi!.avancement!.points[1].texte = '<img src=x onerror=alert(1)>';
    sujets({ 'city.chaines': vueChaines([c]) });
    const html = section();
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'));
    assert.ok(!html.includes('<img'));
  });

  const session = (id: string, o: Record<string, unknown> = {}) => ({ id, alias: `rig/${id}`, template: 'worker', title: id, running: true, state: 'active', activity: 'idle', active_bead: null, suivi: null, ...o });
  const city = (sessions: unknown[]) => ({ city: 'essai', sessions, beads: [], etapes: [], mail: [], alertes: [], n_alertes: 0, dashboard: '' });
  const actives = () => m.renderToStaticMarkup(m.createElement(m.SessionsActives));

  test('City : une ligne par session active (le maire compris), rien pour un dispatcher inactif', () => {
    sujets({
      'city.chaines': vueChaines([cible()]),
      'city.etat': city([
        session('maire', { template: 'mayor', alias: 'mayor', suivi: j({ phrase: { texte: 'Ancienne phrase.', a: maintenant - 3 * 3600_000 } }) }),
        session('w1', { activity: 'in-turn', active_bead: 'e1', suivi: j({ commande: { texte: 'Lancer les tests', depuis: maintenant - 4 * MIN } }) }),
        session('dispatcher', { activity: null }),
      ]),
    });
    const html = actives();
    assert.match(html, /Sessions actives — 2/);
    assert.equal(html.match(/<li/g)?.length, 2);
    assert.match(html, /<b>mayor<\/b> <span class="sa-porte">maire<\/span>/);
    assert.match(html, />au repos<\/span>/);
    assert.doesNotMatch(html, /Ancienne phrase/);
    assert.match(html, /<li class="actif"><span class="sa-tete"><b>rig\/w1<\/b> <span class="sa-porte">atelier#40 · faire<\/span><span class="vide"> · Faire · 1 point sur 3 · en cours : Écrire le serveur<\/span><\/span>/);
    assert.match(html, /En ce moment : j&#x27;écris le serveur\./);
    assert.doesNotMatch(html, /dispatcher/);
  });

  test('City : sans la vue de la city, rien ; sans session active, le dire', () => {
    sujets({});
    assert.equal(actives(), '');
    sujets({ 'city.etat': city([session('dispatcher', { activity: null })]) });
    assert.match(actives(), /Sessions actives — 0.*aucune session active/s);
  });
});

// #95 : le filtre de projet sur les listes de City et d'Aujourd'hui (AC-10, AC-12). Le faux cœur lit `__filtre` ; sans lui,
// rien n'est filtré.
describe('filtre de projet (#95)', saute, () => {
  type Globale = { __filtre?: { choix: string }; __comptes?: Record<string, readonly unknown[]> };
  const g = globalThis as Globale;
  const filtre = (choix?: string) => {
    g.__filtre = choix === undefined ? undefined : { choix };
    g.__comptes = {};
  };
  after(() => filtre());
  const rendre = (c: unknown) => m.renderToStaticMarkup(m.createElement(c));

  const lot = (id: string, projet: string | null) => ({ id, etat: 'en_cours', debut: maintenant - 5 * MIN, fin: null, titre: null, ticket: null, modele: null, resume: null, rig: null, projet });
  const lots = () =>
    sujets({ 'city.lots': { configure: true, now: maintenant, maj: maintenant, lots: [lot('lot-a1', 'projet-a'), lot('lot-b', 'projet-b'), lot('lot-sans', null)], ecartes: 0 } });

  test('lots : « tous » montre tout, un projet ne montre que les siens, « sans projet » les lots sans rig ; les comptes sont avant filtre', () => {
    lots();
    filtre('*');
    const tous = rendre(m.SectionLots);
    for (const id of ['lot-a1', 'lot-b', 'lot-sans']) assert.match(tous, new RegExp(id));
    assert.deepEqual(g.__comptes?.['city.lots'], ['projet-a', 'projet-b', null]);
    filtre('projet-b');
    const b = rendre(m.SectionLots);
    assert.match(b, /lot-b/);
    assert.doesNotMatch(b, /lot-a1|lot-sans/);
    assert.equal(g.__comptes?.['city.lots']?.length, 3, 'le compte ne dépend pas du choix');
    filtre('-');
    const sans = rendre(m.SectionLots);
    assert.match(sans, /lot-sans/);
    assert.doesNotMatch(sans, /lot-a1|lot-b/);
  });

  test('lots : sans filtre actif, la section est celle d’avant', () => {
    lots();
    filtre();
    const html = rendre(m.SectionLots);
    for (const id of ['lot-a1', 'lot-b', 'lot-sans']) assert.match(html, new RegExp(id));
  });

  test('orders : le filtre porte sur les orders de la city ; l’entretien du pack reste entier et ne compte pas', () => {
    sujets({ 'city.orders': vue([order('ordre-a', { projet: 'projet-a' }), order('ordre-b', { projet: 'projet-b' }), order('ordre-sans', { projet: null }), pack('dolt-health')]) });
    filtre('projet-a');
    const html = rendre(m.BlocOrders);
    assert.match(html, /ordre-a/);
    assert.doesNotMatch(html, /ordre-b|ordre-sans/);
    assert.match(html, /dolt-health/, 'le pack n’est pas filtré');
    assert.deepEqual(g.__comptes?.['city.orders'], ['projet-a', 'projet-b', null], 'seuls les orders de la city sont comptés');
    filtre('*');
    assert.match(rendre(m.BlocOrders), /ordre-b/);
  });

  test('sessions actives : celles d’un autre projet sortent de la liste et du total', () => {
    const s = (id: string, projet: string | null) => ({ id, alias: `rig/${id}`, template: 'worker', title: id, running: true, state: 'active', activity: 'in-turn', active_bead: null, suivi: null, projet });
    sujets({ 'city.etat': { city: 'essai', sessions: [s('w-a', 'projet-a'), s('w-b', 'projet-b')], beads: [], etapes: [], mail: [], alertes: [], n_alertes: 0, dashboard: '' } });
    filtre('projet-a');
    const html = rendre(m.SessionsActives);
    assert.match(html, /Sessions actives — 1/);
    assert.match(html, /rig\/w-a/);
    assert.doesNotMatch(html, /rig\/w-b/);
  });

  test('chaînes : celles d’un autre projet ne sont pas listées', () => {
    const c = (id: string, ticket: string, projet: string | null): ChaineVue =>
      ({ id, titre: `chaîne ${id}`, ticket, rig: 'atelier', projet, formule: 'build-from-requirements', ouverte: true, issue: null, debut: maintenant - 20 * MIN, ids: [id], attentes: [], mouvement: null, lien: null, enCours: null, phases: [] }) as unknown as ChaineVue;
    sujets({ 'city.chaines': { now: maintenant, tickets: null, chaines: [c('ch-a', 'groupe/depot#1', 'projet-a'), c('ch-b', 'groupe/autre#2', 'projet-b')], file: { noeuds: [], liens: [] }, questions: [], lacunes: [] } });
    filtre('projet-a');
    const html = rendre(m.SectionChaines);
    assert.match(html, /groupe\/depot#1/);
    assert.doesNotMatch(html, /groupe\/autre#2/);
    assert.deepEqual(g.__comptes?.['city.chaines'], ['projet-a', 'projet-b']);
  });
});
