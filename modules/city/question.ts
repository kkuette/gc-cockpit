// Fils des questions de la section Chaînes : le user répond depuis le cockpit (relayé au maire),
// le maire répond par cette CLI, même format et mêmes droits que les fils des planches.
//
// Un fil = <racine>/<base64url(clé)>.jsonl, une ligne par message {auteur user|maire, texte, ts}.
// Le nom en base64url n'a ni « / » ni « . » en tête : aucune clé ne sort du dossier, et `lister`
// le décode. Le dossier reste au user (700, fichiers 600), hors de tout dépôt.
//
// Usage :
//   question.ts repondre CLE TEXTE   réponse du maire au fil de la question (TEXTE « - » = stdin)
//   question.ts fil CLE
//   question.ts lister
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, statSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { cheminsInstance, type Disque } from './lieu.ts';
import { RE_IDENTITE } from './maires.ts';

export const MAX_TEXTE = 20000;
export const MAX_FIL = 200; // messages par fil rendus au cockpit
export const MAX_FILS = 200; // fils publiés, les plus récents d'abord
export const MAX_PUBLIE = 1 << 20; // total des textes publiés au navigateur, tous fils confondus
export const RE_CLE = /^[^\s\x00-\x1f\x7f]{1,200}$/;
const MAX_NOM = 255; // octets d'un nom de fichier

export interface Message {
  auteur: 'user' | 'maire';
  texte: string;
  ts: number;
  maire?: string; // #94 : le maire à qui la réponse a été relayée (identité), seulement avec plusieurs maires ; un champ absent ou mal formé est ignoré
}

const identiteLue = (v: unknown): string | undefined => (typeof v === 'string' && RE_IDENTITE.test(v) ? v : undefined);

// Nom du fichier d'une clé, ou une erreur (clé invalide, ou nom trop long pour le système de fichiers).
export function nomFil(cle: unknown): string {
  if (typeof cle !== 'string' || !RE_CLE.test(cle)) throw new Error(`clé invalide (attendu ${RE_CLE.source}) : ${JSON.stringify(cle)}`);
  const nom = `${Buffer.from(cle).toString('base64url')}.jsonl`;
  if (nom.length > MAX_NOM) throw new Error('clé trop longue');
  return nom;
}

const cleDe = (nom: string): string | null => {
  if (!nom.endsWith('.jsonl')) return null;
  const cle = Buffer.from(nom.slice(0, -6), 'base64url').toString();
  try {
    return nomFil(cle) === nom ? cle : null; // refuse un nom qui n'est pas celui d'une clé
  } catch {
    return null;
  }
};

const deux = (n: number) => String(n).padStart(2, '0');
const quand = (s: number, secondes = false) => {
  const d = new Date(s * 1000);
  const h = `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())} ${deux(d.getHours())}:${deux(d.getMinutes())}`;
  return secondes ? `${h}:${deux(d.getSeconds())}` : h;
};

// Un message au fil : une ligne ajoutée en une seule écriture, jamais entrelacée entre le
// cockpit et la CLI. Le premier message crée le fil.
export function ajouter(racine: string, cle: string, auteur: string, texte: unknown, o: { maire?: string } = {}): Message {
  const nom = nomFil(cle);
  if (auteur !== 'user' && auteur !== 'maire') throw new Error('auteur : user ou maire');
  if (typeof texte !== 'string' || !texte.trim() || texte.length > MAX_TEXTE) throw new Error('texte vide ou trop long');
  for (const x of [dirname(racine), racine]) {
    // dossier d'état et fils : au user seul
    mkdirSync(x, { recursive: true, mode: 0o700 });
    chmodSync(x, 0o700);
  }
  const maire = identiteLue(o.maire);
  const m: Message = { auteur, texte: texte.trim(), ts: Date.now() / 1000, ...(maire !== undefined && { maire }) };
  const fd = openSync(join(racine, nom), 'a', 0o600);
  try {
    writeSync(fd, JSON.stringify(m) + '\n');
  } finally {
    closeSync(fd);
  }
  return m;
}

// Tous les messages lisibles du fil ; une ligne tronquée ou de forme inconnue est ignorée.
function lire(racine: string, cle: string): Message[] {
  let lignes: string[];
  try {
    lignes = readFileSync(join(racine, nomFil(cle)), 'utf8').split('\n');
  } catch {
    return [];
  }
  const sortie: Message[] = [];
  for (const l of lignes) {
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(l) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!m || typeof m !== 'object' || (m.auteur !== 'user' && m.auteur !== 'maire') || typeof m.texte !== 'string') continue;
    const maire = identiteLue(m.maire);
    sortie.push({ auteur: m.auteur, texte: m.texte, ts: Number(m.ts) || 0, ...(maire !== undefined && { maire }) });
  }
  return sortie;
}

export const fil = (racine: string, cle: string): Message[] => lire(racine, cle).slice(-MAX_FIL);

export const existe = (racine: string, cle: string): boolean => {
  try {
    return statSync(join(racine, nomFil(cle))).isFile();
  } catch {
    return false;
  }
};

