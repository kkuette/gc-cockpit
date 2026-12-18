// Recettes de gc-cockpit#116, côté page (TS-8, REQ-011 à REQ-013, AC-14, AC-15) : le bouton « Relancer » (états actif, inactif mais jamais
// caché, absent du panneau), son nom accessible, ce qu'un clic envoie (le seul nom `maire.relancer`, rien d'autre), la confirmation qui retombe
// seule (même durée que la barre de gestes), les textes de l'état et les avertissements, jamais « garantit » ni « sûr ». Données inventées.
// Logique pure : fil.ts sous node ; rendu statique : Vite réunit les composants, le cœur est factice (`commande` refuse).
// LIMITE : le rendu statique ne clique pas. L'état « confirmation affichée » n'est donc pas rendu ici : son texte (`TEXTE_CONFIRMER_RELANCE`) et
// ses avertissements sont jugés comme fonctions pures, et le clic, la retombée et l'appel sont jugés sur le code de `relance.tsx`.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { MOTIFS_PREVENIR } from '../maire.ts';
import { avertissementsRelance, LIBELLE_RELANCE, MOTIFS_PREVENU, NOM_RELANCE, prevenuPublie, relanceOfferte, relancePubliee, TEXTE_CONFIRMER_RELANCE, texteConfirmerRelance, texteEtatPrevenu, texteEtatRelance, type PrevenuPublie, type RelancePubliee } from '../web/fil.ts';
import { chargerRendu, type Rendu } from './reference-101.ts';

const ici = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const lire = (p: string) => readFileSync(ici(p), 'utf8');
const sansCommentaires = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const MAINTENANT = 1_000_000;
const rel = (etat: RelancePubliee['etat'], plus: Partial<RelancePubliee> = {}): RelancePubliee => ({ etat, depuis: MAINTENANT - 5, ...plus });

