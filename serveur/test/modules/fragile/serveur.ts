// Module de test (gc-cockpit#81, H2) : chaque commande publie ou rend une valeur que JSON.stringify refuse.
import type { ModuleServeur } from '../../../src/contrat.ts';

const vide = { type: 'object', additionalProperties: false } as const;

export default {
  nom: 'fragile',
  sujets: { etat: { genre: 'etat' }, journal: { genre: 'journal' } },
  commandes: {
    publier_bigint: {
      schema: vide,
      async traiter(_a, ctx) {
        ctx.publier('etat', { taille: 12n });
        return null;
      },
    },
    publier_cycle: {
      schema: vide,
      async traiter(_a, ctx) {
        const o: Record<string, unknown> = {};
        o.moi = o;
        ctx.publier('etat', o);
        return null;
      },
    },
    ajouter_bigint: {
      schema: vide,
      async traiter(_a, ctx) {
        ctx.ajouter('journal', { a: 1n });
        return null;
      },
    },
    resultat_fonction: { schema: vide, async traiter() { return { f: () => 1 }; } },
    resultat_bigint: { schema: vide, async traiter() { return { n: 5n }; } },
    publier_ok: {
      schema: vide,
      async traiter(_a, ctx) {
        ctx.publier('etat', { ok: true });
        return { ok: true };
      },
    },
  },
} satisfies ModuleServeur;
