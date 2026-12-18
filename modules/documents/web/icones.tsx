// Icônes en SVG en ligne (aucune police d'icônes, aucune ressource externe) : une par type de document, et celles des
// actions de l'en-tête. Décoratives (`aria-hidden`) : le nom accessible est celui du bouton ou du texte voisin.
import type { TypeIcone } from './dossier.ts';

export type NomIcone = TypeIcone | 'source' | 'copier' | 'lien' | 'recharger' | 'fermer' | 'replier' | 'deplier';

const TRACES: Record<NomIcone, string> = {
  dossier: 'M1.5 4.5v8h13v-7H8L6.5 3.5h-5z',
  markdown: 'M2 3.5h12v9H2zM4 10.5v-5l2 2.5 2-2.5v5M10.5 6v4M9 8.5l1.5 1.5L12 8.5',
  tableau: 'M2 3h12v10H2zM2 6.5h12M2 9.8h12M6 3v10M10 3v10',
  image: 'M2 3h12v10H2zM2 11l3.5-3.5L8 10l2-2 4 4M10.5 5.5h.01',
  pdf: 'M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3M5.5 11.5h5M5.5 9h5',
  code: 'M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5M9 3.5l-2 9',
  office: 'M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3M5.5 8h5M5.5 10.5h5M5.5 5.5h2',
  fichier: 'M3.5 1.5h6l3 3v10h-9zM9.5 1.5v3h3',
  source: 'M5.5 4.5L2 8l3.5 3.5M10.5 4.5L14 8l-3.5 3.5',
  copier: 'M5.5 5.5h8v8h-8zM10.5 5.5v-3h-8v8h3',
  lien: 'M6.5 9.5l3-3M7 4.5l1-1a2.5 2.5 0 013.5 3.5l-1 1M9 11.5l-1 1A2.5 2.5 0 014.5 9l1-1',
  recharger: 'M13 8a5 5 0 11-1.6-3.7M13 2.5v3h-3',
  fermer: 'M3.5 3.5l9 9M12.5 3.5l-9 9',
  replier: 'M10 3.5L5.5 8l4.5 4.5',
  deplier: 'M6 3.5L10.5 8 6 12.5',
};

export function Icone({ nom }: { nom: NomIcone }) {
  return (
    <svg className={`icone icone-${nom}`} viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d={TRACES[nom]} />
    </svg>
  );
}
