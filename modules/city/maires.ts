// Les maires d'une instance (#94) : identités `<projet>/<maire>`, premier maire, rapprochement d'une valeur (`$GC_AGENT`,
// `$GC_TEMPLATE`, `gc.var.maire`) à un maire, lecture tolérante des projets d'une config brute pour la CLI.
// Pur : ni `node:`, ni horloge, ni environnement, ni fichier (l'environnement se passe en argument).
//
// Ce fichier est COPIÉ À L'IDENTIQUE dans `modules/planches/`, `modules/questions/` et `modules/city/` : un module n'importe
// ni du cœur ni d'un autre module (il vit, installé, loin du dépôt). `serveur/test/maires-copies.test.ts` vérifie que les
// trois copies sont égales à l'octet et que les constantes sont celles du cœur (`serveur/src/projets.ts`) et du module maire
// (`modules/maire/identite.ts`, `DEFAUTS.modele`). Une modification se fait donc dans les trois copies, ou dans aucune.
// Page wiki : Conception, « Plusieurs projets et plusieurs maires ».

// ── Copies de grammaire (gardées égales par serveur/test/maires-copies.test.ts) ────────────────────
export const RE_ID = /^[a-z][a-z0-9-]{0,23}$/; // id de projet ou de maire : ni `_`, ni `.`, ni `/` (séparateurs de l'identité)
export const RE_IDENTITE = /^[a-z][a-z0-9-]{0,23}\/[a-z][a-z0-9-]{0,23}$/; // 49 caractères au plus
export const RESERVES_ADRESSE: readonly string[] = ['citer', 'taches']; // premiers segments fixes des adresses `#maire/…`
export const PROJET_IMPLICITE = 'principal';
export const MAIRE_IMPLICITE = 'maire';
export const HISTORIQUE = `${PROJET_IMPLICITE}/${MAIRE_IMPLICITE}`; // l'identité d'avant #93
export const MODELE_DEFAUT = 'mayor'; // `DEFAUTS.modele` du module maire : le modèle d'un maire qui n'en déclare pas
export const MAX_VALEUR = 128; // au-delà, une valeur à rapprocher n'est jamais un nom de modèle

// ── Types ───────────────────────────────────────────────────────────────────────────────────────
// Ce que ce fichier lit d'un projet du cœur (`Projet` de contrat.ts) : un sous-ensemble structurel.
export interface MaireLu {
  readonly id: string;
  readonly modele?: string;
}
export interface ProjetLu {
  readonly id: string;
  readonly nom?: string;
  readonly maires: readonly MaireLu[];
  readonly rigs?: readonly string[];
  readonly implicite?: true;
}
export interface Decoupe {
  projet: string;
  maire: string;
}
// Résultat d'un rapprochement : l'identité, ou `inconnu` (aucun maire), ou `ambigu` (plusieurs maires).
export type Rapprochement = { identite: string } | 'inconnu' | 'ambigu';
export interface MaireDeChaine {
  identite: string | null; // `null` seulement si l'instance n'a aucun maire lisible
  parDefaut: boolean; // repli : la valeur ne désigne aucun maire
  sansProjet: boolean; // repli sur le premier maire du premier projet : le rig n'a pas de projet
}

const CONTROLE = /[\u0000-\u001f\u007f]/;
const objet = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const idValide = (v: unknown): v is string => typeof v === 'string' && RE_ID.test(v);

// ── Identités ───────────────────────────────────────────────────────────────────────────────────
interface Entree {
  identite: string;
  projet: string;
  maire: string;
  modele: string; // modèle effectif : celui du maire, rogné, sinon MODELE_DEFAUT
}

// Tous les maires lisibles, dans l'ordre de la config : un id hors grammaire, un projet réservé ou un doublon est sauté
// (lecture tolérante : le cœur les refuse déjà, un contexte factice peut les porter).
function entrees(projets: readonly ProjetLu[]): Entree[] {
  const vues = new Set<string>();
  const sortie: Entree[] = [];
  for (const p of Array.isArray(projets) ? projets : []) {
    if (!objet(p) || !idValide(p.id) || RESERVES_ADRESSE.includes(p.id) || !Array.isArray(p.maires)) continue;
    for (const m of p.maires) {
      if (!objet(m) || !idValide(m.id)) continue;
      const identite = `${p.id}/${m.id}`;
      if (vues.has(identite)) continue;
      vues.add(identite);
      const modele = typeof m.modele === 'string' ? m.modele.trim() : '';
      sortie.push({ identite, projet: p.id, maire: m.id, modele: modele === '' ? MODELE_DEFAUT : modele });
    }
  }
  return sortie;
}

