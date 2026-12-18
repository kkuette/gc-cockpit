// Thèmes de couleur de la coque, sans React ni DOM : passés sous node par les tests. `actuel` est le thème
// d'un <html> sans data-palette ; les autres sont des blocs de theme.css, choisis par data-palette. La liste
// du serveur (serveur/src/protocole.ts) et celle du cadre des planches ont la même suite d'ids : une recette
// (web/test/palette.test.ts) les garde égales. Monokai n'a qu'une version, sombre.

import type { Stockage } from './largeur.ts';

export const PALETTE_DEFAUT = 'actuel';

export const PALETTES: readonly { id: string; libelle: string }[] = [
  { id: 'actuel', libelle: 'Actuel' },
  { id: 'monokai', libelle: 'Monokai (sombre seulement)' },
  { id: 'solarized', libelle: 'Solarized' },
  { id: 'gruvbox', libelle: 'Gruvbox' },
  { id: 'nord', libelle: 'Nord' },
  { id: 'tokyo-night', libelle: 'Tokyo Night' },
  { id: 'catppuccin', libelle: 'Catppuccin' },
];

// Choix du navigateur, retenu sous une clé voisine de celle de la bascule clair/sombre. Le navigateur peut ne
// pas avoir de stockage ou le refuser : le choix n'est alors pas retenu et le défaut de l'instance s'applique.
export const CLE_PALETTE = 'gc-cockpit.palette';

export const connue = (p: unknown): p is string => PALETTES.some((x) => x.id === p);

// Choix retenu, s'il est connu ; absent, inconnu ou stockage qui refuse : undefined (= défaut de l'instance).
export function lirePalette(stockage: Stockage | undefined): string | undefined {
  try {
    const p = stockage?.getItem(CLE_PALETTE);
    return connue(p) ? p : undefined;
  } catch {
    return undefined;
  }
}

// `undefined` = « défaut de l'instance » : la clé est effacée.
export function ecrirePalette(stockage: Stockage | undefined, choix: string | undefined): void {
  try {
    if (choix === undefined) stockage?.removeItem(CLE_PALETTE);
    else stockage?.setItem(CLE_PALETTE, choix);
  } catch {
    /* choix non retenu : le défaut de l'instance revient au prochain chargement */
  }
}

// Le choix s'il est connu, sinon le défaut de l'instance s'il est connu (absent chez un serveur plus ancien que
// la page), sinon actuel.
export const paletteEffective = (choix: string | undefined, defautInstance: string | undefined): string =>
  connue(choix) ? choix : connue(defautInstance) ? defautInstance : PALETTE_DEFAUT;
