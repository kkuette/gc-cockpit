// Faux `@gc-cockpit/coeur` des tests de rendu de la page Maire : les sujets viennent de `globalThis.__sujets` (nom →
// valeur), la connexion est ouverte, `commande` refuse. Le vrai cœur ouvre une WebSocket ; ici rien ne sort du processus.
import type { ReactNode } from 'react';
import { projetsDe } from '../../../../web/src/coeur/projets.ts';

export const useSujet = <T,>(nom: string | undefined): T | undefined =>
  nom ? ((globalThis as { __sujets?: Record<string, unknown> }).__sujets?.[nom] as T | undefined) : undefined;
// Comme le vrai : les projets de `coeur.config`, ou le projet implicite sans elle.
export const useProjets = () => projetsDe(useSujet<Parameters<typeof projetsDe>[0]>('coeur.config'));
export const useConnexion = () => ({ statut: 'ouvert' });
export const commande = (): Promise<never> => Promise.reject(new Error('commande factice'));
export const Markdown = ({ texte }: { texte: string }): ReactNode => <span>{texte}</span>;
export { poserLiens } from '../../../../web/src/coeur/markdown.tsx';
export type { Liens, Morceau } from '../../../../web/src/coeur/markdown.tsx';
export const Heure = ({ a }: { a: number | string }) => <time>{String(a)}</time>;
