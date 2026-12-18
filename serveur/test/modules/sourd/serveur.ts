// Module de test (#96) : sujets statiques, pas de `projets: true` au manifeste. Il note chaque démarrage dans le fichier `journal`
// de sa section (un octet par démarrage) : un changement de `projets` ne doit pas le relancer.
import { appendFileSync } from 'node:fs';
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'sourd',
  sujets: { etat: { genre: 'etat' } },
  demarrer(ctx) {
    if (typeof ctx.config.journal === 'string') appendFileSync(ctx.config.journal, 'x');
    ctx.publier('etat', { projets: ctx.projets ?? null });
  },
} satisfies ModuleServeur;
