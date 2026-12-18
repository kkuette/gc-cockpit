// Racines déclarées, résolution des chemins, ouverture d'un fichier, arbre. LECTURE SEULE : aucune écriture.
// Tout accès au disque passe par l'objet `Disque` reçu (le vrai par défaut) : un test le remplace par un objet dont
// chaque méthode lève, pour prouver qu'une liste vide de racines ne touche jamais au disque.
// Aucun refus ne dit pourquoi, et aucune erreur ne porte un chemin : `null`.
import { constants, type Dirent, type Stats } from 'node:fs';
import * as fsp from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, resolve, sep } from 'node:path';
import type { Projet } from '../../serveur/src/contrat.ts';
import { MAX_CHEMIN, MAX_ENTREES } from './bornes.ts';
import { dansInstance, estSecret, segmentSecret } from './secrets.ts';

export interface Fichier {
  read(buf: Uint8Array, off: number, len: number, pos: number): Promise<{ bytesRead: number }>;
  stat(): Promise<Stats>;
  close(): Promise<void>;
}
export interface Disque {
  realpath(p: string): Promise<string>;
  lstat(p: string): Promise<Stats>;
  readdir(p: string): Promise<Dirent[]>;
  open(p: string, flags: number): Promise<Fichier>;
}
export const disqueReel: Disque = {
  realpath: (p) => fsp.realpath(p),
  lstat: (p) => fsp.lstat(p),
  readdir: (p) => fsp.readdir(p, { withFileTypes: true }),
  open: (p, flags) => fsp.open(p, flags),
};

export interface Racine {
  reel: string;
  nom: string; // nom affichable : dernier segment, suivi du numéro si deux racines portent le même
  projet: string; // id du projet qui la déclare (#95) ; le projet implicite pour une config sans `projets`
}
// Une racine demandée, avant tout contrôle : `chemin` est ce que la config contient (n'importe quoi), `projet` l'id du projet.
export interface RacineVoulue {
  chemin: unknown;
  projet: string;
}
export interface Ouvert {
  fh: Fichier;
  reel: string;
  racine: number;
  segments: string[]; // sous la racine
  taille: number;
  mtime: number;
}

const sous = (parent: string, p: string) => p === parent || p.startsWith(parent.endsWith(sep) ? parent : parent + sep);
const segmentsSous = (racine: string, p: string): string[] => p.slice(racine.length).split(sep).filter(Boolean);
// Id du projet implicite (`normaliserProjets`), pour un contexte qui n'en porte pas (module d'avant #96).
const PROJET_IMPLICITE = 'principal';
const tilde = (c: string) => c.replace(/^~(?=\/|$)/, homedir());

// Les racines voulues : `projets` explicites → l'union de leurs racines dans l'ordre de la config (`documents.racines` est
// alors refusée par le cœur) ; sinon (projet implicite, ou contexte d'avant #96 sans `projets`) `config.racines` comme avant,
// sous le projet implicite. Aucune lecture du disque ici.
export function racinesVoulues(brut: unknown, projets: readonly Pick<Projet, 'id' | 'racines' | 'implicite'>[] | undefined): RacineVoulue[] {
  if (projets?.some((p) => !p.implicite)) return projets.flatMap((p) => p.racines.map((chemin) => ({ chemin, projet: p.id })));
  const projet = projets?.[0]?.id ?? PROJET_IMPLICITE;
  return (Array.isArray(brut) ? brut : []).map((chemin: unknown) => ({ chemin, projet }));
}

// Chemins absolus ou `~/…`. Une racine invalide est ignorée, avec une ligne de journal sans chemin (numérotée sur
// l'union, dans l'ordre de `voulues`). Un même dossier réel déclaré deux fois : la première déclaration l'emporte.
export async function chargerRacines(voulues: readonly RacineVoulue[], disque: Disque, journal: (m: string) => void): Promise<Racine[]> {
  const trouvees: { reel: string; projet: string }[] = [];
  for (const [i, { chemin: v, projet }] of voulues.entries()) {
    const n = i + 1;
    if (typeof v !== 'string' || !v || v.includes('\0') || v.length > MAX_CHEMIN) {
      journal(`racine n°${n} ignorée : invalide`);
      continue;
    }
    const p = tilde(v);
    if (!isAbsolute(p)) {
      journal(`racine n°${n} ignorée : chemin non absolu`);
      continue;
    }
    try {
      const reel = await disque.realpath(p);
      if (!(await disque.lstat(reel)).isDirectory()) throw new Error('pas un dossier');
      if (estSecret(reel.split(sep).filter(Boolean))) {
        journal(`racine n°${n} ignorée : refusée`);
        continue;
      }
      if (!trouvees.some((t) => t.reel === reel)) trouvees.push({ reel, projet });
    } catch {
      journal(`racine n°${n} ignorée : introuvable`);
    }
  }
  const noms = trouvees.map((t) => t.reel.split(sep).filter(Boolean).pop() ?? sep);
  return trouvees.map(({ reel, projet }, i) => ({ reel, projet, nom: noms.filter((x) => x === noms[i]).length > 1 ? `${noms[i]} (${i + 1})` : (noms[i] as string) }));
}

