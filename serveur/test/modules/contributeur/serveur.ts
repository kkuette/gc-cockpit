// Module de test : `contribuer` publie sur le sujet réservé `graphe` ce que le test lui donne
// (valeur brute, le cœur doit la filtrer) ; `planter` tue le processus.
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'contributeur',
  sujets: { graphe: { genre: 'etat' } },
  commandes: {
    contribuer: {
      schema: { type: 'object', properties: { valeur: {} }, required: ['valeur'], additionalProperties: false },
      async traiter(a: { valeur: unknown }, ctx) {
        ctx.publier('graphe', a.valeur);
        return null;
      },
    },
    planter: {
      schema: { type: 'object', additionalProperties: false },
      async traiter() {
        process.exit(3);
      },
    },
  },
} satisfies ModuleServeur;
