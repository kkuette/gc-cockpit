// Le micro côté page (gc-cockpit#135, étape 2) : l'instance de l'onglet, le bouton, la ligne « en cours » et le hook qui relie le contrôleur
// (`micro-etat.ts`, sans React) à l'onglet Maire. Rien ici n'envoie quoi que ce soit : un texte reconnu part par `envoyer` du fil, ou revient au champ
// (`micro-sorties.ts`). Aucune ressource externe, aucune police d'icônes : le micro est un SVG en ligne. Aucun écouteur de touche.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { Appel } from './appel-etat.ts';
import { horlogeReelle } from './appel.tsx';
import type { Commande } from './envois.ts';
import { Micro, motsEtat, type LectureMicro } from './micro-etat.ts';
import { creerSorties, occupation, suivreEnvoi, type HoteMicro } from './micro-sorties.ts';
import { reconnaissanceNavigateur } from './reconnaissance-navigateur.ts';

let courant: Micro | null = null;
// L'écouteur de page cachée : l'écoute s'arrête dès que la page n'est plus au premier plan ou se ferme (REQ-020).
const surCachee = (f: () => void): (() => void) => {
  const cachee = () => {
    if (document.visibilityState === 'hidden') f();
  };
  document.addEventListener('visibilitychange', cachee);
  globalThis.addEventListener('pagehide', f);
  return () => {
    document.removeEventListener('visibilitychange', cachee);
    globalThis.removeEventListener('pagehide', f);
  };
};
// L'instance de l'onglet : créée à la première demande d'un maire qui offre le micro, jamais avant. La créer n'interroge rien (ni `available`, ni le constructeur).
export function microDeLOnglet(): Micro {
  courant ??= new Micro({ reconnaissance: reconnaissanceNavigateur(), horloge: horlogeReelle(), surCachee });
  return courant;
}
// Pour les essais : pose (ou retire, avec `null`) l'instance de l'onglet.
export function fournirMicro(m: Micro | null): void {
  courant = m;
}

const abonnerRien = (): (() => void) => () => {};
const lectureRien: LectureMicro = { cle: null, mode: null, etat: { nom: 'verification', raison: null }, enCours: '' };
const lireRien = (): LectureMicro => lectureRien;

// Les mots de l'état : un nom accessible qui dit l'état, jamais la couleur seule ; `indisponible` dit pourquoi.
export const nomMicro = (l: LectureMicro): string => {
  const mots = motsEtat(l.etat, l.mode);
  return l.etat.nom === 'indisponible' ? `micro : indisponible, ${mots}` : `micro : ${mots}`;
};

// Le bouton de la barre de saisie, à la place laissée libre à gauche du bouton d'appel. Jamais caché quand le serveur publie le réglage : inactif
// tant que l'état n'est pas connu et quand le navigateur ne sait pas, avec ses mots à côté.
export function BoutonMicro({ lecture, cliquer }: { lecture: LectureMicro; cliquer: () => void }) {
  const nom = lecture.etat.nom;
  return (
    <span className="micro-groupe">
      <button type="button" className="ghost micro-btn" aria-pressed={nom === 'ecoute'} aria-label={nomMicro(lecture)} disabled={nom === 'verification' || nom === 'indisponible'} onClick={cliquer}>
        <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <rect x="6" y="1.5" width="6" height="9" rx="3" />
          <path d="M3 8.5a6 6 0 0 0 12 0M9 14.5v2" />
        </svg>
      </button>
      <span className="appel-raison">{motsEtat(lecture.etat, lecture.mode)}</span>
    </span>
  );
}

// Ce que le micro entend pendant qu'on parle, sous le champ : un élément à part, jamais écrit dans le champ.
export function LigneMicro({ texte }: { texte: string }) {
  return texte === '' ? null : (
    <p className="micro-ligne" aria-live="polite">
      en cours : {texte}
    </p>
  );
}

export interface MicroHote {
  offert: boolean;
  lecture: LectureMicro;
  cliquer(): void;
  arreter(): void; // Entrée : l'écoute de CE maire s'arrête, le partiel est jeté
  suivre(cmd: Commande): Commande; // la fin de l'envoi d'un tour parlé, refusé ou non, lève la suspension de l'écoute
}

// `delai` : celui que le serveur publie pour CE maire (`null` : pas de micro, rien n'est créé ni interrogé). `hote` : relu à chaque sortie du
// contrôleur par une référence mise à jour à chaque commit, jamais figé au clic.
export function useMicro(a: { cle: string; delai: number | null; enAppel: boolean; appel: Appel | null; hote: HoteMicro }): MicroHote {
  const { cle, delai, enAppel, appel, hote } = a;
  const offert = delai !== null;
  const micro = offert ? microDeLOnglet() : courant; // sans réglage, l'instance qui existe déjà (d'un autre maire) est seulement lue
  const lire = micro ? micro.lire : lireRien; // le même instantané côté serveur : le rendu statique des essais lit l'état du contrôleur
  const lecture = useSyncExternalStore(micro ? (f) => micro.abonner(f) : abonnerRien, lire, lire);
  const ref = useRef(hote);
  useLayoutEffect(() => {
    ref.current = hote;
  });
  const occ = useMemo(() => (micro ? occupation(micro) : null), [micro]);
  // L'Occupation appartient à ce Chat : au démontage, au changement de maire ou quand le micro change, elle se ferme et n'agit plus,
  // pour qu'une fin d'envoi tardive ne lève pas la suspension posée par la voix d'un autre maire (B-1). L'effet la rouvre d'abord : quand React
  // rejoue les effets d'un montage (mode strict), l'occupation gardée par `useMemo` vient d'être fermée, et sans cela la voix ne suspendrait plus l'écoute.
  useEffect(() => {
    occ?.ouvrir();
    return () => occ?.fermer();
  }, [occ]);
  const mode = enAppel ? 'appel' : 'dictee';
  useEffect(() => {
    if (offert) void micro?.verifier(); // l'état de la garde se dit avant tout clic (`available` n'ouvre pas le micro : non établi)
  }, [offert, micro]);
  useEffect(() => () => micro?.arreter(cle), [micro, cle, offert]); // démontage, changement de maire, réglage retiré
  useEffect(() => {
    if (offert) micro?.changerMode(cle, mode);
  }, [offert, micro, cle, mode]);
  useEffect(() => {
    if (!offert || !appel || !occ) return;
    occ.parle(appel.lecteur.parle());
    return appel.abonnerParole(occ.parle);
  }, [offert, appel, occ]);
  const cliquer = useCallback(() => {
    if (micro && occ && delai !== null) micro.cliquer(cle, mode, delai, creerSorties(() => ref.current, occ)); // `ref` est relu à chaque sortie, jamais ce rendu-ci
  }, [micro, occ, cle, mode, delai]);
  const arreter = useCallback(() => micro?.arreter(cle), [micro, cle]);
  const suivre = useCallback((cmd: Commande): Commande => (occ ? suivreEnvoi(cmd, occ) : cmd), [occ]);
  return { offert, lecture, cliquer, arreter, suivre };
}
