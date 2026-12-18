// Module de test (#96) : `projets` est une clé du cœur, jamais la section d'un module qui s'appellerait ainsi.
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'projets',
  sujets: { config: { genre: 'etat' } },
  demarrer(ctx) {
    ctx.publier('config', ctx.config);
  },
} satisfies ModuleServeur;
