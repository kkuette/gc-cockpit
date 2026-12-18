// Réglages de l'onglet Maire (largeur du fil, taille du texte, disposition des deux blocs, largeur et repli de la
// colonne des tâches), sans React ni DOM : passés sous
// node par les tests. Propres à chaque navigateur ; le stockage peut manquer ou refuser (on retombe sur le
// défaut). Une valeur absente, non numérique ou hors bornes vaut le défaut (elle n'est pas rabattue sur la borne).
export const CLE_LARGEUR = 'gc-cockpit.maire.largeur';
export const CLE_TEXTE = 'gc-cockpit.maire.texte';
export const LARGEUR = { defaut: 820, min: 640, max: 1200 };
export const TEXTE = { defaut: 17, min: 14, max: 20 };
export type Stockage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
export interface Reglages {
  largeur: number; // px
  texte: number; // px
}

function lireUn(s: Stockage | undefined, cle: string, b: { defaut: number; min: number; max: number }): number {
  try {
    const brut = s?.getItem(cle);
    const n = brut == null || brut.trim() === '' ? NaN : Number(brut);
    return Number.isFinite(n) && n >= b.min && n <= b.max ? Math.round(n) : b.defaut;
  } catch {
    return b.defaut;
  }
}

export const lire = (s: Stockage | undefined): Reglages => ({ largeur: lireUn(s, CLE_LARGEUR, LARGEUR), texte: lireUn(s, CLE_TEXTE, TEXTE) });

export function ecrire(s: Stockage | undefined, cle: keyof Reglages, valeur: number): void {
  try {
    s?.setItem(cle === 'largeur' ? CLE_LARGEUR : CLE_TEXTE, String(valeur));
  } catch {
    /* choix non retenu : le défaut revient au prochain chargement */
  }
}

// Disposition de la page (#61) : les tâches de fond au-dessus de la conversation (défaut, la page d'origine), ou
// côte à côte, à gauche ou à droite. Une valeur absente, vide ou inconnue vaut `empilee`.
export const CLE_DISPOSITION = 'gc-cockpit.maire.disposition';
export const DISPOSITIONS = ['empilee', 'taches-gauche', 'taches-droite'] as const;
export type Disposition = (typeof DISPOSITIONS)[number];
export const estDisposition = (v: unknown): v is Disposition => DISPOSITIONS.includes(v as Disposition);

export function lireDisposition(s: Stockage | undefined): Disposition {
  try {
    const brut = s?.getItem(CLE_DISPOSITION);
    return estDisposition(brut) ? brut : 'empilee';
  } catch {
    return 'empilee';
  }
}

export function ecrireDisposition(s: Stockage | undefined, d: Disposition): void {
  try {
    s?.setItem(CLE_DISPOSITION, d);
  } catch {
    /* choix non retenu : la page d'origine revient au prochain chargement */
  }
}

// Colonne des tâches (côte à côte seulement) : 360 px par défaut, tirée entre 260 px et la moitié de la page. Une
// valeur stockée hors bornes vaut le défaut (comme les réglages ci-dessus) ; une valeur tirée est rabattue sur la borne.
export const CLE_TACHES_LARGEUR = 'gc-cockpit.maire.taches.largeur';
export const CLE_TACHES_REPLIE = 'gc-cockpit.maire.taches.replie';
export const TACHES = { defaut: 360, min: 260, pas: 24 };
export const tachesMax = (page: number) => Math.max(TACHES.min, Math.floor(page / 2));
export const bornerTaches = (l: number, page: number) => Math.round(Math.min(tachesMax(page), Math.max(TACHES.min, l)));

export function lireTachesLargeur(s: Stockage | undefined, page: number): number {
  try {
    const brut = s?.getItem(CLE_TACHES_LARGEUR);
    const n = brut == null || brut.trim() === '' ? NaN : Number(brut);
    return Number.isFinite(n) && n >= TACHES.min && n <= tachesMax(page) ? Math.round(n) : TACHES.defaut;
  } catch {
    return TACHES.defaut;
  }
}

export function ecrireTachesLargeur(s: Stockage | undefined, l: number): void {
  try {
    s?.setItem(CLE_TACHES_LARGEUR, String(l));
  } catch {
    /* choix non retenu */
  }
}

export function effacerTachesLargeur(s: Stockage | undefined): void {
  try {
    s?.removeItem(CLE_TACHES_LARGEUR);
  } catch {
    /* rien à oublier */
  }
}

// Colonne repliée en bande : seule la valeur « 1 » compte.
export function lireTachesReplie(s: Stockage | undefined): boolean {
  try {
    return s?.getItem(CLE_TACHES_REPLIE) === '1';
  } catch {
    return false;
  }
}

export function ecrireTachesReplie(s: Stockage | undefined, replie: boolean): void {
  try {
    if (replie) s?.setItem(CLE_TACHES_REPLIE, '1');
    else s?.removeItem(CLE_TACHES_REPLIE);
  } catch {
    /* choix non retenu */
  }
}

// « Par défaut » : tous les choix sont oubliés, la page redevient celle d'un navigateur neuf.
export function effacer(s: Stockage | undefined): void {
  for (const cle of [CLE_LARGEUR, CLE_TEXTE, CLE_DISPOSITION, CLE_TACHES_LARGEUR, CLE_TACHES_REPLIE]) {
    try {
      s?.removeItem(cle);
    } catch {
      /* rien à oublier */
    }
  }
}
