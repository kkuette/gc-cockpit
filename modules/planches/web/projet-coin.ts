// Le coin de chaque maire, groupé par projet, et son filtre de projet (#94, WI-6 ; BR-16, BR-18, BR-9 ; remplace OQ-4 de #95).
// Pur : ni DOM ni React, testé à part (test/projet-coin.test.ts). Noms factices dans les tests.
//
// Deux formes de valeur du sujet `planches.coin` (serveur.ts, D-7) :
//   - un seul maire : `{ rev, id, planche, reponse?, pastilles, notes, autres }` ou `{ rev, erreur }`, comme avant #94 ;
//   - plusieurs maires : `{ rev, coins: [{ maire, id, planche, reponse?, pastilles, notes, autres }] }`, coins non vides
//     seulement, dans l'ordre de la config (`maire` = identité `<projet>/<maire>`).
// Un seul maire : un seul groupe sans titre, rangé au premier projet (le projet du maire unique) ; rien ne change à l'écran.

// Les projets que la page reçoit (`useProjets`) : jamais vide en pratique ; `principal` si la liste l'était.
export const projetDuCoin = (projets: readonly { readonly id: string }[]): string => projets[0]?.id ?? 'principal';

// Les valeurs `projet` que le coin d'un seul maire déclare au filtre commun (`useComptesProjet`) : une seule, celle du coin,
// si une planche est épinglée ; rien sinon (des notes seules ne comptent pas dans la puce, elles suivent le coin).
export const comptesDuCoin = (planche: unknown, projet: string): string[] => (planche ? [projet] : []);

// Ce que la page reçoit d'un projet (`ProjetVue`, sous-ensemble) : `maires` = les ids des maires du projet.
export interface ProjetCoin {
  readonly id: string;
  readonly nom?: string;
  readonly maires?: readonly string[];
}

// Plusieurs maires (D-1) : au moins deux identités dans les projets de la page.
export const plusieursMaires = (projets: readonly ProjetCoin[]): boolean =>
  projets.reduce((n, p) => n + (Array.isArray(p.maires) ? p.maires.length : 0), 0) >= 2;

// Grammaire d'une identité (copie de maires.ts `RE_IDENTITE` : la page n'importe pas le serveur du module).
const RE_IDENTITE = /^([a-z][a-z0-9-]{0,23})\/([a-z][a-z0-9-]{0,23})$/;

export interface IdentiteCoin {
  readonly identite: string;
  readonly projet: string;
  readonly maire: string;
}
// L'identité `<projet>/<maire>` découpée ; `null` si ce n'en est pas une (rien n'est rendu avec une identité douteuse).
export const decouperIdentite = (v: unknown): IdentiteCoin | null => {
  const m = typeof v === 'string' ? RE_IDENTITE.exec(v) : null;
  return m ? { identite: v as string, projet: m[1] as string, maire: m[2] as string } : null;
};

// `<maire> · <projet>` : le nom d'un coin et l'étiquette d'une carte de la galerie. Rien pour une identité douteuse.
export const etiquetteMaire = (identite: unknown): string | null => {
  const i = decouperIdentite(identite);
  return i ? `${i.maire} · ${i.projet}` : null;
};

// L'adresse de la conversation du maire d'un coin (module maire : `#maire/<projet>/<maire>`), sans citation ; `null` si
// l'identité est douteuse. Jamais `#maire/citer/…` en mode plusieurs maires : une citation ne tombe pas chez un autre maire (D-8).
export const lienConversationMaire = (identite: unknown): string | null => {
  const i = decouperIdentite(identite);
  return i ? `#maire/${i.identite}` : null;
};

// Le coin vu de la page : un coin d'un maire (ou le coin unique) ; seuls les champs que la page lit sont typés.
export interface CoinBrut {
  planche?: unknown;
  notes?: unknown;
}
export interface CoinDuMaire<T> {
  identite: string | null; // `null` : le coin unique d'une instance à un seul maire
  maire: string | null;
  projet: string; // le projet auquel ce coin appartient (filtre et titre)
  etiquette: string | null; // `<maire> · <projet>`, `null` pour le coin unique
  coin: T;
}
export interface GroupeCoins<T> {
  projet: string;
  nom: string;
  titre: boolean; // un titre de projet est rendu (plusieurs maires seulement)
  coins: CoinDuMaire<T>[];
}

const objet = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const vide = (c: CoinBrut): boolean => !c.planche && !(Array.isArray(c.notes) && c.notes.length > 0);

// Les coins à rendre, groupés par projet (BR-16). `valeur` : le sujet `planches.coin` (jamais fiable : tout ce qui n'est pas
// un objet donne aucun groupe). Sans `coins` (un seul maire, ou une erreur) : un seul groupe sans titre, au projet du coin,
// qui porte la valeur telle quelle (le composant garde son rendu d'avant). Avec `coins` : un groupe par projet qui a au
// moins un coin non vide, dans l'ordre de la config, puis les projets que la config ne connaît pas (config rechargée entre
// deux publications), chacun dans l'ordre reçu ; un coin à identité douteuse ou vide est écarté.
export function grouperCoins<T extends CoinBrut>(valeur: unknown, projets: readonly ProjetCoin[]): GroupeCoins<T>[] {
  if (!objet(valeur)) return [];
  const coins = valeur['coins'];
  if (!Array.isArray(coins)) {
    const projet = projetDuCoin(projets);
    const nom = projets.find((p) => p.id === projet)?.nom ?? projet;
    return [{ projet, nom, titre: false, coins: [{ identite: null, maire: null, projet, etiquette: null, coin: valeur as T }] }];
  }
  const parProjet = new Map<string, CoinDuMaire<T>[]>();
  for (const c of coins) {
    if (!objet(c)) continue;
    const i = decouperIdentite(c['maire']);
    if (!i || vide(c as CoinBrut)) continue;
    const liste = parProjet.get(i.projet) ?? [];
    liste.push({ identite: i.identite, maire: i.maire, projet: i.projet, etiquette: `${i.maire} · ${i.projet}`, coin: c as T });
    parProjet.set(i.projet, liste);
  }
  const groupes: GroupeCoins<T>[] = [];
  const connus = new Set<string>();
  for (const p of projets) {
    connus.add(p.id);
    const liste = parProjet.get(p.id);
    if (liste) groupes.push({ projet: p.id, nom: p.nom ?? p.id, titre: true, coins: liste });
  }
  for (const [projet, liste] of parProjet) if (!connus.has(projet)) groupes.push({ projet, nom: projet, titre: true, coins: liste });
  return groupes;
}

// Les valeurs `projet` à déclarer au filtre commun (`useComptesProjet`) : une par coin non vide, celle de son projet (BR-18) ;
// le coin unique d'un seul maire garde la règle d'avant (une seule, si une planche est épinglée : `comptesDuCoin`).
export function comptesCoins<T extends CoinBrut>(groupes: readonly GroupeCoins<T>[]): string[] {
  const sortie: string[] = [];
  for (const g of groupes) {
    for (const c of g.coins) {
      if (c.identite === null) sortie.push(...comptesDuCoin(c.coin.planche, c.projet));
      else if (!vide(c.coin)) sortie.push(c.projet);
    }
  }
  return sortie;
}
