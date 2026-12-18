// L'adaptateur de la reconnaissance vocale du navigateur (gc-cockpit#135, étape 2) : le SEUL fichier de la page qui nomme l'interface du navigateur.
// Il ne fait que les gestes de l'interface `Reconnaissance` (reconnaissance.ts), sans aucun jugement : la garde « sur l'appareil » est dans `garder`.
// Un seul démarrage dans ce fichier, et toute affectation du réglage « sur l'appareil » est le littéral `true` : aucun réglage ne peut le lever.
// `portee` est injectable pour que les recettes passent un faux constructeur de navigateur.
import { LANGUE, type EcouteursReconnaissance, type Reconnaissance, type ResultatBrut, type SessionReconnaissance } from './reconnaissance.ts';

interface Alternative {
  transcript: string;
}
interface ResultatNavigateur {
  isFinal: boolean;
  [i: number]: Alternative | undefined;
}
interface EvenementResultat {
  resultIndex: number;
  results: { length: number; [i: number]: ResultatNavigateur | undefined };
}
interface InstanceNavigateur {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally: boolean;
  onresult: ((e: EvenementResultat) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error?: unknown }) => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
interface Constructeur {
  new (): InstanceNavigateur;
  prototype: object;
  available?: (options: unknown) => Promise<unknown>;
  install?: (options: unknown) => Promise<unknown>;
}

const OPTIONS = { langs: [LANGUE], processLocally: true };

const lireListe = (r: EvenementResultat['results']): ResultatBrut[] =>
  Array.from({ length: r.length }, (_, i) => ({ final: r[i]?.isFinal === true, texte: r[i]?.[0]?.transcript ?? '' }));

// `null` sans constructeur : le bouton le dit en mots (état `indisponible`).
export function reconnaissanceNavigateur(portee: object = globalThis): Reconnaissance | null {
  const g = portee as { SpeechRecognition?: Constructeur; webkitSpeechRecognition?: Constructeur };
  const C = g.SpeechRecognition ?? g.webkitSpeechRecognition;
  if (typeof C !== 'function') return null;
  return {
    local: () => 'processLocally' in C.prototype,
    aDisponible: () => typeof C.available === 'function',
    aInstaller: () => typeof C.install === 'function',
    disponible: () => C.available!(OPTIONS),
    installer: () => C.install!(OPTIONS),
    demarrer(e: EcouteursReconnaissance): SessionReconnaissance {
      const s = new C();
      s.lang = LANGUE;
      s.continuous = true;
      s.interimResults = true;
      s.processLocally = true;
      s.onresult = (ev) => e.resultat(ev.resultIndex, lireListe(ev.results));
      s.onend = () => e.fin();
      s.onerror = (ev) => e.erreur(String(ev.error));
      s.start();
      return { arreter: () => s.stop(), abandonner: () => s.abort() };
    },
  };
}
