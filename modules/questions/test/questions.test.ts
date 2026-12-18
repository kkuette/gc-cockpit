// Module questions, côté serveur : garde du fichier, étiquette d'origine, ordre de F8, heures de Paris, historique, indicateur, vue qui garde sa dernière
// lecture valide, apparition d'une question (fichier remplacé par renommage, comme le fait l'outil du maire), « Valider » contre un faux
// `questions-du-maire` (arguments exacts, codes 0/2/3/1, délai, EPIPE, sortie trop longue), refus sans lancer, schéma, source `ecoute`.
// Données factices, fichiers temporaires ; jamais un vrai fichier de city.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, afterEach, beforeEach, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { Contexte } from '../../../serveur/src/contrat.ts';
import {
  BUDGET_VUE, conseilLigne, depuis, garder, heure, indicateur, lireEtat, lireRangee, phrase, trier, vueHistorique, vueListe, MAX_HISTORIQUE, MSG_ECOUTE_ABSENTE, MSG_RIEN,
  type Question, type Repondue,
} from '../donnees.ts';
import module, { creerValider, DELAI_VALIDER_MS, lancer, MAX_FICHIER, schemaValider, type Resultat } from '../serveur.ts';

// ajv est une dépendance du dépôt : la copie installée du module n'a que ses propres fichiers, le test du schéma y est sauté (le dépôt, lui, le joue : `npm test`).
const Ajv = await import('ajv').then((m) => m.Ajv).catch(() => null);

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const ici = dirname(fileURLToPath(import.meta.url));
const FAUX = join(ici, 'fixtures', 'faux-questions-du-maire.mjs');
const tmp = mkdtempSync(join(tmpdir(), 'questions-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
process.env['PATH'] = `${dirname(process.execPath)}:${process.env['PATH'] ?? ''}`; // le faux se lance par `env node`, sans dépendre de nvm

const NOW = Date.UTC(2026, 10, 7, 9, 37) / 1000; // samedi 7 novembre 2026, 10h37 à Paris (heure d'hiver)
const brut = (n: number, o: Json = {}): Json => ({ n, sujet: 'Mise à jour du jeu', titre: `Titre ${n}`, texte: '**Le contexte.**', choix: [['a', 'Oui'], ['b', 'Non']], avis: 'a', conseil: 'Pourquoi.', ref: 'Message du 07/11', presse: false, posee: NOW - 600, ...o });
const fichier = (questions: Json[], repondues: Json[] = []) => JSON.stringify({ mise_a_jour: NOW, prochain: 900, questions, repondues });
const lu = (questions: Json[], repondues: Json[] = []) => {
  const r = garder(fichier(questions, repondues));
  assert.ok(r.ok);
  return r;
};
const qv = (n: number, o: Partial<Question> = {}): Question => ({ n, sujet: 's', titre: `t${n}`, texte: '', choix: [], ref: '', presse: false, posee: NOW - 600, source: 'maire', ...o });

describe('garde du fichier', () => {
  it('l’exemple complet du ticket est accepté tel quel', () => {
    const r = lu(
      [{ n: 502, sujet: 'Mise à jour du jeu', titre: 'On garde ?', texte: '**Le contexte.**\n\nLa suite.', choix: [['a', 'Oui : on garde une semaine.'], ['b', 'Non : on efface maintenant.']], avis: 'a', conseil: 'Une semaine permet de revenir en arrière.', ref: 'Message de la poste du 07/11 à 09:31 UTC', presse: false, posee: 1794043800, source: 'maire' }],
      [{ n: 501, sujet: 'MR', titre: 'Fusion ?', texte: '…', choix: [['a', 'Oui']], avis: 'a', conseil: '…', ref: '…', posee: 1794043723, lettre: 'a', commentaire: 'oui si tout est vert', reponse: '501 = a — oui si tout est vert', par: 'vue', quand: 1794044310, lue: 1794044314 }],
    );
    assert.equal(r.questions.length, 1);
    assert.deepEqual(r.questions[0], { n: 502, sujet: 'Mise à jour du jeu', titre: 'On garde ?', texte: '**Le contexte.**\n\nLa suite.', choix: [['a', 'Oui : on garde une semaine.'], ['b', 'Non : on efface maintenant.']], avis: 'a', conseil: 'Une semaine permet de revenir en arrière.', ref: 'Message de la poste du 07/11 à 09:31 UTC', presse: false, posee: 1794043800, source: 'maire' });
    assert.equal(r.repondues[0]?.reponse, '501 = a — oui si tout est vert');
    assert.equal(r.nEcartees, 0);
  });

  it('étiquette : « maire » quand `source` manque ; une valeur inconnue est gardée telle quelle, bornée à 40', () => {
    const r = lu([brut(1), brut(2, { source: 'poste' }), brut(3, { source: 'autre chose' }), brut(4, { source: 'x'.repeat(100) }), brut(5, { source: 7 }), brut(6, { source: '  ' })]);
    assert.deepEqual(r.questions.map((q) => q.source), ['maire', 'poste', 'autre chose', 'x'.repeat(40), 'maire', 'maire']);
  });

  it('un champ trop long est tronqué, la question reste (elle attend dans F8)', () => {
    const r = lu([brut(1, { texte: 'a'.repeat(20_001), conseil: 'c'.repeat(4001), titre: 'T'.repeat(501) })]);
    assert.equal(r.questions.length, 1);
    assert.equal(r.questions[0]?.texte.length, 20_000);
    assert.equal(r.questions[0]?.conseil?.length, 4000);
    assert.equal(r.questions[0]?.titre.length, 500);
    assert.equal(r.nEcartees, 0);
    assert.ok(r.ecarts.some((e) => e.includes('« texte » tronqué')));
  });

  it('un champ facultatif mal typé est ignoré, la question reste', () => {
    const r = lu([brut(1, { texte: 5, conseil: [], presse: 'oui', posee: 'hier', choix: 'a', avis: 'z', bloque: 3 })]);
    assert.equal(r.questions.length, 1);
    const q = r.questions[0]!;
    assert.deepEqual([q.texte, q.conseil, q.presse, q.posee, q.choix, q.avis, q.bloque], ['', undefined, false, 0, [], undefined, undefined]);
  });

  it('propositions : une lettre en majuscule, un doublon, une forme fausse sont ignorés un par un', () => {
    const r = lu([brut(1, { choix: [['a', 'A'], ['B', 'B'], ['a', 'doublon'], 'c', ['d', 5], ['e', 'E']], avis: 'e' })]);
    assert.deepEqual(r.questions[0]?.choix, [['a', 'A'], ['e', 'E']]);
    assert.equal(r.questions[0]?.avis, 'e');
  });

  it('seuls `n` et `titre` écartent : numéros valides gardés pour les nommer, doublon et au-delà de 500 comptés', () => {
    const r = lu([brut(1), { ...brut(2), titre: '' }, { ...brut(3), titre: undefined }, { ...brut(0) }, { ...brut(5), n: '5' }, brut(1, { titre: 'doublon' })]);
    assert.deepEqual(r.questions.map((q) => q.n), [1]);
    assert.equal(r.nEcartees, 5);
    assert.deepEqual(r.ecartees, [2, 3]);
    const trop = lu(Array.from({ length: 503 }, (_, i) => brut(i + 1)));
    assert.equal(trop.questions.length, 500);
    assert.equal(trop.nEcartees, 3);
    assert.deepEqual(trop.ecartees, [501, 502, 503]);
  });

  it('le journal des écarts ne contient jamais une valeur du fichier', () => {
    const secret = 'VALEUR-SECRETE-9f3a';
    const r = lu([brut(1, { texte: secret.repeat(2000), conseil: secret, presse: secret, choix: [[secret, secret]], avis: secret, source: secret.repeat(10) }), { ...brut(2), titre: secret, n: secret }, { ...brut(3), titre: ' ', sujet: secret }]);
    assert.ok(r.ecarts.length >= 3);
    assert.ok(!r.ecarts.join('\n').includes(secret));
  });

  it('fichier invalide : une raison, jamais d’exception', () => {
    assert.deepEqual(garder('{pas du json'), { ok: false, raison: 'JSON invalide' });
    assert.equal(garder('[]').ok, false);
    assert.equal(garder('{"questions": 3}').ok, false);
    assert.equal(garder('null').ok, false);
    const vide = garder('{"questions": []}');
    assert.ok(vide.ok && vide.repondues.length === 0);
  });
});

describe('ordre de F8', () => {
  it('celles qui pressent d’abord, puis les autres groupées par sujet dans l’ordre de leur première pose', () => {
    const qs = [
      qv(1, { sujet: 'B', posee: 100 }), qv(2, { sujet: 'A', posee: 200 }), qv(3, { sujet: 'B', posee: 300 }),
      qv(4, { sujet: 'A', posee: 50, presse: true }), qv(5, { sujet: 'C', posee: 10 }), qv(6, { sujet: 'B', posee: 100 }), qv(7, { sujet: 'Z', presse: true, posee: 40 }),
    ];
    assert.deepEqual(trier(qs).map((q) => q.n), [7, 4, 5, 1, 6, 3, 2]);
  });
  it('pose égale ou inconnue : n croissant', () => {
    assert.deepEqual(trier([qv(9, { posee: 0 }), qv(3, { posee: 0 }), qv(5, { posee: 0 })]).map((q) => q.n), [3, 5, 9]);
  });
});

describe('heures de Paris', () => {
  it('« 10h37 » en heure d’hiver (UTC+1) et d’été (UTC+2)', () => {
    assert.equal(heure(Date.UTC(2026, 10, 7, 9, 37) / 1000), '10h37');
    assert.equal(heure(Date.UTC(2026, 6, 7, 8, 37) / 1000), '10h37');
    assert.equal(heure(Date.UTC(2026, 10, 7, 23, 5) / 1000), '00h05');
  });
  it('jours de changement d’heure : même jour civil, UTC+1 puis UTC+2 (mars) ; UTC+2 puis UTC+1 (octobre)', () => {
    assert.equal(heure(Date.UTC(2026, 2, 29, 0, 30) / 1000), '01h30');
    assert.equal(heure(Date.UTC(2026, 2, 29, 1, 30) / 1000), '03h30');
    assert.equal(heure(Date.UTC(2026, 9, 25, 0, 30) / 1000), '02h30'); // CEST
    assert.equal(heure(Date.UTC(2026, 9, 25, 1, 30) / 1000), '02h30'); // CET, une heure plus tard
    assert.equal(heure(Date.UTC(2026, 9, 25, 2, 30) / 1000), '03h30');
  });
  it('« depuis 10h28 » le jour même, « depuis le 05/11 » sinon', () => {
    assert.equal(depuis(Date.UTC(2026, 10, 7, 9, 28) / 1000, NOW), 'depuis 10h28');
    assert.equal(depuis(Date.UTC(2026, 10, 5, 9, 28) / 1000, NOW), 'depuis le 05/11');
    assert.equal(depuis(0, NOW), '');
  });
  it('la bascule se fait à minuit de Paris, pas à minuit UTC', () => {
    const posee = Date.UTC(2026, 10, 7, 22, 30) / 1000; // 23h30 à Paris
    assert.equal(depuis(posee, Date.UTC(2026, 10, 7, 22, 50) / 1000), 'depuis 23h30'); // 23h50 à Paris : encore le 7
    assert.equal(depuis(posee, Date.UTC(2026, 10, 7, 23, 10) / 1000), 'depuis le 07/11'); // 00h10 à Paris le 8, minuit UTC pas encore passé
  });
});

describe('historique', () => {
  const r = (n: number, o: Partial<Repondue> = {}): Repondue => ({ n, titre: '', reponse: `${n} = a`, lettre: 'a', commentaire: '', par: 'vue', quand: NOW - n, ...o });
  it('50 au plus, les plus récentes d’abord', () => {
    const h = vueHistorique(Array.from({ length: 80 }, (_, i) => r(i + 1)), NOW);
    assert.equal(h.length, MAX_HISTORIQUE);
    assert.deepEqual(h.slice(0, 3).map((x) => x.n), [1, 2, 3]);
  });
  it('« d’où » : cockpit, F8, rangée par le maire ; l’heure, avec la date si ce n’est pas le jour même', () => {
    const h = vueHistorique([r(1, { ecran: 'cockpit' }), r(2), r(3, { par: 'maire' }), r(4, { par: 'vue', ecran: 'autre' }), r(5, { quand: Date.UTC(2026, 10, 5, 9, 28) / 1000 })], NOW);
    const par = Object.fromEntries(h.map((x) => [x.n, x]));
    assert.equal(par[1]?.dOu, 'cockpit');
    assert.equal(par[2]?.dOu, 'F8');
    assert.equal(par[3]?.dOu, 'rangée par le maire');
    assert.equal(par[4]?.dOu, 'rangée par le maire');
    assert.equal(par[5]?.quand, '05/11 10h28');
    assert.equal(par[1]?.quand, '10h36'); // NOW - 1 s
  });
  it('la réponse manquante est reconstruite avec les mots de F8', () => {
    assert.equal(phrase(57, 'a', ''), '57 = a');
    assert.equal(phrase(57, 'a', ' ok '), '57 = a — ok');
    assert.equal(phrase(57, '', 'texte'), '57 : réponse libre');
    const g = lu([], [{ n: 3, lettre: 'b', commentaire: 'x', quand: 5, par: 'vue' }]);
    assert.equal(g.repondues[0]?.reponse, '3 = b — x');
  });
});

describe('Conseil du maire', () => {
  it('« Conseil du maire : a — … » avec un avis, « Note du maire : … » sans', () => {
    assert.equal(conseilLigne({ avis: 'a', conseil: 'Pourquoi.' }), 'Conseil du maire : a — Pourquoi.');
    assert.equal(conseilLigne({ avis: 'a' }), 'Conseil du maire : a');
    assert.equal(conseilLigne({ conseil: 'Un mot.' }), 'Note du maire : Un mot.');
    assert.equal(conseilLigne({}), undefined);
  });
});

describe('vue et indicateur', () => {
  const vue = (qs: Question[], over: Partial<Parameters<typeof vueListe>[0] & object> = {}) => vueListe({ questions: qs, repondues: [], ecartees: [], nEcartees: 0, ecarts: [], ...over }, null, NOW, 'essai');

  it('la ligne pâle : sujet · ref · depuis… · presse', () => {
    const v = vue([qv(1, { sujet: 'Jeu', ref: 'Message', posee: Date.UTC(2026, 10, 7, 9, 28) / 1000, presse: true })]);
    assert.equal(v.questions[0]?.ligne, 'Jeu · Message · depuis 10h28 · presse');
    assert.equal(vue([qv(1, { sujet: 'Jeu', ref: '', posee: Date.UTC(2026, 10, 5, 9, 28) / 1000 })]).questions[0]?.ligne, 'Jeu · depuis le 05/11');
  });

  it('compteur : 0, 1, 3 dont 1 qui presse, avec les réponses pas encore lues', () => {
    const i0 = indicateur(vue([]), 0);
    assert.equal(i0.compte, 0);
    const i1 = indicateur(vue([qv(1)]), 0);
    assert.deepEqual([i1.compte, i1.texte, i1.ton], [1, '1 question', undefined]);
    const i3 = indicateur(vue([qv(1), qv(2, { presse: true }), qv(3)]), 2);
    assert.deepEqual([i3.compte, i3.texte, i3.ton], [3, '3 questions · 1 presse', 'attention']);
    assert.equal(i3.titre, '3 questions en attente, dont 1 qui presse ; 2 réponses pas encore lues par le maire');
  });

  it('le compteur suit le nombre de questions en attente', () => {
    for (const n of [0, 1, 2, 7, 12]) assert.equal(indicateur(vue(Array.from({ length: n }, (_, i) => qv(i + 1))), 0).compte, n);
  });

  it('les questions écartées comptent : le bouton ne disparaît pas quand il ne reste qu’elles, la page dit lesquelles lire dans F8', () => {
    const v = vue([], { ecartees: [504, 507], nEcartees: 3 });
    assert.deepEqual(v.nonAffichees, { nombre: 3, ns: [504, 507] });
    const i = indicateur(v, 0);
    assert.deepEqual([i.compte, i.texte, i.ton], [3, '3 questions', 'attention']);
    assert.match(i.titre, /3 questions pas affichées : à lire dans F8/);
  });

  it('fichier illisible : la dernière liste reste, l’indicateur passe au rouge ; sans liste, « questions illisibles »', () => {
    const l = { questions: [qv(1)], repondues: [], ecartees: [], nEcartees: 0, ecarts: [] };
    const v = vueListe(l, { raison: 'JSON invalide', depuis: NOW - 60 }, NOW, 'essai');
    assert.equal(v.questions.length, 1);
    assert.deepEqual(v.illisible, { raison: 'JSON invalide', depuis: '10h36' });
    // panne qui passe minuit : la date, pas seulement l'heure
    assert.equal(vueListe(l, { raison: 'x', depuis: NOW - 2 * 86400 }, NOW, 'essai').illisible?.depuis, 'le 05/11');
    const i = indicateur(v, 0);
    assert.deepEqual([i.compte, i.texte, i.ton], [1, '1 question · illisible', 'alerte']);
    const sans = indicateur(vueListe(null, { raison: 'fichier absent', depuis: NOW }, NOW, 'essai'), 0);
    assert.deepEqual([sans.compte, sans.texte, sans.ton], [1, 'questions illisibles', 'alerte']);
  });

  it('le texte du bouton tient dans les 40 caractères de la coque', () => {
    const i = indicateur(vue(Array.from({ length: 480 }, (_, k) => qv(k + 1, { presse: k < 100 })), {}), 0);
    assert.ok(i.texte.length <= 40, i.texte);
    const j = indicateur(vueListe({ questions: Array.from({ length: 480 }, (_, k) => qv(k + 1, { presse: true })), repondues: [], ecartees: [], nEcartees: 0, ecarts: [] }, { raison: 'x', depuis: NOW }, NOW, 'e'), 0);
    assert.ok(j.texte.length <= 40, j.texte);
  });

  it('la vue publiée reste bornée en taille, quelle que soit celle du fichier', () => {
    const gros = Array.from({ length: 500 }, (_, i) => brut(i + 1, { texte: 'é'.repeat(20_000), conseil: 'c'.repeat(4000), choix: Array.from({ length: 26 }, (_, k) => [String.fromCharCode(97 + k), 'x'.repeat(1000)]) }));
    const v = vueListe(lu(gros), null, NOW, 'essai');
    const octets = Buffer.byteLength(JSON.stringify(v));
    assert.ok(octets < BUDGET_VUE + 100_000, `${octets} octets`);
    assert.ok(v.questions.length >= 1 && v.nonAffichees.nombre > 0);
    assert.equal(v.questions.length + v.nonAffichees.nombre, 500);
    assert.equal(indicateur(v, 0).compte, 500);
  });
});

describe('sorties de la commande', () => {
  it('`etat --json` : une ligne conforme, sinon null', () => {
    assert.deepEqual(lireEtat('{"en_attente": 3, "presse": 1, "maire_ecoute": true, "a_lire": 0, "mise_a_jour": 1794043903}\n'), { en_attente: 3, presse: 1, maire_ecoute: true, a_lire: 0, mise_a_jour: 1794043903 });
    for (const x of ['', 'pas du json', '[]', '{"en_attente": 3}', '{"en_attente": "3", "presse": 1, "maire_ecoute": true, "a_lire": 0}', '{"en_attente": 3, "presse": 1, "maire_ecoute": "oui", "a_lire": 0}']) assert.equal(lireEtat(x), null, x);
  });
  it('code 0 : `reponse`, `quand` et `maire_ecoute` pris de la sortie, repli sinon', () => {
    assert.deepEqual(lireRangee('{"reponse":"500 = a","quand":1794044310,"maire_ecoute":false}', 500, 'a', '', NOW), { reponse: '500 = a', quand: 1794044310, ecoute: false });
    assert.deepEqual(lireRangee('pas du json', 500, 'a', 'ok', NOW), { reponse: '500 = a — ok', quand: NOW, ecoute: undefined });
    assert.deepEqual(lireRangee('{"reponse":5,"quand":"x","maire_ecoute":"oui"}', 7, '', 'texte', NOW), { reponse: '7 : réponse libre', quand: NOW, ecoute: undefined });
  });
});

// ── le module vivant ──
interface Essai {
  ctx: Contexte;
  pub: Record<string, Json>;
  journal: string[];
  fichier: string;
  ecrire: (questions: Json[], repondues?: Json[]) => void;
  arreter: () => void;
}
let n = 0;
function essai(over: Record<string, unknown> = {}, projets?: unknown): Essai {
  const dossier = join(tmp, `i${++n}`);
  mkdirSync(dossier);
  const f = join(dossier, 'questions.json');
  const pub: Record<string, Json> = {};
  const journal: string[] = [];
  const arret = new AbortController();
  const ctx = {
    nom: 'questions', config: { fichier: f, commande: FAUX, ...over }, ...(projets ? { projets } : {}), instance: { nom: 'essai', port: 0, etat: '', theme: '' },
    publier: (sujet: string, v: unknown) => (pub[sujet] = JSON.parse(JSON.stringify(v)) as Json), journal: (m: string) => journal.push(m), signal: arret.signal,
  } as unknown as Contexte;
  // comme l'outil du maire : fichier temporaire, puis renommage
  const ecrire = (questions: Json[], repondues: Json[] = []) => {
    writeFileSync(`${f}.tmp`, fichier(questions, repondues));
    renameSync(`${f}.tmp`, f);
  };
  return { ctx, pub, journal, fichier: f, ecrire, arreter: () => arret.abort() };
}
const attendre = async (cond: () => boolean, ms = 30_000) => {
  const fin = Date.now() + ms;
  while (!cond() && Date.now() < fin) await new Promise((ok) => setTimeout(ok, 25));
  assert.ok(cond(), 'état attendu non atteint');
};
const ns = (e: Essai) => (e.pub['liste']?.['questions'] as Json[] | undefined)?.map((q) => q['n']);
const traiter = (e: Essai, args: Json): Promise<Resultat> => module.commandes.valider.traiter(args as never, e.ctx) as Promise<Resultat>;
const appels = (j: string): Json[] => (existsSync(j) ? readFileSync(j, 'utf8').trim().split('\n').map((l) => JSON.parse(l) as Json) : []);

let journal = '';
beforeEach(() => {
  journal = join(tmp, `journal${++n}.jsonl`);
  process.env['FAUX_JOURNAL'] = journal;
});
afterEach(() => {
  for (const k of ['FAUX_JOURNAL', 'FAUX_ENV', 'QUESTIONS_MAIRE', 'FAUX_CODE', 'FAUX_ECOUTE', 'FAUX_ATTENTE_MS', 'FAUX_SANS_LIRE', 'FAUX_GROS']) delete process.env[k];
});

describe('module : lecture du fichier', () => {
  it('une question ajoutée apparaît sans redémarrer (veille, ou relecture de secours de 3 s), avec la bonne étiquette ; un second renommage et un retrait côté fichier aussi', async () => {
    const e = essai();
    e.ecrire([brut(1)]);
    await module.demarrer(e.ctx);
    try {
      assert.deepEqual(ns(e), [1]);
      assert.equal(e.pub['liste']?.['questions'][0].source, 'maire');
      const t0 = Date.now();
      e.ecrire([brut(1), brut(2, { source: 'poste' })]);
      await attendre(() => ns(e)?.length === 2);
      // La relecture de secours passe toutes les 3 s : 30 s = dix passages manqués. Une borne de 5 s échouait sur un nœud chargé.
      assert.ok(Date.now() - t0 < 30_000);
      assert.equal(e.pub['liste']?.['questions'][1].source, 'poste');
      assert.equal(e.pub['indicateur']?.['compte'], 2);
      e.ecrire([brut(1), brut(2, { source: 'poste' }), brut(3, { source: 'ticket' })]); // la veille survit au renommage
      await attendre(() => ns(e)?.length === 3);
      e.ecrire([brut(2, { source: 'poste' })], [brut(1, { reponse: '1 = a', par: 'vue', quand: NOW })]); // rangée dans F8
      await attendre(() => ns(e)?.join() === '2');
      assert.equal(e.pub['liste']?.['historique'][0].dOu, 'F8');
      assert.equal(e.pub['indicateur']?.['compte'], 1);
    } finally {
      e.arreter();
    }
  });

  it('la relecture de secours rattrape un fichier créé après le démarrage (dossier et fichier absents)', async () => {
    const e = essai({ fichier: join(tmp, `absent${++n}`, 'questions.json') });
    await module.demarrer(e.ctx);
    try {
      assert.equal(e.pub['liste']?.['illisible'].raison, 'fichier absent');
      mkdirSync(dirname(e.ctx.config['fichier'] as string));
      writeFileSync(e.ctx.config['fichier'] as string, fichier([brut(8)]));
      await attendre(() => ns(e)?.join() === '8', 8000);
      assert.equal(e.pub['liste']?.['illisible'], null);
    } finally {
      e.arreter();
    }
  });

  it('un fichier rendu invalide après une lecture valide garde les cartes et pose l’état ; la lecture valide suivante l’efface', async () => {
    const e = essai();
    e.ecrire([brut(1), brut(2)]);
    await module.demarrer(e.ctx);
    try {
      writeFileSync(e.fichier, '{coupé');
      await attendre(() => e.pub['liste']?.['illisible'] !== null);
      assert.equal(e.pub['liste']?.['illisible'].raison, 'JSON invalide');
      assert.deepEqual(ns(e), [1, 2]);
      assert.equal(e.pub['indicateur']?.['ton'], 'alerte');
      e.ecrire([brut(1)]);
      await attendre(() => e.pub['liste']?.['illisible'] === null);
      assert.deepEqual(ns(e), [1]);
      assert.notEqual(e.pub['indicateur']?.['ton'], 'alerte');
    } finally {
      e.arreter();
    }
  });

  it('plus de 8 Mio : « trop gros », sans lire ; chemin relatif ou vide : raison, jamais d’exception', async () => {
    const e = essai();
    writeFileSync(e.fichier, 'x'.repeat(MAX_FICHIER + 1));
    await module.demarrer(e.ctx);
    try {
      assert.match(e.pub['liste']?.['illisible'].raison, /^trop gros/);
      assert.deepEqual(ns(e), []);
    } finally {
      e.arreter();
    }
    for (const fichier of ['', 'relatif/q.json']) {
      const r = essai({ fichier });
      await module.demarrer(r.ctx);
      r.arreter();
      assert.match(r.pub['liste']?.['illisible'].raison, /chemin absolu/);
    }
  });

  it('une question écartée est comptée dans la vue et l’indicateur, et nommée', async () => {
    const e = essai();
    e.ecrire([brut(1), brut(504, { titre: '' }), brut(507, { titre: 7 })]);
    await module.demarrer(e.ctx);
    try {
      assert.deepEqual(ns(e), [1]);
      assert.deepEqual(e.pub['liste']?.['nonAffichees'], { nombre: 2, ns: [504, 507] });
      assert.equal(e.pub['indicateur']?.['compte'], 3);
      assert.ok(e.journal.some((l) => l.includes('titre absent')));
      assert.ok(e.journal.every((l) => !l.includes('Titre')));
    } finally {
      e.arreter();
    }
  });

  it('les écarts ne sont journalisés qu’une fois tant qu’ils ne changent pas', async () => {
    const e = essai();
    e.ecrire([brut(1, { texte: 'a'.repeat(20_001) })]);
    await module.demarrer(e.ctx);
    try {
      e.ecrire([brut(1, { texte: 'a'.repeat(20_001) })]);
      await new Promise((ok) => setTimeout(ok, 300));
      assert.equal(e.journal.filter((l) => l.includes('tronqué')).length, 1);
    } finally {
      e.arreter();
    }
  });
});

describe('module : Valider', () => {
  it('arguments exacts passés à `valider`, commentaire sur l’entrée standard ; la carte sort ; message du ticket', async () => {
    const e = essai();
    e.ecrire([brut(502), brut(503)]);
    await module.demarrer(e.ctx);
    try {
      const r = await traiter(e, { n: 502, lettre: 'a', commentaire: 'oui si tout est vert' });
      assert.deepEqual(appels(journal), [{ argv: ['valider', '502', '--lettre', 'a', '--ecran', 'cockpit'], entree: 'oui si tout est vert' }]);
      assert.equal(r.statut, 'envoyee');
      assert.match(r.message, /^✔ Envoyée au maire à \d\dh\d\d : 502 = a — oui si tout est vert$/);
      assert.equal(r.efface, true);
      assert.deepEqual(ns(e), [503]); // sans attendre le tour de relecture
      assert.equal(e.pub['liste']?.['historique'][0].dOu, 'cockpit');
    } finally {
      e.arreter();
    }
  });

  it('sans lettre : pas de `--lettre`, réponse libre', async () => {
    const e = essai();
    e.ecrire([brut(502)]);
    await module.demarrer(e.ctx);
    try {
      const r = await traiter(e, { n: 502, commentaire: 'autre idée' });
      assert.deepEqual(appels(journal)[0]?.['argv'], ['valider', '502', '--ecran', 'cockpit']);
      assert.match(r.message, /502 : réponse libre$/);
    } finally {
      e.arreter();
    }
  });

  it('le maire n’écoute pas : le message de F8, mot pour mot', async () => {
    process.env['FAUX_ECOUTE'] = '0';
    const e = essai();
    e.ecrire([brut(500)]);
    await module.demarrer(e.ctx);
    try {
      const r = await traiter(e, { n: 500, lettre: 'a' });
      assert.equal(r.message, "✔ Gardée, mais le maire n'écoute pas en ce moment : écrivez-lui un mot s'il ne réagit pas.");
      assert.equal(r.message, MSG_ECOUTE_ABSENTE);
      assert.equal(r.statut, 'gardee');
      assert.deepEqual(ns(e), []);
    } finally {
      e.arreter();
    }
  });

  it('le maire écoute : « ✔ Envoyée au maire à 10h37 : 500 = a » (heure de la sortie de la commande)', async () => {
    const e = essai();
    e.ecrire([brut(500)]);
    await module.demarrer(e.ctx);
    try {
      assert.equal(lireRangee(JSON.stringify({ reponse: '500 = a', quand: NOW, maire_ecoute: true }), 500, 'a', '', 0).quand, NOW);
      const r = await traiter(e, { n: 500, lettre: 'a' });
      assert.match(r.message, /^✔ Envoyée au maire à \d\dh\d\d : 500 = a$/);
    } finally {
      e.arreter();
    }
  });

  it('code 3 : « n’est plus en attente », la carte sort, rien ne casse', async () => {
    const e = essai();
    e.ecrire([brut(500), brut(501)]);
    await module.demarrer(e.ctx);
    try {
      process.env['FAUX_CODE'] = '3';
      const r = await traiter(e, { n: 500, lettre: 'a' });
      assert.equal(r.message, "La question 500 n'est plus en attente : le maire l'a rangée entre-temps.");
      assert.equal(r.statut, 'plus_en_attente');
      assert.equal(r.efface, true);
      assert.equal(appels(journal).length, 1);
      // rangée dans F8 entre le clic et la relecture : la relecture préalable le voit, la commande n'est pas lancée
      e.ecrire([brut(501)]);
      const r2 = await traiter(e, { n: 500, lettre: 'a' });
      assert.equal(r2.statut, 'plus_en_attente');
      assert.equal(appels(journal).length, 1);
    } finally {
      e.arreter();
    }
  });

  it('code 2 : refus avec la première ligne de l’erreur ; code 1 : échec ; la question reste', async () => {
    const e = essai();
    e.ecrire([brut(500)]);
    await module.demarrer(e.ctx);
    try {
      process.env['FAUX_CODE'] = '2';
      const r2 = await traiter(e, { n: 500, lettre: 'a' });
      assert.deepEqual([r2.statut, r2.message, r2.efface], ['refusee', 'Demande refusée : erreur forcée 2', false]);
      process.env['FAUX_CODE'] = '1';
      const r1 = await traiter(e, { n: 500, lettre: 'a' });
      assert.deepEqual([r1.statut, r1.message, r1.efface], ['echec', "Échec de l'envoi (code 1) : la question reste en attente.", false]);
      assert.deepEqual(ns(e), [500]);
    } finally {
      e.arreter();
    }
  });

  it('délai : `valider` passe 10 s ; passé le délai, message « délai dépassé », processus tué, la question reste', async () => {
    assert.equal(DELAI_VALIDER_MS, 10_000);
    const pid = join(tmp, `pid${++n}`);
    const lent = join(tmp, `lent${n}.sh`); // un shell démarre en quelques ms, même sur un runner chargé (un Node, non) : le pid est écrit bien avant le délai
    writeFileSync(lent, `#!/bin/sh\necho $$ > "${pid}"\nexec sleep 30\n`, { mode: 0o755 });
    const e = essai({ commande: lent });
    e.ecrire([brut(500)]);
    await module.demarrer(e.ctx);
    try {
      const t0 = Date.now();
      const r = await (creerValider({ delaiMs: 1000 }).traiter({ n: 500, lettre: 'a' } as never, e.ctx) as Promise<Resultat>);
      assert.ok(Date.now() - t0 < 10_000);
      assert.equal(r.message, "Échec de l'envoi (délai dépassé) : la question reste en attente.");
      assert.equal(r.statut, 'echec');
      assert.deepEqual(ns(e), [500]);
      const p = Number(readFileSync(pid, 'utf8'));
      await attendre(() => {
        try {
          process.kill(p, 0);
          return false;
        } catch {
          return true;
        }
      }, 3000);
    } finally {
      e.arreter();
    }
  });

  it('refus sans lancer la commande : lettre absente de `choix`, `n` hors liste, ni lettre ni commentaire, commande relative ou vide', async () => {
    const e = essai();
    e.ecrire([brut(500)]);
    await module.demarrer(e.ctx);
    try {
      assert.equal((await traiter(e, { n: 500, lettre: 'z' })).statut, 'refusee');
      assert.equal((await traiter(e, { n: 999, lettre: 'a' })).statut, 'plus_en_attente');
      const rien = await traiter(e, { n: 500 });
      assert.deepEqual([rien.statut, rien.message], ['rien', 'Rien à envoyer : cochez une proposition ou écrivez une réponse.']);
      assert.equal(rien.message, MSG_RIEN);
      assert.equal((await traiter(e, { n: 500, commentaire: '   ' })).statut, 'rien');
      for (const commande of ['', 'questions-du-maire', './faux']) {
        e.ctx.config['commande'] = commande;
        const r = await traiter(e, { n: 500, lettre: 'a' });
        assert.deepEqual([r.statut, r.message], ['echec', "questions.commande manque ou n'est pas un chemin absolu"]);
      }
      assert.deepEqual(appels(journal), []);
    } finally {
      e.arreter();
    }
  });

  it('le commentaire ne touche jamais une ligne de commande : octet pour octet sur l’entrée standard, rien n’est exécuté', async () => {
    const e = essai();
    e.ecrire([brut(500)]);
    await module.demarrer(e.ctx);
    try {
      const piege = join(tmp, `piege${++n}`);
      const commentaire = `$(touch ${piege}); "quote" 'apos' \`touch ${piege}\` \\n ligne 2 é 😀\nligne 3`;
      await traiter(e, { n: 500, lettre: 'a', commentaire });
      const [a] = appels(journal);
      assert.equal(a?.['entree'], commentaire);
      assert.deepEqual(a?.['argv'], ['valider', '500', '--lettre', 'a', '--ecran', 'cockpit']);
      assert.equal(existsSync(piege), false);
    } finally {
      e.arreter();
    }
  });

  it('une commande qui sort sans lire son entrée (4 000 caractères) ne fait pas tomber le module', async () => {
    const e = essai();
    e.ecrire([brut(500)]);
    await module.demarrer(e.ctx);
    try {
      process.env['FAUX_SANS_LIRE'] = '1';
      process.env['FAUX_CODE'] = '2';
      const r = await traiter(e, { n: 500, lettre: 'a', commentaire: 'é'.repeat(4000) });
      assert.equal(r.statut, 'refusee');
      const direct = await lancer(FAUX, ['valider', '1'], 'x'.repeat(2_000_000), 5000, { ...process.env });
      assert.equal(direct.code, 2);
    } finally {
      e.arreter();
    }
  });

  it('plus de 256 Kio sur la sortie : message d’échec, la question reste', async () => {
    const e = essai();
    e.ecrire([brut(500)]);
    await module.demarrer(e.ctx);
    try {
      process.env['FAUX_GROS'] = String(400 * 1024);
      const r = await traiter(e, { n: 500, lettre: 'a' });
      assert.equal(r.message, "Échec de l'envoi (sortie trop longue) : la question reste en attente.");
      assert.deepEqual(ns(e), [500]);
    } finally {
      e.arreter();
    }
  });

  it('commande inexistante (chemin absolu qui n’existe pas) : message d’échec, jamais levé', async () => {
    const e = essai({ commande: join(tmp, 'nexiste-pas') });
    e.ecrire([brut(500)]);
    await module.demarrer(e.ctx);
    try {
      const r = await traiter(e, { n: 500, lettre: 'a' });
      assert.deepEqual([r.statut, r.message], ['echec', "Échec de l'envoi (ENOENT) : la question reste en attente."]);
    } finally {
      e.arreter();
    }
  });

  it('fichier illisible au démarrage : « Valider » ne lance rien', async () => {
    const e = essai();
    writeFileSync(e.fichier, 'pas du json');
    await module.demarrer(e.ctx);
    try {
      const r = await traiter(e, { n: 1, lettre: 'a' });
      assert.equal(r.statut, 'echec');
      assert.deepEqual(appels(journal), []);
    } finally {
      e.arreter();
    }
  });

  it('la commande reçoit QUESTIONS_DONNEES = le fichier lu, et garde le reste de l’environnement', async () => {
    const e = essai();
    const sortie = await lancer(process.execPath, ['-e', 'process.stdout.write(`${process.env.QUESTIONS_DONNEES}|${Boolean(process.env.PATH)}`)'], '', 5000, { ...process.env, QUESTIONS_DONNEES: e.fichier });
    assert.equal(sortie.sortie, `${e.fichier}|true`);
  });
});

// ── plusieurs maires (#94, WI-7) : champ `maire` par question, publié, passé à `valider` ──
const projet = (id: string, nom: string, maires: string[]) => ({ id, nom, maires: maires.map((m) => ({ id: m })), rigs: [], sources: [], racines: [] });
const DEUX_PROJETS = [projet('projet-a', 'Projet A', ['maire-1', 'maire-2']), projet('projet-b', 'Projet B', ['maire-3'])];
const UN_SEUL = [projet('principal', 'cockpit', ['maire'])];
const lignesMaire = (e: Essai) => e.journal.filter((l) => l.includes('maire inconnu de la config'));
const environnements = (j: string) => appels(j);

describe('champ `maire` : garde du fichier (BR-20, AC-16)', () => {
  it('une identité bien formée est gardée telle quelle ; absente, mal formée, trop longue, de type faux ou réservée : la question reste, sans `maire`, sans ligne d’écart', () => {
    const mauvais: unknown[] = ['maire-1', 'Projet-A/maire-1', 'projet-a/', '/maire-1', 'projet-a/maire-1/x', 'projet_a/maire-1', ' projet-a/maire-1', `${'a'.repeat(30)}/maire-1`, 'citer/maire-1', 'taches/maire-1', '', 7, null, true, ['projet-a/maire-1'], { id: 'projet-a/maire-1' }, 'x'.repeat(5000)];
    const r = lu([brut(1, { maire: 'projet-a/maire-2' }), brut(2), ...mauvais.map((m, i) => brut(10 + i, { maire: m }))]);
    assert.equal(r.questions.length, 2 + mauvais.length);
    assert.equal(r.questions[0]?.maire, 'projet-a/maire-2');
    for (const q of r.questions.slice(1)) assert.ok(!('maire' in q), `question ${q.n}`);
    assert.equal(r.nEcartees, 0);
    assert.deepEqual(r.ecarts, []); // jamais un motif d'écart
  });

  it('une identité bien formée mais inconnue de la config est gardée par la garde (c’est le module qui la résout)', () => {
    assert.equal(lu([brut(1, { maire: 'projet-z/maire-9' })]).questions[0]?.maire, 'projet-z/maire-9');
  });
});

describe('champ `maire` : la vue (BR-21, AC-17)', () => {
  it('sans table des maires (un seul maire) : la vue est celle d’avant, sans la clé', () => {
    const r = lu([brut(1, { maire: 'projet-a/maire-2' }), brut(2)]);
    const v = vueListe(r, null, NOW, 'essai');
    for (const q of v.questions) assert.ok(!('maire' in q));
    assert.deepEqual(v, vueListe(lu([brut(1), brut(2)]), null, NOW, 'essai'));
  });
  it('avec la table : chaque question porte son identité résolue', () => {
    const v = vueListe(lu([brut(1), brut(2)]), null, NOW, 'essai', new Map([[1, 'projet-a/maire-1'], [2, 'projet-b/maire-3']]));
    assert.deepEqual(v.questions.map((q) => [q.n, q.maire]), [[1, 'projet-a/maire-1'], [2, 'projet-b/maire-3']]);
  });
});

describe('module : plusieurs maires (BR-20 à BR-22, AC-16 à AC-18)', () => {
  it('publie l’identité résolue : connue → elle-même ; absente, mal formée ou inconnue → premier maire ; la question reste dans la liste', async () => {
    const e = essai({}, DEUX_PROJETS);
    e.ecrire([brut(1, { maire: 'projet-b/maire-3' }), brut(2), brut(3, { maire: 'pas une identité' }), brut(4, { maire: 'projet-z/maire-9' }), brut(5, { maire: 'projet-a/maire-2' }), brut(6, { maire: 12 })]);
    await module.demarrer(e.ctx);
    try {
      const vus = (e.pub['liste']?.['questions'] as Json[]).map((q) => [q['n'], q['maire']]);
      assert.deepEqual(vus.sort((a, b) => Number(a[0]) - Number(b[0])), [[1, 'projet-b/maire-3'], [2, 'projet-a/maire-1'], [3, 'projet-a/maire-1'], [4, 'projet-a/maire-1'], [5, 'projet-a/maire-2'], [6, 'projet-a/maire-1']]);
      assert.deepEqual(e.pub['indicateur']?.['compte'], 6);
    } finally {
      e.arreter();
    }
  });

  it('une identité inconnue : une seule ligne de journal par question et par chargement (dix relectures), sans la valeur ; un rechargement la redit', async () => {
    const secret = 'projet-secret/maire-secret';
    const e = essai({}, DEUX_PROJETS);
    e.ecrire([brut(7, { maire: secret }), brut(8, { maire: secret }), brut(9, { maire: 'projet-a/maire-2' }), brut(10)]);
    await module.demarrer(e.ctx);
    try {
      for (let i = 0; i < 10; i++) {
        e.ecrire([brut(7, { maire: secret }), brut(8, { maire: secret }), brut(9, { maire: 'projet-a/maire-2' }), brut(10, { titre: `Titre ${i}` })]);
        await attendre(() => (e.pub['liste']?.['questions'] as Json[]).some((q) => q['titre'] === `Titre ${i}`));
      }
      assert.deepEqual(lignesMaire(e), [
        'questions : question n° 7 : maire inconnu de la config, lue comme celle du premier maire',
        'questions : question n° 8 : maire inconnu de la config, lue comme celle du premier maire',
      ]);
      assert.ok(e.journal.every((l) => !l.includes(secret) && !l.includes('maire-secret')));
    } finally {
      e.arreter();
    }
    // un rechargement du module (nouveau contexte, donc nouveau moteur) la redit : « une fois par chargement »
    const f = essai({}, DEUX_PROJETS);
    f.ecrire([brut(7, { maire: secret })]);
    await module.demarrer(f.ctx);
    try {
      assert.equal(lignesMaire(f).length, 1);
    } finally {
      f.arreter();
    }
  });

  it('un seul maire : rien n’est publié de plus, aucune ligne de journal, même avec un champ `maire` inconnu', async () => {
    for (const projets of [undefined, UN_SEUL]) {
      const e = essai({}, projets);
      e.ecrire([brut(1, { maire: 'projet-z/maire-9' }), brut(2, { maire: 'projet-a/maire-1' }), brut(3)]);
      await module.demarrer(e.ctx);
      try {
        for (const q of e.pub['liste']?.['questions'] as Json[]) assert.ok(!('maire' in q), JSON.stringify(q));
        assert.deepEqual(lignesMaire(e), []);
      } finally {
        e.arreter();
      }
    }
  });

  it('`valider` : la commande reçoit QUESTIONS_MAIRE = l’identité résolue de la question, jamais autre chose', async () => {
    const secret = 'projet-secret/maire-secret';
    const e = essai({}, DEUX_PROJETS);
    e.ecrire([brut(1, { maire: 'projet-b/maire-3' }), brut(2), brut(3, { maire: secret }), brut(4, { maire: 'projet-a/maire-2' })]);
    await module.demarrer(e.ctx);
    const env = join(tmp, `env${++n}.jsonl`);
    process.env['FAUX_ENV'] = env;
    try {
      for (const q of [1, 2, 3, 4]) assert.equal((await traiter(e, { n: q, lettre: 'a' })).statut, 'envoyee');
      assert.deepEqual(environnements(env), [
        { maire: 'projet-b/maire-3', posee: true },
        { maire: 'projet-a/maire-1', posee: true },
        { maire: 'projet-a/maire-1', posee: true },
        { maire: 'projet-a/maire-2', posee: true },
      ]);
      assert.equal(lignesMaire(e).length, 1); // la question 3 : une ligne, pas une par action
    } finally {
      e.arreter();
    }
  });

  it('`valider` à un seul maire : la variable n’est pas posée, même si le processus du cœur en porte une', async () => {
    process.env['QUESTIONS_MAIRE'] = 'projet-a/maire-2';
    const env = join(tmp, `env${++n}.jsonl`);
    process.env['FAUX_ENV'] = env;
    for (const projets of [undefined, UN_SEUL]) {
      const e = essai({}, projets);
      e.ecrire([brut(1, { maire: 'projet-a/maire-2' })]);
      await module.demarrer(e.ctx);
      try {
        assert.equal((await traiter(e, { n: 1, lettre: 'a' })).statut, 'envoyee');
      } finally {
        e.arreter();
      }
    }
    assert.deepEqual(environnements(env), [{ maire: null, posee: false }, { maire: null, posee: false }]);
  });

  it('les gardes de `valider` sont inchangées avec plusieurs maires : lettre inconnue, question rangée, rien à envoyer ne lancent rien', async () => {
    const e = essai({}, DEUX_PROJETS);
    e.ecrire([brut(1, { maire: 'projet-b/maire-3' })]);
    await module.demarrer(e.ctx);
    const env = join(tmp, `env${++n}.jsonl`);
    process.env['FAUX_ENV'] = env;
    try {
      assert.equal((await traiter(e, { n: 1, lettre: 'z' })).statut, 'refusee');
      assert.equal((await traiter(e, { n: 99, lettre: 'a' })).statut, 'plus_en_attente');
      assert.equal((await traiter(e, { n: 1 })).statut, 'rien');
      assert.deepEqual(appels(journal), []);
      assert.deepEqual(environnements(env), []);
    } finally {
      e.arreter();
    }
  });

  it('l’écoute (`etat`) reste commune : la commande est lancée sans QUESTIONS_MAIRE, même avec plusieurs maires', async () => {
    const e = essai({}, DEUX_PROJETS);
    e.ecrire([brut(1, { maire: 'projet-b/maire-3' })]);
    await module.demarrer(e.ctx);
    const env = join(tmp, `env${++n}.jsonl`);
    process.env['FAUX_ENV'] = env;
    process.env['QUESTIONS_MAIRE'] = 'projet-b/maire-3';
    try {
      const [source] = (module.sources as (c: Record<string, unknown>) => { lire: (c: Contexte) => Promise<unknown> }[])({ commande: FAUX });
      await source!.lire(e.ctx);
      assert.deepEqual(environnements(env), [{ maire: null, posee: false }]);
    } finally {
      e.arreter();
    }
  });
});

describe('manifeste (BR-23, BR-39, AC-19)', () => {
  const manifeste = JSON.parse(readFileSync(join(ici, '..', 'module.json'), 'utf8')) as Json;
  it('déclare `projets: true`, en version 0.2.0, avec ses sujets statiques', () => {
    assert.equal(manifeste['projets'], true);
    assert.equal(manifeste['version'], '0.2.0');
    assert.equal(typeof module.sujets, 'object'); // pas de sujets calculés : `sujetsCalcules` n'est pas requis
    assert.deepEqual(Object.keys(module.sujets), ['liste', 'indicateur', 'ecoute']);
  });
});

describe('schéma de `valider`', { skip: !Ajv }, () => {
  const ok = Ajv ? new Ajv({ strict: true, strictRequired: false }).compile(schemaValider) : () => false; // mêmes réglages que le cœur (modules.ts)
  it('accepte n, lettre et commentaire valides', () => {
    for (const a of [{ n: 1 }, { n: 502, lettre: 'a' }, { n: 502, commentaire: '' }, { n: 5, lettre: 'z', commentaire: 'x'.repeat(4000) }]) assert.equal(ok(a), true, JSON.stringify(a));
  });
  it('le schéma reste fermé : la page ne peut pas poser `maire` (BR-22)', () => {
    for (const a of [{ n: 1, maire: 'projet-a/maire-1' }, { n: 1, lettre: 'a', maire: '' }, { n: 1, QUESTIONS_MAIRE: 'projet-a/maire-1' }, { n: 1, env: { QUESTIONS_MAIRE: 'x' } }]) assert.equal(ok(a), false, JSON.stringify(a));
    assert.deepEqual(Object.keys(schemaValider.properties), ['n', 'lettre', 'commentaire']);
    assert.equal(schemaValider.additionalProperties, false);
  });
  it('refuse un n non numérique, nul ou décimal, une lettre fausse, une clé en trop, un commentaire trop long ou non chaîne', () => {
    for (const a of [{ n: '502' }, { n: 0 }, { n: -1 }, { n: 1.5 }, {}, { n: 1, lettre: 'ab' }, { n: 1, lettre: 'A' }, { n: 1, lettre: '' }, { n: 1, lettre: 1 }, { n: 1, x: 1 }, { n: 1, commentaire: 'x'.repeat(4001) }, { n: 1, commentaire: 5 }]) {
      assert.equal(ok(a), false, JSON.stringify(a));
    }
  });
});

describe('source `etat` (écoute du maire)', () => {
  it('déclarée (15 s) seulement si `questions.commande` est un chemin absolu', () => {
    const sources = module.sources as (c: Record<string, unknown>) => { nom: string; cadence: number }[];
    assert.deepEqual(sources({ commande: '' }), []);
    assert.deepEqual(sources({ commande: 'questions-du-maire' }), []);
    assert.deepEqual(sources({ commande: FAUX }).map((s) => [s.nom, s.cadence]), [['etat', 15]]);
    // le nom d'une source est un sujet d'état : jamais celui d'un sujet du module (le contrat refuse « sujet ou source en double »)
    const noms = [...Object.keys(module.sujets), ...sources({ commande: FAUX }).map((s) => s.nom)];
    assert.equal(new Set(noms).size, noms.length, noms.join());
    assert.deepEqual(module.defauts, { fichier: '', commande: '' });
  });

  it('publie `ecoute` et nourrit l’indicateur (réponses pas encore lues) ; une commande en panne fait échouer la source sans toucher la liste', async () => {
    const e = essai();
    e.ecrire([brut(1)]);
    await module.demarrer(e.ctx);
    try {
      const [source] = (module.sources as (c: Record<string, unknown>) => { lire: (c: Contexte) => Promise<unknown> }[])({ commande: FAUX });
      assert.deepEqual(e.pub['ecoute'], { connue: false, maireEcoute: false, aLire: 0 });
      await source!.lire(e.ctx);
      assert.deepEqual(e.pub['ecoute'], { connue: true, maireEcoute: true, aLire: 0 });
      process.env['FAUX_ECOUTE'] = '0';
      await source!.lire(e.ctx);
      assert.equal(e.pub['ecoute']?.['maireEcoute'], false);
      for (const code of ['1']) {
        process.env['FAUX_CODE'] = code;
        await assert.rejects(source!.lire(e.ctx), /etat --json/);
        assert.equal(e.pub['ecoute']?.['connue'], false); // « écoute du maire inconnue », pas une valeur périmée
        assert.deepEqual(ns(e), [1]);
      }
      delete process.env['FAUX_CODE'];
      e.ctx.config['commande'] = join(tmp, 'nexiste-pas');
      await assert.rejects(source!.lire(e.ctx), /ENOENT/);
    } finally {
      e.arreter();
    }
  });

  it('une sortie qui n’est pas une ligne JSON conforme fait échouer la source', async () => {
    const e = essai();
    e.ecrire([brut(1)]);
    const sh = join(tmp, `non-json${++n}.mjs`);
    writeFileSync(sh, '#!/usr/bin/env node\nconsole.log("pas du json");\n', { mode: 0o755 });
    e.ctx.config['commande'] = sh;
    const [source] = (module.sources as (c: Record<string, unknown>) => { lire: (c: Contexte) => Promise<unknown> }[])({ commande: sh });
    await assert.rejects(source!.lire(e.ctx), /non conforme/);
  });
});

describe('fixture', () => {
  it('le faux exécutable est exécutable (bit 755 gardé par git)', () => {
    assert.ok((statSync(FAUX).mode & 0o111) !== 0);
  });
});
