// Le mode appel côté page (gc-cockpit#121, étape 1) : l'état de l'onglet (une seule instance), le bouton en forme d'onde et la ligne de mesure.
// Rien ici n'envoie quoi que ce soit : le bouton ouvre ou ferme un état en mémoire de la page ; l'envoi reste celui du fil (`maire.envoyer`).
// Aucune ressource externe, aucune police d'icônes : l'onde est un SVG en ligne.
import { useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react';
import { creerAppel, texteMesure, texteVoix, type Appel } from './appel-etat.ts';
import type { EtatVoix, Horloge } from './voix.ts';
import { syntheseNavigateur } from './voix-navigateur.ts';
import './appel.css';

export const horlogeReelle = (): Horloge => ({
  maintenant: () => performance.now(),
  plusTard(f, ms) {
    const id = setTimeout(f, ms);
    return () => clearTimeout(id);
  },
});

let courant: Appel | null = null;
// L'instance de l'onglet : créée à la première demande (premier rendu d'un maire qui offre le mode appel), jamais avant. À la création, le
// lecteur ne fait que lire la liste des voix et s'abonner : rien n'est dit, coupé ni repris sans geste.
export function appelDeLOnglet(): Appel {
  courant ??= creerAppel({
    synthese: syntheseNavigateur(),
    horloge: horlogeReelle(),
    surPageHide(f) {
      globalThis.addEventListener('pagehide', f);
      return () => globalThis.removeEventListener('pagehide', f);
    },
  });
  return courant;
}
// Pour les essais : pose (ou retire, avec `null`) l'instance de l'onglet.
export function fournirAppel(a: Appel | null): void {
  courant = a;
}

// Les mots du bouton quand il est désactivé : la raison est écrite à côté, jamais seulement dans une infobulle ni une couleur.
export const RAISONS_APPEL: Record<Exclude<EtatVoix, 'prete'>, string> = {
  'sans-synthese': 'ce navigateur ne sait pas parler',
  'sans-voix-locale': 'aucune voix française locale sur cet appareil',
  'sans-voix-francaise': 'aucune voix française dans ce navigateur',
  attente: 'recherche des voix…',
};
// Le refus d'une pièce en mode appel (REQ-011) : le même mot pour le menu, Ctrl+U, le collage, le dépôt et l'envoi.
export const SANS_PIECE_APPEL = 'pas de pièce en mode appel : retire-les ou ferme l’appel';
export const NOM_OUVRIR_APPEL = 'ouvrir le mode appel';
export const NOM_FERMER_APPEL = 'fermer le mode appel';

export function BoutonAppel({ etat, ouvert, basculer }: { etat: EtatVoix; ouvert: boolean; basculer: () => void }) {
  const raison = etat === 'prete' ? null : RAISONS_APPEL[etat];
  const action = ouvert ? NOM_FERMER_APPEL : NOM_OUVRIR_APPEL;
  return (
    <span className="appel-groupe">
      <button
        type="button"
        className="ghost appel-btn"
        aria-pressed={ouvert}
        aria-label={raison && !ouvert ? `${action} : indisponible, ${raison}` : action}
        disabled={raison !== null && !ouvert}
        onClick={basculer}
      >
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
          <path d="M2 7v4M5.5 4v10M9 2v14M12.5 5v8M16 7.5v3" />
        </svg>
      </button>
      {raison && !ouvert ? <span className="appel-raison">{raison}</span> : null}
    </span>
  );
}

// Sous la barre de saisie, mode appel ouvert seulement : « appel ouvert », la voix qui parle (et chez qui part le texte quand elle est distante), la
// dernière mesure et la copie des mesures (une ligne par mesure, tabulations, virgule décimale : collage direct dans un tableur). `copier` rend le
// bouton de copie du module.
export function LigneAppel({ appel, copier }: { appel: Appel; copier: (texte: string) => ReactNode }) {
  const mesures = appel.mesures;
  const liste = useSyncExternalStore(mesures.abonner, mesures.liste, mesures.liste);
  // Une chaîne, jamais un objet de voix : le navigateur en rend de neufs à chaque `getVoices()`, l'instantané ne serait pas stable. Le même lecteur
  // côté serveur et côté client : le rendu statique des essais lit lui aussi l'état calculé.
  const lireVoix = () => texteVoix(appel.lecteur.voix());
  const abonnerVoix = useMemo(
    () => (f: () => void) => {
      const retraits = [appel.abonner(f), appel.lecteur.abonner(f)]; // l'appel ouvert change la voix qui parle, le lecteur la liste des voix
      return () => retraits.forEach((r) => r());
    },
    [appel],
  );
  const voix = useSyncExternalStore(abonnerVoix, lireVoix, lireVoix);
  const derniere = liste[liste.length - 1] ?? null;
  return (
    <p className="appel-ligne" aria-live="off">
      <span className="appel-etat">appel ouvert</span>
      <span className="appel-voix"> · {voix}</span>
      {derniere ? <span className="appel-mesure"> · dernier délai : {texteMesure(derniere)}</span> : null}
      {liste.length ? <span className="appel-copie"> · {copier(mesures.texteCopie())}</span> : null}
    </p>
  );
}

const abonnerRien = (): (() => void) => () => {};
const ouvertRien = (): string | null => null;
const voixRien = (): EtatVoix => 'sans-synthese';

// L'état de l'onglet et celui des voix, relus à chaque changement. `permis` : le maire offre le mode appel (`appel_permis === true`) ; sinon
// l'instance de l'onglet n'est pas créée par ce rendu (celle qui existe déjà, d'un autre maire, est seulement lue). `distantes` : le réglage de CE
// maire ; l'état des voix est calculé pour lui, jamais pour l'appel ouvert ailleurs (le lecteur est partagé par tous les maires de l'onglet).
export function useAppel(permis: boolean, distantes = false): { appel: Appel | null; ouvert: string | null; voix: EtatVoix } {
  const appel = permis ? appelDeLOnglet() : courant;
  const ouvert = useSyncExternalStore(appel?.abonner ?? abonnerRien, appel ? () => appel.lire().ouvert : ouvertRien, ouvertRien);
  // Le même lecteur côté serveur et côté client (voir `LigneAppel`).
  const lireEtat = appel ? () => appel.lecteur.etat(distantes) : voixRien;
  const voix = useSyncExternalStore(appel?.lecteur.abonner ?? abonnerRien, lireEtat, lireEtat);
  return { appel, ouvert, voix };
}

// Les effets du mode appel d'un `Chat` (extraits d'`index.tsx`). À l'ouverture, la voix prend la marque haute du fil déjà chargé (rien du passé n'est lu) ;
// ensuite chaque mise à jour du fil lui est donnée. Tant que le fil n'est pas chargé (`journal` absent) rien ne part : le premier fil reçu serait lu en
// entier. `e` : l'époque du fil ; `repos` : le maire est au repos.
export function useAppelFil(a: {
  appel: Appel | null;
  enAppel: boolean;
  ouvert: string | null;
  cle: string;
  permis: boolean;
  distantes: boolean;
  journal: unknown;
  tours: Parameters<Appel['lecteur']['ouvrir']>[0];
  e: string | undefined;
  repos: boolean | undefined;
}): void {
  const { appel, enAppel, ouvert, cle, permis, distantes, journal, tours, e, repos } = a;
  const lecteurOuvert = useRef(false);
  useEffect(() => {
    if (!appel || !enAppel) {
      lecteurOuvert.current = false;
      return;
    }
    if (journal === undefined) return;
    if (!lecteurOuvert.current) {
      lecteurOuvert.current = true;
      appel.lecteur.ouvrir(tours, e ?? '');
    } else appel.lecteur.recevoir(tours);
  }, [appel, enAppel, journal, tours, e]);
  useEffect(() => {
    if (appel && enAppel && repos) appel.mesures.repos(); // le maire est au repos : un tour sans phrase à dire clôt la mesure « pas de voix »
  }, [appel, enAppel, repos]);
  // Le mode appel se ferme avec la conversation qui l'a ouvert (démontage, changement de maire) et si le serveur cesse de l'offrir.
  useEffect(() => () => appel?.fermer(cle), [appel, cle]);
  useEffect(() => {
    if (appel && !permis && ouvert === cle) appel.fermer(cle);
  }, [appel, permis, ouvert, cle]);
  // #126 : un appel ouvert avec des voix distantes se ferme si le serveur cesse de les admettre ; une permission qui arrive pendant un appel ne vaut
  // qu'à la prochaine ouverture.
  useEffect(() => {
    if (appel && ouvert === cle && appel.distantes() && !distantes) appel.fermer(cle);
  }, [appel, ouvert, cle, distantes]);
}
