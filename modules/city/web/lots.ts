// Logique pure de la section « Lots » (gc-cockpit#36) : l'ordre (les lots en cours d'abord, du plus ancien au plus
// récent ; puis les finis et tombés des dernières 24 h, du plus récent au plus ancien), les âges, le fichier périmé.
import type { EtatLot, Lot, VueLots } from '../lots.ts';
import { duree, heure } from './chaines.ts';

export const RECENT_MS = 24 * 3600_000;
export const PERIME_MS = 10 * 60_000;
export const MOT_ETAT: Record<EtatLot, string> = { en_cours: 'en cours', fini: 'fini', tombe: 'tombé' };

const quand = (l: Lot) => l.fin ?? l.debut ?? 0;

export function lotsVisibles(v: VueLots, maintenant: number): { enCours: Lot[]; finis: Lot[] } {
  const enCours = v.lots.filter((l) => l.etat === 'en_cours').sort((a, b) => (a.debut ?? 0) - (b.debut ?? 0));
  const finis = v.lots.filter((l) => l.etat !== 'en_cours' && quand(l) >= maintenant - RECENT_MS).sort((a, b) => quand(b) - quand(a));
  return { enCours, finis };
}

// Le fichier n'a pas bougé depuis plus de PERIME_MS : la city a peut-être cessé de le tenir.
export const perime = (v: VueLots, maintenant: number): boolean => v.maj != null && maintenant - v.maj > PERIME_MS;

// « depuis 12 min » pour un lot en cours ; « en 7 min, fin 12 h 19 » pour un lot fini ou tombé.
export function age(l: Lot, maintenant: number): string | null {
  if (l.etat === 'en_cours') return l.debut != null ? `depuis ${duree(maintenant - l.debut)}` : null;
  if (l.fin == null) return null;
  return l.debut != null ? `en ${duree(l.fin - l.debut)}, fin ${heure(l.fin)}` : `fin ${heure(l.fin)}`;
}
