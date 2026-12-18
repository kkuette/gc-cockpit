// Relevé d'usage de l'abonnement : garde, fusion et ligne, partagés par le module et le script de ligne d'état. Fonctions pures (l'heure vient de l'appelant),
// plus un accès disque borné. Seuls des imports `node:` : le script tourne hors du cœur.
import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export type Cle = 'five_hour' | 'seven_day';
export interface Fenetre {
  used_percentage: number; // %
  resets_at: number; // secondes Unix
}
export type Fenetres = Partial<Record<Cle, Fenetre>>;
export interface Etat {
  version: 1;
  releve: number; // secondes Unix de l'écriture
  rate_limits: Fenetres;
}

const CLES: readonly Cle[] = ['five_hour', 'seven_day'];
const ETIQUETTES: Record<Cle, string> = { five_hour: '5 h', seven_day: 'sem.' };
const REECRITURE = 60; // s : sans changement, le fichier n'est réécrit qu'au-delà

// Le dossier personnel (HOME), jamais les variables XDG : la ligne d'état et le service doivent viser le même fichier.
export function fichierParDefaut(): string {
  return join(homedir(), '.cache', 'gc-cockpit', 'usage-claude.json');
}

const objet = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// Une fenêtre fausse est écartée en entier ; le résultat ne porte que des copies des deux nombres.
export function garderFenetres(rl: unknown): Fenetres {
  const sortie: Fenetres = {};
  if (!objet(rl)) return sortie;
  for (const cle of CLES) {
    const f = rl[cle];
    if (!objet(f)) continue;
    const { used_percentage: p, resets_at: r } = f;
    if (typeof p === 'number' && Number.isFinite(p) && p >= 0 && p <= 100 && typeof r === 'number' && Number.isSafeInteger(r) && r > 0) {
      sortie[cle] = { used_percentage: p, resets_at: r };
    }
  }
  return sortie;
}

export function lireEtat(texte: string | null): Etat | null {
  if (texte === null) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(texte);
  } catch {
    return null;
  }
  if (!objet(obj) || obj.version !== 1) return null;
  const releve = obj.releve;
  if (typeof releve !== 'number' || !Number.isSafeInteger(releve) || releve <= 0) return null;
  return { version: 1, releve, rate_limits: garderFenetres(obj.rate_limits) };
}

// null = rien à écrire : entrée sans fenêtre valide, ou contenu inchangé et relevé récent.
export function fusionner(avant: Etat | null, entree: Fenetres, maintenant: number): Etat | null {
  const rate_limits: Fenetres = { ...avant?.rate_limits };
  let change = false;
  for (const cle of CLES) {
    const e = entree[cle];
    if (!e) continue;
    const a = rate_limits[cle];
    if (!a || e.resets_at > a.resets_at) {
      rate_limits[cle] = e;
      change = true;
    } else if (e.resets_at === a.resets_at && e.used_percentage > a.used_percentage) {
      rate_limits[cle] = e; // un usage ne décroît pas dans une fenêtre
      change = true;
    }
  }
  if (!CLES.some((c) => entree[c])) return null;
  if (!change && avant && maintenant - avant.releve < REECRITURE) return null;
  return { version: 1, releve: maintenant, rate_limits };
}

// `5 h 42 % · sem. 61 %` ; une fenêtre déjà remise à zéro est omise ; rien d'exploitable : `usage ?`.
export function ligne(etat: Etat | null, maintenant: number): string {
  const parts: string[] = [];
  for (const cle of CLES) {
    const f = etat?.rate_limits[cle];
    if (f && f.resets_at > maintenant) parts.push(`${ETIQUETTES[cle]} ${Math.round(f.used_percentage)} %`);
  }
  return parts.length ? parts.join(' · ') : 'usage ?';
}

// Lecture bornée : un lien symbolique, un non-fichier, un fichier trop gros ou toute erreur rend null.
export function lireFichier(chemin: string, max = 16 * 1024): string | null {
  let fd: number | undefined;
  try {
    fd = openSync(chemin, constants.O_RDONLY | constants.O_NOFOLLOW);
    if (!fstatSync(fd).isFile()) return null;
    const tampon = Buffer.alloc(max + 1); // un octet de plus que la borne : un fichier qui grossit pendant la lecture est refusé aussi
    let n = 0;
    for (let lu = 1; lu > 0 && n <= max; n += lu) lu = readSync(fd, tampon, n, max + 1 - n, null);
    return n > max ? null : tampon.toString('utf8', 0, n);
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}
