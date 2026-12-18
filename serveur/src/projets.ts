// Les projets de l'instance (#96) : normalisation pure de la clé `projets` de config.json, avec sa validation.
// Page wiki : Conception, « Plusieurs projets et plusieurs maires ».
//
// Pure : pas de fichier, pas d'horloge, pas d'environnement. Les erreurs viennent d'une liste fermée de textes (ERREURS) qui
// nomment la clé et jamais la valeur : une config d'instance peut porter un chemin de socket, une commande d'accès ou un
// jeton, et un message d'erreur finit dans le journal et dans `coeur.config`.
import { posix } from 'node:path';
import type { MaireConfig, Projet } from './contrat.ts';
import type { ProjetVue } from './protocole.ts';

export const MAX_PROJETS = 16;
export const MAX_MAIRES_PAR_PROJET = 8;
export const MAX_MAIRES = 32;
export const MAX_RIGS = 64;
export const MAX_SOURCES = 16;
export const MAX_RACINES = 16;
export const RE_ID = /^[a-z][a-z0-9-]{0,23}$/; // projet et maire ; ni `_`, ni `.`, ni `/` (l'identité les utilise comme séparateurs)
// Premiers segments fixes des adresses `#maire/…` : jamais un id de projet. Une seule liste, que #93 lit.
export const RESERVES_ADRESSE: readonly string[] = ['citer', 'taches'];
export const PROJET_IMPLICITE = 'principal';
export const MAIRE_IMPLICITE = 'maire';
const CLES_PROJET = ['id', 'nom', 'maires', 'rigs', 'sources', 'racines'];
// Nom d'une source : celui que le module tickets exige (il sert de nom de fichier de cache).
const RE_NOM_SOURCE = /^[a-z][a-z0-9_-]{0,63}$/;
const RE_CONTROLE = /[\u0000-\u001f\u007f]/;

// La liste fermée : toute erreur de `normaliserProjets` est l'une de ces chaînes, telle quelle.
export const ERREURS = {
  liste: '`projets` doit être une liste de 1 à 16 projets',
  projet: '`projets` : chaque projet doit être un objet',
  cleProjet: '`projets` : clé inconnue dans un projet (admises : id, nom, maires, rigs, sources, racines)',
  idProjet: '`projets` : `id` de projet absent ou hors de ^[a-z][a-z0-9-]{0,23}$',
  reserve: '`projets` : id de projet réservé (`citer` et `taches` servent aux adresses du maire)',
  idProjetDouble: '`projets` : id de projet en double',
  nom: '`projets` : `nom` de projet doit être une chaîne de 1 à 80 caractères sans caractère de contrôle',
  maires: '`projets` : `maires` doit être une liste de 1 à 8 maires (un projet sans maire est refusé)',
  maire: '`projets` : chaque maire doit être un objet',
  idMaire: '`projets` : `id` de maire absent ou hors de ^[a-z][a-z0-9-]{0,23}$',
  idMaireDouble: '`projets` : id de maire en double dans un projet',
  tropDeMaires: '`projets` : 32 maires au plus pour l\'instance',
  champMaire: '`projets` : `api`, `city` et `modele` d\'un maire doivent être des chaînes',
  villes: '`projets` : `api` ou `city` différents entre maires (une instance sert une seule city)',
  session: '`projets` : deux maires suivent la même session (`api`, `city` et `modele` identiques)',
  rigs: '`projets` : `rigs` doit être une liste de 0 à 64 noms de rig (chaînes de 1 à 64 caractères sans caractère de contrôle)',
  rigDouble: '`projets` : un rig ne figure que dans un seul projet',
  sources: '`projets` : `sources` doit être une liste de 0 à 16 sources, chacune un objet à `nom` (^[a-z][a-z0-9_-]{0,63}$)',
  sourceDouble: '`projets` : un nom de source ne figure qu\'une fois dans toute la config',
  racines: '`projets` : `racines` doit être une liste de 0 à 16 chemins (chaînes non vides sans caractère de contrôle)',
  racineDouble: '`projets` : un chemin de racine ne figure que dans un seul projet',
  exclusionMaire: '`maire` et `projets` ensemble : choisir l\'une des deux',
  exclusionSources: '`tickets.sources` avec `projets` : les sources se déclarent dans chaque projet',
  exclusionRacines: '`documents.racines` avec `projets` : les racines se déclarent dans chaque projet',
} as const;

