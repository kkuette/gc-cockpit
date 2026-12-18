// Module de test (#95) : `sources` à un seul argument, la forme d'avant #95 : elle doit continuer de marcher.
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'sourcesun',
  sources: (config) => [{ nom: config.nom_source === 'autre' ? 'autre' : 'une', libelle: 'Une', cadence: 3600, lire: async () => ({ ok: true }) }],
} satisfies ModuleServeur;
