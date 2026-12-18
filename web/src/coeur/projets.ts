// Les projets de l'instance vus de la page (#96) : champ `projets` de `coeur.config`. Pur, sans React : le crochet
// `useProjets` (bus.ts) n'est que `projetsDe` sur la config reçue.
import type { ConfigVue, ProjetVue } from '../../../serveur/src/protocole.ts';

// Ce que voit une page face à un serveur d'avant #96, ou avant la première config : un seul projet implicite à un seul
// maire. Une seule valeur (même référence à chaque appel) : un rendu n'en fabrique pas une nouvelle.
export const PROJETS_PAR_DEFAUT: readonly ProjetVue[] = [{ id: 'principal', nom: 'cockpit', rigs: [], maires: ['maire'], implicite: true }];

export function projetsDe(config: Pick<ConfigVue, 'projets'> | undefined): readonly ProjetVue[] {
  return config?.projets && config.projets.length ? config.projets : PROJETS_PAR_DEFAUT;
}
