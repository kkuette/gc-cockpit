// Liste des maires côté page (#93), sans React ni DOM : validation défensive de `maire.maires`, groupes par projet, pastilles
// d'attente, adresses (`#maire/<projet>/<maire>`…), noms de sujets et clés de stockage par maire. Testé sous node (test/roster.test.ts).
//
// Une page n'importe de `../identite.ts` que des TYPES : la grammaire d'une identité est recopiée ici (RE_ID_LOCAL, HISTO) et
// `test/roster.test.ts` vérifie que chaque copie est égale à l'original, comme `identite.test.ts` le fait pour le cœur.
//
// Vocabulaire : une identité est `<projet>/<maire>`. L'identité « explicite » est toute identité sauf l'historique `principal/maire` ;
// pour l'historique (config d'avant #93), la page garde les noms de sujets, les adresses, les clés de stockage et les trames
// d'origine : partout ici, `null` (ou l'historique lui-même) désigne ce maire d'origine.
import type { ListeMaires, MaireVue, ProjetListe } from '../identite.ts';
import { citationDepuis } from './fil.ts';

export type { ListeMaires, MaireVue, ProjetListe };

// ── Copies de la grammaire (gardées égales par test/roster.test.ts) ─────────────────────────────────
export const RE_ID_LOCAL = /^[a-z][a-z0-9-]{0,23}$/;
export const HISTO = 'principal/maire';
const MAX_MAIRES = 64; // le cœur en admet 32 au plus : au-delà, la valeur n'est pas crue
const RE_AGENT = /^[A-Za-z0-9_-]{1,64}$/;

// ── Stockage du navigateur (D-8) ────────────────────────────────────────────────────────────────────
export const CLE_BROUILLON_BASE = 'gc-cockpit.maire.brouillon'; // l'historique garde cette clé ; un maire explicite : `<clé>:<identité>`
export const CLE_CHOISI = 'gc-cockpit.maire.choisi';
type Stockage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export const estHisto = (identite: string | null | undefined): boolean => identite == null || identite === HISTO;
// L'identité à passer aux commandes et aux noms de sujets : `null` pour l'historique (rien de nouveau ne sort de la page).
export const explicite = (identite: string | null | undefined): string | null => (estHisto(identite) ? null : (identite as string));

export const cleBrouillon = (identite: string | null | undefined): string => (estHisto(identite) ? CLE_BROUILLON_BASE : `${CLE_BROUILLON_BASE}:${identite as string}`);

// Le maire consulté en dernier : écrit seulement quand le sélecteur existe ; absent, illisible ou refusé = aucun.
export function lireChoisi(s: Stockage | undefined): string | null {
  try {
    const v = s?.getItem(CLE_CHOISI);
    return typeof v === 'string' && v ? v : null;
  } catch {
    return null;
  }
}
export function ecrireChoisi(s: Stockage | undefined, identite: string | null): void {
  try {
    if (identite) s?.setItem(CLE_CHOISI, identite);
    else s?.removeItem(CLE_CHOISI);
  } catch {
    /* stockage refusé : le dernier maire consulté n'est pas retenu */
  }
}

// ── Noms de sujets et adresses ──────────────────────────────────────────────────────────────────────
// `base` : le nom complet du sujet d'origine (`maire.etat`). Nu pour l'historique, sinon `<base>.<projet>.<maire>`.
export function sujetPage(base: string, identite: string | null | undefined): string {
  return estHisto(identite) ? base : `${base}.${(identite as string).replace('/', '.')}`;
}
export const adresseMaire = (identite: string | null | undefined): string => (estHisto(identite) ? '#maire' : `#maire/${identite as string}`);
export const adresseTaches = (identite: string | null | undefined): string => (estHisto(identite) ? '#maire/taches' : `#maire/${identite as string}/taches`);
export const adresseAgent = (identite: string | null | undefined, agent: string): string => (estHisto(identite) ? `#maire-agent/${agent}` : `#maire-agent/${identite as string}/${agent}`);

const objet = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// Les arguments d'une commande vers un maire (BR-023) : `maire: <identité>` pour une identité explicite, rien de plus pour
// l'historique (`null` : trames d'origine, octet pour octet). Un champ `maire` déjà là est écrasé : la page ne laisse pas un
// argument choisir un autre maire que celui du contexte.
export const avecMaire = (identite: string | null, args: unknown): unknown => (identite === null ? args : { ...(objet(args) ? args : {}), maire: identite });

// ── Champs nouveaux de `maire.maires` (#101, D-1) ───────────────────────────────────────────────────
const MAX_ACTIVITE = 120; // copie de `MAX_ACTIVITE` de identite.ts (gardée égale par test/roster.test.ts)
const MAX_EPOQUE = 64;
const CONTROLES = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/gu;
const GENRES = ['travail', 'question', 'approbation'] as const;

