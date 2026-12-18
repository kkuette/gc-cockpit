// Module de test (#116, R-R4b) : `tenter` appelle `maire.relancer` par `ctx.commande`, avec un argument VALIDE (un maire connu), comme le ferait
// une planche, une question ou une chaîne. Le cœur doit refuser (commande réservée à la page) ; le module rend le texte du refus, ou la valeur
// si l'appel avait abouti (ce que l'essai interdit).
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'relanceur',
  commandes: {
    tenter: {
      schema: { type: 'object', properties: { maire: { type: 'string', maxLength: 100 } }, required: ['maire'], additionalProperties: false },
      traiter: async (a: { maire: string }, ctx) => {
        try {
          return { valeur: await ctx.commande('maire.relancer', { maire: a.maire }) };
        } catch (e) {
          return { refus: (e as Error).message };
        }
      },
    },
  },
} satisfies ModuleServeur;
