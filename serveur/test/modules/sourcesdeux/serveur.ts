// Module de test (#95) : `sources` est une fonction de la config ET des projets (une source du cœur par projet, `src-<id>`).
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'sourcesdeux',
  sources: (_config, projets) => projets.map((p) => ({ nom: `src-${p.id}`, libelle: p.nom, cadence: 3600, lire: async () => ({ projet: p.id }) })),
} satisfies ModuleServeur;
