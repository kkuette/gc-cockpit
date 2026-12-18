// Module de test : la source échoue quand `echec` est vrai ; `planter` tue le processus.
import type { ModuleServeur } from '../../../src/contrat.ts';

let echec = true;
let appels = 0;

export default {
  nom: 'panne',
  sujets: { appels: { genre: 'etat' } },
  sources: [
    {
      nom: 'capricieuse',
      libelle: 'Capricieuse',
      cadence: 1,
      async lire(ctx) {
        ctx.publier('appels', ++appels);
        if (echec) throw new Error('panne voulue');
        return { appels };
      },
    },
  ],
  commandes: {
    regler: {
      schema: { type: 'object', properties: { echec: { type: 'boolean' } }, required: ['echec'], additionalProperties: false },
      async traiter(a: { echec: boolean }) {
        echec = a.echec;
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
