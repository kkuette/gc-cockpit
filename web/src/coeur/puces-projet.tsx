// Filtre de projet de la page (#95) : le magasin unique, les crochets que les modules emploient et `PucesProjet`, que la
// coque rend UNE fois par onglet, avant les sections de tête. Un module ne rend jamais de rangée : il déclare ses comptes
// (`useComptesProjet`) et lit le filtre (`useFiltreProjet`). La rangée n'apparaît que si un contributeur est monté sur
// l'onglet et qu'il y a au moins deux groupes à montrer (BR-2). Logique pure : filtre-projet.ts.
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import type { ProjetVue } from '../../../serveur/src/protocole.ts';
import type { Stockage } from '../largeur.ts';
import { useProjets } from './bus.ts';
import { choixEffectif, compter, creerFiltre, groupes as groupesDe, montre as montreFn, rangeeVisible, type CibleStorage, type Groupe } from './filtre-projet.ts';
import { Puces } from './puces.tsx';

function stockageLocal(): Stockage | undefined {
  try {
    return localStorage;
  } catch {
    return undefined; // accès refusé (navigateur configuré ainsi) : le choix reste en mémoire
  }
}

// Un seul magasin par page (`@gc-cockpit/coeur` est servi une fois, par l'import map) : tous les onglets lisent le même choix.
const filtre = creerFiltre(stockageLocal(), typeof window === 'undefined' ? undefined : (window as unknown as CibleStorage));

function useGroupes(): { projets: readonly ProjetVue[]; liste: Groupe[]; actif: boolean; choix: string } {
  const projets = useProjets();
  const etat = useSyncExternalStore(filtre.suivre, filtre.instantane);
  const liste = useMemo(() => groupesDe(projets, etat.declares), [projets, etat.declares]);
  return { projets, liste, actif: rangeeVisible(projets, liste), choix: choixEffectif(etat.retenu, liste) };
}

// Le filtre vu d'un composant de module : `actif` faux (pas de rangée) ⇒ `montre` rend toujours vrai.
export function useFiltreProjet(): { actif: boolean; choix: string; choisir(choix: string): void; montre(projet: unknown): boolean } {
  const { projets, actif, choix } = useGroupes();
  const montre = useCallback((projet: unknown) => !actif || montreFn(choix, projet, projets), [actif, choix, projets]);
  return { actif, choix, choisir: filtre.choisir, montre };
}

// Déclare les comptes d'un contributeur : `valeurs` est le `projet` de chacun des éléments que l'onglet pourrait montrer
// (tous, avant filtre). `contributeur` est stable et propre à l'appelant (`tickets.revue`, `city.agents`…). Retiré au démontage.
export function useComptesProjet(contributeur: string, valeurs: readonly unknown[]): void {
  const projets = useProjets();
  const comptes = useMemo(() => compter(valeurs, projets), [valeurs, projets]);
  const cle = JSON.stringify(comptes);
  useEffect(() => {
    filtre.declarer(contributeur, comptes);
    // `cle` porte le contenu de `comptes` : une valeur égale ne redéclare pas
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [contributeur, cle]);
  useEffect(() => () => filtre.retirer(contributeur), [contributeur]);
}

// La rangée de l'onglet courant : rien si aucun contributeur, projet implicite, ou moins de deux groupes.
export function PucesProjet() {
  const { liste, actif, choix } = useGroupes();
  return actif ? <Puces groupes={liste} choix={choix} choisir={filtre.choisir} /> : null;
}
