// La clé `voix` d'un maire (#121 étape 1, #126, #135) : `voix: { gabarit, distantes?, micro? }`. Le chemin, vu du maire, du fichier de règles de réponse à voix haute :
// le cockpit ne lit pas ce fichier et ne teste pas son existence : il ne fait que citer le chemin dans la marque (ni `stat`, ni `access`, ni `readFile`).
// `distantes` (#126) ne change rien côté serveur au-delà de la vue (`appel_distantes`) ; le type ne porte que `true` : `false` se normalise en absent.
// `micro` (#135) : le délai de fin de tour en millisecondes, normalisé ; `true` donne le défaut, `false` ou absent : pas de micro. `micro` et `distantes` sont indépendantes.
import { isAbsolute, normalize } from 'node:path';
import { FIN_TOUR_DEFAUT_MS, finTourAdmis, FIN_TOUR_MAX_MS, FIN_TOUR_MIN_MS } from './regles-micro.ts';

export interface VoixMaire {
  gabarit: string;
  distantes?: true;
  micro?: number;
}
export const MAX_GABARIT = 300;
// La liste exacte des caractères refusés : celle qui rendrait `formeAdmise` faux sur la ligne marquée (contrôle, format, combinaison, saut de
// ligne, hors plan de base), plus les crochets (le chemin ne peut pas fermer la marque).
const RE_GABARIT_REFUSE = /[\p{C}\p{M}\p{Zl}\p{Zp}\u{10000}-\u{10FFFF}[\]]/u;

// `micro` : `true` (défaut), `{ fin_tour_ms }` (entier de 500 à 5000), `false` ou absent (rien). Les nombres des messages viennent des constantes, jamais de la valeur reçue.
function lireMicro(m: unknown, refus: (t: string) => Error): number | undefined {
  if (m === undefined || m === false) return undefined;
  if (m === true) return FIN_TOUR_DEFAUT_MS;
  if (typeof m !== 'object' || m === null || Array.isArray(m)) throw refus(': micro doit valoir true, false ou { fin_tour_ms }');
  const o = m as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== 'fin_tour_ms')) throw refus(': micro ne porte que le champ fin_tour_ms');
  if (!finTourAdmis(o.fin_tour_ms)) throw refus(`: fin_tour_ms doit être un entier de ${FIN_TOUR_MIN_MS} à ${FIN_TOUR_MAX_MS} millisecondes`);
  return o.fin_tour_ms;
}

// `voix` d'un maire validée au chargement : absente = `null` (éteinte). Le message nomme la clé et le NOM de champ attendu, jamais la valeur reçue
// ni un champ reçu (un chemin peut nommer un volume, un pod, un hôte).
export function lireVoix(v: unknown, nom = '`maire.voix`'): VoixMaire | null {
  if (v === undefined) return null;
  const refus = (m: string) => new Error(`${nom} ${m}`);
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw refus('doit être un objet { gabarit, distantes?, micro? }');
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => k !== 'gabarit' && k !== 'distantes' && k !== 'micro')) throw refus('ne porte que les champs gabarit, distantes et micro');
  const x = o.gabarit;
  if (x === undefined) throw refus(': le champ gabarit est requis');
  if (typeof x !== 'string' || x.length === 0 || x.length > MAX_GABARIT) throw refus(`: gabarit doit être une chaîne de 1 à ${MAX_GABARIT} caractères`);
  if (RE_GABARIT_REFUSE.test(x)) throw refus(': gabarit ne doit porter ni caractère de contrôle, de mise en forme ou de combinaison, ni saut de ligne, ni caractère hors du plan de base, ni crochet');
  if (!isAbsolute(x)) throw refus(': gabarit doit être un chemin absolu');
  if (x.split('/').includes('..')) throw refus(': gabarit ne doit contenir aucun segment « .. »');
  const n = normalize(x).replace(/\/+$/, '');
  if (n === '') throw refus(': gabarit doit désigner un fichier, pas la racine du système');
  const d = o.distantes;
  if (d !== undefined && typeof d !== 'boolean') throw refus(': distantes doit être un booléen');
  const micro = lireMicro(o.micro, refus);
  return { gabarit: n, ...(d === true ? { distantes: true as const } : {}), ...(micro === undefined ? {} : { micro }) };
}
