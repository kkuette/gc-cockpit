// Filtre de projet commun à la page (#95) : une seule valeur par navigateur, partagée par tous les onglets, retenue dans
// `localStorage` (sous try/catch : un stockage absent ou qui lève laisse la page marcher, avec la valeur en mémoire).
// Logique pure et petit magasin, sans React ni DOM : testés sous node (web/test/filtre-projet.test.ts). Le composant
// `PucesProjet` et les crochets `useFiltreProjet` / `useComptesProjet` (puces-projet.tsx) ne font que s'y brancher.
// Page wiki : Conception, « Plusieurs projets et plusieurs maires ».
import type { ProjetVue } from '../../../serveur/src/protocole.ts';
import type { Stockage } from '../largeur.ts';

export const TOUS = '*'; // « tous les projets » : jamais un id de projet (RE_ID commence par une lettre)
export const SANS_PROJET = '-'; // « sans projet » : idem
export const CLE_PROJET = 'gc-cockpit.projet';
const MAX_RETENU = 32;
const RE_RETENU = /^(?:[a-z][a-z0-9-]{0,23}|\*|-)$/;

export interface Groupe {
  id: string; // TOUS, un id de projet, ou SANS_PROJET
  nom: string; // libellé : « tous », le `nom` du projet, « sans projet »
  compte: number;
}
export type Comptes = Readonly<Record<string, number>>;

// Le projet implicite (config sans `projets`, ou serveur d'avant #96) : aucune rangée.
const implicite = (projets: readonly ProjetVue[]): boolean => projets.length === 1 && projets[0]?.implicite === true;

// Le groupe d'un élément : l'id de son projet si la config le connaît, sinon « sans projet » (BR-28 : champ absent, nul,
// non textuel ou inconnu). Sur le projet implicite, tout élément `principal` appartient à ce projet.
export function groupeDe(projet: unknown, projets: readonly ProjetVue[]): string {
  return typeof projet === 'string' && projets.some((p) => p.id === projet) ? projet : SANS_PROJET;
}

// Nombre d'éléments par groupe (projet ou « sans projet ») : seuls les groupes non vides ont une clé.
export function compter(valeurs: Iterable<unknown>, projets: readonly ProjetVue[]): Record<string, number> {
  const comptes: Record<string, number> = {};
  for (const v of valeurs) {
    const g = groupeDe(v, projets);
    comptes[g] = (comptes[g] ?? 0) + 1;
  }
  return comptes;
}

// Les groupes d'un onglet, dans l'ordre : « tous » (la somme), un par projet dans l'ordre de la config (même à zéro), puis
// « sans projet » seulement s'il a des éléments (BR-1). `comptes` : ce que chaque contributeur monté sur l'onglet a déclaré ;
// aucun contributeur, aucun groupe (l'onglet n'a rien à filtrer).
export function groupes(projets: readonly ProjetVue[], comptes: readonly Comptes[]): Groupe[] {
  if (!comptes.length) return [];
  const de = (id: string) => comptes.reduce((s, c) => s + (Object.hasOwn(c, id) && Number.isFinite(c[id]) && (c[id] as number) > 0 ? Math.floor(c[id] as number) : 0), 0);
  const parProjet = projets.map((p) => ({ id: p.id, nom: p.nom, compte: de(p.id) }));
  const sans = de(SANS_PROJET);
  const liste = [...parProjet, ...(sans > 0 ? [{ id: SANS_PROJET, nom: 'sans projet', compte: sans }] : [])];
  return [{ id: TOUS, nom: 'tous', compte: liste.reduce((s, g) => s + g.compte, 0) }, ...liste];
}

// La rangée existe-t-elle ? Non sur le projet implicite ; non s'il y a moins de deux groupes à montrer hors « tous »
// (BR-2) : un seul projet sans élément orphelin n'a rien à filtrer ; avec un orphelin, il y a deux groupes.
export function rangeeVisible(projets: readonly ProjetVue[], liste: readonly Groupe[]): boolean {
  return !implicite(projets) && liste.filter((g) => g.id !== TOUS).length >= 2;
}

// La valeur retenue, lue comme un choix : « tous » si elle n'est pas un groupe présent (projet retiré, config rechargée à
// chaud, valeur altérée, « sans projet » sans orphelin). Rien n'est effacé du stockage (BR-4).
export function choixEffectif(retenu: string, liste: readonly Groupe[]): string {
  return liste.some((g) => g.id === retenu) ? retenu : TOUS;
}

