// Cœur factice du rendu du lecteur (web.test.ts) : seulement ce que les composants importent. Le Markdown est le vrai
// (c'est lui qu'on éprouve : jamais de HTML) ; le test est sauté sans vite, comme celui des autres modules.
import type { ReactNode } from 'react';

export { Markdown } from '../../../../web/src/coeur/markdown.tsx';
// `documents.racines` répond ce que le test fixe (`fixerRacines`) ; toute autre commande échoue, comme avant.
let racinesFixees: unknown[] | null = null;
export const fixerRacines = (r: unknown[] | null): void => void (racinesFixees = r);
export const commande = (nom?: string): Promise<never> => (nom === 'documents.racines' && racinesFixees ? (Promise.resolve(racinesFixees) as Promise<never>) : Promise.reject(new Error('commande factice')));
export const useSujet = (): undefined => undefined;
export const Heure = ({ a }: { a: number | string }): ReactNode => <time>{String(a)}</time>;

// Le filtre de projet (#95) : un état que le test règle (`reglerFiltre`), les comptes déclarés sont notés.
export { SANS_PROJET, TOUS } from '../../../../web/src/coeur/filtre-projet.ts';
interface ProjetFactice {
  id: string;
  nom: string;
  rigs: string[];
  maires: string[];
  implicite?: true;
}
const IMPLICITE: ProjetFactice[] = [{ id: 'principal', nom: 'principal', rigs: [], maires: [], implicite: true }];
let filtre = { projets: IMPLICITE, actif: false, choix: '*' };
export const reglerFiltre = (f: Partial<typeof filtre>): void => void (filtre = { projets: IMPLICITE, actif: false, choix: '*', ...f });
export const comptesDeclares: { contributeur: string; valeurs: readonly unknown[] }[] = [];
export const useProjets = (): readonly ProjetFactice[] => filtre.projets;
export const useFiltreProjet = () => ({ actif: filtre.actif, choix: filtre.choix, choisir() {}, montre: () => true });
export const useComptesProjet = (contributeur: string, valeurs: readonly unknown[]): void => void comptesDeclares.push({ contributeur, valeurs });