export const identites = (projets: readonly ProjetLu[]): string[] => entrees(projets).map((e) => e.identite);

// D-1 : plusieurs maires = au moins deux identités. Sinon tout se comporte comme avant #94.
export const plusieurs = (projets: readonly ProjetLu[]): boolean => entrees(projets).length >= 2;

// Le premier maire du premier projet ; `null` sans aucun maire lisible.
export const premier = (projets: readonly ProjetLu[]): string | null => entrees(projets)[0]?.identite ?? null;

// Le premier maire du premier projet qui liste ce rig ; `null` si aucun projet ne le liste (le projet implicite ne liste aucun rig).
export function premierDuRig(projets: readonly ProjetLu[], rig: unknown): string | null {
  const projet = projetDuRig(projets, rig);
  return projet === null ? null : (entrees(projets).find((e) => e.projet === projet)?.identite ?? null);
}

function projetDuRig(projets: readonly ProjetLu[], rig: unknown): string | null {
  if (typeof rig !== 'string' || rig === '') return null;
  const lisibles = new Set(entrees(projets).map((e) => e.projet));
  for (const p of Array.isArray(projets) ? projets : []) {
    if (objet(p) && typeof p.id === 'string' && lisibles.has(p.id) && Array.isArray(p.rigs) && p.rigs.includes(rig)) return p.id;
  }
  return null;
}

// Sépare une identité ; `null` si ce n'est pas une identité (grammaire, id de projet réservé, non-chaîne).
export function decouper(identite: unknown): Decoupe | null {
  if (typeof identite !== 'string' || !RE_IDENTITE.test(identite)) return null;
  const [projet, maire] = identite.split('/') as [string, string];
  return RESERVES_ADRESSE.includes(projet) ? null : { projet, maire };
}

// L'identité est-elle celle d'un maire de cette config ?
export const connue = (identite: unknown, projets: readonly ProjetLu[]): boolean => typeof identite === 'string' && entrees(projets).some((e) => e.identite === identite);

// `<maire> · <nom du projet>`, pour les journaux et les CLI : des identités et des noms, jamais une valeur de config.
// Une identité inconnue de la config se rend telle quelle si elle a la forme d'une identité, sinon par un texte fixe.
export function nomMaire(identite: unknown, projets: readonly ProjetLu[]): string {
  const d = decouper(identite);
  if (d === null) return 'maire inconnu';
  const p = (Array.isArray(projets) ? projets : []).find((x) => objet(x) && x.id === d.projet);
  const nom = p && typeof p.nom === 'string' && p.nom.length >= 1 && p.nom.length <= 80 && !CONTROLE.test(p.nom) ? p.nom : d.projet;
  return entrees(projets).some((e) => e.identite === identite) ? `${d.maire} · ${nom}` : String(identite);
}

// ── Rapprochement d'une valeur à un maire (D-2) ─────────────────────────────────────────────────
// Les identités des maires que cette valeur désigne : d'abord celles dont le modèle égale la valeur entière ; si aucune, celles
// dont le modèle égale son dernier segment après `/` (`<rig>/<modele>`). L'`id` d'un maire ne compte pas. Comparaison exacte
// (majuscules comprises). Une valeur vide, non textuelle, de plus de 128 caractères ou à caractère de contrôle ne désigne personne.
function correspondants(valeur: unknown, tous: readonly Entree[]): string[] {
  if (typeof valeur !== 'string' || valeur === '' || valeur.length > MAX_VALEUR || CONTROLE.test(valeur)) return [];
  const entier = tous.filter((e) => e.modele === valeur);
  if (entier.length > 0) return entier.map((e) => e.identite);
  const segment = valeur.slice(valeur.lastIndexOf('/') + 1);
  return segment === valeur ? [] : tous.filter((e) => e.modele === segment).map((e) => e.identite);
}

// Un seul résultat → l'identité ; zéro → `inconnu` ; plus d'un → `ambigu`. Une config à un seul maire (BR-4) : ce maire, sans
// correspondance exigée, quelle que soit la valeur. Rien n'est jamais deviné entre plusieurs maires.
export function rapprocher(valeur: unknown, projets: readonly ProjetLu[]): Rapprochement {
  const tous = entrees(projets);
  if (tous.length === 1) return { identite: (tous[0] as Entree).identite };
  const trouves = correspondants(valeur, tous);
  if (trouves.length === 1) return { identite: trouves[0] as string };
  return trouves.length === 0 ? 'inconnu' : 'ambigu';
}

