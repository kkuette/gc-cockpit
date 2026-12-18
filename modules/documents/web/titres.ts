// Les titres d'un document pour le sommaire, lus dans le DOM rendu (Markdown). Sans JSX : passé sous node par les tests.
export interface TitreSommaire {
  cle: string; // un Markdown : l'indice du titre ; un Word : son `id` dans le HTML du cadre
  niveau: 1 | 2 | 3;
  texte: string;
}
export interface TitreDom extends TitreSommaire {
  el: Element;
}

// Le Markdown du cœur décale ses titres de 2 : `#` → h3, `##` → h4, `###` → h5. Les titres sont lus dans le DOM rendu
// (niveau, texte et élément) : le cœur n'est pas modifié et le module n'embarque pas une seconde copie de `marked`.
export function titresDuDom(racine: ParentNode): TitreDom[] {
  const out: TitreDom[] = [];
  for (const el of Array.from(racine.querySelectorAll('h3, h4, h5'))) {
    const texte = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    if (texte) out.push({ cle: String(out.length), niveau: (Number(el.tagName.slice(1)) - 2) as 1 | 2 | 3, texte, el });
  }
  return out;
}
