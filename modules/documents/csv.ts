// CSV/TSV (RFC 4180) borné : lignes, colonnes, caractères d'une cellule, total de cellules.
import { MAX_CELLULE, MAX_CELLULES, MAX_COLONNES, MAX_LIGNES } from './bornes.ts';

export interface Tableau {
  lignes: string[][];
  coupe: boolean;
}

export function separateur(nom: string, texte: string): string {
  if (/\.tsv$/i.test(nom)) return '\t';
  const l = texte.slice(0, texte.indexOf('\n') >= 0 ? texte.indexOf('\n') : 2000);
  const n = (c: string) => l.split(c).length - 1;
  return n(';') > n(',') && n(';') >= n('\t') ? ';' : n('\t') > n(',') ? '\t' : ',';
}

export function analyser(texte: string, sep: string): Tableau {
  const lignes: string[][] = [];
  let ligne: string[] = [];
  let cel = '';
  let guillemets = false;
  let coupe = false;
  let total = 0;
  const finCellule = () => {
    if (ligne.length < MAX_COLONNES) ligne.push(cel.length > MAX_CELLULE ? cel.slice(0, MAX_CELLULE) : cel);
    else coupe = true;
    if (cel.length > MAX_CELLULE) coupe = true;
    cel = '';
  };
  const finLigne = (): boolean => {
    finCellule();
    if (lignes.length >= MAX_LIGNES || total + ligne.length > MAX_CELLULES) {
      coupe = true;
      return false;
    }
    total += ligne.length;
    lignes.push(ligne);
    ligne = [];
    return true;
  };
  for (let i = 0; i < texte.length; i++) {
    const c = texte[i] as string;
    if (guillemets) {
      if (c === '"') {
        if (texte[i + 1] === '"') {
          if (cel.length <= MAX_CELLULE) cel += '"';
          i++;
        } else guillemets = false;
      } else if (cel.length <= MAX_CELLULE) cel += c;
    } else if (c === '"' && cel === '') guillemets = true;
    else if (c === sep) finCellule();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texte[i + 1] === '\n') i++;
      if (!finLigne()) return { lignes, coupe };
    } else if (cel.length <= MAX_CELLULE) cel += c;
  }
  if (cel !== '' || ligne.length > 0) finLigne();
  return { lignes, coupe };
}
