// Logique pure du tableur (Excel et CSV) : lettres de colonnes, reconnaissance et format des nombres, dimensions d'une
// feuille. Sans DOM : passé sous node par les tests. Aucun recalcul et aucun format de cellule lu : les valeurs sont celles
// que le fichier porte (les dates d'Excel restent des nombres).
export interface Feuille {
  nom: string;
  lignes: string[][];
  coupe?: boolean | undefined;
}

// 0 → A, 25 → Z, 26 → AA, 701 → ZZ, 702 → AAA
export function lettre(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

// Un nombre à afficher aligné à droite et arrondi : forme décimale stricte (`-`, entier sans zéro de tête, `.` décimale). Un
// `Number` porte 15 chiffres exactement : un entier en a au plus 15 ; avec des décimales (affichées sur 2), la partie entière
// en a au plus 13, sinon l'arrondi changerait la valeur. Tout le reste (`007`, `1e5`, un entier de 16 chiffres,
// `999999999999999.99`, `3,14`) s'affiche tel quel, à gauche : l'affichage ne ment jamais.
export const estNombre = (s: string): boolean => /^-?(0|[1-9]\d{0,14})$/.test(s) || /^-?(0|[1-9]\d{0,12})\.\d+$/.test(s);

const format = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
export const formater = (s: string): string => format.format(Number(s));

export function dimensions(f: Feuille): { lignes: number; colonnes: number } {
  return { lignes: f.lignes.length, colonnes: f.lignes.reduce((m, l) => Math.max(m, l.length), 0) };
}
export function libelleDimensions(f: Feuille): string {
  const { lignes, colonnes } = dimensions(f);
  return `${lignes} ${lignes > 1 ? 'lignes' : 'ligne'} × ${colonnes} ${colonnes > 1 ? 'colonnes' : 'colonne'}`;
}