// `{ genre, texte }` : genre de la liste fermée, texte chaîne dont les contrôles deviennent des espaces, recoupé à 120 code points.
// `travail` admet un texte vide (le maire réfléchit) ; question et approbation sans texte ne disent rien : ignorées. Sinon `null`.
function lireActivite(v: unknown): MaireVue['activite'] | null {
  if (!objet(v) || typeof v.texte !== 'string') return null;
  const genre = GENRES.find((g) => g === v.genre);
  if (!genre) return null;
  const texte = Array.from(v.texte.replace(CONTROLES, ' ').replace(/\s+/gu, ' ').trim()).slice(0, MAX_ACTIVITE).join('').trimEnd();
  if (texte === '' && genre !== 'travail') return null;
  return { genre, texte };
}
// `{ n, e }` : `n` entier ≥ 0, époque `e` chaîne non vide de 64 caractères au plus. Sinon `null`.
function lireMessages(v: unknown): MaireVue['messages'] | null {
  if (!objet(v) || typeof v.n !== 'number' || !Number.isSafeInteger(v.n) || v.n < 0) return null;
  if (typeof v.e !== 'string' || v.e === '' || v.e.length > MAX_EPOQUE) return null;
  return { n: v.n, e: v.e };
}

// ── La liste ────────────────────────────────────────────────────────────────────────────────────────
// `maire.maires` jugé avant tout usage : une valeur absente, mal formée, avec une identité qui n'est pas `<projet>/<maire>`, un
// doublon ou trop de maires n'est PAS crue en partie : tout est refusé (`null` = la page se tient en mode « un maire », celui d'origine).
export function lireListe(v: unknown): ListeMaires | null {
  if (!objet(v) || !Array.isArray(v.projets)) return null;
  const vus = new Set<string>();
  const projets: ProjetListe[] = [];
  for (const p of v.projets as unknown[]) {
    if (!objet(p) || typeof p.id !== 'string' || !RE_ID_LOCAL.test(p.id) || !Array.isArray(p.maires)) return null;
    const maires: MaireVue[] = [];
    for (const m of p.maires as unknown[]) {
      if (!objet(m) || typeof m.maire !== 'string' || !RE_ID_LOCAL.test(m.maire)) return null;
      const id = `${p.id}/${m.maire}`;
      if (m.id !== id || vus.has(id) || p.id === 'citer' || p.id === 'taches') return null;
      vus.add(id);
      if (vus.size > MAX_MAIRES) return null;
      const n = typeof m.taches === 'number' && Number.isFinite(m.taches) && m.taches > 0 ? Math.floor(m.taches) : 0;
      const vue: MaireVue = { id, maire: m.maire, attend: m.attend === true, travaille: m.travaille === true, taches: n };
      // Champs de #101 : facultatifs, et un champ mal formé est ignoré SANS refuser la liste (EX-021, BR-011).
      const activite = lireActivite(m.activite);
      if (activite) vue.activite = activite;
      if (typeof m.dernier === 'number' && Number.isSafeInteger(m.dernier) && m.dernier >= 0) vue.dernier = m.dernier;
      const messages = lireMessages(m.messages);
      if (messages) vue.messages = messages;
      maires.push(vue);
    }
    projets.push({ id: p.id, nom: typeof p.nom === 'string' && p.nom.trim() ? p.nom.slice(0, 80) : p.id, maires });
  }
  return vus.size ? { projets } : null;
}

export const tous = (liste: ListeMaires | null): MaireVue[] => (liste ? liste.projets.flatMap((p) => p.maires) : []);
export const connue = (liste: ListeMaires | null, identite: string | null | undefined): boolean => identite != null && tous(liste).some((m) => m.id === identite);
// D-9 : le sélecteur (et les titres de projet) n'existe qu'avec au moins deux maires ; un seul maire explicite : page sans sélecteur.
// Revue de #93 (F-1) : sur une config à projets explicites, rien ne se monte avant l'arrivée de `maire.maires`. Monté plus tôt, le
// chat serait celui du maire d'origine : une adresse `#maire/citer/<texte>` et le brouillon iraient sous sa clé, qu'aucun maire ne lit.
export const pretAMonter = (projetsExplicites: boolean, liste: ListeMaires | null): boolean => !projetsExplicites || liste !== null;

export const avecSelecteur = (liste: ListeMaires | null): boolean => tous(liste).length >= 2;

// Les projets qui ont au moins un maire, dans l'ordre de la config.
export const groupes = (liste: ListeMaires | null): ProjetListe[] => (liste ? liste.projets.filter((p) => p.maires.length > 0) : []);

