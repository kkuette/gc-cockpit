// L'état du mode appel de l'onglet et la mesure du délai avant la voix (gc-cockpit#121, étape 1), hors des composants, sans React ni cœur.
// Rien ici ne part vers le serveur : aucun appel, aucune ligne de journal. L'état est en mémoire de la page (un rechargement l'oublie) ; aucun stockage du
// navigateur n'est lu ni écrit. Un SEUL maire est en mode appel à la fois : en ouvrir un second ferme le premier et coupe sa voix. Le réglage
// des voix distantes (#126) est celui de l'appel ouvert : posé à l'ouverture, remis à « éteint » à la fermeture et à l'ouverture d'un autre maire.
// La synthèse, l'horloge et l'écouteur de fermeture de page sont injectés : les essais prennent des faux.
import { creerLecteur, estDistante, type Horloge, type Lecteur, type Synthese, type VoixDispo } from './voix.ts';

export const MESURES_GARDEES = 20;

// Une mesure close, en millisecondes de l'horloge monotone ; `null` : part inconnue.
export interface Mesure {
  total: number | null; // envoi → début de la voix ; `null` si le tour n'a pas parlé
  envoiRemise: number | null;
  remiseBloc: number | null;
  blocVoix: number | null;
  sansVoix: boolean;
  paroleEnvoi?: number; // fin de parole → envoi, SEULEMENT pour un tour parlé (#135) : délai de fin de tour plus latence de la page, pas un délai de reconnaissance
  occupe?: true; // le maire n'était pas au repos à l'envoi : ce délai n'est pas celui d'une réponse (voir `debuterMesure`) ; absent sinon
}

const secondes = (ms: number) => (ms / 1000).toFixed(1).replace('.', ',');
const part = (ms: number | null) => (ms === null ? '?' : secondes(ms));

// « 1,8 s (envoi → remise 0,2 · remise → bloc 1,3 · bloc → voix 0,3) » ; « pas de voix » pour un tour qui n'a rien dit.
export function texteMesure(m: Mesure): string {
  if (m.occupe) return 'non mesuré : le maire travaillait encore à l’envoi';
  const parts = `envoi → remise ${part(m.envoiRemise)} · remise → bloc ${part(m.remiseBloc)} · bloc → voix ${part(m.blocVoix)}`;
  const parole = m.paroleEnvoi === undefined ? '' : ` · parole → envoi ${secondes(m.paroleEnvoi)}`;
  if (m.sansVoix || m.total === null) return `pas de voix (${parts})${parole}`;
  return `${secondes(m.total)} s (${parts})${parole}`;
}

export interface Mesures {
  // Clic ou Entrée d'un envoi vocal. `occupe` : le maire n'était pas au repos à cet instant. Les blocs qui suivent peuvent alors être la fin de sa
  // réponse d'avant, et le message attend son tour : la mesure est gardée, marquée `occupe`, affichée comme non mesurée et tenue hors de la copie.
  // `finParole` : l'instant (même horloge) du dernier résultat du tour parlé qui part ; absent pour un message tapé.
  debuterMesure(occupe?: boolean, finParole?: number): void;
  remis(): void; // réponse `remis` du suivi
  bloc(phrases: number): void; // un bloc du maire est pris en charge (nombre de phrases à dire)
  voix(): void; // début réel du premier énoncé
  repos(): void; // le maire est au repos
  refuse(): void; // l'envoi a été refusé avant « remis » : ce n'est pas une mesure
  fermer(): void; // le mode appel se ferme
  liste(): readonly Mesure[]; // référence stable entre deux changements
  derniere(): Mesure | null;
  abonner(f: () => void): () => void;
  texteCopie(): string;
}

interface Ouverte {
  t0: number;
  t1: number | null;
  t2: number | null;
  parlable: boolean; // au moins un bloc pris en charge avait une phrase à dire
  occupe: boolean;
  paroleEnvoi?: number;
}

