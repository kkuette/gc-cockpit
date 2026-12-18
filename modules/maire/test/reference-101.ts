// Référence d'avant #101 (AC-004, TS-004, BR-003, BR-028, EX-002, EX-003) : le balisage que la page Maire rend SANS colonne
// (config d'avant `projets`, un seul maire explicite) et celui du panneau à plusieurs maires (sélecteur à pastilles), plus l'empreinte
// de `web/maire.css` et les clés de stockage touchées pendant ces rendus. `capturerReference101` rend un objet JSON ;
// `fixtures/reference-101.json` est celui du code de `1fce26c`, capturé AVANT toute modification de `web/`, et la colonne ne doit
// rien changer à ces rendus : `reference-101.test.ts` (et, plus tard, `colonne.test.ts`) exige le même objet, octet pour octet.
// Pour régénérer (jamais pour « faire passer » un test : un écart est un défaut de la page) :
//   git switch --detach 1fce26c && node modules/maire/test/regenerer-reference-101.ts
// Le rendu passe par le bundle de test (Vite, cœur remplacé par fixtures/coeur-factice.tsx) ; tout est factice (projet-a, projet-b, maire-1 à maire-3).
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ReactElement } from 'react';

// Le rendu écrit des heures locales (`web/fil.ts`, « depuis 01 h 00 ») : la référence est jugée dans un fuseau fixe, celui de sa capture, pas
// celui de la machine (la CI tourne en UTC). Posé avant tout rendu ; sans effet sur le code de la page.
process.env.TZ = 'Europe/Paris';

type Json = Record<string, unknown>;
type Stockage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export interface Rendu {
  createElement: (type: unknown, props?: unknown) => ReactElement;
  renderToStaticMarkup: (e: ReactElement) => string;
  onglets: { maire: unknown };
  panneau: unknown;
}

const ici = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Le bundle de rendu de la page (comme disposition.test.ts et roster.test.ts). `null` si vite manque (copie installée du module).
export async function chargerRendu(): Promise<{ rendu: Rendu; fermer: () => void } | null> {
  const build = await import('vite').then((m) => m.build).catch(() => null);
  if (!build) return null;
  const sortie = await build({
    configFile: false,
    logLevel: 'silent',
    root: ici('../../..'),
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: { alias: { '@gc-cockpit/coeur': ici('./fixtures/coeur-factice.tsx') } },
    build: { write: false, minify: false, lib: { entry: ici('./fixtures/entree-page.tsx'), formats: ['es'], fileName: () => 'rendu.js' } },
  });
  const res = Array.isArray(sortie) ? sortie[0] : sortie;
  if (!res || !('output' in res)) throw new Error('référence : pas de bundle de rendu');
  const dossier = mkdtempSync(join(tmpdir(), 'maire-reference-101-'));
  for (const o of res.output) if (o.type === 'chunk') writeFileSync(join(dossier, o.fileName), o.code);
  // Le build navigateur de react-dom/server ouvre un MessageChannel à l'import : un faux le temps de l'import.
  const vrai = globalThis.MessageChannel;
  globalThis.MessageChannel = class {
    port1 = {};
    port2 = {};
  } as unknown as typeof MessageChannel;
  try {
    const rendu = (await import(pathToFileURL(join(dossier, 'rendu.js')).href)) as Rendu;
    return { rendu, fermer: () => rmSync(dossier, { recursive: true, force: true }) };
  } catch (e) {
    rmSync(dossier, { recursive: true, force: true });
    throw e;
  } finally {
    globalThis.MessageChannel = vrai;
  }
}

// ── Les scénarios ───────────────────────────────────────────────────────────────────────────────────
const etat = (erreur: string) => ({ sid: null, question: null, live: null, error: erreur, lo: 0, older: false, e: 'e', now: 1 });
const tache = (id: string, e = 'en_cours') => ({ id, sorte: 'commande', description: `commande ${id}`, etat: e, debut: 1_000 });
const AVEC_TACHES = { now: 5_000, taches: [tache('a'), tache('b', 'finie')] };
const SANS_TACHE = { now: 1, taches: [] };

const maire = (projet: string, m: string, plus: Partial<{ attend: boolean; travaille: boolean; taches: number }> = {}) => ({
  id: `${projet}/${m}`,
  maire: m,
  attend: false,
  travaille: false,
  taches: 0,
  ...plus,
});
const configDe = (projets: { id: string; nom: string; maires: string[] }[]) => ({ projets: projets.map((p) => ({ ...p, rigs: [] })) });

