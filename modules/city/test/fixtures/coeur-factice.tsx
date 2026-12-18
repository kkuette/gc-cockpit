// Faux `@gc-cockpit/coeur` des tests de rendu : les sujets viennent de `globalThis.__sujets` (nom → valeur), `Heure`
// rend une balise `time`. Le vrai cœur ouvre une WebSocket ; ici rien ne sort du processus.
import type { ReactNode } from 'react';

export type EtatSource = { nom: string; libelle: string; etat: 'ok' | 'erreur' | 'jamais'; a?: number; erreur?: string; rafraichit?: true };

export const useSujet = <T,>(nom: string | undefined): T | undefined =>
  nom ? ((globalThis as { __sujets?: Record<string, unknown> }).__sujets?.[nom] as T | undefined) : undefined;
export const commande = (): Promise<never> => Promise.reject(new Error('commande factice'));
export const Markdown = ({ texte }: { texte: string }): ReactNode => <span>{texte}</span>;
export const Heure = ({ a }: { a: number | string }) => <time>{String(a)}</time>;

// Filtre de projet (#95). Sans `globalThis.__filtre` : pas de rangée, tout est montré (le comportement d'avant). Avec
// `{ choix }` : `*` montre tout, sinon l'id du projet ou `-` (sans projet) ; même règle que le cœur (`montre`).
// `useComptesProjet` consigne ce que chaque contributeur déclare dans `globalThis.__comptes`.
export const useFiltreProjet = () => {
  const f = (globalThis as { __filtre?: { choix: string } }).__filtre;
  const montre = (projet: unknown): boolean => !f || f.choix === '*' || (typeof projet === 'string' && projet ? projet : '-') === f.choix;
  return { actif: !!f, choix: f?.choix ?? '*', choisir: () => {}, montre };
};
export const useComptesProjet = (contributeur: string, valeurs: readonly unknown[]): void => {
  const g = globalThis as { __comptes?: Record<string, readonly unknown[]> };
  (g.__comptes ??= {})[contributeur] = valeurs;
};