// Un élément de ce projet est-il montré par ce choix ?
export function montre(choix: string, projet: unknown, projets: readonly ProjetVue[]): boolean {
  return choix === TOUS || groupeDe(projet, projets) === choix;
}

// ── Stockage ────────────────────────────────────────────────────────────────────────────────────
// Valeur retenue : un id, `*` ou `-` ; tout le reste (absent, non textuel, trop long, hors grammaire, stockage qui lève) = TOUS.
export function lireRetenu(stockage: Stockage | undefined): string {
  try {
    const v: unknown = stockage?.getItem(CLE_PROJET);
    return typeof v === 'string' && v.length <= MAX_RETENU && RE_RETENU.test(v) ? v : TOUS;
  } catch {
    return TOUS;
  }
}

export function ecrireRetenu(stockage: Stockage | undefined, v: string): void {
  try {
    stockage?.setItem(CLE_PROJET, v);
  } catch {
    /* choix non retenu : il vaut pour la session, en mémoire */
  }
}

// ── Magasin ─────────────────────────────────────────────────────────────────────────────────────
export interface InstantaneFiltre {
  readonly version: number;
  readonly retenu: string; // valeur retenue, brute (le choix effectif dépend des groupes présents)
  readonly declares: readonly Comptes[]; // comptes de chaque contributeur monté, dans l'ordre de leur déclaration
}

// Ce que le magasin écoute des autres onglets du navigateur (`window` en vrai) : l'événement `storage`.
export interface CibleStorage {
  addEventListener(type: 'storage', ecouteur: (e: { key: string | null }) => void): void;
  removeEventListener(type: 'storage', ecouteur: (e: { key: string | null }) => void): void;
}

export interface Filtre {
  choisir(valeur: string): void;
  declarer(contributeur: string, comptes: Comptes): void;
  retirer(contributeur: string): void;
  suivre(ecouteur: () => void): () => void;
  instantane(): InstantaneFiltre; // même référence tant que rien n'a changé (useSyncExternalStore)
}

// L'écoute des autres onglets est un confort : si le navigateur la refuse, le filtre vaut pour cet onglet seulement.
const ecouter = (f: () => void): void => {
  try {
    f();
  } catch {
    /* pas d'écoute */
  }
};

const memes = (a: Comptes, b: Comptes): boolean => {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => Object.hasOwn(b, k) && a[k] === b[k]);
};

// Un magasin : la valeur retenue (lue une fois dans `stockage`, écrite à chaque choix) et les comptes des contributeurs.
// Un seul par page : celui du cœur (puces-projet.tsx). `cible` : écoute facultative de `storage` (autre onglet du navigateur).
export function creerFiltre(stockage: Stockage | undefined, cible?: CibleStorage): Filtre {
  let retenu = lireRetenu(stockage);
  const contributeurs = new Map<string, Comptes>();
  const ecouteurs = new Set<() => void>();
  let version = 0;
  let courant: InstantaneFiltre | null = null;

  const changer = () => {
    version += 1;
    courant = null;
    for (const e of [...ecouteurs]) e();
  };
  const depuisAutreOnglet = (e: { key: string | null }) => {
    if (e.key !== null && e.key !== CLE_PROJET) return;
    const v = lireRetenu(stockage);
    if (v !== retenu) {
      retenu = v;
      changer();
    }
  };

  return {
    choisir(valeur) {
      const v = typeof valeur === 'string' && valeur.length <= MAX_RETENU && RE_RETENU.test(valeur) ? valeur : TOUS;
      if (v === retenu) return;
      retenu = v;
      ecrireRetenu(stockage, v);
      changer();
    },
    declarer(contributeur, comptes) {
      const avant = contributeurs.get(contributeur);
      if (avant && memes(avant, comptes)) return;
      contributeurs.set(contributeur, { ...comptes });
      changer();
    },
    retirer(contributeur) {
      if (contributeurs.delete(contributeur)) changer();
    },
    suivre(ecouteur) {
      if (!ecouteurs.size) ecouter(() => cible?.addEventListener('storage', depuisAutreOnglet));
      ecouteurs.add(ecouteur);
      return () => {
        ecouteurs.delete(ecouteur);
        if (!ecouteurs.size) ecouter(() => cible?.removeEventListener('storage', depuisAutreOnglet));
      };
    },
    instantane() {
      courant ??= { version, retenu, declares: [...contributeurs.values()] };
      return courant;
    },
  };
}
