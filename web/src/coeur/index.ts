// API du cœur pour la coque et les modules, publiée sous `@gc-cockpit/coeur` (/partage/coeur.js).
// Un module ne l'importe que par ce nom : l'import map le résout vers l'instance unique.
import type { ComponentType } from 'react';

export { commande, useConnexion, useProjets, useSujet, type Statut } from './bus.ts';
export { Courbe, type Point, type Serie } from './courbe.tsx';
export { extraire } from './etat-bus.ts';
export { PucesProjet, useComptesProjet, useFiltreProjet } from './puces-projet.tsx';
export { SANS_PROJET, TOUS } from './filtre-projet.ts';
export { Markdown, poserLiens, type Liens, type Morceau } from './markdown.tsx';
export { TableauDeBord } from './tableau-de-bord.tsx';
export { Carte, Chiffre, depuis, Frise, Heure, Pastille, Tableau, Vide } from './widgets.tsx';
export type { ConfigVue, EtatSource, Indicateur, ProjetVue, Tableau as TableauDecl } from '../../../serveur/src/protocole.ts';

// Ce qu'exporte la partie web d'un module : un composant par id d'onglet du manifeste
// (`onglets`), et le panneau latéral s'il en déclare un (`panneau`, replier absent = fixe).
export type OngletsModule = Record<string, ComponentType>;
export type SectionsModule = Record<string, ComponentType>; // `sections` du manifeste : un composant par id, rendu sur l'onglet visé, avant ou après son contenu (`place`)
export type PanneauModule = ComponentType<{ replier?: () => void }>;
