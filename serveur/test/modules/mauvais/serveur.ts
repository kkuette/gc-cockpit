// Module de test : chaque champ viole une règle du contrat.
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'mauvais',
  sujets: { 'Pas-Bon': { genre: 'etat' } },
  commandes: {
    ouverte: { schema: { type: 'object' }, async traiter() {} },
  },
} satisfies ModuleServeur;
