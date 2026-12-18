// Module __NOM__, côté serveur. Contrat : page wiki « Écrire un module ».
// Ce fichier tourne dans son propre processus ; il n'importe du cœur que des types.
import type { ModuleServeur } from '../../serveur/src/contrat.ts';

export default {
  nom: '__NOM__',
  defauts: { message: 'bonjour' },
  sujets: {
    message: { genre: 'etat' },
  },
  sources: [
    {
      nom: 'horloge',
      libelle: 'Horloge',
      cadence: 10,
      async lire() {
        return { a: Date.now() };
      },
    },
  ],
  commandes: {
    dire: {
      schema: {
        type: 'object',
        properties: { texte: { type: 'string', minLength: 1, maxLength: 200 } },
        required: ['texte'],
        additionalProperties: false,
      },
      async traiter({ texte }: { texte: string }, ctx) {
        ctx.publier('message', { texte });
        return null;
      },
    },
  },
  demarrer(ctx) {
    ctx.publier('message', { texte: String(ctx.config['message']) });
  },
} satisfies ModuleServeur;
