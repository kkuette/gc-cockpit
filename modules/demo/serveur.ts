// Module de démonstration, côté serveur. Sert d'exemple à la page wiki « Écrire un module ».
import { loadavg } from 'node:os';
import type { ModuleServeur } from '../../serveur/src/contrat.ts';

interface Point {
  x: number;
  y: number;
  bas: number;
  haut: number;
}
const points: Point[] = [];

// Charge sur 1 min, et IC à 95 % de sa moyenne sur les 12 dernières mesures.
function mesurer(): { charge: number; series: { nom: string; points: Point[] }[] } {
  const y = loadavg()[0];
  const fen = [...points.slice(-11).map((p) => p.y), y];
  const moy = fen.reduce((s, v) => s + v, 0) / fen.length;
  const et = Math.sqrt(fen.reduce((s, v) => s + (v - moy) ** 2, 0) / Math.max(1, fen.length - 1));
  const demi = (1.96 * et) / Math.sqrt(fen.length);
  points.push({ x: Date.now(), y, bas: moy - demi, haut: moy + demi });
  if (points.length > 120) points.shift();
  return { charge: Math.round(y * 100) / 100, series: [{ nom: 'charge', points: [...points] }] };
}

export default {
  nom: 'demo',
  defauts: { depart: 0 },
  sujets: {
    compteur: { genre: 'etat' },
    journal: { genre: 'journal', garde: 200 },
  },
  sources: [{ nom: 'systeme', libelle: 'Système', cadence: 5, lire: async () => mesurer() }],
  commandes: {
    incrementer: {
      schema: {
        type: 'object',
        properties: { pas: { type: 'integer', minimum: 1, maximum: 10 } },
        required: ['pas'],
        additionalProperties: false,
      },
      async traiter({ pas }: { pas: number }, ctx) {
        const n = ((ctx.lire('compteur') as { n: number } | undefined)?.n ?? 0) + pas;
        ctx.publier('compteur', { n });
        return { n };
      },
    },
    noter: {
      schema: {
        type: 'object',
        properties: { texte: { type: 'string', minLength: 1, maxLength: 500 } },
        required: ['texte'],
        additionalProperties: false,
      },
      async traiter({ texte }: { texte: string }, ctx) {
        ctx.ajouter('journal', { a: Date.now(), titre: texte });
        return null;
      },
    },
  },
  demarrer(ctx) {
    ctx.publier('compteur', { n: Number(ctx.config['depart']) || 0 });
  },
} satisfies ModuleServeur;
