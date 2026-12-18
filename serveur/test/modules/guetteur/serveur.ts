// Module de test (#111) : exerce le signal de regard offert par le cœur.
// - le sujet `vu` publie l'historique de ce que `ctx.regarde()` a rendu : au `demarrer`, puis à chaque `surRegard` ;
// - la source `lente` fait un GET vers `config.url` (le faux Gas City de l'essai, qui compte ses requêtes) ; avec
//   `config.retenir`, elle attend ensuite la commande `liberer` : l'essai observe alors « en rafraîchissement » sans course ;
// - `config.cadence` règle la cadence de la source (secondes, 60 par défaut).
// Nommé `guetteur` et non `regard` : `regard` est une clé du cœur, un module de ce nom lirait la clé comme sa section.
import type { ModuleServeur } from '../../../src/contrat.ts';

// Une seule retenue par processus : `liberer` ouvre la porte pour de bon (même appelée avant que la source n'attende).
let ouvrir: () => void = () => {};
const porte = new Promise<void>((ok) => (ouvrir = ok));
const historique: boolean[] = [];

export default {
  nom: 'guetteur',
  sujets: { vu: { genre: 'etat' } },
  sources: (config) => [
    {
      nom: 'lente',
      libelle: 'Lente',
      cadence: typeof config.cadence === 'number' ? config.cadence : 60,
      lire: async () => {
        if (typeof config.url === 'string') await fetch(config.url).then((r) => r.text());
        if (config.retenir === true) await porte;
        return { lu: Date.now() };
      },
    },
  ],
  commandes: {
    liberer: {
      schema: { type: 'object', additionalProperties: false },
      traiter: async () => {
        ouvrir();
        return null;
      },
    },
  },
  demarrer(ctx) {
    const noter = (regarde: boolean) => {
      historique.push(regarde);
      ctx.publier('vu', { regarde, historique: [...historique] });
    };
    noter(ctx.regarde?.() ?? true);
    ctx.surRegard?.(noter);
  },
} satisfies ModuleServeur;
