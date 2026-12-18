// Module de test (gc-cockpit#81, B6) : publie sans arrêt, pour qu'un envoi tombe sur un cœur parti.
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'bavard',
  sujets: { n: { genre: 'etat' } },
  demarrer(ctx) {
    // `BAVARD_COUPE` : le canal se ferme sous les pieds du module, puis il publie (EPIPE / canal fermé garanti).
    if (process.env.BAVARD_COUPE) {
      process.disconnect();
      ctx.publier('n', 1);
      ctx.journal('après la coupure');
      return;
    }
    let n = 0;
    setInterval(() => ctx.publier('n', ++n), 1);
  },
} satisfies ModuleServeur;
