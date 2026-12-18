// L'attribut `sandbox` de l'iframe de chaque variante, sans JSX : passé sous node par les tests. Jamais
// `allow-same-origin`. `""` coupe les scripts (HTML par défaut, Word). `allow-scripts` seulement pour la
// visionneuse PDF (le script est celui de ce module, le PDF n'est que des données) et pour un HTML dont le user a
// explicitement allumé les scripts.
export type Variante = 'brut' | 'html' | 'html-scripts' | 'pdf' | 'word';
export const sandbox = (v: Variante): string => (v === 'html-scripts' || v === 'pdf' ? 'allow-scripts' : '');
