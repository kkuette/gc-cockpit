// Module de test (#116) : `appeler` relaie une commande nommée par ctx.commande et rend sa valeur ou le texte du refus.
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'appelant',
  commandes: {
    appeler: {
      schema: { type: 'object', properties: { nom: { type: 'string', maxLength: 100 } }, required: ['nom'], additionalProperties: false },
      traiter: async (a: { nom: string }, ctx) => {
        try {
          return { valeur: await ctx.commande(a.nom, {}) };
        } catch (e) {
          return { refus: (e as Error).message };
        }
      },
    },
  },
} satisfies ModuleServeur;
