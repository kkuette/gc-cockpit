// Module de test (#96) : `sujets` est une fonction de la config et des projets (un sujet `etat.<id>` par projet, ou `etat.<nom>`
// si `nom_brut` est posé : un nom invalide, que le cœur doit refuser) ; `demarrer` publie ce qu'il a reçu, essaie d'écrire dans
// `ctx.projets` (gelé) et note chaque démarrage dans le fichier `journal` de sa section (un octet par démarrage).
import { appendFileSync } from 'node:fs';
import type { ModuleServeur } from '../../../src/contrat.ts';

export default {
  nom: 'lecteur',
  sujets: (config, projets) => ({
    etat: { genre: 'etat' },
    ...Object.fromEntries(projets.map((p) => [config.nom_brut ? `etat.${p.nom}` : `etat.${p.id}`, { genre: 'etat' as const }])),
  }),
  demarrer(ctx) {
    if (typeof ctx.config.journal === 'string') appendFileSync(ctx.config.journal, 'x');
    const premier = ctx.projets?.[0] as { id: string } | undefined;
    let ecriture = 'refusée';
    try {
      if (premier) premier.id = 'ecrit';
      ecriture = 'permise';
    } catch {
      /* gelé : c'est voulu */
    }
    ctx.publier('etat', { projets: ctx.projets ?? null, ecriture });
  },
} satisfies ModuleServeur;
