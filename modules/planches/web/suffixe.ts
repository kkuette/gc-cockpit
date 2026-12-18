// Ce que l'adresse du cadre porte du thème de la coque : `&theme=light|dark` (data-theme, seulement quand la
// coque est forcée) et `&palette=<nom>` (data-palette, seulement quand le thème de couleur n'est pas « actuel »).
// Une partie absente ou vide n'écrit rien. Pur, sans JSX : passé sous node par les tests. Ni l'un ni l'autre
// n'entre dans la signature de l'adresse ; le script du cadre juge `palette` contre sa propre liste.
export const suffixeCadre = (theme: string | undefined, palette: string | undefined): string =>
  `${theme ? `&theme=${encodeURIComponent(theme)}` : ''}${palette ? `&palette=${encodeURIComponent(palette)}` : ''}`;
