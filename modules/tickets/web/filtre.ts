// Filtre de projet de la page Tickets (#95) : fonctions pures, sans React ni DOM, testées sous node
// (modules/tickets/test/filtre.test.ts). La page (index.tsx) y branche le choix du cœur (`useFiltreProjet`).
//
// Le serveur publie la vue fusionnée de toutes les sources (`tickets.donnees`), chaque source étiquetée de son
// projet (`sources[].projet`), et, projets explicites, la revue de cap de chaque projet sans ses listes
// (`par_projet[id]`). La page recompose la vue d'un projet : la revue du projet, les listes filtrées par source.
import type { ProjetVue } from '../../../serveur/src/protocole.ts';

// Valeurs du filtre du cœur (web/src/coeur/filtre-projet.ts), recopiées : un module n'importe du cœur que des types.
export const TOUS = '*';
export const SANS_PROJET = '-';

/* eslint-disable @typescript-eslint/no-explicit-any */
type J = any;

// Le groupe d'une source (ou d'un élément, par sa source) : l'id de son projet si la config le connaît, sinon « sans projet ».
export function groupeDe(projet: unknown, projets: readonly ProjetVue[]): string {
  return typeof projet === 'string' && projets.some((p) => p.id === projet) ? projet : SANS_PROJET;
}

// Module d'avant #95 sous un cœur à projets : aucune source ne porte de projet connu, le filtre n'a rien à trier, la vue
// fusionnée est la seule vue (BR : jamais une page vide à cause d'une étiquette absente).
export function sansAucunProjet(sources: readonly J[], projets: readonly ProjetVue[]): boolean {
  return sources.length > 0 && sources.every((s) => groupeDe(s.projet, projets) === SANS_PROJET);
}

// Les sources du groupe choisi : toutes pour « tous » (ou la vue fusionnée), sinon celles dont le projet est le choix.
// La puce de forge ne propose que celles-ci (BR-18).
export function forgesDuProjet(sources: readonly J[], choix: string, projets: readonly ProjetVue[]): J[] {
  if (choix === TOUS || sansAucunProjet(sources, projets)) return [...sources];
  return sources.filter((s) => groupeDe(s.projet, projets) === choix);
}

// La forge retenue si elle est dans le groupe, sinon « toutes » (chaîne vide, BR-18) ; rien n'est effacé du stockage.
export const forgeEffective = (retenue: string, groupe: readonly J[]): string => (groupe.some((s) => s.nom === retenue) ? retenue : '');

// Revue sans élément : un projet sans source, ou absent de `par_projet`. Les chiffres sont à zéro, les colonnes et les
// règles restent celles de la vue fusionnée.
function revueVide(donnees: J, today: string): J {
  return {
    today, n_open: 0, parking: 0, user: [], jalons: [], defauts: [], horizon: donnees.horizon, en_vol: [],
    grille: {}, grille_owner: {}, grille_nature: {}, statuts: donnees.statuts ?? [], a_faire: [], reste: [],
  };
}

export interface VueFiltree {
  revue: J; // la forme de `tickets.donnees`, pour le projet choisi : revue, listes et sources filtrées
  elements: J[];
  activite: J[];
  sources: J[];
}

// La vue du choix : « tous » (ou module sans étiquette de projet) = la vue fusionnée telle quelle ; un projet = sa revue
// (`par_projet`, vide si elle manque) et les listes filtrées par les sources du projet ; « sans projet » = les listes des
// sources sans projet connu, sans revue (le serveur n'en calcule pas : projets explicites, toute source a son projet).
export function vueFiltree(donnees: J, choix: string, projets: readonly ProjetVue[]): VueFiltree {
  const sources: J[] = donnees.sources ?? [];
  const elements: J[] = donnees.elements ?? [];
  const activite: J[] = donnees.activite ?? [];
  if (choix === TOUS || sansAucunProjet(sources, projets)) return { revue: donnees, elements, activite, sources };
  const siennes = forgesDuProjet(sources, choix, projets);
  const noms = new Set(siennes.map((s) => s.nom));
  const els = elements.filter((e) => noms.has(e.source));
  const act = activite.filter((a) => noms.has(a.source));
  const parProjet = Object.hasOwn(donnees.par_projet ?? {}, choix) ? donnees.par_projet[choix] : undefined;
  const revue = { ...donnees, ...(parProjet ?? revueVide(donnees, donnees.today)), elements: els, activite: act, sources: siennes };
  return { revue, elements: els, activite: act, sources: siennes };
}

// Ce que « Aujourd'hui » déclare au filtre : le `projet` de la source de chaque élément de `a_faire ∪ reste` de la vue fusionnée.
export function projetsAujourdhui(donnees: J): unknown[] {
  const projetDe = new Map<string, unknown>((donnees.sources ?? []).map((s: J) => [s.nom, s.projet]));
  return [...(donnees.a_faire ?? []), ...(donnees.reste ?? [])].map((i: J) => projetDe.get(i.source));
}

// Ce que « Contrôle de source » déclare : le `projet` de la source de chaque élément ouvert (tickets et MR/PR).
export function projetsControle(donnees: J): unknown[] {
  const projetDe = new Map<string, unknown>((donnees.sources ?? []).map((s: J) => [s.nom, s.projet]));
  return (donnees.elements ?? []).map((i: J) => projetDe.get(i.source));
}