const UN = { projets: [{ id: 'projet-a', nom: 'Projet A', maires: [maire('projet-a', 'maire-1')] }] };
const TROIS = (a: Partial<{ attend: boolean; travaille: boolean; taches: number }> = {}, b: typeof a = {}) => ({
  projets: [
    { id: 'projet-a', nom: 'Projet A', maires: [maire('projet-a', 'maire-1', a), maire('projet-a', 'maire-2', b)] },
    { id: 'projet-b', nom: 'Projet B', maires: [maire('projet-b', 'maire-3')] },
  ],
});
const CONFIG_UN = configDe([{ id: 'projet-a', nom: 'Projet A', maires: ['maire-1'] }]);
const CONFIG_TROIS = configDe([
  { id: 'projet-a', nom: 'Projet A', maires: ['maire-1', 'maire-2'] },
  { id: 'projet-b', nom: 'Projet B', maires: ['maire-3'] },
]);
const FILS_TROIS = {
  'maire.etat.projet-a.maire-1': etat('fil de maire-1'),
  'maire.etat.projet-a.maire-2': etat('fil de maire-2'),
  'maire.etat.projet-b.maire-3': etat('fil de maire-3'),
};

interface Scenario {
  nom: string;
  composant: 'onglet' | 'panneau';
  sujets: Record<string, unknown>;
  prefs?: Record<string, string>;
}
export const SCENARIOS: Scenario[] = [
  // (a) config d'avant `projets` : aucun `coeur.config`, aucun `maire.maires`.
  { nom: 'a-sans-config-sans-taches', composant: 'onglet', sujets: { 'maire.etat': etat('fil d’origine') } },
  { nom: 'a-sans-config-vide', composant: 'onglet', sujets: { 'maire.etat': etat('fil d’origine'), 'maire.taches': SANS_TACHE } },
  { nom: 'a-sans-config-avec-taches', composant: 'onglet', sujets: { 'maire.etat': etat('fil d’origine'), 'maire.taches': AVEC_TACHES } },
  { nom: 'a-sans-config-taches-a-gauche', composant: 'onglet', sujets: { 'maire.etat': etat('fil d’origine'), 'maire.taches': AVEC_TACHES }, prefs: { 'gc-cockpit.maire.disposition': 'taches-gauche' } },
  { nom: 'a-sans-config-taches-a-droite-repliees', composant: 'onglet', sujets: { 'maire.etat': etat('fil d’origine'), 'maire.taches': AVEC_TACHES }, prefs: { 'gc-cockpit.maire.disposition': 'taches-droite', 'gc-cockpit.maire.taches.replie': '1' } },
  // (b) un seul maire explicite : ses sujets suffixés, pas de sélecteur.
  {
    nom: 'b-un-maire-sans-taches',
    composant: 'onglet',
    sujets: { 'coeur.config': CONFIG_UN, 'maire.maires': UN, 'maire.etat.projet-a.maire-1': etat('fil de maire-1') },
  },
  {
    nom: 'b-un-maire-avec-taches',
    composant: 'onglet',
    sujets: { 'coeur.config': CONFIG_UN, 'maire.maires': UN, 'maire.etat.projet-a.maire-1': etat('fil de maire-1'), 'maire.taches.projet-a.maire-1': AVEC_TACHES },
  },
  // (c) le panneau à plusieurs maires : trois maires factices, le sélecteur à pastilles dans le chat du panneau.
  { nom: 'c-panneau-trois-maires', composant: 'panneau', sujets: { 'coeur.config': CONFIG_TROIS, 'maire.maires': TROIS(), ...FILS_TROIS } },
  {
    nom: 'c-panneau-trois-maires-attente',
    composant: 'panneau',
    sujets: { 'coeur.config': CONFIG_TROIS, 'maire.maires': TROIS({ travaille: true, taches: 2 }, { attend: true }), ...FILS_TROIS },
  },
];

// Un stockage de navigateur factice qui journalise : « lire <clé> », « ecrire <clé> », « retirer <clé> ».
function stockageJournal(init: Record<string, string>): { s: Stockage; ops: Set<string> } {
  const m = new Map(Object.entries(init));
  const ops = new Set<string>();
  return {
    ops,
    s: {
      getItem: (k) => (ops.add(`lire ${k}`), m.get(k) ?? null),
      setItem: (k, v) => void (ops.add(`ecrire ${k}`), m.set(k, v)),
      removeItem: (k) => void (ops.add(`retirer ${k}`), m.delete(k)),
    },
  };
}