type Objet = Record<string, unknown>;
const objet = (v: unknown): v is Objet => typeof v === 'object' && v !== null && !Array.isArray(v);
const texte = (v: unknown, min: number, max: number): v is string => typeof v === 'string' && v.length >= min && v.length <= max && !RE_CONTROLE.test(v);

export interface Projets {
  projets: Projet[]; // vide si `erreurs` ne l'est pas : aucune liste à moitié bonne
  erreurs: string[]; // textes de ERREURS, sans doublon, dans l'ordre où les contrôles les rencontrent
}

// Rend les projets d'une config d'instance. Sans `projets` : le projet implicite `principal`, dont le seul maire est
// `maire` (section `maire` de la config, ou ses défauts) ; il porte tous les rigs, `tickets.sources` et
// `documents.racines`. Avec `projets` : la liste validée, ou `erreurs`.
export function normaliserProjets(config: Objet): Projets {
  if (config.projets === undefined) return { projets: [implicite(config)], erreurs: [] };
  const erreurs = new Set<string>();
  if (config.maire !== undefined) erreurs.add(ERREURS.exclusionMaire);
  if (objet(config.tickets) && config.tickets.sources !== undefined) erreurs.add(ERREURS.exclusionSources);
  if (objet(config.documents) && config.documents.racines !== undefined) erreurs.add(ERREURS.exclusionRacines);
  const brut = config.projets;
  if (!Array.isArray(brut) || brut.length < 1 || brut.length > MAX_PROJETS) {
    erreurs.add(ERREURS.liste);
    return { projets: [], erreurs: [...erreurs] };
  }

  const projets: Projet[] = [];
  const ids = new Set<string>();
  const rigs = new Set<string>();
  const sources = new Set<string>();
  const racines = new Set<string>();
  const sessions = new Set<string>();
  const villes = new Set<string>();
  let nbMaires = 0;
  for (const p of brut as unknown[]) {
    if (!objet(p)) {
      erreurs.add(ERREURS.projet);
      continue;
    }
    if (Object.keys(p).some((k) => !CLES_PROJET.includes(k))) erreurs.add(ERREURS.cleProjet);
    const id = typeof p.id === 'string' && RE_ID.test(p.id) ? p.id : undefined;
    if (id === undefined) erreurs.add(ERREURS.idProjet);
    else if (RESERVES_ADRESSE.includes(id)) erreurs.add(ERREURS.reserve);
    else if (ids.has(id)) erreurs.add(ERREURS.idProjetDouble);
    else ids.add(id);
    if (p.nom !== undefined && !texte(p.nom, 1, 80)) erreurs.add(ERREURS.nom);

    const maires: MaireConfig[] = [];
    if (!Array.isArray(p.maires) || p.maires.length < 1 || p.maires.length > MAX_MAIRES_PAR_PROJET) erreurs.add(ERREURS.maires);
    else {
      const dans = new Set<string>();
      for (const m of p.maires as unknown[]) {
        nbMaires += 1;
        if (!objet(m)) {
          erreurs.add(ERREURS.maire);
          continue;
        }
        if (typeof m.id !== 'string' || !RE_ID.test(m.id)) erreurs.add(ERREURS.idMaire);
        else if (dans.has(m.id)) erreurs.add(ERREURS.idMaireDouble);
        else dans.add(m.id);
        if (['api', 'city', 'modele'].some((k) => m[k] !== undefined && typeof m[k] !== 'string')) erreurs.add(ERREURS.champMaire);
        else {
          // Absent = vide : le cœur ne connaît pas les défauts du module maire (le module re-juge avec les siens).
          const [api, city, modele] = ['api', 'city', 'modele'].map((k) => String(m[k] ?? '').trim());
          villes.add(JSON.stringify([(api as string).replace(/\/+$/, ''), city]));
          const session = JSON.stringify([(api as string).replace(/\/+$/, ''), city, modele]);
          if (sessions.has(session)) erreurs.add(ERREURS.session);
          else sessions.add(session);
        }
        maires.push(m as MaireConfig);
      }
    }

    const rigsP = liste(p.rigs, MAX_RIGS, (r): r is string => texte(r, 1, 64), ERREURS.rigs, erreurs);
    for (const r of rigsP) {
      if (rigs.has(r)) erreurs.add(ERREURS.rigDouble);
      rigs.add(r);
    }
    const sourcesP = liste(p.sources, MAX_SOURCES, (s): s is Objet => objet(s) && typeof s.nom === 'string' && RE_NOM_SOURCE.test(s.nom), ERREURS.sources, erreurs);
    for (const s of sourcesP) {
      const nom = s.nom as string;
      if (sources.has(nom)) erreurs.add(ERREURS.sourceDouble);
      sources.add(nom);
    }
    const racinesP = liste(p.racines, MAX_RACINES, (r): r is string => texte(r, 1, 4096), ERREURS.racines, erreurs);
    for (const r of racinesP) {
      const k = cleRacine(r);
      if (racines.has(k)) erreurs.add(ERREURS.racineDouble);
      racines.add(k);
    }

    if (id !== undefined) {
      projets.push({ id, nom: typeof p.nom === 'string' ? p.nom : id, maires, rigs: rigsP, sources: sourcesP, racines: racinesP });
    }
  }
  if (nbMaires > MAX_MAIRES) erreurs.add(ERREURS.tropDeMaires);
  if (villes.size > 1) erreurs.add(ERREURS.villes);
  return erreurs.size ? { projets: [], erreurs: [...erreurs] } : { projets, erreurs: [] };
}

