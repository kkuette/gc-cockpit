// La fin d'un tour de parole (gc-cockpit#135, étape 2), fonction pure à état : aucune lecture de `Date`, de `performance` ni de minuterie. L'instant
// vient des événements ; le contrôleur (`micro-etat.ts`) pose UNE minuterie à `echeance(...)` par l'horloge injectée et envoie un `tic`.
// Règles : tout résultat (partiel ou final) relance le délai ; un tour ne finit que sur du texte FINAL non vide ; un tour fini repart de zéro (un tour,
// un envoi) ; un final rejoué pour la même clé remplace le précédent, deux résultats distincts au texte identique (« oui » puis « oui ») font deux
// morceaux et UN envoi ; un `fin-session` du navigateur perd le partiel et garde les finaux, la reprise continue le même tour.
import type { Final } from './reconnaissance.ts';

export interface Tour {
  morceaux: readonly Final[];
  partiel: string;
  dernier: number | null; // instant du dernier résultat reçu
}
export type Evenement =
  | { type: 'resultat'; t: number; finaux: readonly Final[]; partiel: string }
  | { type: 'fin-session' }
  | { type: 'tic'; t: number };
export type Sortie = { type: 'rien' } | { type: 'fini'; texte: string; finParole: number };

export const TOUR_VIDE: Tour = { morceaux: [], partiel: '', dernier: null };

export const texteFinal = (tour: Tour): string =>
  tour.morceaux
    .map((m) => m.texte.trim())
    .filter((t) => t !== '')
    .join(' ');

// Pour la ligne « en cours » : ce qui est final, puis le partiel.
export const texteAffiche = (tour: Tour): string => [texteFinal(tour), tour.partiel.trim()].filter((t) => t !== '').join(' ');

export const echeance = (tour: Tour, delaiMs: number): number | null => (tour.dernier === null ? null : tour.dernier + delaiMs);

function ajouter(morceaux: readonly Final[], finaux: readonly Final[]): Final[] {
  const sortie = [...morceaux];
  for (const f of finaux) {
    const i = sortie.findIndex((m) => m.cle === f.cle);
    if (i >= 0) sortie[i] = f;
    else sortie.push(f);
  }
  return sortie;
}

export function avancer(tour: Tour, ev: Evenement, delaiMs: number): { tour: Tour; sortie: Sortie } {
  const rien: Sortie = { type: 'rien' };
  if (ev.type === 'resultat') return { tour: { morceaux: ajouter(tour.morceaux, ev.finaux), partiel: ev.partiel, dernier: ev.t }, sortie: rien };
  if (ev.type === 'fin-session') return { tour: { ...tour, partiel: '' }, sortie: rien };
  if (tour.dernier === null || ev.t - tour.dernier < delaiMs) return { tour, sortie: rien };
  const texte = texteFinal(tour);
  if (texte !== '') return { tour: TOUR_VIDE, sortie: { type: 'fini', texte, finParole: tour.dernier } };
  // Que des blancs : rien à envoyer, le tour repart de zéro ; un partiel qui traîne sans final reste, le final à venir le rejoindra.
  return { tour: tour.partiel.trim() === '' ? TOUR_VIDE : tour, sortie: rien };
}