const g = globalThis as { __sujets?: Record<string, unknown> };
function rendreScenario(rendu: Rendu, sc: Scenario): { html: string; stockage: string[] } {
  const { s, ops } = stockageJournal(sc.prefs ?? {});
  g.__sujets = sc.sujets;
  Object.defineProperty(globalThis, 'localStorage', { value: s, configurable: true });
  try {
    const type = sc.composant === 'onglet' ? rendu.onglets.maire : rendu.panneau;
    return { html: rendu.renderToStaticMarkup(rendu.createElement(type, sc.composant === 'panneau' ? { replier: undefined } : undefined)), stockage: [...ops].sort() };
  } finally {
    delete g.__sujets;
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}

// Rend la référence (objet JSON stable). `rendu` : le bundle de chargerRendu().
// #119 : `relancePermise` pose `relance_permise: true` dans chaque état de maire (`maire.etat*`) des scénarios, comme le serveur le publie clé `relance`
// allumée ; sans l'option, les états sont ceux d'avant (clé éteinte : le bouton « Relancer » n'est pas rendu).
export function capturerReference101(rendu: Rendu, o: { relancePermise?: boolean } = {}): Json {
  const rendus: Json = {};
  for (const sc0 of SCENARIOS) {
    const sc = o.relancePermise ? { ...sc0, sujets: Object.fromEntries(Object.entries(sc0.sujets).map(([k, v]) => [k, /^maire\.etat(\.|$)/.test(k) ? { ...(v as object), relance_permise: true } : v])) } : sc0;
    const { html, stockage } = rendreScenario(rendu, sc);
    rendus[sc.nom] = { composant: sc.composant, prefs: sc.prefs ?? {}, html, stockage };
  }
  const css = readFileSync(new URL('../web/maire.css', import.meta.url));
  return { base: '1fce26c', maire_css: { sha256: createHash('sha256').update(css).digest('hex'), octets: css.length }, rendus };
}

// ── Exception nommée et étroite de #110 (`sansBarre`) ───────────────────────────────────────────────────────────────
// La barre de gestes (web/gestes.tsx) remplace le bouton « interrompre » d'avant : un `<p class="interrompre">` posé au bas de la saisie,
// et seulement pendant un tour. Elle est rendue dès qu'un maire est choisi, en tête de la saisie. Les deux seuls éléments qui diffèrent
// de la référence sont donc ces deux paragraphes ; `sansBarre` retire EXACTEMENT l'un ou l'autre (jamais autre chose) et rend le nombre
// de retraits, que l'essai exige égal à un par rendu. Une différence ailleurs dans le balisage fait échouer la comparaison.
// `reference-101.json` n'est pas régénéré (il reste celui de `1fce26c`).
export const ANCIEN_INTERROMPRE = '<p class="interrompre"><button type="button" class="ghost" aria-label="interrompre le tour du maire">interrompre</button></p>';
// La barre d'aujourd'hui : un seul paragraphe, sans paragraphe imbriqué (au repos : trois boutons, ni confirmation ni erreur).
export const RE_BARRE = /<p class="interrompre" role="group" aria-label="gestes du terminal du maire">(?:(?!<\/?p[ >]).)*<\/p>/gs;
export function sansBarre(html: string, cote: 'avant' | 'maintenant'): { html: string; retraits: number } {
  if (cote === 'avant') {
    const morceaux = html.split(ANCIEN_INTERROMPRE);
    return { html: morceaux.join(''), retraits: morceaux.length - 1 };
  }
  let retraits = 0;
  return { html: html.replace(RE_BARRE, () => (retraits++, '')), retraits };
}

// ── Exception nommée et étroite de #116 (`sansRelance`), réduite par #119 ──
// #119 : le bouton n'est rendu que clé `relance` allumée (`relance_permise: true` dans l'état du maire). Clé ÉTEINTE, le rendu égale la référence
// SANS cette exception (`sansRelance(html).retraits === 0` pour chaque rendu) ; elle ne sert plus qu'aux essais clé ALLUMÉE.───────────────────────────────────────────────────────────
// Le bouton « Relancer » (web/relance.tsx) est un groupe nouveau sur la PAGE de l'onglet Maire, jamais dans le panneau : un `<p class="relance">`
// posé sous l'en-tête, rendu dès qu'un maire est choisi. Les rendus d'onglet de la référence en gagnent donc exactement un, ceux du panneau
// aucun. `sansRelance` retire EXACTEMENT ce paragraphe (jamais autre chose) et rend le nombre de retraits, que les essais exigent égal à un par
// rendu d'onglet (autant que de barres de gestes) et à zéro par rendu de panneau. Une différence ailleurs fait échouer la comparaison.
// `reference-101.json` n'est pas régénéré ; `maire.css` n'est pas touché (son empreinte reste celle de la base).
export const RE_RELANCE = /<p class="relance" role="group" aria-label="relance du maire">(?:(?!<\/?p[ >]).)*<\/p>/gs;
export function sansRelance(html: string): { html: string; retraits: number } {
  let retraits = 0;
  return { html: html.replace(RE_RELANCE, () => (retraits++, '')), retraits };
}