// Liste facultative (absente = vide) de 0 à `max` éléments tous valides ; sinon l'erreur est notée et la liste est vide.
function liste<T>(v: unknown, max: number, valide: (x: unknown) => x is T, erreur: string, erreurs: Set<string>): T[] {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > max || !v.every(valide)) {
    erreurs.add(erreur);
    return [];
  }
  return v as T[];
}

// Deux écritures d'un même chemin (`/a/b`, `/a//b/`, `/a/./b`) comptent pour un : comparaison lexicale, sans toucher au disque.
function cleRacine(chemin: string): string {
  const n = posix.normalize(chemin);
  return n.length > 1 ? n.replace(/\/+$/, '') : n;
}

// Le projet d'une config sans `projets` : ses clés viennent de la section `maire`, de `tickets.sources` et de `documents.racines`,
// que les modules jugent. Ici, rien n'est refusé : une section de module reste libre (forme-config.ts).
function implicite(config: Objet): Projet {
  const titre = typeof config.titre === 'string' ? config.titre.replace(new RegExp(RE_CONTROLE, 'g'), '').slice(0, 80) : '';
  const sources = objet(config.tickets) && Array.isArray(config.tickets.sources) ? config.tickets.sources.filter(objet) : [];
  const racines = objet(config.documents) && Array.isArray(config.documents.racines) ? config.documents.racines.filter((r): r is string => typeof r === 'string') : [];
  return {
    id: PROJET_IMPLICITE,
    nom: titre || 'cockpit',
    maires: [{ ...(objet(config.maire) ? config.maire : {}), id: MAIRE_IMPLICITE }],
    rigs: [],
    sources,
    racines,
    implicite: true,
  };
}

// Ce que la page reçoit (`coeur.config`, champ `projets`) : ids, noms, rigs, ids des maires. Rien d'autre.
export function vueProjets(projets: readonly Projet[]): ProjetVue[] {
  return projets.map((p) => ({ id: p.id, nom: p.nom, rigs: [...p.rigs], maires: p.maires.map((m) => m.id), ...(p.implicite && { implicite: true as const }) }));
}

// Gèle en profondeur (en place) ce qu'un module reçoit en lecture seule ; hote-module.ts l'applique à la copie venue de l'IPC.
export function geler<T>(v: T): T {
  if (typeof v === 'object' && v !== null && !Object.isFrozen(v)) {
    for (const x of Object.values(v)) geler(x);
    Object.freeze(v);
  }
  return v;
}
