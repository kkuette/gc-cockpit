// Faux de la reconnaissance du mode appel (gc-cockpit#135, étape 2) : une fausse `Reconnaissance` que les essais pilotent, et un faux constructeur de navigateur
// pour l'adaptateur. Aucune attente réelle : la réponse d'`available` est une promesse que l'essai résout lui-même, l'horloge est celle de `fixtures-voix.ts`.
import type { EcouteursReconnaissance, Reconnaissance, ResultatBrut, SessionReconnaissance } from '../web/reconnaissance.ts';

export const fin = (texte: string): ResultatBrut => ({ final: true, texte });
export const part = (texte: string): ResultatBrut => ({ final: false, texte });

export interface FausseSession extends SessionReconnaissance {
  ecouteurs: EcouteursReconnaissance;
  arrets: number; // `stop()`
  abandons: number; // `abort()`
  resultat(debut: number, liste: readonly ResultatBrut[]): void;
  finir(): void; // l'événement `end`
  echouer(code: string): void; // l'événement `error`
}

// Une attente d'`available` ou d'`install` que l'essai résout ou rejette à son heure.
export interface Attente {
  resoudre(v: unknown): void;
  rejeter(e: unknown): void;
}
export interface FausseReconnaissance extends Reconnaissance {
  journal: string[]; // « local », « disponible », « installer », « demarrer », dans l'ordre
  sessions: FausseSession[];
  prototype: boolean; // `local()` : le prototype porte `processLocally`
  avecDisponible: boolean;
  avecInstaller: boolean;
  reponse: unknown; // la réponse d'`available` quand elle n'est pas tenue
  tenir: boolean; // `available` ne répond que par `attentes`
  attentes: Attente[]; // une par appel d'`available` tenu
  installation: unknown; // la réponse d'`install`
  attentesInstall: Attente[];
  tenirInstall: boolean;
  quandDemarre?: () => void; // appelé dans `demarrer`, avant le retour
  derniere(): FausseSession;
}

const attente = (): { promesse: Promise<unknown>; a: Attente } => {
  let a!: Attente;
  const promesse = new Promise<unknown>((resoudre, rejeter) => {
    a = { resoudre, rejeter };
  });
  return { promesse, a };
};

export function fausseReconnaissance(o: Partial<Pick<FausseReconnaissance, 'prototype' | 'avecDisponible' | 'avecInstaller' | 'reponse' | 'tenir' | 'installation' | 'tenirInstall'>> = {}): FausseReconnaissance {
  const f: FausseReconnaissance = {
    journal: [],
    sessions: [],
    prototype: true,
    avecDisponible: true,
    avecInstaller: true,
    reponse: 'available',
    tenir: false,
    attentes: [],
    installation: true,
    attentesInstall: [],
    tenirInstall: false,
    ...o,
    local() {
      f.journal.push('local');
      return f.prototype;
    },
    aDisponible: () => f.avecDisponible,
    aInstaller: () => f.avecInstaller,
    disponible() {
      f.journal.push('disponible');
      if (!f.tenir) return Promise.resolve(f.reponse);
      const { promesse, a } = attente();
      f.attentes.push(a);
      return promesse;
    },
    installer() {
      f.journal.push('installer');
      if (!f.tenirInstall) return Promise.resolve(f.installation);
      const { promesse, a } = attente();
      f.attentesInstall.push(a);
      return promesse;
    },
    demarrer(e) {
      f.journal.push('demarrer');
      const s: FausseSession = {
        ecouteurs: e,
        arrets: 0,
        abandons: 0,
        arreter: () => void s.arrets++,
        abandonner: () => void s.abandons++,
        resultat: (debut, liste) => e.resultat(debut, liste),
        finir: () => e.fin(),
        echouer: (code) => e.erreur(code),
      };
      f.sessions.push(s);
      f.quandDemarre?.();
      return s;
    },
    derniere() {
      const s = f.sessions[f.sessions.length - 1];
      if (!s) throw new Error('aucune session');
      return s;
    },
  };
  return f;
}

// Laisse tourner les promesses déjà prêtes (les `await` de la garde) sans aucune attente de temps.
export const vider = async (): Promise<void> => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

export interface OptionsFauxNavigateur {
  prototype?: boolean; // le prototype porte `processLocally`
  available?: ((options: unknown) => Promise<unknown>) | null; // `null` : pas de fonction statique
  install?: ((options: unknown) => Promise<unknown>) | null;
  prefixe?: boolean; // le constructeur n'existe que sous le nom préfixé
}
export interface FauxNavigateur {
  portee: object;
  journal: string[]; // « constructeur », « prototype », « available », « install », « new », « lang=…», « processLocally=… », « start »
  options: unknown[]; // les arguments d'`available` et d'`install`
  instances: object[];
}

// Un faux constructeur de navigateur : le journal relève l'ordre exact des gestes, y compris la lecture du constructeur et le test du prototype.
export function fauxNavigateur(o: OptionsFauxNavigateur = {}): FauxNavigateur {
  const journal: string[] = [];
  const options: unknown[] = [];
  const instances: object[] = [];
  const base = {
    start() {
      journal.push('start');
    },
    stop() {
      journal.push('stop');
    },
    abort() {
      journal.push('abort');
    },
  };
  const reglages = new Set(['lang', 'continuous', 'interimResults', 'processLocally']);
  const prototype = new Proxy(base, {
    has(cible, cle) {
      if (cle === 'processLocally') {
        journal.push('prototype');
        return o.prototype !== false;
      }
      return Reflect.has(cible, cle);
    },
    set(_cible, cle, valeur, instance) {
      if (typeof cle === 'string' && reglages.has(cle)) journal.push(`${cle}=${String(valeur)}`);
      return Reflect.defineProperty(instance as object, cle, { value: valeur, writable: true, configurable: true, enumerable: true });
    },
  });
  const C = function (this: object) {
    journal.push('new');
    instances.push(this);
  } as unknown as Record<string, unknown>;
  Object.defineProperty(C, 'prototype', { value: prototype });
  if (o.available !== null) {
    C.available = (opts: unknown) => {
      journal.push('available');
      options.push(opts);
      return (o.available ?? (() => Promise.resolve('available')))(opts);
    };
  }
  if (o.install !== null && o.install !== undefined) {
    C.install = (opts: unknown) => {
      journal.push('install');
      options.push(opts);
      return o.install!(opts);
    };
  }
  const portee: Record<string, unknown> = {};
  Object.defineProperty(portee, o.prefixe ? 'webkitSpeechRecognition' : 'SpeechRecognition', {
    get() {
      journal.push('constructeur');
      return C;
    },
  });
  return { portee, journal, options, instances };
}
