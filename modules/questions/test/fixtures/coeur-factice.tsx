// Faux `@gc-cockpit/coeur` des tests de rendu : rien ne sort du processus (le vrai ouvre une WebSocket). `useProjets` lit `globalThis.__projets`. `Markdown` est le vrai rendu du cœur
// (nœuds React, aucun HTML), pour que le test voie ce que verra la page ; `commande` refuse, `useSujet` lit `globalThis.__sujets`.
import type { ReactNode } from 'react';

export { Markdown } from '../../../../web/src/coeur/markdown.tsx';
export const useSujet = <T,>(nom: string | undefined): T | undefined =>
  nom ? ((globalThis as { __sujets?: Record<string, unknown> }).__sujets?.[nom] as T | undefined) : undefined;
export const useProjets = () => (globalThis as { __projets?: { id: string; nom: string }[] }).__projets ?? [];
export const commande = (): Promise<never> => Promise.reject(new Error('commande factice'));
export const Vide = ({ children }: { children?: ReactNode }) => <p className="vide">{children}</p>;
export type OngletsModule = Record<string, unknown>;
