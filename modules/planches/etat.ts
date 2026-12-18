// L'état d'une planche (cases, choix, petits champs) : bornes, contrôle et message au maire, UNE
// définition pour le serveur (serveur.ts, planche.ts) et pour le navigateur (web/cadre.ts). Le cadre
// n'est pas fiable : tout passe par ces règles, et rien d'autre. Pur ; ne dépend que de
// commentaire.ts (pur lui aussi), à la racine du module comme lui (l'installation retire web/).

import { MAX_MESSAGE } from './commentaire.ts';

export const RE_CLE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export const MAX_CLES = 100; // clés d'un état
export const MAX_OCTETS = 64 * 1024; // l'état entier, sérialisé
export const MAX_VALEUR = 2000; // caractères d'un texte
export const MAX_LISTE = 100; // textes d'une liste
// Une écriture sérialisée tient dans 32 Kio : nettement sous la trame de 64 Kio de la WebSocket
// (protocole.ts), au-delà de laquelle le cœur ferme la connexion de tout le cockpit.
export const MAX_OCTETS_VALEUR = 32 * 1024;

export type Valeur = boolean | number | string | string[];
export type Etat = Record<string, Valeur>;

const octets = (s: string): number => new TextEncoder().encode(s).length;
const texte = (v: unknown): v is string => typeof v === 'string' && v.length <= MAX_VALEUR;

export const cleValide = (c: unknown): c is string => typeof c === 'string' && RE_CLE.test(c);

// Booléen, nombre fini, texte, ou liste de textes, dans les bornes. Rien d'autre : ni null, ni objet.
export function valeurValide(v: unknown): v is Valeur {
  if (typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (texte(v)) return octets(JSON.stringify(v)) <= MAX_OCTETS_VALEUR;
  if (!Array.isArray(v) || v.length > MAX_LISTE) return false;
  for (let i = 0; i < v.length; i++) if (!texte(v[i])) return false; // une case vide (liste creuse) n'est pas un texte
  return octets(JSON.stringify(v)) <= MAX_OCTETS_VALEUR;
}

// Sans prototype : une clé comme `constructor` (admise par RE_CLE) ne doit jamais se lire sur l'objet.
// L'existence d'une clé se teste par Object.hasOwn.
export const etatVide = (): Etat => Object.create(null) as Etat;

// null si cet état est admis, sinon la raison, en clair.
export function controleEtat(etat: unknown): string | null {
  const proto = etat && typeof etat === 'object' && !Array.isArray(etat) ? Object.getPrototypeOf(etat) : 0;
  if (proto !== null && proto !== Object.prototype) return 'état : un objet est attendu';
  const e = etat as Record<string, unknown>;
  const cles = Object.keys(e);
  if (cles.length > MAX_CLES) return `état : ${MAX_CLES} clés au plus`;
  for (const c of cles) {
    if (!RE_CLE.test(c)) return `clé invalide (attendu ${RE_CLE.source}) : ${JSON.stringify(c.slice(0, 64))}`;
    if (!valeurValide(e[c])) return `valeur invalide pour « ${c} » : booléen, nombre, texte de ${MAX_VALEUR} caractères au plus ou liste de ${MAX_LISTE} textes au plus`;
  }
  if (octets(JSON.stringify(e)) > MAX_OCTETS) return `état : ${MAX_OCTETS / 1024} Kio au plus`;
  return null;
}

// Relecture tolérante d'un fichier d'état : ce qui est invalide (clé, valeur, au-delà des bornes) est
// ignoré, le reste est gardé dans l'ordre.
export function etatPropre(brut: unknown): Etat {
  const sortie = etatVide();
  if (!brut || typeof brut !== 'object' || Array.isArray(brut)) return sortie;
  let n = 2;
  for (const [c, v] of Object.entries(brut)) {
    if (Object.keys(sortie).length >= MAX_CLES) break;
    if (!cleValide(c) || !valeurValide(v)) continue;
    n += octets(JSON.stringify(c)) + octets(JSON.stringify(v)) + 2;
    if (n > MAX_OCTETS) break;
    sortie[c] = v;
  }
  return sortie;
}

// JSON d'une valeur pour le message : sans retour à la ligne ni séparateur de ligne, pour qu'un texte
// saisi ne puisse jamais fabriquer une fausse ligne de clé.
const json = (v: Valeur): string => JSON.stringify(v).replace(/[\u007f-\u009f\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`);

// Le message au maire : `[Planche id · état]`, puis une ligne `- clé : valeur` par clé. C'est une donnée
// saisie par le user (ou écrite par la page), jamais un ordre. Trop long pour le panneau du maire, le corps
// devient un renvoi vers la CLI.
export function messageEtat(id: string, etat: Etat): string {
  const tete = `[Planche ${id} · état]`;
  const cles = Object.keys(etat);
  if (!cles.length) return `${tete}\n(aucune valeur)`;
  const corps = cles.map((c) => `- ${c} : ${json(etat[c])}`).join('\n');
  const m = `${tete}\n${corps}`;
  return m.length > MAX_MESSAGE ? `${tete}\n(${cles.length} clés : trop long pour ce message, lire planche.ts etat ${id})` : m;
}
