// Page de l'onglet Questions, sous node, sans navigateur : composants réunis par Vite en un module ES (node ne lit pas le JSX), le cœur remplacé par
// fixtures/coeur-factice.tsx (avec le vrai rendu markdown), React en HTML statique. Données factices. Sauté si vite manque.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ReactElement } from 'react';
import type { HistoriqueVue, QuestionVue, VueListe } from '../donnees.ts';
import { envoyer, type Resultat } from '../web/envoi.ts';
import type { Stockage } from '../web/brouillons.ts';

const build = await import('vite').then((m) => m.build).catch(() => null);
const saute = { skip: !build };

type Rendu = {
  createElement: (type: unknown, props?: unknown) => ReactElement;
  renderToStaticMarkup: (e: ReactElement) => string;
  PageQuestions: unknown;
  onglets: Record<string, unknown>;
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
  dossier = mkdtempSync(join(tmpdir(), 'questions-web-'));
  for (const o of res.output) if (o.type === 'chunk') writeFileSync(join(dossier, o.fileName), o.code);
  // Le build navigateur de react-dom/server ouvre un MessageChannel à l'import : un port ouvert garderait le processus en vie.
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

const carte = (n: number, o: Partial<QuestionVue> = {}): QuestionVue => ({
  n, source: 'maire', sujet: 'Mise à jour du jeu', titre: `Titre ${n}`, ligne: 'Mise à jour du jeu · Message · depuis 10h28', texte: '**Le contexte.** Un.', presse: false,
  choix: [['a', 'Oui : on garde.'], ['b', 'Non : on efface.']], avis: 'a', conseilLigne: 'Conseil du maire : a — Une semaine.', posee: 1000 + n, ...o,
});
const vue = (questions: QuestionVue[], o: Partial<VueListe> = {}): VueListe => ({ instance: 'essai', questions, nonAffichees: { nombre: 0, ns: [] }, illisible: null, historique: [], ...o });
const page = (v: VueListe, extra: Record<string, unknown> = {}) => m.renderToStaticMarkup(m.createElement(m.PageQuestions, { v, stock: undefined, ...extra }));
const ecoute = { connue: true, maireEcoute: true, aLire: 0 };

describe('onglet Questions', saute, () => {
  it('exporte le composant de l’onglet `questions`', () => {
    assert.deepEqual(Object.keys(m.onglets), ['questions']);
  });

  it('une carte par question, dans l’ordre reçu ; numéro, sujet, titre, ligne pâle', () => {
    const h = page(vue([carte(502, { sujet: 'A' }), carte(500, { sujet: 'B' })]));
    assert.ok(h.indexOf('data-n="502"') < h.indexOf('data-n="500"'));
    assert.match(h, /<span class="q-n">502<\/span>/);
    assert.match(h, /<span class="q-sujet">A<\/span>/);
    assert.match(h, /<h3>Titre 502<\/h3>/);
    assert.match(h, /<p class="q-ligne">Mise à jour du jeu · Message · depuis 10h28<\/p>/);
  });

  it('tête : « QUESTIONS EN ATTENTE · 3 · dont 1 qui presse », ou « ✔ aucune question »', () => {
    assert.match(page(vue([carte(1), carte(2, { presse: true }), carte(3)])), /QUESTIONS EN ATTENTE · 3 · dont 1 qui presse/);
    assert.match(page(vue([carte(1), carte(2, { presse: true }), carte(3, { presse: true })])), /dont 2 qui pressent/);
    assert.match(page(vue([carte(1)])), /QUESTIONS EN ATTENTE · 1</);
    assert.match(page(vue([])), /✔ aucune question/);
  });

  it('« le maire écoute », « le maire n’écoute pas en ce moment », « écoute du maire inconnue »', () => {
    assert.match(page(vue([carte(1)]), { ecoute }), /<span class="q-etat q-ecoute">le maire écoute<\/span>/);
    assert.match(page(vue([carte(1)]), { ecoute: { ...ecoute, maireEcoute: false } }), /<span class="q-etat q-sourd">le maire n&#x27;écoute pas en ce moment<\/span>/);
    assert.match(page(vue([carte(1)])), /<span class="q-etat q-inconnue">écoute du maire inconnue<\/span>/);
    assert.match(page(vue([carte(1)]), { ecoute: { ...ecoute, aLire: 2 } }), /2 réponses pas encore lues par le maire/);
  });

  it('étiquette d’origine : couleur fixe par valeur connue, neutre sinon, texte échappé', () => {
    const h = page(vue([carte(1, { source: 'maire' }), carte(2, { source: 'poste' }), carte(3, { source: 'ticket' }), carte(4, { source: 'chaine' }), carte(5, { source: '<b>x</b>' }), carte(6, { source: '__proto__' })]));
    for (const [s, c] of [['maire', 'qs-maire'], ['poste', 'qs-poste'], ['ticket', 'qs-ticket'], ['chaine', 'qs-chaine']]) assert.match(h, new RegExp(`<span class="q-source ${c}">${s}</span>`));
    assert.match(h, /<span class="q-source qs-autre">&lt;b&gt;x&lt;\/b&gt;<\/span>/);
    assert.match(h, /<span class="q-source qs-autre">__proto__<\/span>/);
    assert.ok(!h.includes('<b>x</b>'));
  });

  it('« Presse : … » et carte qui presse', () => {
    const h = page(vue([carte(1, { presse: true, bloque: 'le déploiement attend' }), carte(2)]));
    assert.match(h, /<p class="q-bloque">Presse : le déploiement attend<\/p>/);
    assert.equal(h.match(/q-carte-presse/g)?.length, 1);
  });

  it('propositions en cases, aucune cochée d’office ; l’avis est mis en avant sur sa proposition et dans la ligne « Conseil du maire »', () => {
    const h = page(vue([carte(1)]));
    assert.equal(h.match(/<input type="checkbox"/g)?.length, 2);
    assert.ok(!h.includes('checked'));
    assert.match(h, /<li class="q-avis"><label>.*?<span class="q-lettre">a<\/span> — <span>Oui : on garde\.<\/span><b class="q-conseil-marque"> ◂ conseil du maire<\/b>/);
    assert.equal(h.match(/◂ conseil du maire/g)?.length, 1);
    assert.match(h, /<p class="q-conseil">Conseil du maire : a — Une semaine\.<\/p>/);
    assert.match(page(vue([carte(1, { avis: undefined, conseilLigne: 'Note du maire : un mot.' })])), /<p class="q-conseil">Note du maire : un mot\.<\/p>/);
    assert.ok(!page(vue([carte(1, { avis: undefined, conseilLigne: undefined })])).includes('q-conseil'));
  });

  it('une question sans choix : réponse libre seulement', () => {
    const h = page(vue([carte(1, { choix: [], avis: undefined, conseilLigne: undefined })]));
    assert.ok(!h.includes('checkbox'));
    assert.match(h, /placeholder="Votre réponse"/);
    assert.match(h, /<button type="button" class="q-valider">Valider<\/button>/);
  });

  it('le texte est rendu en markdown sans HTML ; titre, sujet, ligne et propositions sont échappés', () => {
    const h = page(vue([carte(1, { texte: '**gras** et <script>alert(1)</script>\n\n- un\n- deux', titre: '<img src=x onerror=alert(1)>', sujet: '<i>s</i>', ligne: '<u>l</u>', choix: [['a', '<b>oui</b>']] })]));
    assert.match(h, /<strong>gras<\/strong>/);
    assert.match(h, /<li><span>un<\/span><\/li>/);
    assert.ok(!/<script|<img|<i>|<u>|<b>oui/.test(h), h);
    assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;/);
  });

  it('filtre par origine : puces seulement s’il y a deux origines ou plus ; le choix ne garde que cette origine ; un choix périmé revient à « toutes »', () => {
    const qs = [carte(1), carte(2, { source: 'poste' }), carte(3, { source: 'poste' })];
    const tout = page(vue(qs));
    assert.match(tout, /<button type="button" aria-pressed="true" class="sel">toutes<\/button><button type="button" aria-pressed="false" class="">maire<\/button><button type="button" aria-pressed="false" class="">poste<\/button>/);
    const poste = page(vue(qs), { filtreInitial: 'poste' });
    assert.match(poste, /aria-pressed="true" class="sel">poste</);
    assert.ok(!poste.includes('data-n="1"') && poste.includes('data-n="2"') && poste.includes('data-n="3"'));
    assert.ok(page(vue(qs), { filtreInitial: 'ticket' }).includes('data-n="1"'));
    assert.ok(!page(vue([carte(1), carte(2)])).includes('q-filtre'));
    assert.match(poste, /QUESTIONS EN ATTENTE · 3/); // la tête compte toutes les questions en attente, pas le filtre
  });

  it('historique replié dans <details> : réponse, heure, d’où', () => {
    const histo: HistoriqueVue[] = [{ n: 501, reponse: '501 = a — oui si tout est vert', quand: '10h37', dOu: 'cockpit' }, { n: 499, reponse: '499 : réponse libre', quand: '05/11 10h28', dOu: 'F8' }, { n: 498, reponse: '498 = b', quand: '', dOu: 'rangée par le maire' }];
    const h = page(vue([carte(1)], { historique: histo }));
    assert.match(h, /<details class="q-historique"><summary>Historique · 3 dernières réponses<\/summary>/);
    assert.ok(!h.includes('<details open'));
    assert.match(h, /<li><span>501 = a — oui si tout est vert<\/span><span class="q-histo-quand">10h37 · cockpit<\/span><\/li>/);
    assert.match(h, /<span class="q-histo-quand">05\/11 10h28 · F8<\/span>/);
    assert.match(h, /<span class="q-histo-quand">rangée par le maire<\/span>/);
    assert.ok(!page(vue([carte(1)])).includes('q-historique'));
  });

  it('fichier illisible : la dernière liste reste sous un bandeau ; questions pas affichées : nommées, « à lire dans F8 »', () => {
    const h = page(vue([carte(1)], { illisible: { raison: 'JSON invalide', depuis: '10h37' }, nonAffichees: { nombre: 2, ns: [504, 507] } }));
    assert.match(h, /<p class="q-bandeau q-bandeau-alerte" role="alert">fichier illisible depuis 10h37 : JSON invalide — la liste ci-dessous peut être périmée<\/p>/);
    assert.match(h, /2 questions pas affichées \(mal formées ou trop nombreuses\) : 504, 507 — à lire dans F8/);
    assert.ok(h.includes('data-n="1"'));
    assert.match(page(vue([], { nonAffichees: { nombre: 1, ns: [9] } })), /1 question pas affichée \(mal formée ou trop nombreuse\) : 9 — à lire dans F8/);
  });

  it('brouillon : case et texte restaurés pour la même question (même `posee`), rien pour une autre', () => {
    const stock = (b: object): Stockage => ({ length: 0, key: () => null, getItem: (k) => (k === 'gc-cockpit/questions/essai/1' ? JSON.stringify(b) : null), setItem() {}, removeItem() {} });
    const q = carte(1);
    const h = page(vue([q]), { stock: stock({ posee: q.posee, lettre: 'b', commentaire: 'à voir' }) });
    assert.equal(h.match(/checked/g)?.length, 1);
    assert.match(h, /<input type="checkbox" checked=""\/><span class="q-lettre">b</);
    assert.match(h, /<textarea[^>]*>à voir<\/textarea>/);
    const autre = page(vue([q]), { stock: stock({ posee: q.posee + 1, lettre: 'b', commentaire: 'à voir' }) });
    assert.ok(!autre.includes('checked') && !autre.includes('à voir'));
  });
});

describe('onglet Questions : plusieurs maires (BR-21, AC-17)', saute, () => {
  const PROJETS = [{ id: 'projet-a', nom: 'Projet A' }, { id: 'projet-b', nom: 'Projet B' }];
  const A1 = 'projet-a/maire-1';
  const B3 = 'projet-b/maire-3';
  const avec = (v: VueListe, extra: Record<string, unknown> = {}) => page(v, { projets: PROJETS, ...extra });

  it('à un seul maire (aucune question ne porte `maire`) : ni étiquette ni puce de plus, rendu identique', () => {
    const v = vue([carte(1), carte(2, { source: 'poste' })]);
    const h = avec(v);
    assert.ok(!h.includes('q-maire') && !h.includes('Filtrer par maire'));
    assert.equal(h, page(v)); // les projets reçus ne changent rien sans identité publiée
  });

  it('étiquette « <maire> · <nom du projet> » à côté de l’origine, sur chaque carte qui porte une identité', () => {
    const h = avec(vue([carte(1, { maire: A1 }), carte(2, { maire: B3 })]));
    assert.match(h, /<span class="q-source qs-maire">maire<\/span><span class="q-maire">maire-1 · Projet A<\/span>/);
    assert.match(h, /<span class="q-maire">maire-3 · Projet B<\/span>/);
    assert.equal(h.match(/class="q-maire"/g)?.length, 2);
  });

  it('un projet que la page ne connaît pas se rend par son id ; une identité malformée n’est jamais recopiée ; texte échappé', () => {
    const h = avec(vue([carte(1, { maire: 'projet-z/maire-9' }), carte(2, { maire: '<b>x</b>' })]));
    assert.match(h, /<span class="q-maire">maire-9 · projet-z<\/span>/);
    assert.match(h, /<span class="q-maire">maire inconnu<\/span>/);
    assert.ok(!h.includes('<b>x</b>') && !h.includes('&lt;b&gt;x'));
    assert.match(avec(vue([carte(1, { maire: A1 })]), { projets: [{ id: 'projet-a', nom: '<i>A</i>' }] }), /maire-1 · &lt;i&gt;A&lt;\/i&gt;/);
  });

  it('puces par maire : seulement s’il y a au moins deux maires parmi les questions en attente ; le choix ne garde que ce maire ; un choix périmé revient à « tous »', () => {
    const qs = [carte(1, { maire: A1 }), carte(2, { maire: B3 }), carte(3, { maire: B3 })];
    const tout = avec(vue(qs));
    assert.match(tout, /role="group" aria-label="Filtrer par maire"><button type="button" aria-pressed="true" class="sel">tous<\/button><button type="button" aria-pressed="false" class="">maire-1 · Projet A<\/button><button type="button" aria-pressed="false" class="">maire-3 · Projet B<\/button>/);
    const b = avec(vue(qs), { filtreMaireInitial: B3 });
    assert.match(b, /aria-pressed="true" class="sel">maire-3 · Projet B</);
    assert.ok(!b.includes('data-n="1"') && b.includes('data-n="2"') && b.includes('data-n="3"'));
    assert.match(b, /QUESTIONS EN ATTENTE · 3/); // la tête compte tout, pas le filtre
    assert.ok(avec(vue(qs), { filtreMaireInitial: 'projet-z/maire-9' }).includes('data-n="1"'));
    // un seul maire parmi les questions en attente (même si la config en a plusieurs) : pas de puce
    assert.ok(!avec(vue([carte(1, { maire: A1 }), carte(2, { maire: A1 })])).includes('Filtrer par maire'));
  });

  it('les deux filtres se combinent : origine ET maire', () => {
    const qs = [carte(1, { maire: A1 }), carte(2, { maire: B3 }), carte(3, { maire: B3, source: 'poste' }), carte(4, { maire: A1, source: 'poste' })];
    const h = avec(vue(qs), { filtreInitial: 'poste', filtreMaireInitial: B3 });
    assert.deepEqual([1, 2, 3, 4].filter((n) => h.includes(`data-n="${n}"`)), [3]);
    assert.match(h, /aria-label="Filtrer par origine"/);
    assert.match(h, /aria-label="Filtrer par maire"/);
  });

  it('l’onglet lit les projets du cœur (`useProjets`) pour nommer le projet', () => {
    const g = globalThis as { __sujets?: Record<string, unknown>; __projets?: unknown };
    g.__sujets = { 'questions.liste': vue([carte(1, { maire: A1 }), carte(2, { maire: B3 })]) };
    g.__projets = PROJETS;
    try {
      const Onglet = m.onglets['questions'] as () => ReactElement;
      const h = m.renderToStaticMarkup(m.createElement(Onglet));
      assert.match(h, /maire-1 · Projet A/);
    } finally {
      delete g.__sujets;
      delete g.__projets;
    }
  });
});

describe('envoi', () => {
  const r = (statut: Resultat['statut'], message: string, efface: boolean): Resultat => ({ statut, message, n: 5, efface });
  it('arguments : lettre et commentaire seulement quand ils existent', async () => {
    const vus: unknown[] = [];
    const valider = (a: unknown) => (vus.push(a), Promise.resolve(r('envoyee', 'x', true)));
    await envoyer(valider as never, 5, 'a', 'ok');
    await envoyer(valider as never, 5, '', 'libre');
    await envoyer(valider as never, 5, 'b', '');
    assert.deepEqual(vus, [{ n: 5, lettre: 'a', commentaire: 'ok' }, { n: 5, commentaire: 'libre' }, { n: 5, lettre: 'b' }]);
  });
  it('envoyée ou gardée : bon, la carte sort ; refusée, échec, rien : mauvais, la carte reste ; plus en attente : la carte sort', async () => {
    assert.deepEqual(await envoyer(() => Promise.resolve(r('envoyee', 'M1', true)), 5, 'a', ''), { message: { n: 5, texte: 'M1', bon: true }, efface: true });
    assert.deepEqual(await envoyer(() => Promise.resolve(r('gardee', 'M2', true)), 5, 'a', ''), { message: { n: 5, texte: 'M2', bon: true }, efface: true });
    assert.deepEqual(await envoyer(() => Promise.resolve(r('plus_en_attente', 'M3', true)), 5, 'a', ''), { message: { n: 5, texte: 'M3', bon: false }, efface: true });
    for (const s of ['refusee', 'echec', 'rien'] as const) assert.deepEqual(await envoyer(() => Promise.resolve(r(s, 'M4', false)), 5, 'a', ''), { message: { n: 5, texte: 'M4', bon: false }, efface: false });
  });
  it('un rejet du cœur (délai, module en panne, schéma) devient « Échec de l’envoi : … », la carte reste, rien ne rejette', async () => {
    assert.deepEqual(await envoyer(() => Promise.reject(new Error('délai dépassé')), 5, 'a', ''), { message: { n: 5, texte: "Échec de l'envoi : délai dépassé", bon: false }, efface: false });
    assert.deepEqual((await envoyer(() => Promise.reject('chaîne'), 5, 'a', '')).message.texte, "Échec de l'envoi : chaîne");
  });
});
