// Module de test (#121) : `relayer` appelle `maire.envoyer` par `ctx.commande`, avec `{ message, maire }` seulement (jamais `vocal`), comme le font une planche
// et une question. Il rend la valeur, ou le texte du refus.
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'envoyeur',
  commandes: {
    relayer: {
      schema: { type: 'object', properties: { message: { type: 'string', maxLength: 20000 }, maire: { type: 'string', maxLength: 100 } }, required: ['message', 'maire'], additionalProperties: false },
      traiter: async (a: { message: string; maire: string }, ctx) => {
        try {
          return { valeur: await ctx.commande('maire.envoyer', { message: a.message, maire: a.maire }) };
        } catch (e) {
          return { refus: (e as Error).message };
        }
      },
    },
  },
} satisfies ModuleServeur;
