// Les quelques signatures de prismjs 1.30.0 que le lecteur utilise (le paquet n'a pas de types, et `@types/prismjs` serait
// une dépendance de plus). Référencé par `/// <reference>` depuis coloration.ts.
declare module 'prismjs' {
  export interface Token {
    type: string;
    content: string | Token | (string | Token)[];
    alias?: string | string[];
    length: number;
  }
  export interface Prism {
    manual?: boolean;
    languages: Record<string, object | undefined>;
    tokenize(texte: string, grammaire: object): (string | Token)[];
  }
  const Prism: Prism;
  export default Prism;
}
// import d'effet : chaque composant ajoute sa grammaire à `Prism.languages`
declare module 'prismjs/components/*';