describe('maire#116 : état de la relance, en mots (fonctions pures)', () => {
  it('libellé et nom accessible : « Relancer », « relancer la session de ce maire »', () => {
    assert.equal(LIBELLE_RELANCE, 'Relancer');
    assert.equal(NOM_RELANCE, 'relancer la session de ce maire');
  });

  it('`relancePubliee` : une forme inconnue n’est pas une relance (jamais une valeur du serveur prise telle quelle)', () => {
    assert.equal(relancePubliee(undefined), null);
    assert.equal(relancePubliee(null), null);
    assert.equal(relancePubliee('demandée'), null);
    assert.equal(relancePubliee({ etat: 'inventée', depuis: 1 }), null);
    assert.equal(relancePubliee({ etat: 'demandée' }), null, 'sans instant');
    assert.deepEqual(relancePubliee({ etat: 'demandée', depuis: 3, offert_a: 'x', autre: 1 }), { etat: 'demandée', depuis: 3 });
    assert.deepEqual(relancePubliee({ etat: 'attente', depuis: 3, offert_a: 9 }), { etat: 'attente', depuis: 3, offert_a: 9 });
  });

  it('`texteEtatRelance` : les mots de REQ-013, cas par cas ; rien à dire au repos et en attente', () => {
    assert.equal(texteEtatRelance(undefined, MAINTENANT), null);
    assert.equal(texteEtatRelance(null, MAINTENANT), null);
    assert.equal(texteEtatRelance(rel('attente', { offert_a: MAINTENANT + 30 }), MAINTENANT), null);
    assert.equal(texteEtatRelance(rel('demandée', { offert_a: MAINTENANT + 175 }), MAINTENANT), 'relance demandée : en attente du retour');
    assert.equal(texteEtatRelance(rel('incertaine', { offert_a: MAINTENANT + 175 }), MAINTENANT), 'réponse non reçue : la relance est peut-être partie ; vérifie le terminal');
    assert.equal(texteEtatRelance(rel('revenue', { offert_a: MAINTENANT + 100 }), MAINTENANT), 'la session est revenue');
    assert.equal(texteEtatRelance(rel('pas revenue', { offert_a: MAINTENANT + 12 }), MAINTENANT), 'la session n’est pas revenue dans le délai : le bouton sera de nouveau offert dans 12 s ; vérifie le terminal');
    assert.equal(texteEtatRelance(rel('pas revenue'), MAINTENANT), 'la session n’est pas revenue dans le délai : vérifie le terminal', 'le délai est écoulé : pas de décompte');
    assert.equal(texteEtatRelance(rel('pas partie', { offert_a: MAINTENANT + 1 }), MAINTENANT), 'la session n’a pas été vue repartir dans le délai : le bouton sera de nouveau offert dans 1 s ; vérifie le terminal');
  });

  it('`relanceOfferte` : offerte au repos et à toute heure où le serveur la rend ; sinon inactive, avec son « pourquoi » en mots', () => {
    assert.deepEqual(relanceOfferte({ sid: 'sid-1' }, MAINTENANT), { offerte: true });
    assert.deepEqual(relanceOfferte({ sid: 'sid-1', relance: undefined }, MAINTENANT), { offerte: true }, 'serveur d’avant : champ absent');
    assert.deepEqual(relanceOfferte({ sid: 'sid-1', relance: rel('revenue') }, MAINTENANT), { offerte: true }, 'revenue, délai écoulé');
    assert.deepEqual(relanceOfferte({ sid: 'sid-1', relance: rel('pas revenue', { offert_a: MAINTENANT - 1 }) }, MAINTENANT), { offerte: true }, 'borne passée');
    assert.deepEqual(relanceOfferte({ sid: null }, MAINTENANT), { offerte: false, pourquoi: 'session du maire inconnue' });
    assert.deepEqual(relanceOfferte({ sid: 'sid-1', relance: rel('demandée') }, MAINTENANT), { offerte: false, pourquoi: 'relance demandée : en attente du retour' });
    assert.deepEqual(relanceOfferte({ sid: 'sid-1', relance: rel('incertaine') }, MAINTENANT), {
      offerte: false,
      pourquoi: 'réponse non reçue : la relance est peut-être partie ; vérifie le terminal',
    });
    assert.deepEqual(relanceOfferte({ sid: 'sid-1', relance: rel('attente', { offert_a: MAINTENANT + 42 }) }, MAINTENANT), { offerte: false, pourquoi: 'de nouveau possible dans 42 s' });
    assert.deepEqual(relanceOfferte({ sid: 'sid-1', relance: rel('revenue', { offert_a: MAINTENANT + 0.2 }) }, MAINTENANT), { offerte: false, pourquoi: 'de nouveau possible dans 1 s' }, 'arrondi vers le haut, jamais « 0 s »');
  });

  it('`avertissementsRelance` : un mot par chose ouverte, d’après l’état publié seul', () => {
    const rien = { question: null, pending: null, invite: null, file: { claude: [] } };
    assert.deepEqual(avertissementsRelance(rien, { travail: false, envois: 0 }), []);
    assert.deepEqual(avertissementsRelance({}, { travail: false, envois: 0 }), [], 'serveur d’avant : champs absents');
    assert.deepEqual(avertissementsRelance(rien, { travail: true, envois: 0 }), ['un tour est en cours, il sera coupé']);
    assert.deepEqual(avertissementsRelance(rien, { travail: false, envois: 2 }), ['un message est en cours d’envoi']);
    assert.deepEqual(avertissementsRelance({ ...rien, question: { id: 'q' } }, { travail: false, envois: 0 }), ['une question attend ta réponse']);
    assert.deepEqual(avertissementsRelance({ ...rien, pending: { kind: 'x' } }, { travail: false, envois: 0 }), ['une approbation attend ta réponse']);
    assert.deepEqual(avertissementsRelance({ ...rien, invite: 'Autoriser ?' }, { travail: false, envois: 0 }), ['une approbation attend ta réponse']);
    assert.deepEqual(avertissementsRelance({ ...rien, file: { claude: [{}] } }, { travail: false, envois: 0 }), ['1 message en file chez le maire']);
    assert.deepEqual(avertissementsRelance({ ...rien, file: { claude: [{}, {}, {}] } }, { travail: false, envois: 0 }), ['3 messages en file chez le maire']);
    assert.equal(avertissementsRelance({ question: {}, pending: {}, file: { claude: [{}] } }, { travail: true, envois: 1 }).length, 5, 'tout d’un coup : cinq avertissements');
  });

  // #120 : la phrase « si la ville la retrouve » (#116) est REMPLACÉE dans le même cas par son absence et par le texte établi (REQ-002) ; rien n'est retiré.
  it('le texte de confirmation ne promet que l’établi : plus « si la ville la retrouve », jamais « garantit » ni « sûr »', () => {
    assert.doesNotMatch(TEXTE_CONFIRMER_RELANCE, /si la ville la retrouve/);
    assert.match(TEXTE_CONFIRMER_RELANCE, /Le tour en cours est coupé/);
    for (const t of [TEXTE_CONFIRMER_RELANCE, texteConfirmerRelance(3), ...['demandée', 'incertaine', 'revenue', 'pas revenue', 'pas partie'].map((e) => texteEtatRelance(rel(e as RelancePubliee['etat']), MAINTENANT) ?? '')]) {
      assert.doesNotMatch(t, /garanti|sûr|sûre|certain|toujours/i, t);
    }
  });
});

