// La reconnaissance vocale du mode appel (gc-cockpit#135, étape 2), tout ce qui se décide SANS navigateur : l'interface étroite que l'adaptateur
// remplit, LA GARDE « sur l'appareil » (seul endroit où elle se juge), la table des états en mots et celle des codes d'erreur, la lecture des
// résultats. Aucun import de React ni du serveur ; l'horloge est injectée. Ce fichier ne nomme aucune interface du navigateur : c'est l'affaire
// de `reconnaissance-navigateur.ts`, seul fichier qui le fait.
// Règle de fond : RIEN NE PART HORS DE L'APPAREIL. Sans `processLocally` au prototype, sans `available`, ou sans une réponse `available` dans la
// borne, on ne démarre pas, et il n'existe aucun repli sur le service de l'éditeur (pas même après une erreur `network`).
import type { Horloge } from './voix.ts';

export const LANGUE = 'fr-FR';
export const BORNE_DISPONIBLE_MS = 3000;

export type Reponse = 'available' | 'downloadable' | 'downloading' | 'unavailable';
export interface ResultatBrut {
  final: boolean;
  texte: string;
}
export interface EcouteursReconnaissance {
  resultat(debut: number, liste: readonly ResultatBrut[]): void; // `resultIndex` et `results`
  fin(): void; // `end`
  erreur(code: string): void; // `error.error`, tel quel
}
export interface SessionReconnaissance {
  arreter(): void; // `stop()` : rend encore ce qui a été entendu, puis `end`
  abandonner(): void; // `abort()` : rien de plus n'est rendu
}
// L'interface étroite : l'adaptateur ne fait que ces gestes, sans aucun jugement. Le jugement est dans `garder`.
export interface Reconnaissance {
  local(): boolean; // le prototype du constructeur porte `processLocally`
  aDisponible(): boolean; // le constructeur a une fonction statique `available`
  aInstaller(): boolean; // le constructeur a une fonction statique `install`
  disponible(): Promise<unknown>; // `available({ langs: [LANGUE], processLocally: true })`
  installer(): Promise<unknown>; // `install({ langs: [LANGUE], processLocally: true })`
  demarrer(e: EcouteursReconnaissance): SessionReconnaissance; // une session : tout le réglage, puis le démarrage
}

export type NomEtat = 'verification' | 'pret' | 'a-telecharger' | 'telechargement' | 'ecoute' | 'indisponible' | 'arrete';
export type RaisonMicro =
  | 'sans-api'
  | 'sans-paquet'
  | 'sans-reponse'
  | 'langue'
  | 'install-refuse'
  | 'install-echec'
  | 'micro-refuse'
  | 'service-refuse'
  | 'micro-introuvable'
  | 'reseau'
  | 'arret'
  | 'relances';
export interface EtatMicro {
  nom: NomEtat;
  raison: RaisonMicro | null; // seulement pour `indisponible` et `arrete`
}

// Les mots de chaque raison (liste fermée) : l'état se dit toujours en mots, jamais par la couleur seule.
export const RAISONS_MICRO: Record<RaisonMicro, string> = {
  'sans-api': "ce navigateur ne sait pas reconnaître sur l'appareil",
  'sans-paquet': 'pas de paquet français sur cet appareil',
  'sans-reponse': 'pas de réponse du navigateur',
  langue: 'français non pris en charge sur cet appareil',
  'install-refuse': 'téléchargement du paquet refusé ou impossible',
  'install-echec': 'téléchargement du paquet en échec',
  'micro-refuse': 'micro refusé',
  'service-refuse': 'reconnaissance refusée par le navigateur',
  'micro-introuvable': 'micro introuvable ou occupé',
  reseau: 'reconnaissance arrêtée (réseau)',
  arret: 'reconnaissance arrêtée',
  relances: 'plus rien entendu : rouvre le micro',
};

export const etat = (nom: NomEtat, raison: RaisonMicro | null = null): EtatMicro => ({ nom, raison });

// `indisponible` ne repart pas seul (il se relit au rechargement de la page) ; `arrete` ne repart que sur un clic.
const CODES = new Map<string, EtatMicro>([
  ['language-not-supported', etat('indisponible', 'langue')],
  ['not-allowed', etat('arrete', 'micro-refuse')],
  ['service-not-allowed', etat('arrete', 'service-refuse')],
  ['audio-capture', etat('arrete', 'micro-introuvable')],
  ['network', etat('arrete', 'reseau')],
]);
// Un code que la table ne connaît pas (nouveau, inventé) arrête sans relancer : jamais d'hypothèse sur ce qu'il veut dire.
export const etatDeCode = (code: string): EtatMicro => CODES.get(code) ?? etat('arrete', 'arret');

export type Garde = { pret: true } | { pret: false; etat: EtatMicro };
const refus = (nom: NomEtat, raison: RaisonMicro | null = null): Garde => ({ pret: false, etat: etat(nom, raison) });

// `available` sous borne : la première de la réponse, du rejet et de l'horloge l'emporte, une réponse tardive est ignorée. Toute issue qui n'est pas
// l'un des quatre mots reçoit `SANS_REPONSE`.
const SANS_REPONSE = Symbol('sans-reponse');
function disponibleSousBorne(r: Reconnaissance, horloge: Horloge): Promise<unknown> {
  return new Promise((resoudre) => {
    let fini = false;
    const finir = (v: unknown) => {
      if (fini) return;
      fini = true;
      annuler();
      resoudre(v);
    };
    const annuler = horloge.plusTard(() => finir(SANS_REPONSE), BORNE_DISPONIBLE_MS);
    try {
      r.disponible().then(finir, () => finir(SANS_REPONSE));
    } catch {
      finir(SANS_REPONSE); // un `available` qui lève est un rejet
    }
  });
}

// LA garde, dans l'ordre exigé : constructeur, prototype, `available` (sous borne), puis le mot reçu. `{ pret: true }` seulement pour `available`.
export async function garder(r: Reconnaissance | null, horloge: Horloge): Promise<Garde> {
  if (r === null || !r.local() || !r.aDisponible()) return refus('indisponible', 'sans-api');
  const reponse = await disponibleSousBorne(r, horloge);
  switch (reponse) {
    case 'available':
      return { pret: true };
    case 'downloadable':
      return refus('a-telecharger');
    case 'downloading':
      return refus('telechargement');
    case 'unavailable':
      return refus('indisponible', 'sans-paquet');
    default:
      return refus('indisponible', 'sans-reponse');
  }
}

export interface Final {
  cle: string;
  texte: string;
}
// Ce que dit un événement `result` : les finaux (avec leur clé `session:index`, un index ne devient final qu'une fois par session) et le partiel
// (les résultats non finaux à partir de `debut`). Le texte est rendu tel quel, sans blanc de bord.
export function lireResultats(session: number, debut: number, liste: readonly ResultatBrut[]): { finaux: Final[]; partiel: string } {
  const finaux: Final[] = [];
  const partiels: string[] = [];
  for (let i = Math.max(0, debut); i < liste.length; i++) {
    const brut = liste[i]!;
    if (brut.final) finaux.push({ cle: `${session}:${i}`, texte: brut.texte.trim() });
    else if (brut.texte.trim() !== '') partiels.push(brut.texte.trim());
  }
  return { finaux, partiel: partiels.join(' ') };
}
