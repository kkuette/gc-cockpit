// Module de test (#116) : `fermee` est réservée à la page (`seulementPage`), `ouverte` ne l'est pas ; chacune compte ses appels, `compte` les rend.
import type { ModuleServeur } from '../../../src/contrat.ts';

const appels = { fermee: 0, ouverte: 0 };
const VIDE = { type: 'object', properties: {}, additionalProperties: false };

export default {
  nom: 'reserve',
  commandes: {
    fermee: { schema: VIDE, seulementPage: true, traiter: async () => ({ fait: ++appels.fermee }) },
    ouverte: { schema: VIDE, traiter: async () => ({ fait: ++appels.ouverte }) },
    // Le même module appelle sa propre commande réservée par ctx.commande : refusé aussi.
    elle_meme: {
      schema: VIDE,
      traiter: async (_a, ctx) => {
        try {
          return { valeur: await ctx.commande('reserve.fermee', {}) };
        } catch (e) {
          return { refus: (e as Error).message };
        }
      },
    },
    compte: { schema: VIDE, traiter: async () => ({ ...appels }) },
  },
} satisfies ModuleServeur;