// Le maire de la session d'une CLI : `GC_AGENT` d'abord ; s'il ne désigne personne (`inconnu`), `GC_TEMPLATE` de la même façon ;
// un `ambigu` s'arrête là (on ne passe pas à la variable suivante).
export function deSession(env: Readonly<Record<string, string | undefined>>, projets: readonly ProjetLu[]): Rapprochement {
  const premierEssai = rapprocher(objet(env) ? env.GC_AGENT : undefined, projets);
  if (premierEssai !== 'inconnu') return premierEssai;
  return rapprocher(objet(env) ? env.GC_TEMPLATE : undefined, projets);
}

// Le maire d'une chaîne (BR-26 à BR-28, D-3) : `valeur` est le `gc.var.maire` de la racine, `rig` le rig de la chaîne.
// - une valeur qui désigne exactement un maire → ce maire ;
// - plusieurs (même modèle dans deux projets) → on ne garde que ceux du projet du rig ; un seul reste → lui ; sinon « manque » ;
// - « manque » (inconnue, vide, trop longue, ambiguë non levée) → repli : le premier maire du projet du rig, sinon le premier
//   maire du premier projet (`sansProjet`), avec `parDefaut`.
// Une config à un seul maire : ce maire, sans repli ni marque (rien n'est affiché à un maire).
export function deChaine(valeur: unknown, rig: unknown, projets: readonly ProjetLu[]): MaireDeChaine {
  const tous = entrees(projets);
  if (tous.length === 0) return { identite: null, parDefaut: false, sansProjet: false };
  if (tous.length === 1) return { identite: (tous[0] as Entree).identite, parDefaut: false, sansProjet: false };
  let trouves = correspondants(valeur, tous);
  if (trouves.length > 1) {
    const projet = projetDuRig(projets, rig);
    trouves = projet === null ? [] : trouves.filter((i) => i.startsWith(`${projet}/`));
  }
  if (trouves.length === 1) return { identite: trouves[0] as string, parDefaut: false, sansProjet: false };
  const duRig = premierDuRig(projets, rig);
  if (duRig !== null) return { identite: duRig, parDefaut: true, sansProjet: false };
  return { identite: (tous[0] as Entree).identite, parDefaut: true, sansProjet: true };
}

// ── Lecture tolérante d'une config brute (CLI) ──────────────────────────────────────────────────
// La CLI lit `config.json` sans passer par le cœur : elle n'en refuse rien (ce n'est pas son rôle) et ne lève jamais.
// - sans `projets` : le projet implicite, dont le seul maire est `maire` (son `modele` vient de la section `maire`) ;
// - `projets` mal formé au point que le cœur l'ignorerait (pas une liste, aucun projet lisible) : le projet implicite ;
// - sinon les projets et maires aux ids valides, dans l'ordre (un projet sans maire lisible est sauté).
export function projetsDeConfig(config: unknown): ProjetLu[] {
  const c = objet(config) ? config : {};
  const lus = Array.isArray(c.projets) ? lire(c.projets) : [];
  return lus.length > 0 ? lus : [implicite(c)];
}

function implicite(config: Record<string, unknown>): ProjetLu {
  const titre = typeof config.titre === 'string' ? config.titre.replace(new RegExp(CONTROLE, 'g'), '').slice(0, 80) : '';
  const modele = objet(config.maire) && typeof config.maire.modele === 'string' ? config.maire.modele : undefined;
  return { id: PROJET_IMPLICITE, nom: titre || 'cockpit', maires: [{ id: MAIRE_IMPLICITE, ...(modele !== undefined && { modele }) }], rigs: [], implicite: true };
}

function lire(brut: readonly unknown[]): ProjetLu[] {
  const ids = new Set<string>();
  const projets: ProjetLu[] = [];
  for (const p of brut) {
    if (!objet(p) || !idValide(p.id) || RESERVES_ADRESSE.includes(p.id) || ids.has(p.id)) continue;
    const dans = new Set<string>();
    const maires: MaireLu[] = [];
    for (const m of Array.isArray(p.maires) ? (p.maires as unknown[]) : []) {
      if (!objet(m) || !idValide(m.id) || dans.has(m.id)) continue;
      dans.add(m.id);
      maires.push({ id: m.id, ...(typeof m.modele === 'string' && { modele: m.modele }) });
    }
    if (maires.length === 0) continue;
    ids.add(p.id);
    const nom = typeof p.nom === 'string' && p.nom.length >= 1 && p.nom.length <= 80 && !CONTROLE.test(p.nom) ? p.nom : p.id;
    const rigs = (Array.isArray(p.rigs) ? (p.rigs as unknown[]) : []).filter((r): r is string => typeof r === 'string' && r.length >= 1 && r.length <= 64 && !CONTROLE.test(r));
    projets.push({ id: p.id, nom, maires, rigs });
  }
  return projets;
}
