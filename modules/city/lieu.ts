// Où une CLI de module (planche.ts, question.ts) retrouve la config et le dossier d'état de son instance (#94, D-10).
// Pur : ni `node:`, ni environnement, ni fichier lu ici ; l'appelant passe l'environnement, le dossier personnel et deux
// accès au disque. Copie IDENTIQUE dans modules/planches/ et modules/city/ (un module n'importe rien d'un autre ni du
// cœur) : serveur/test/maires-copies.test.ts les compare. Même grammaire de dossiers que `dossiers()` de
// serveur/src/chemins.ts (test de parité : modules/planches/test/lieu.test.ts).
//
// Pourquoi : lancée par un agent dans le pod d'une city, la CLI voyait un XDG_CONFIG_HOME ou un XDG_STATE_HOME qui n'est
// pas celui de l'installation, donc une autre config (ou aucune) et un autre dossier d'état. L'installeur consigne
// désormais ses dossiers dans instance.json (`{ instance, config, etat }`) ; ils font foi.

export const RE_INSTANCE = /^[a-z][a-z0-9-]{0,31}$/;
export const INSTANCE_PAR_DEFAUT = 'dev';

export interface Disque {
  lire(fichier: string): string | undefined; // contenu texte, undefined si absent ou illisible
  existe(chemin: string): boolean;
}

export interface Chemins {
  instance: string;
  config: string; // dossier de config.json
  etat: string; // dossier d'état de l'instance (planches/, questions/)
  installee: boolean; // un instance.json valide a été trouvé à côté de ce fichier installé
  configTrouvee: boolean; // config.json existe dans `config`
}

type Env = Record<string, string | undefined>;

const SANS_CONTROLE = (s: string) => !/[\u0000-\u001f\u007f]/.test(s);
const absolu = (v: unknown): v is string => typeof v === 'string' && v.startsWith('/') && v.length <= 1024 && SANS_CONTROLE(v);
const joindre = (...p: string[]) => p.join('/').replace(/\/{2,}/g, '/');
const parent = (f: string) => f.replace(/\/[^/]*$/, '') || '/';

// <base>/gc-cockpit/<instance> pour la première base utilisable, sinon la base par défaut.
function defaut(env: Env, variable: string, sous: string, home: string, instance: string): string {
  return joindre(env[variable] || joindre(home, sous), 'gc-cockpit', instance);
}

// Un dossier consigné s'il est absolu et valable ici ; sinon le premier `<base>/gc-cockpit/<instance>` qui existe ; sinon le défaut.
function choisir(consigne: unknown, existe: (d: string) => boolean, bases: (string | undefined)[], instance: string, parDefaut: string, accepte = existe): string {
  if (absolu(consigne) && accepte(consigne)) return consigne;
  for (const base of bases) {
    if (!base) continue;
    const d = joindre(base, 'gc-cockpit', instance);
    if (existe(d)) return d;
  }
  return parDefaut;
}

// fichierModule : le fichier installé (<partage>/modules/<module>/<fichier>.ts) ; instance.json est dans <partage>.
export function cheminsInstance(fichierModule: string, env: Env, home: string, disque: Disque): Chemins {
  let instance = INSTANCE_PAR_DEFAUT;
  let lu: { config?: unknown; etat?: unknown } | undefined;
  try {
    const brut = disque.lire(joindre(parent(parent(parent(fichierModule))), 'instance.json'));
    const j = brut === undefined ? undefined : (JSON.parse(brut) as Record<string, unknown> | null);
    if (j && typeof j === 'object' && typeof j.instance === 'string' && RE_INSTANCE.test(j.instance)) {
      instance = j.instance;
      lu = j;
    }
  } catch {
    /* illisible : comme hors instance installée */
  }

  if (!lu) {
    // hors instance installée (lancement depuis le dépôt) : comportement d'avant, rien de plus
    const config = defaut(env, 'XDG_CONFIG_HOME', '.config', home, instance);
    return { instance, config, etat: defaut(env, 'XDG_STATE_HOME', '.local/state', home, instance), installee: false, configTrouvee: disque.existe(joindre(config, 'config.json')) };
  }

  // Un dossier consigné n'est pris que s'il existe là où tourne la CLI : l'instance.json recopié dans un autre conteneur
  // (pod du maire) porte des chemins qui n'y existent pas. Sinon : la recherche de repli, comme pour un instance.json
  // d'avant (champ absent) : le premier dossier qui existe sous $XDG_*, puis sous ~, puis le défaut.
  const avecConfig = (c: string) => disque.existe(joindre(c, 'config.json'));
  const config = choisir(lu.config, avecConfig, [env.XDG_CONFIG_HOME, joindre(home, '.config')], instance, defaut(env, 'XDG_CONFIG_HOME', '.config', home, instance));
  // L'état d'une installation toute neuve n'existe pas encore : si la config consignée a été trouvée ici, c'est le même
  // environnement que l'installeur et l'état consigné fait foi même sans dossier.
  const configConsignee = absolu(lu.config) && config === lu.config;
  const etat = choisir(lu.etat, (e) => disque.existe(e), [env.XDG_STATE_HOME, joindre(home, '.local/state')], instance, defaut(env, 'XDG_STATE_HOME', '.local/state', home, instance), (e) => configConsignee || disque.existe(e));
  return { instance, config, etat, installee: true, configTrouvee: disque.existe(joindre(config, 'config.json')) };
}