// `suffixe` : `:12` ou `:12:3` en fin de chemin, retiré avant la résolution.
export function sansLigne(brut: string): { chemin: string; ligne?: number } {
  const m = /^(.*?):(\d{1,7})(?::\d{1,7})?$/.exec(brut);
  return m ? { chemin: m[1] as string, ligne: Number(m[2]) } : { chemin: brut };
}

// Chemin demandé → chemin absolu lexical (relatif joint au `cwd`, qui doit être absolu), ou null.
export function absolu(brut: string, cwd?: string): string | null {
  if (!brut || brut.includes('\0') || brut.length > MAX_CHEMIN) return null;
  const p = tilde(brut);
  if (isAbsolute(p)) return resolve(p);
  if (!cwd || cwd.includes('\0') || cwd.length > MAX_CHEMIN || !isAbsolute(cwd)) return null;
  return resolve(cwd, p);
}

// Ouvre le fichier et rend le descripteur, ou null. Une seule ouverture sert à la validation ET à la lecture :
// `O_NOFOLLOW` sur le chemin réel, `O_NONBLOCK` (une FIFO ne bloque pas), puis `fstat` sur le descripteur.
// ponytail: un dossier intermédiaire remplacé par un lien entre le realpath et l'open n'est pas détecté
// (l'attaquant devrait écrire sous la racine) ; l'inode du descripteur est comparé à celui du chemin réel.
export async function ouvrirFichier(racines: readonly Racine[], interdits: readonly string[], brut: string, cwd: string | undefined, disque: Disque): Promise<Ouvert | null> {
  if (racines.length === 0) return null;
  const lexical = absolu(brut, cwd);
  if (!lexical) return null;
  let fh: Fichier | undefined;
  try {
    const reel = await disque.realpath(lexical);
    const k = racines.findIndex((r) => sous(r.reel, reel) && reel !== r.reel);
    if (k < 0) return null;
    if (interdits.some((d) => sous(d, reel))) return null;
    const segments = segmentsSous((racines[k] as Racine).reel, reel);
    if (estSecret(segments) || dansInstance(reel.split(sep))) return null;
    // le chemin demandé, s'il est lui-même sous une racine, est jugé lui aussi (un lien nommé « secret »)
    const kl = racines.findIndex((r) => sous(r.reel, lexical));
    if (kl >= 0 && estSecret(segmentsSous((racines[kl] as Racine).reel, lexical))) return null;
    if (!(await disque.lstat(reel)).isFile()) return null;
    fh = await disque.open(reel, constants.O_RDONLY | constants.O_NONBLOCK | constants.O_NOFOLLOW);
    const st = await fh.stat();
    const avant = await disque.lstat(reel);
    if (!st.isFile() || st.ino !== avant.ino || st.dev !== avant.dev) throw new Error('remplacé');
    return { fh, reel, racine: k, segments, taille: st.size, mtime: Math.round(st.mtimeMs) };
  } catch {
    await fh?.close().catch(() => {});
    return null;
  }
}

// Le fil d'Ariane de la racine jusqu'aux `segments` (réels, sous la racine) : un nom et un chemin par niveau.
export function fil(racine: Racine, segments: readonly string[]): Etape[] {
  return [{ nom: racine.nom, chemin: racine.reel }, ...segments.map((nom, i) => ({ nom, chemin: join(racine.reel, ...segments.slice(0, i + 1)) }))];
}

// Le dossier demandé, ou null. Mêmes contrôles qu'`ouvrirFichier` (chemin absolu, réel, sous une racine, hors
// dossiers interdits, secrets des segments réels ET du chemin demandé, hors dossier d'état), avec deux différences :
// la racine elle-même est admise, et c'est un dossier ordinaire qu'on attend. La liste, elle, est rejugée par `lister`.
export async function situerDossier(racines: readonly Racine[], interdits: readonly string[], brut: string, cwd: string | undefined, disque: Disque): Promise<{ racine: number; segments: string[]; reel: string } | null> {
  if (racines.length === 0) return null;
  const lexical = absolu(brut, cwd);
  if (!lexical) return null;
  try {
    const reel = await disque.realpath(lexical);
    const k = racines.findIndex((r) => sous(r.reel, reel));
    if (k < 0) return null;
    if (interdits.some((d) => sous(d, reel))) return null;
    const segments = segmentsSous((racines[k] as Racine).reel, reel);
    if (estSecret(segments) || dansInstance(reel.split(sep))) return null;
    const kl = racines.findIndex((r) => sous(r.reel, lexical));
    if (kl >= 0 && estSecret(segmentsSous((racines[kl] as Racine).reel, lexical))) return null;
    if (!(await disque.lstat(reel)).isDirectory()) return null;
    return { racine: k, segments, reel };
  } catch {
    return null;
  }
}

