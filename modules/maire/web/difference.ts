// Différence d'un Edit ou d'un Write, sans React ni DOM : passée sous node par les tests du module.
// Source par ordre de préférence : la différence structurée que Claude Code a calculée (vrais numéros de
// ligne) ; pour un Write d'un fichier neuf, son contenu (tout en ajout) ; pour un Edit sans elle, un LCS par
// lignes entre `ancien` et `nouveau` (numéros relatifs, à partir de 1). Une rangée en erreur ou sans résultat
// n'a rien changé : pas de différence.
import type { Rangee } from './fil.ts';

export interface LigneDiff {
  genre: ' ' | '+' | '-';
  a?: number; // numéro dans l'ancien (genres ' ' et '-')
  b?: number; // numéro dans le nouveau (genres ' ' et '+')
  texte: string;
}
export interface Diff {
  lignes: LigneDiff[];
  plus: number;
  moins: number;
  tronque: boolean; // un champ a été coupé par le serveur : la différence est incomplète
}

// ponytail: LCS en O(n·m) mémoire et temps, borné à 2 000 × 2 000 lignes après retrait du préfixe et du suffixe
// communs ; au-delà, tout l'ancien est retiré puis tout le nouveau ajouté. Un vrai Myers si des Edit de
// plusieurs milliers de lignes divergentes deviennent courants.
export const LCS_MAX = 2000;

// Lignes d'un texte ; un saut de ligne final termine la dernière ligne, il n'en ouvre pas une vide.
const lignesDe = (t: string) => (t === '' ? [] : t.replace(/\n$/, '').split('\n'));

function compter(lignes: LigneDiff[], tronque: boolean): Diff {
  return { lignes, plus: lignes.filter((l) => l.genre === '+').length, moins: lignes.filter((l) => l.genre === '-').length, tronque };
}

function depuisPatch(patch: NonNullable<NonNullable<Rangee['res']>['patch']>): LigneDiff[] {
  const sortie: LigneDiff[] = [];
  for (const h of patch) {
    let a = h.a;
    let b = h.b;
    for (const l of h.lignes) {
      const genre = l[0];
      const texte = l.slice(1);
      if (genre === ' ') sortie.push({ genre, a: a++, b: b++, texte });
      else if (genre === '-') sortie.push({ genre, a: a++, texte });
      else if (genre === '+') sortie.push({ genre, b: b++, texte });
      // autre préfixe (« \ No newline… ») : ni ajout ni retrait, tu
    }
  }
  return sortie;
}

export function lcs(ancien: string[], nouveau: string[]): LigneDiff[] {
  let d = 0;
  while (d < ancien.length && d < nouveau.length && ancien[d] === nouveau[d]) d++;
  let f = 0;
  while (f < ancien.length - d && f < nouveau.length - d && ancien[ancien.length - 1 - f] === nouveau[nouveau.length - 1 - f]) f++;
  const A = ancien.slice(d, ancien.length - f);
  const B = nouveau.slice(d, nouveau.length - f);
  const sortie: LigneDiff[] = [];
  for (let i = 0; i < d; i++) sortie.push({ genre: ' ', a: i + 1, b: i + 1, texte: ancien[i] });
  if (A.length > LCS_MAX || B.length > LCS_MAX) {
    A.forEach((t, i) => sortie.push({ genre: '-', a: d + i + 1, texte: t }));
    B.forEach((t, i) => sortie.push({ genre: '+', b: d + i + 1, texte: t }));
  } else {
    const w = B.length + 1;
    const t = new Uint16Array((A.length + 1) * w); // longueur du plus long suffixe commun de A[i:] et B[j:]
    for (let i = A.length - 1; i >= 0; i--) {
      for (let j = B.length - 1; j >= 0; j--) t[i * w + j] = A[i] === B[j] ? t[(i + 1) * w + j + 1] + 1 : Math.max(t[(i + 1) * w + j], t[i * w + j + 1]);
    }
    let i = 0;
    let j = 0;
    while (i < A.length || j < B.length) {
      if (i < A.length && j < B.length && A[i] === B[j]) {
        sortie.push({ genre: ' ', a: d + ++i, b: d + ++j, texte: A[i - 1] });
      } else if (i < A.length && (j === B.length || t[(i + 1) * w + j] >= t[i * w + j + 1])) {
        sortie.push({ genre: '-', a: d + ++i, texte: A[i - 1] }); // retraits avant ajouts, comme diff
      } else {
        sortie.push({ genre: '+', b: d + ++j, texte: B[j - 1] });
      }
    }
  }
  for (let k = 0; k < f; k++) sortie.push({ genre: ' ', a: ancien.length - f + k + 1, b: nouveau.length - f + k + 1, texte: ancien[ancien.length - f + k] });
  return sortie;
}

// La différence de la rangée, ou null : pas un Edit ni un Write, pas réussi, ou rien que le fil permette de montrer
// (tour d'avant ces champs, Write d'un fichier existant sans différence = contenu inchangé).
export function difference(r: Rangee): Diff | null {
  if (r.etat !== 'ok' || (r.nom !== 'Edit' && r.nom !== 'Write')) return null;
  const tronque = !!(r.outil?.tronque || r.res?.tronque);
  if (r.res?.patch?.length) return compter(depuisPatch(r.res.patch), tronque);
  if (r.nom === 'Write') {
    if (!r.res?.cree || r.outil?.contenu == null) return null;
    return compter(lignesDe(r.outil.contenu).map((texte, i) => ({ genre: '+', b: i + 1, texte })), tronque);
  }
  if (r.outil?.ancien == null || r.outil.nouveau == null) return null;
  return compter(lcs(lignesDe(r.outil.ancien), lignesDe(r.outil.nouveau)), tronque);
}
