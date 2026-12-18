// Brouillons de réponse, gardés dans le navigateur (localStorage) : une clé par question et par instance. Fonctions pures sur un objet `storage`
// (un faux dans les tests), toutes sous try/catch : un stockage absent, plein ou refusé ne casse rien.
export interface Stockage {
  readonly length: number;
  key(i: number): string | null;
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}
export interface Brouillon {
  lettre: string;
  commentaire: string;
}

const MAX_COMMENTAIRE = 4000;
const prefixe = (instance: string) => `gc-cockpit/questions/${instance}/`;
export const cle = (instance: string, n: number) => `${prefixe(instance)}${n}`;

// Restauré seulement pour la même question : `posee` égale (un fichier recréé qui repart de n = 1 ne réveille pas un vieux brouillon) et lettre encore proposée.
export function lire(s: Stockage | undefined, instance: string, q: { n: number; posee: number; choix: [string, string][] }): Brouillon | null {
  try {
    const j: unknown = JSON.parse(s?.getItem(cle(instance, q.n)) ?? 'null');
    if (typeof j !== 'object' || j === null) return null;
    const { posee, lettre, commentaire } = j as Record<string, unknown>;
    if (posee !== q.posee || typeof lettre !== 'string' || typeof commentaire !== 'string') return null;
    if (lettre !== '' && !q.choix.some((c) => c[0] === lettre)) return null;
    return { lettre, commentaire: commentaire.slice(0, MAX_COMMENTAIRE) };
  } catch {
    return null;
  }
}

export function ecrire(s: Stockage | undefined, instance: string, q: { n: number; posee: number }, b: Brouillon): void {
  try {
    if (!b.lettre && !b.commentaire) s?.removeItem(cle(instance, q.n));
    else s?.setItem(cle(instance, q.n), JSON.stringify({ posee: q.posee, lettre: b.lettre, commentaire: b.commentaire }));
  } catch {
    /* stockage refusé : le brouillon reste dans la page seulement */
  }
}

export function effacer(s: Stockage | undefined, instance: string, n: number): void {
  try {
    s?.removeItem(cle(instance, n));
  } catch {
    /* sans importance */
  }
}

// Supprime les brouillons de l'instance dont la question n'est plus en attente (rangée dans F8, retirée).
export function purger(s: Stockage | undefined, instance: string, enAttente: number[]): void {
  try {
    if (!s) return;
    const p = prefixe(instance);
    const garde = new Set(enAttente.map((n) => cle(instance, n)));
    const orphelines: string[] = [];
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (k?.startsWith(p) && !garde.has(k)) orphelines.push(k);
    }
    for (const k of orphelines) s.removeItem(k);
  } catch {
    /* sans importance */
  }
}

export function stockage(): Stockage | undefined {
  try {
    return typeof localStorage === 'undefined' ? undefined : localStorage;
  } catch {
    return undefined; // l'accès lui-même peut lever (données de site bloquées)
  }
}
