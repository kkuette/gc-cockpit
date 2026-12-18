// Module de test : `affiche` est servi tel quel, `enregistre` part en téléchargement.
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'telechargement',
  commandes: {
    adresse: {
      schema: { type: 'object', properties: { chemin: { type: 'string' } }, required: ['chemin'], additionalProperties: false },
      traiter: async ({ chemin }: { chemin: string }, ctx) => ({ adresse: ctx.adresse(chemin) }),
    },
  },
  async document(chemin) {
    if (chemin === 'affiche') return { type: 'image/png', corps: new Uint8Array([137, 80, 78, 71]) };
    if (chemin === 'enregistre') return { type: 'application/octet-stream', corps: 'a', telechargement: true };
    return null;
  },
} satisfies ModuleServeur;