describe('maire#120 : la confirmation dit ce que la relance coûte (E-15, REQ-001 à REQ-003)', () => {
  it('REQ-001 : tout ce qui tourne chez le maire est perdu (tâches de fond, guets de workflow, commandes en arrière-plan) et un message automatique suivra', () => {
    assert.match(TEXTE_CONFIRMER_RELANCE, /tout ce qui tourne chez le maire est perdu/);
    assert.match(TEXTE_CONFIRMER_RELANCE, /tâches de fond/);
    assert.match(TEXTE_CONFIRMER_RELANCE, /guets de workflow/);
    assert.match(TEXTE_CONFIRMER_RELANCE, /commandes en arrière-plan/);
    assert.match(TEXTE_CONFIRMER_RELANCE, /message automatique/);
    assert.match(TEXTE_CONFIRMER_RELANCE, /Le tour en cours est coupé/);
    assert.doesNotMatch(TEXTE_CONFIRMER_RELANCE, /\d/, 'la constante ne porte aucun nombre, aucun identifiant, aucune heure');
  });

  it('REQ-002 : l’établi (reprise de la conversation) et le non établi (un message en file chez le maire) en une phrase chacun ; rien de promis en plus', () => {
    assert.match(TEXTE_CONFIRMER_RELANCE, /reprend sa conversation \(relevé sur une ville en service et sur une ville d’essai\)/);
    assert.match(TEXTE_CONFIRMER_RELANCE, /un message encore en file chez le maire au moment de la relance peut être perdu/);
    assert.doesNotMatch(TEXTE_CONFIRMER_RELANCE, /si la ville la retrouve|garanti|toujours|se souvien|retrouvera ses/i);
    assert.doesNotMatch(TEXTE_CONFIRMER_RELANCE, /\b\d+ ?(s|min|minutes|secondes)\b/, 'aucune durée promise');
  });

  it('REQ-003 : `texteConfirmerRelance` dit le compte au pluriel exact quand il est ≥ 1, sinon rend la constante à l’identique', () => {
    assert.equal(texteConfirmerRelance(1), TEXTE_CONFIRMER_RELANCE.replace('commandes en arrière-plan', 'commandes en arrière-plan (dont 1 tâche de fond connue du cockpit)'));
    assert.match(texteConfirmerRelance(1), /\(dont 1 tâche de fond connue du cockpit\)/);
    assert.match(texteConfirmerRelance(3), /\(dont 3 tâches de fond connues du cockpit\)/);
    assert.match(texteConfirmerRelance(12), /\(dont 12 tâches de fond connues du cockpit\)/);
    for (const v of [0, undefined, Number.NaN, -2, Number.POSITIVE_INFINITY, 1.5, '3', null, {}, [], true]) {
      assert.equal(texteConfirmerRelance(v), TEXTE_CONFIRMER_RELANCE, `compte ${String(v)} : aucun nombre n’est écrit`);
    }
    assert.equal(texteConfirmerRelance(), TEXTE_CONFIRMER_RELANCE);
    assert.doesNotMatch(texteConfirmerRelance(0), /\b0 tâche/);
  });

  it('REQ-003 : le compte est celui que la page connaît déjà (`MaireVue.taches`), jamais une nouvelle lecture ni un nouveau champ d’état', () => {
    const index = sansCommentaires(lire('../web/index.tsx'));
    const relance = sansCommentaires(lire('../web/relance.tsx'));
    assert.match(index, /<RelanceMaire [\s\S]*?taches=\{tous\(liste\)\.find\(\(x\) => x\.id === id\)\?\.taches\}/);
    assert.match(relance, /texteConfirmerRelance\(taches\)/);
    assert.doesNotMatch(relance, /\bTEXTE_CONFIRMER_RELANCE\b/, 'le texte affiché passe par `texteConfirmerRelance`, jamais la constante nue');
    assert.doesNotMatch(relance, /\bcmd\([^)]*taches/, 'aucune lecture vers la ville pour le compte');
  });

  it('les avertissements de #116 suivent le texte, inchangés (le tour, les envois, la question, l’approbation, la file)', () => {
    const source = sansCommentaires(lire('../web/relance.tsx'));
    assert.match(source, /\[texteConfirmerRelance\(taches\), \.\.\.avertissements\.map\(/);
    assert.match(source, /avertissementsRelance\(m, \{ travail, envois \}\)/);
  });
});

describe('maire#120 : le maire a-t-il été prévenu ? (E-16, REQ-011, fonctions pures)', () => {
  it('`MOTIFS_PREVENU` (copie de la page) est égal à `MOTIFS_PREVENIR` du serveur, dans le même ordre', () => {
    assert.deepEqual([...MOTIFS_PREVENU], [...MOTIFS_PREVENIR]);
  });

  it('`prevenuPublie` : les trois états sans motif, « non prévenu » avec un motif de la liste, rien d’autre', () => {
    for (const etat of ['en attente', 'envoi en cours', 'prévenu'] as const) {
      assert.deepEqual(prevenuPublie({ etat }), { etat });
      assert.deepEqual(prevenuPublie({ etat, motif: 'délai dépassé', autre: 1 }), { etat }, 'un motif hors « non prévenu » n’est pas relu');
    }
    for (const motif of MOTIFS_PREVENIR) assert.deepEqual(prevenuPublie({ etat: 'non prévenu', motif }), { etat: 'non prévenu', motif });
  });

  it('`prevenuPublie` : « oui », 1, objet inconnu, état inconnu, motif manquant ou hors liste → null', () => {
    for (const v of [undefined, null, 'oui', 'prévenu', 1, true, [], {}, { etat: 'inventé' }, { etat: 1 }, { etat: 'prêt' }, { etat: 'non prévenu' }, { etat: 'non prévenu', motif: 'inventé' }, { etat: 'non prévenu', motif: 3 }, { etat: 'non prévenu', motif: '<script>' }]) {
      assert.equal(prevenuPublie(v), null, JSON.stringify(v));
    }
  });

  it('`texteEtatPrevenu` : chaque état et chaque motif en mots ; rien pour null ; jamais le texte du message, l’heure ni un identifiant', () => {
    assert.equal(texteEtatPrevenu(null), null);
    assert.equal(texteEtatPrevenu(undefined), null);
    assert.equal(texteEtatPrevenu({ etat: 'en attente' }), 'le maire sera prévenu à son retour');
    assert.equal(texteEtatPrevenu({ etat: 'envoi en cours' }), 'le maire est en train d’être prévenu');
    assert.equal(texteEtatPrevenu({ etat: 'prévenu' }), 'le maire a été prévenu de la relance');
    for (const motif of MOTIFS_PREVENIR) {
      const t = texteEtatPrevenu({ etat: 'non prévenu', motif } as PrevenuPublie);
      assert.equal(t, `le maire n’a pas été prévenu (${motif}) : écris-lui que sa session a été relancée`);
      assert.doesNotMatch(t ?? '', /\d|UTC|\[cockpit\]/, motif);
    }
    for (const p of [{ etat: 'prévenu' }, { etat: 'en attente' }] as PrevenuPublie[]) assert.doesNotMatch(texteEtatPrevenu(p) ?? '', /garanti|toujours|sûr/i);
  });

  it('`RelanceMaire` rend l’état du message dans un second `role="status"`, lu par `prevenuPublie` seul', () => {
    const source = sansCommentaires(lire('../web/relance.tsx'));
    assert.match(source, /texteEtatPrevenu\(prevenuPublie\(m\.prevenu\)\)/);
    assert.match(source, /\{prevenu \? <span role="status">\{prevenu\}<\/span> : null\}/);
    assert.doesNotMatch(source, /m\.prevenu\.(etat|motif)/, 'jamais une valeur du serveur prise telle quelle');
  });
});

describe('maire#116 : le bouton, la confirmation et le clic (code de relance.tsx)', () => {
  const source = sansCommentaires(lire('../web/relance.tsx'));

  it('la confirmation retombe seule après `CONFIRMER_MS`, celui de la barre de gestes (importé, jamais recopié)', () => {
    assert.match(source, /import \{ CONFIRMER_MS \} from '\.\/gestes\.tsx'/);
    assert.match(source, /setTimeout\(\(\) => setConfirmer\(false\), CONFIRMER_MS\)/);
    assert.doesNotMatch(source, /\b6000\b/);
    assert.match(lire('../web/gestes.tsx'), /export const CONFIRMER_MS = 6000/);
  });

  it('elle retombe aussi quand le serveur cesse d’offrir la relance', () => {
    assert.match(source, /if \(confirmer && !offerte\) setConfirmer\(false\);/);
  });

  it('un clic n’envoie que `maire.relancer` avec `{}` : un seul appel de commande, jamais un identifiant ni un nom de session', () => {
    const appels = [...source.matchAll(/\bcmd\(([^)]*)\)/g)].map((m) => m[1]);
    assert.deepEqual(appels, ["'maire.relancer', {}"]);
    // `sid` n'est lu que pour dire « session inconnue » (relanceOfferte) : il ne sort jamais de la page
    assert.doesNotMatch(source, /\bforce\b|\/kill|\breset\b|\bfetch\(|XMLHttpRequest|WebSocket/);
  });

  it('« Confirmer » désactive les deux boutons le temps de l’appel ; le refus s’affiche par son texte fermé, sans le code', () => {
    assert.equal([...source.matchAll(/disabled=\{enVol\}/g)].length, 2, 'Confirmer et Annuler');
    assert.match(source, /role="alert"/);
    assert.match(source, /replace\(\/\^\\d\{3\} \/, ''\)/);
  });

  it('le bouton est monté par `Chat` pour la page seulement, jamais le panneau, et aucun autre fichier ne le rend', () => {
    const index = sansCommentaires(lire('../web/index.tsx'));
    assert.deepEqual([...index.matchAll(/<RelanceMaire\b/g)].length, 1);
    assert.match(index, /\{page && m && relancePermise\(m\) \? <RelanceMaire /); // #119 : resserrée (avant : `{page && m ? <RelanceMaire `), la clé garde le montage
    assert.match(index, /const page = !panneau;/);
    for (const f of ['colonne.tsx', 'gestes.tsx', 'taches.tsx', 'suivi.tsx', 'documents.tsx', 'ecran.tsx', 'choix.tsx']) assert.doesNotMatch(sansCommentaires(lire(`../web/${f}`)), /RelanceMaire|relance\.tsx/, f);
  });
});

// ── Rendu statique : le bouton, ses états, sa place ───────────────────────────────────────────────────────────────
let charge: Awaited<ReturnType<typeof chargerRendu>> = null;
before(async () => {
  charge = await chargerRendu();
});
after(() => charge?.fermer());

const g = globalThis as { __sujets?: Record<string, unknown> };
// #119 — prouvait : le bouton de #116 sans clé ; prouve : le même bouton clé allumée (`relance_permise: true`, ce que le serveur publie ; la clé éteinte est
// prouvée par `relance-cle-page.test.ts`). Aucune assertion de ce fichier n'est retirée ni assouplie.
const etat = (plus: Record<string, unknown> = {}) => ({ sid: 'sid-1', question: null, live: null, error: null, lo: 0, older: false, e: 'e', now: Date.now() / 1000, relance_permise: true, ...plus });
const rendre = (rendu: Rendu, composant: 'onglet' | 'panneau', plus: Record<string, unknown> = {}): string => {
  g.__sujets = { 'maire.etat': etat(plus) };
  try {
    const type = composant === 'onglet' ? rendu.onglets.maire : rendu.panneau;
    return rendu.renderToStaticMarkup(rendu.createElement(type, composant === 'panneau' ? { replier: undefined } : undefined) as ReactElement);
  } finally {
    delete g.__sujets;
  }
};
const groupe = (h: string) => /<p class="relance" role="group" aria-label="relance du maire">((?:(?!<\/?p[ >]).)*)<\/p>/s.exec(h)?.[1] ?? null;

describe('maire#116 : le bouton « Relancer » (rendu statique de la page)', () => {
  it('au repos : un groupe « relance du maire », un bouton actif, nom accessible, sans « pourquoi » ni alerte', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = rendre(charge.rendu, 'onglet');
    const r = groupe(h);
    assert.ok(r, 'groupe présent');
    assert.match(r, /^<button type="button" aria-label="relancer la session de ce maire">Relancer<\/button>/);
    assert.doesNotMatch(r, /disabled/);
    assert.match(r, /<span role="status"><\/span>/, 'la région d’état existe, vide');
    assert.doesNotMatch(r, /role="alert"|Confirmer|Annuler/);
    assert.equal([...h.matchAll(/class="relance"/g)].length, 1, 'un seul bouton par page');
  });

  it('à l’écart de la barre de gestes : un groupe à part, hors de `.saisie`, avant le fil', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = rendre(charge.rendu, 'onglet');
    const iRelance = h.indexOf('aria-label="relance du maire"');
    const iBarre = h.indexOf('aria-label="gestes du terminal du maire"');
    const iSaisie = h.indexOf('<div class="saisie">');
    assert.ok(iRelance > 0 && iBarre > 0 && iSaisie > 0);
    assert.ok(iRelance < iSaisie && iSaisie < iBarre, 'la barre est dans la saisie, la relance hors de la saisie');
    assert.ok(!groupe(h)?.includes('gestes du terminal'), 'jamais dans le groupe de la barre');
    assert.doesNotMatch(h.slice(iSaisie), /class="relance"/, 'rien dans la saisie');
  });

  it('inactif et non caché : relance demandée, réponse non reçue, délai minimal, session inconnue', (t) => {
    if (!charge) return t.skip('vite absent');
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() }); // le « dans N s » se rend sur la date des offres : aucun retard n'en retire une seconde
    const maintenant = Date.now() / 1000;
    const cas: [string, Record<string, unknown>, RegExp][] = [
      ['demandée', { relance: { etat: 'demandée', depuis: maintenant - 3, offert_a: maintenant + 170 } }, /relance demandée : en attente du retour/],
      ['incertaine', { relance: { etat: 'incertaine', depuis: maintenant - 3, offert_a: maintenant + 170 } }, /réponse non reçue : la relance est peut-être partie/],
      ['attente', { relance: { etat: 'attente', depuis: maintenant - 100, offert_a: maintenant + 80 } }, /de nouveau possible dans (79|80|81) s/],
      ['revenue, délai en cours', { relance: { etat: 'revenue', depuis: maintenant - 60, offert_a: maintenant + 120 } }, /la session est revenue/],
      ['sid nul', { sid: null }, /session du maire inconnue/],
    ];
    for (const [nom, plus, texte] of cas) {
      const r = groupe(rendre(charge.rendu, 'onglet', plus));
      assert.ok(r, `${nom} : le groupe reste affiché`);
      assert.match(r, /<button type="button" disabled="" aria-label="relancer la session de ce maire">Relancer<\/button>/, `${nom} : inactif`);
      assert.match(r, texte, `${nom} : son « pourquoi » en mots, dans la région d’état`);
      assert.match(r, /<span role="status">[^<]+<\/span>/, nom);
    }
  });

  it('actif de nouveau : le délai écoulé, ou l’échec de la relance dit en mots à la borne', (t) => {
    if (!charge) return t.skip('vite absent');
    const maintenant = Date.now() / 1000;
    const r = groupe(rendre(charge.rendu, 'onglet', { relance: { etat: 'pas revenue', depuis: maintenant - 181, offert_a: maintenant - 1 } }));
    assert.ok(r);
    assert.doesNotMatch(r, /disabled/);
    assert.match(r, /la session n’est pas revenue dans le délai : vérifie le terminal/);
  });

  it('absent du panneau, quel que soit l’état', (t) => {
    if (!charge) return t.skip('vite absent');
    const maintenant = Date.now() / 1000;
    for (const plus of [{}, { relance: { etat: 'demandée', depuis: maintenant, offert_a: maintenant + 170 } }, { sid: null }]) {
      const h = rendre(charge.rendu, 'panneau', plus);
      assert.doesNotMatch(h, /relance|Relancer/, JSON.stringify(plus));
      assert.match(h, /gestes du terminal du maire/, 'le panneau garde sa barre de gestes');
    }
  });

  it('un état d’un serveur d’avant (aucun champ `relance`) : le bouton est offert, rien d’autre ne change', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = rendre(charge.rendu, 'onglet');
    assert.doesNotMatch(groupe(h) ?? '', /disabled/);
  });

  it('une valeur d’une autre forme dans `relance` n’est pas lue comme un état : bouton offert, aucun texte inventé', (t) => {
    if (!charge) return t.skip('vite absent');
    const r = groupe(rendre(charge.rendu, 'onglet', { relance: { etat: '<script>', depuis: 'x' } }));
    assert.ok(r);
    assert.doesNotMatch(r, /disabled|script/);
  });
});

