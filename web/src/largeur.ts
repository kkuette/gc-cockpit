// Largeur du panneau latéral, sans React ni DOM : passée sous node par les tests. Par défaut
// clamp(460px, 36vw, 760px), tirée à la souris ou au clavier entre 360 px et 70 % de la
// fenêtre ; le choix est retenu par le navigateur, qui peut ne pas avoir de stockage ou le refuser
// (on retombe alors sur le défaut). Sous 900 px, la coque garde le panneau en pleine largeur.

export const CLE_LARGEUR = 'gc-cockpit.panneau.largeur';
export const LARGEUR_MIN = 360;
export const PAS_CLAVIER = 24;
export const LARGEUR_ETROITE = 900; // même seuil que `@media (max-width: 900px)` de coque.css

// Un onglet `fixe` garde son panneau ouvert à côté du contenu tant que la fenêtre est large ; à 900 px et
// moins le panneau couvre tout l'écran (coque.css) : il redevient repliable, sinon il cacherait l'onglet.
export const panneauFixe = (panneau: string | undefined, vw: number) => panneau === 'fixe' && vw > LARGEUR_ETROITE;

export interface Stockage {
  getItem(cle: string): string | null;
  setItem(cle: string, valeur: string): void;
  removeItem(cle: string): void;
}

const entre = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x));

export const defaut = (vw: number) => Math.round(entre(0.36 * vw, 460, 760));
export const largeurMax = (vw: number) => Math.floor((7 * vw) / 10); // 0.7 * 1400 vaut 979.99… en flottant : 979 au lieu de 980
export const borner = (l: number, vw: number) => Math.round(entre(l, LARGEUR_MIN, largeurMax(vw)));

// Largeur choisie et retenue, reprise dans les bornes de la fenêtre ; sinon le défaut.
export function lire(stockage: Stockage | undefined, vw: number): number {
  try {
    const brut = stockage?.getItem(CLE_LARGEUR);
    const n = brut == null || brut.trim() === '' ? NaN : Number(brut);
    return Number.isFinite(n) ? borner(n, vw) : defaut(vw);
  } catch {
    return defaut(vw);
  }
}

export function ecrire(stockage: Stockage | undefined, l: number): void {
  try {
    stockage?.setItem(CLE_LARGEUR, String(l));
  } catch {
    /* choix non retenu : le défaut revient au prochain chargement */
  }
}

// Double clic sur la poignée : le défaut revient et le choix est oublié.
export function effacer(stockage: Stockage | undefined): void {
  try {
    stockage?.removeItem(CLE_LARGEUR);
  } catch {
    /* rien à oublier */
  }
}