// Les `max` premiers octets (jamais plus), coupés sur une frontière UTF-8 si `utf8`.
export async function lireOctets(fh: Fichier, taille: number, max: number, utf8 = false): Promise<Buffer> {
  const n = Math.min(taille, max);
  const buf = Buffer.alloc(n);
  let lu = 0;
  while (lu < n) {
    const { bytesRead } = await fh.read(buf, lu, n - lu, lu);
    if (bytesRead === 0) break;
    lu += bytesRead;
  }
  const out = buf.subarray(0, lu);
  return utf8 && taille > lu ? out.subarray(0, finUtf8(out)) : out;
}

// Longueur de `b` sans le caractère UTF-8 coupé à la fin.
export function finUtf8(b: Uint8Array): number {
  let i = b.length;
  let reculs = 0;
  while (i > 0 && reculs < 3 && ((b[i - 1] as number) & 0xc0) === 0x80) {
    i--;
    reculs++;
  }
  if (i === 0) return b.length;
  const tete = b[i - 1] as number;
  const attendu = tete >= 0xf0 ? 4 : tete >= 0xe0 ? 3 : tete >= 0xc0 ? 2 : 1;
  return attendu > reculs + 1 ? i - 1 : b.length;
}

export interface Entree {
  nom: string;
  dossier: boolean;
  taille?: number;
  mtime?: number; // date de modification en ms, omise si le `stat` ne la donne pas lisible
  chemin?: string; // son chemin réel (déjà validé), à passer à `ouvrir` (fichier) ou à `dossier` (dossier)
}
export interface Etape {
  nom: string;
  chemin: string; // chemin réel de ce niveau, sous la racine (ou la racine elle-même)
}
export interface Liste {
  entrees: Entree[];
  total: number;
  coupe: boolean;
}

// L'arbre, un dossier à la fois. `rel` : segments sous la racine. Omis : secrets, liens qui sortent d'une racine,
// sockets, FIFO, périphériques. Dossiers d'abord, puis par nom ; MAX_ENTREES au plus.
export async function lister(racines: readonly Racine[], interdits: readonly string[], k: number, rel: readonly string[], disque: Disque): Promise<Liste | null> {
  const r = racines[k];
  if (!r || rel.some((s) => !s || s === '.' || s === '..' || s.includes(sep) || s.includes('\0')) || estSecret(rel)) return null;
  try {
    const dossier = await disque.realpath(join(r.reel, ...rel));
    if (!sous(r.reel, dossier) || interdits.some((d) => sous(d, dossier)) || estSecret(segmentsSous(r.reel, dossier)) || dansInstance(dossier.split(sep))) return null;
    const out: Entree[] = [];
    for (const e of await disque.readdir(dossier)) {
      if (segmentSecret(e.name)) continue;
      const p = join(dossier, e.name);
      let reel = p;
      let st: Stats;
      try {
        st = await disque.lstat(p);
        if (st.isSymbolicLink()) {
          reel = await disque.realpath(p);
          if (!racines.some((x) => sous(x.reel, reel)) || interdits.some((d) => sous(d, reel)) || estSecret(segmentsSous(racines.find((x) => sous(x.reel, reel)) !.reel, reel))) continue;
          st = await disque.lstat(reel);
        }
      } catch {
        continue;
      }
      if (interdits.some((d) => sous(d, reel)) || dansInstance(reel.split(sep))) continue; // même prédicat que `ouvrirFichier`
      const mtime = Number.isFinite(st.mtimeMs) ? { mtime: Math.round(st.mtimeMs) } : {};
      if (st.isDirectory()) out.push({ nom: e.name, dossier: true, ...mtime, chemin: reel });
      else if (st.isFile()) out.push({ nom: e.name, dossier: false, taille: st.size, ...mtime, chemin: reel });
    }
    out.sort((a, b) => Number(b.dossier) - Number(a.dossier) || (a.nom < b.nom ? -1 : a.nom > b.nom ? 1 : 0));
    return { entrees: out.slice(0, MAX_ENTREES), total: out.length, coupe: out.length > MAX_ENTREES };
  } catch {
    return null;
  }
}