describe('maire#120 : l’état du message d’office, rendu (E-16, REQ-011, rendu statique)', () => {
  const statuts = (h: string): string[] => [...(groupe(h) ?? '').matchAll(/<span role="status">([^<]*)<\/span>/g)].map((m) => m[1]);

  it('chaque état en mots, dans un second `role="status"` du groupe de la relance ; la relance finie (`relance` absent), `prevenu` reste affiché', (t) => {
    if (!charge) return t.skip('vite absent');
    const cas: [Record<string, unknown>, string][] = [
      [{ etat: 'en attente' }, 'le maire sera prévenu à son retour'],
      [{ etat: 'envoi en cours' }, 'le maire est en train d’être prévenu'],
      [{ etat: 'prévenu' }, 'le maire a été prévenu de la relance'],
    ];
    for (const [prevenu, texte] of cas) {
      assert.deepEqual(statuts(rendre(charge.rendu, 'onglet', { prevenu })), ['', texte], JSON.stringify(prevenu));
    }
    const h = rendre(charge.rendu, 'onglet', { relance: { etat: 'revenue', depuis: Date.now() / 1000 - 5 }, prevenu: { etat: 'prévenu' } });
    assert.deepEqual(statuts(h), ['la session est revenue', 'le maire a été prévenu de la relance']);
  });

  it('« non prévenu » : chaque motif de la liste fermée, en mots, avec la consigne d’écrire au maire', (t) => {
    if (!charge) return t.skip('vite absent');
    for (const motif of MOTIFS_PREVENIR) {
      const dit: string = statuts(rendre(charge.rendu, 'onglet', { prevenu: { etat: 'non prévenu', motif } }))[1] ?? '';
      assert.equal(dit, `le maire n’a pas été prévenu (${motif}) : écris-lui que sa session a été relancée`);
    }
  });

  it('un champ absent, d’une autre forme ou inconnu n’affiche rien : seule la région d’état de #116 reste, vide', (t) => {
    if (!charge) return t.skip('vite absent');
    const inconnus: unknown[] = ['oui', 1, true, [], {}, { etat: 'inventé' }, { etat: 'prêt' }, { etat: 'non prévenu' }, { etat: 'non prévenu', motif: 'inventé' }, { etat: 'non prévenu', motif: '<b>x</b>' }];
    assert.deepEqual(statuts(rendre(charge.rendu, 'onglet')), ['']);
    for (const prevenu of inconnus) assert.deepEqual(statuts(rendre(charge.rendu, 'onglet', { prevenu })), [''], JSON.stringify(prevenu));
    assert.doesNotMatch(rendre(charge.rendu, 'onglet', { prevenu: { etat: 'non prévenu', motif: '<b>x</b>' } }), /<b>x/);
  });

  it('jamais le texte du message, l’heure ni un identifiant, même si le serveur en publiait dans le champ', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = rendre(charge.rendu, 'onglet', { prevenu: { etat: 'prévenu', texte: 'Tu as été relancé à 12:34 UTC', heure: '12:34', sid: 'sid-secret' } });
    assert.doesNotMatch(h, /12:34|UTC|sid-secret|Tu as été relancé/);
  });

  it('le panneau latéral ne rend jamais l’état du message', (t) => {
    if (!charge) return t.skip('vite absent');
    assert.doesNotMatch(rendre(charge.rendu, 'panneau', { prevenu: { etat: 'prévenu' } }), /prévenu/);
  });
});