// Les fils, le plus récemment écrit d'abord.
export function lister(racine: string): { cle: string; maj: number; n: number }[] {
  let noms: string[];
  try {
    noms = readdirSync(racine);
  } catch {
    return [];
  }
  const sortie: { cle: string; maj: number; n: number }[] = [];
  for (const nom of noms) {
    const cle = cleDe(nom);
    if (cle === null) continue;
    try {
      sortie.push({ cle, maj: statSync(join(racine, nom)).mtimeMs / 1000, n: lire(racine, cle).length });
    } catch {
      /* disparu entre la liste et la lecture */
    }
  }
  return sortie.sort((a, b) => b.maj - a.maj);
}

// Ce que le cockpit reçoit : les MAX_FILS fils les plus récents, chacun avec ses derniers
// messages, sans dépasser MAX_PUBLIE caractères de texte en tout (le plus récent d'abord).
export function publiable(racine: string): Record<string, Message[]> {
  const sortie: Record<string, Message[]> = {};
  let reste = MAX_PUBLIE;
  for (const { cle } of lister(racine).slice(0, MAX_FILS)) {
    const messages = fil(racine, cle);
    const gardes: Message[] = [];
    for (const m of messages.reverse()) {
      if (m.texte.length > reste) break;
      reste -= m.texte.length;
      gardes.unshift(m);
    }
    if (messages.length && !gardes.length) break; // budget épuisé
    if (gardes.length) sortie[cle] = gardes;
  }
  return sortie;
}

// Empreinte du dossier (mtime et taille de chaque fil) : la veille ne relit les fils que
// quand elle change.
export function signature(racine: string): string {
  let noms: string[];
  try {
    noms = readdirSync(racine).sort();
  } catch {
    return '';
  }
  const sig: string[] = [];
  for (const nom of noms) {
    if (!nom.endsWith('.jsonl')) continue;
    try {
      const st = statSync(join(racine, nom), { bigint: true });
      sig.push(`${nom}:${st.mtimeNs}:${st.size}`);
    } catch {
      /* absent */
    }
  }
  return sig.join('|');
}

// Dossier des fils de l'instance qui porte ce fichier installé (<partage>/modules/city/) :
// <état de l'instance>/questions, l'état que l'installeur a consigné dans instance.json (#94) même si $XDG_STATE_HOME
// pointe ailleurs dans la session de l'agent ; sans instance.json, $XDG_STATE_HOME puis ~ comme avant (lieu.ts).
const DISQUE: Disque = {
  lire: (f) => {
    try {
      return readFileSync(f, 'utf8');
    } catch {
      return undefined;
    }
  },
  existe: (c) => existsSync(c),
};
export function lieuInstance(fichier = import.meta.filename, env: Record<string, string | undefined> = process.env, home = homedir(), avertir: (s: string) => void = (s) => void process.stderr.write(s + '\n')): { racine: string } {
  const c = cheminsInstance(fichier, env, home, DISQUE);
  // Une seule ligne, sans chemin : une copie installée dont la config n'est nulle part n'est pas un cas muet.
  if (c.installee && !c.configTrouvee) avertir(`question : aucune config trouvée pour l'instance ${c.instance} (réglages par défaut)`);
  return { racine: join(c.etat, 'questions') };
}

const USAGE = [
  'question.ts repondre CLE TEXTE   réponse du maire au fil de la question (TEXTE « - » = stdin)',
  'question.ts fil CLE',
  'question.ts lister',
].join('\n');

export function principal(argv: string[], lieu = lieuInstance(), ecrireSortie: (s: string) => void = (s) => void process.stdout.write(s + '\n')): number {
  const erreur = (s: string) => process.stderr.write(s + '\n');
  if (!argv.length || argv[0] === '-h' || argv[0] === '--help') {
    ecrireSortie(USAGE);
    return argv.length ? 0 : 2;
  }
  const [cmd, ...args] = argv;
  const { racine } = lieu;
  try {
    if (cmd === 'repondre' && args.length === 2) {
      // pas de fil orphelin sur une faute de frappe : le premier message du user le crée
      if (!existe(racine, args[0])) throw new Error(`question sans fil : ${args[0]}`);
      const texte = args[1] === '-' ? readFileSync(0, 'utf8') : args[1];
      ajouter(racine, args[0], 'maire', texte);
      ecrireSortie(`réponse ajoutée au fil de la question ${args[0]}`);
    } else if (cmd === 'lister' && !args.length) {
      for (const f of lister(racine)) ecrireSortie(`${f.cle}\t${quand(f.maj)}\t${f.n} msg`);
    } else if (cmd === 'fil' && args.length === 1) {
      if (!existe(racine, args[0])) throw new Error(`question sans fil : ${args[0]}`);
      for (const m of fil(racine, args[0])) ecrireSortie(`[${quand(m.ts, true)}] ${m.auteur} : ${m.texte}`);
    } else {
      erreur(USAGE);
      return 2;
    }
  } catch (e) {
    erreur(`question : ${(e as Error).message}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] === import.meta.filename) process.exitCode = principal(process.argv.slice(2));
