// tsc -p serveur exclut modules/*/web mais suit les imports des tests : sans cette référence il ne verrait pas prism.d.ts
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="./prism.d.ts" />
// Coloration syntaxique du code et du texte, par `Prism.tokenize` (prismjs, mode manuel : voir prism-manuel.ts). Rend des
// DONNÉES (lignes de segments), que la page met en nœuds React : jamais de HTML, jamais `innerHTML`. Sans DOM : passé sous
// node par les tests. Langages courants seulement ; un langage inconnu, un fichier trop gros, trop long ou à ligne trop
// longue : aucune coloration, avec la raison.
import './prism-manuel.ts'; // d'abord : le mode manuel doit être posé avant le chargement de prismjs
import Prism, { type Token } from 'prismjs';
// l'ordre compte : jsx et tsx étendent javascript (dans le cœur de prismjs), typescript ; markdown étend markup
import 'prismjs/components/prism-bash.js';
import 'prismjs/components/prism-json.js';
import 'prismjs/components/prism-markdown.js';
import 'prismjs/components/prism-python.js';
import 'prismjs/components/prism-sql.js';
import 'prismjs/components/prism-toml.js';
import 'prismjs/components/prism-typescript.js';
import 'prismjs/components/prism-jsx.js';
import 'prismjs/components/prism-tsx.js';
import 'prismjs/components/prism-yaml.js';
import { taille } from './ancre.ts';
import { MAX_COLORATION_LIGNE, MAX_COLORATION_LIGNES, MAX_COLORATION_OCTETS } from '../bornes.ts';

export interface Segment {
  cat: string | null; // catégorie de couleur (`tok-<cat>`), null : texte sans couleur
  texte: string;
}
export type Ligne = Segment[];
export type Raison = 'taille' | 'lignes' | 'ligne';

const LANGUES: Record<string, string> = {
  py: 'python', pyw: 'python',
  ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx',
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'jsx',
  sh: 'bash', bash: 'bash', zsh: 'bash',
  yml: 'yaml', yaml: 'yaml',
  json: 'json', jsonc: 'json', toml: 'toml',
  md: 'markdown', markdown: 'markdown',
  css: 'css',
  html: 'markup', htm: 'markup', xml: 'markup', svg: 'markup',
  sql: 'sql',
};

// Le langage d'un fichier d'après son extension (casse ignorée), ou undefined.
export function langueDe(nom: string): string | undefined {
  const i = nom.lastIndexOf('.');
  return i > 0 ? LANGUES[nom.slice(i + 1).toLowerCase()] : undefined;
}

// Types de jetons de Prism → un petit jeu de catégories, que la feuille de style colore avec les jetons du thème.
const CATEGORIES: Record<string, string> = {
  comment: 'comment', prolog: 'comment', doctype: 'comment', cdata: 'comment',
  string: 'string', char: 'string', 'attr-value': 'string', 'template-string': 'string', url: 'string', inserted: 'string',
  number: 'number', boolean: 'number', constant: 'number', symbol: 'number',
  keyword: 'keyword', atrule: 'keyword', important: 'keyword', selector: 'keyword',
  function: 'function', 'class-name': 'type', builtin: 'type', namespace: 'type',
  tag: 'tag', 'attr-name': 'property', property: 'property', variable: 'property', regex: 'string',
  operator: 'operator', punctuation: 'punctuation', deleted: 'danger',
};
const categorie = (t: Token): string | null => {
  for (const nom of [t.type, ...(t.alias === undefined ? [] : [t.alias].flat())]) {
    const c = CATEGORIES[nom];
    if (c) return c;
  }
  return null;
};

// Jetons aplatis en segments, coupés aux fins de ligne. Un jeton imbriqué prend la catégorie du plus profond qui en a une.
function aplatir(jetons: (string | Token)[], parent: string | null, lignes: Ligne[]): void {
  for (const j of jetons) {
    if (typeof j === 'string') {
      const morceaux = j.split('\n');
      morceaux.forEach((m, i) => {
        if (i > 0) lignes.push([]);
        if (m) (lignes[lignes.length - 1] as Ligne).push({ cat: parent, texte: m });
      });
    } else {
      const c = categorie(j) ?? parent;
      aplatir(Array.isArray(j.content) ? j.content : [j.content], c, lignes);
    }
  }
}

const encodeur = new TextEncoder();

// Pourquoi ce texte n'est pas coloré (borne), ou null s'il peut l'être.
export function raisonDeBorne(texte: string): Raison | null {
  if (texte.length > MAX_COLORATION_OCTETS || encodeur.encode(texte).length > MAX_COLORATION_OCTETS) return 'taille';
  let lignes = 1;
  let debut = 0;
  for (let i = texte.indexOf('\n'); ; i = texte.indexOf('\n', debut)) {
    const fin = i < 0 ? texte.length : i;
    if (fin - debut > MAX_COLORATION_LIGNE) return 'ligne';
    if (i < 0) break;
    if (++lignes > MAX_COLORATION_LIGNES) return 'lignes';
    debut = i + 1;
  }
  return null;
}

// Le texte en lignes de segments colorés, ou null (langue inconnue, ou borne : `raisonDeBorne`).
export function colorer(texte: string, langue: string | undefined): Ligne[] | null {
  const grammaire = langue === undefined ? undefined : Prism.languages[langue];
  if (!grammaire || raisonDeBorne(texte) !== null) return null;
  const lignes: Ligne[] = [[]];
  aplatir(Prism.tokenize(texte, grammaire), null, lignes);
  return lignes;
}

// « 5 000 » avec une espace ordinaire (`toLocaleString('fr-FR')` met une espace fine insécable, que le reste de la page n'emploie pas).
const milliers = (n: number): string => n.toLocaleString('fr-FR').replace(/\s/g, ' ');

export const MENTIONS: Record<Raison, string> = {
  taille: `coloration coupée au-delà de ${taille(MAX_COLORATION_OCTETS)}`,
  lignes: `coloration coupée au-delà de ${milliers(MAX_COLORATION_LIGNES)} lignes`,
  ligne: `coloration coupée : une ligne dépasse ${milliers(MAX_COLORATION_LIGNE)} caractères`,
};