export function creerMesures(horloge: Pick<Horloge, 'maintenant'>): Mesures {
  let ouverte: Ouverte | null = null;
  let mesures: readonly Mesure[] = [];
  const abonnes = new Set<() => void>();
  const prevenir = () => {
    for (const f of [...abonnes]) f();
  };
  const garder = (m: Mesure) => {
    if (ouverte?.occupe) m = { ...m, occupe: true };
    if (ouverte?.paroleEnvoi !== undefined) m = { ...m, paroleEnvoi: ouverte.paroleEnvoi };
    mesures = [...mesures, m].slice(-MESURES_GARDEES);
    ouverte = null;
    prevenir();
  };
  const sans = (o: Ouverte): Mesure => ({
    total: null,
    envoiRemise: o.t1 === null ? null : o.t1 - o.t0,
    remiseBloc: o.t1 === null || o.t2 === null ? null : o.t2 - o.t1,
    blocVoix: null,
    sansVoix: true,
  });
  return {
    debuterMesure(occupe = false, finParole) {
      if (ouverte) garder(sans(ouverte));
      const t0 = horloge.maintenant();
      ouverte = { t0, t1: null, t2: null, parlable: false, occupe, ...(finParole === undefined ? {} : { paroleEnvoi: Math.max(0, t0 - finParole) }) };
    },
    remis() {
      // Une remise qui suit déjà le premier bloc n'en est pas une pour cette mesure : part inconnue.
      if (ouverte && ouverte.t1 === null && ouverte.t2 === null) ouverte.t1 = horloge.maintenant();
    },
    bloc(phrases) {
      if (!ouverte) return;
      if (ouverte.t2 === null) ouverte.t2 = horloge.maintenant();
      if (phrases > 0) ouverte.parlable = true;
    },
    voix() {
      const o = ouverte;
      if (!o || o.t2 === null) return;
      const t3 = horloge.maintenant();
      garder({
        total: t3 - o.t0,
        envoiRemise: o.t1 === null ? null : o.t1 - o.t0,
        remiseBloc: o.t1 === null ? null : o.t2 - o.t1,
        blocVoix: t3 - o.t2,
        sansVoix: false,
      });
    },
    repos() {
      // Un bloc est arrivé et aucun n'avait de phrase à dire : ce tour ne parlera pas. Sinon on attend le début de la voix.
      if (ouverte && ouverte.t2 !== null && !ouverte.parlable) garder(sans(ouverte));
    },
    refuse() {
      ouverte = null;
    },
    fermer() {
      if (ouverte) garder(sans(ouverte));
    },
    liste: () => mesures,
    derniere: () => mesures[mesures.length - 1] ?? null,
    abonner(f) {
      abonnes.add(f);
      return () => void abonnes.delete(f);
    },
    // Une ligne par mesure, de la plus ancienne à la plus récente : total, envoi → remise, remise → bloc, bloc → voix, séparés par une
    // tabulation, secondes à un chiffre après la virgule (virgule décimale), champ vide pour une part inconnue. Aucun texte, aucun en-tête.
    // Une mesure prise maire occupé n'y figure pas : ce n'est pas un délai de réponse. Un tour parlé (#135) ajoute une CINQUIÈME colonne, fin de parole
    // → envoi ; les quatre premières ne bougent pas, et un message tapé garde ses quatre colonnes.
    texteCopie() {
      const champ = (ms: number | null) => (ms === null ? '' : secondes(ms));
      return mesures
        .filter((m) => !m.occupe)
        .map((m) => [m.total, m.envoiRemise, m.remiseBloc, m.blocVoix, ...(m.paroleEnvoi === undefined ? [] : [m.paroleEnvoi])].map(champ).join('\t'))
        .join('\n');
    },
  };
}

