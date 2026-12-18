// Module de test : `sources` est une fonction de la config, une source par entrée de `noms`.
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'dyn',
  defauts: { noms: ['defaut'] },
  sources: (config) =>
    (config.noms as string[]).map((nom) => ({ nom, libelle: nom, cadence: 1, lire: async () => ({ nom }) })),
} satisfies ModuleServeur;