// Pastilles d'attente (BR-021) : les maires qui attendent une réponse, et par projet le nombre de ceux qui attendent (absent à 0).
export function pastilles(liste: ListeMaires | null): { maire: Set<string>; projet: Map<string, number> } {
  const maire = new Set<string>();
  const projet = new Map<string, number>();
  for (const p of liste?.projets ?? []) {
    for (const m of p.maires) {
      if (!m.attend) continue;
      maire.add(m.id);
      projet.set(p.id, (projet.get(p.id) ?? 0) + 1);
    }
  }
  return { maire, projet };
}

// Le maire de la page : l'adresse si elle en nomme un connu, sinon le dernier consulté s'il existe encore, sinon le premier de la
// config. `null` sans liste (mode « un maire »). Une identité inconnue (adresse ou stockage) n'est jamais retenue.
export function choixInitial(adresse: string | null | undefined, retenu: string | null | undefined, liste: ListeMaires | null): string | null {
  if (connue(liste, adresse)) return adresse as string;
  if (connue(liste, retenu)) return retenu as string;
  return tous(liste)[0]?.id ?? null;
}

// D-6 : `#maire/taches` mène aux tâches du maire choisi s'il en a, sinon à celles du premier maire (ordre de la config) qui en a,
// sinon au choisi. Le bandeau n'a qu'une ancre statique : la page choisit.
export function tachesCible(choisi: string | null, liste: ListeMaires | null): string | null {
  const tout = tous(liste);
  if (choisi !== null && (tout.find((m) => m.id === choisi)?.taches ?? 0) > 0) return choisi;
  return tout.find((m) => m.taches > 0)?.id ?? choisi;
}

// ── Adresses ────────────────────────────────────────────────────────────────────────────────────────
export interface Adresse {
  genre: 'maire' | 'taches' | 'citer' | 'agent';
  identite: string | null; // l'identité nommée par l'adresse, connue de la liste ; `null` : l'adresse n'en nomme pas
  texte?: string; // citer : la citation toute faite (citationDepuis), absente si le texte est vide ou mal encodé
  agent?: string; // agent : l'identifiant du sous-agent
  inconnue?: true; // une identité nommée absente de la liste : la page ouvre `#maire`
}

const RE_MAIRE = /^#maire\/([a-z][a-z0-9-]*)\/([a-z][a-z0-9-]*)(\/taches)?$/;
const RE_AGENT_EXPLICITE = /^#maire-agent\/([a-z][a-z0-9-]*)\/([a-z][a-z0-9-]*)\/([A-Za-z0-9_-]+)$/;

// Lit une adresse `#maire…` ou `#maire-agent…` (`null` : pas la nôtre). Ordre (BR-022) : les littéraux `citer` et `taches` d'abord, jamais
// pris pour un projet (la grammaire les interdit) ; ensuite `<projet>/<maire>` cherché dans la liste ; une identité inconnue vaut `#maire`.
export function analyser(hash: string, liste: ListeMaires | null): Adresse | null {
  if (hash === '#maire') return { genre: 'maire', identite: null };
  if (hash.startsWith('#maire/citer/')) {
    const texte = citationDepuis(hash);
    return { genre: 'citer', identite: null, ...(texte === null ? {} : { texte }) };
  }
  if (hash === '#maire/taches') return { genre: 'taches', identite: null };
  let m = RE_MAIRE.exec(hash);
  if (hash.startsWith('#maire/')) {
    const id = m ? `${m[1]}/${m[2]}` : '';
    if (m && connue(liste, id)) return { genre: m[3] ? 'taches' : 'maire', identite: id };
    return { genre: 'maire', identite: null, inconnue: true };
  }
  if (hash.startsWith('#maire-agent/')) {
    const nu = hash.slice('#maire-agent/'.length);
    if (RE_AGENT.test(nu)) return { genre: 'agent', identite: null, agent: nu };
    m = RE_AGENT_EXPLICITE.exec(hash);
    const id = m ? `${m[1]}/${m[2]}` : '';
    if (m && connue(liste, id)) return { genre: 'agent', identite: id, agent: m[3] };
    return { genre: 'agent', identite: null, inconnue: true };
  }
  return null;
}

// Le maire que l'adresse vise, étant donné le maire choisi : celui qu'elle nomme, sinon (`#maire/taches`) la cible des tâches (D-6),
// sinon `choisi`. Sert à `taches.tsx` : seul le bloc du maire visé consomme l'adresse.
export function visee(a: Adresse, choisi: string | null, liste: ListeMaires | null): string | null {
  if (a.identite !== null) return a.identite;
  return a.genre === 'taches' ? tachesCible(choisi, liste) : choisi;
}