export const NOM_VOIX_MAX = 60;
const RE_NOM_REFUSE = /[\p{C}\p{Zl}\p{Zp}]/gu;
// Le nom d'une voix vient du navigateur : sans contrôle, format ni séparateur de ligne, blancs réduits, 60 points de code au plus.
export function nomVoix(nom: string): string {
  const net = nom.replace(RE_NOM_REFUSE, '').replace(/\s+/gu, ' ').trim();
  if (net === '') return 'sans nom';
  const points = Array.from(net);
  return points.length > NOM_VOIX_MAX ? `${points.slice(0, NOM_VOIX_MAX).join('')}…` : net;
}
// La ligne de l'appel dit quelle voix parle, et quand elle est distante ce qui part et chez qui.
export function texteVoix(v: VoixDispo | null): string {
  if (!v) return 'aucune voix';
  const nom = `voix : ${nomVoix(v.nom)}`;
  return estDistante(v) ? `${nom} (distante : le texte des réponses part chez l’éditeur du navigateur)` : nom;
}

export interface EtatAppel {
  ouvert: string | null; // la clé (identité) du maire en mode appel, ou `null`
}
export interface DepsAppel {
  synthese: Synthese | null;
  horloge: Horloge;
  surPageHide?: (f: () => void) => () => void; // pose l'écouteur de fermeture de page, rend son retrait
}
export interface Appel {
  lire(): EtatAppel;
  abonner(f: () => void): () => void;
  ouvrir(cle: string, distantes?: boolean): void; // `distantes` : le réglage du maire, posé pour la durée de CET appel (seul `true` l'allume)
  fermer(cle?: string): void;
  distantes(): boolean; // le réglage de l'appel ouvert ; faux sans appel
  envoi(occupe?: boolean, finParole?: number): void; // un nouveau message part en mode appel : la voix est coupée, une mesure commence (`occupe` : le maire n'était pas au repos ; `finParole` : un tour parlé, #135)
  abonnerParole(f: (parle: boolean) => void): () => void; // « le maire parle » : bascule de la file des phrases du lecteur (#135)
  lecteur: Lecteur;
  mesures: Mesures;
}

export function creerAppel(d: DepsAppel): Appel {
  const mesures = creerMesures(d.horloge);
  // Le réglage appartient à l'appel ouvert, pas au lecteur : `envoi()` coupe le lecteur à chaque message vocal et ne doit pas l'éteindre.
  let distantes = false;
  const parole = new Set<(parle: boolean) => void>();
  const lecteur = creerLecteur({
    synthese: d.synthese,
    surParole: (parle) => {
      for (const f of [...parole]) f(parle);
    },
    distantes: () => distantes,
    horloge: d.horloge,
    surBloc: (phrases) => mesures.bloc(phrases),
    surVoix: () => mesures.voix(),
  });
  let etat: EtatAppel = { ouvert: null };
  const abonnes = new Set<() => void>();
  let retirerPageHide: (() => void) | null = null;
  const poser = (ouvert: string | null) => {
    etat = { ouvert };
    for (const f of [...abonnes]) f();
  };
  return {
    lire: () => etat,
    abonner(f) {
      abonnes.add(f);
      return () => void abonnes.delete(f);
    },
    ouvrir(cle, avecDistantes = false) {
      if (etat.ouvert === cle) return;
      if (etat.ouvert !== null) {
        lecteur.couper();
        mesures.fermer();
      }
      distantes = avecDistantes === true; // après la coupure : la voix du maire d'avant ne part jamais avec le réglage du suivant
      // L'écouteur est posé à la première ouverture seulement : jamais de geste vers la synthèse avant un clic.
      if (!retirerPageHide && d.surPageHide) retirerPageHide = d.surPageHide(() => lecteur.couper());
      poser(cle);
    },
    fermer(cle) {
      if (etat.ouvert === null || (cle !== undefined && etat.ouvert !== cle)) return;
      lecteur.couper();
      mesures.fermer();
      distantes = false;
      poser(null);
    },
    distantes: () => distantes,
    envoi(occupe = false, finParole) {
      lecteur.couper();
      mesures.debuterMesure(occupe, finParole);
    },
    abonnerParole(f) {
      parole.add(f);
      return () => void parole.delete(f);
    },
    lecteur,
    mesures,
  };
}
