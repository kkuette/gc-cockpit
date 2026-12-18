// Aide des essais qui jugent les appels tmux d'un geste (#142, piège #112 de CLAUDE.md) : un contexte `AsyncLocalStorage` posé autour
// de la commande (`avecGeste`) distingue ses appels de ceux des veilles, de la vue, des tâches et des suivis, lancés hors geste ;
// un espion de `spawn` note les tmux que le geste lance (effets et lectures), sur l'`argv` réellement passé : le `-S` jugé est
// `argv[1]`, la commande `argv[2]`, le reste (`-t …` compris) `argv.slice(2)`. L'instance visée est notée sur le prototype de `Maire`
// (`tenir`, `gardeCleRelance`), avec le socket de sa config. Jamais le journal global du faux tmux. Noms factices seulement.
// Voie processus seulement : avec `liaison: true`, les échanges passent par une liaison déjà ouverte, sans nouveau `spawn`, et ne
// sont pas vus ; l'ouverture elle-même de la liaison (argv `-C attach-session`) serait vue, ses échanges non. Le banc de ce fichier
// n'allume pas la clé.
// Copie à côté de celle de `modules/maire/test/acces.test.ts` (même `AsyncLocalStorage` de geste) : les fichiers de module isolés
// ne peuvent pas importer d'un essai du serveur ; une troisième copie appellerait un ticket d'entretien.
import { AsyncLocalStorage } from 'node:async_hooks';
import cp from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { Maire } from '../../modules/maire/maire.ts';

export interface AppelTmux {
  geste: string;
  socket: string; // `argv[1]`, la valeur qui suit `-S` dans l'argv passé à `spawn`
  commande: string; // `argv[2]`
  args: string[]; // `argv.slice(2)` : la commande, la cible `-t …` et le reste tel que tmux les reçoit
}

export interface Cible {
  geste: string;
  socket: string;
  methode: 'tenir' | 'gardeCleRelance';
}

// Le « geste » des tmux lancés hors de tout geste : `appelsTmux(HORS_GESTE)` les rend, pour qu'un contrôle puisse affirmer qu'un appel
// du dehors est bien parti. Jamais un nom de geste (`avecGeste` le refuse).
export const HORS_GESTE = '';

export interface Espion {
  vider(): void;
  appelsTmux(geste: string): AppelTmux[];
  cibles(geste: string): Cible[];
  restaurer(): void;
}

const GESTE = new AsyncLocalStorage<string>();

export const avecGeste = <T>(nom: string, f: () => Promise<T>): Promise<T> => {
  if (nom === HORS_GESTE) throw new Error('un geste porte un nom');
  return GESTE.run(nom, f);
};

// Le socket d'une instance tel que sa config le porte : dans les bancs d'essai, un chemin absolu par maire.
const socketDe = (m: Maire): string => m.cfg.tmux;

interface ProtoMaire {
  tenir<T>(this: Maire, f: () => Promise<T>): Promise<T>;
  gardeCleRelance(this: Maire): void;
}

// Installe l'espion de `spawn` et ceux du prototype de `Maire` (toutes les instances du module chargé) ; `restaurer()` remet les
// originaux. Transparent : chaque espion appelle l'original sans changer son résultat ni ses erreurs, à une exception près : un tmux
// lancé sans `-S` dans un geste est refusé. `syncBuiltinESMExports()` fait voir l'espion au `spawn` nommé importé par `maire.ts`.
export function espionnerMaire(): Espion {
  const proto = Maire.prototype as unknown as ProtoMaire;
  const orig = { tenir: proto.tenir, gardeCleRelance: proto.gardeCleRelance };
  const origSpawn = cp.spawn;
  const appels: AppelTmux[] = [];
  const ciblesList: Cible[] = [];
  let installe = true;

  const espionSpawn = function (this: unknown, ...args: Parameters<typeof origSpawn>): ReturnType<typeof origSpawn> {
    const geste = GESTE.getStore();
    const [file, argv0] = args;
    if (file === 'tmux' || (typeof file === 'string' && Array.isArray(argv0))) {
      let argv: string[] = [];
      if (file === 'tmux') argv = argv0 as string[];
      else {
        const i = (argv0 as string[]).indexOf('tmux');
        if (i >= 0) argv = (argv0 as string[]).slice(i + 1); // commande d'accès : `acces… tmux -S …`
      }
      if (argv.length > 0) {
        // Hors geste, l'espion ne refuse rien : un argv sans `-S` n'y est simplement pas noté.
        if (geste !== undefined && argv[0] !== '-S') throw new Error(`tmux lancé sans -S : ${argv[0] ?? '(vide)'}`);
        if (argv[0] === '-S') appels.push({ geste: geste ?? HORS_GESTE, socket: argv[1] ?? '', commande: argv[2] ?? '', args: argv.slice(2) });
      }
    }
    return origSpawn.apply(this as never, args);
  } as typeof cp.spawn;
  cp.spawn = espionSpawn;
  syncBuiltinESMExports();

  proto.tenir = function <T>(this: Maire, f: () => Promise<T>): Promise<T> {
    const geste = GESTE.getStore();
    if (geste !== undefined) ciblesList.push({ geste, socket: socketDe(this), methode: 'tenir' });
    return orig.tenir.call(this, f) as Promise<T>;
  };
  proto.gardeCleRelance = function (this: Maire): void {
    const geste = GESTE.getStore();
    if (geste !== undefined) ciblesList.push({ geste, socket: socketDe(this), methode: 'gardeCleRelance' });
    orig.gardeCleRelance.call(this);
  };

  return {
    vider() {
      appels.length = 0;
      ciblesList.length = 0;
    },
    appelsTmux: (geste) => appels.filter((a) => a.geste === geste),
    cibles: (geste) => ciblesList.filter((c) => c.geste === geste),
    restaurer() {
      if (!installe) return;
      installe = false;
      cp.spawn = origSpawn;
      syncBuiltinESMExports();
      proto.tenir = orig.tenir;
      proto.gardeCleRelance = orig.gardeCleRelance;
    },
  };
}
