// Cœur factice du rendu de la galerie (galerie.test.ts) : seulement ce que les composants importent.
import type { ReactNode } from 'react';

export const commande = (): Promise<never> => Promise.reject(new Error('commande factice'));
export const Heure = ({ a }: { a: number | string }): ReactNode => <time>{String(a)}</time>;
