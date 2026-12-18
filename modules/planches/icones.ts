// Icônes d'une planche (gc-cockpit#51) : liste fermée, livrée avec le module. `publier --icone MOT`
// n'accepte que ces mots ; la galerie les dessine en SVG en ligne (tracé 24 × 24, trait de la couleur
// du texte), jamais depuis un fichier ou une adresse. À la racine du module, comme commentaire.ts :
// la CLI (planche.ts) et la partie web les importent toutes deux.
export const ICONES: Readonly<Record<string, string>> = {
  graphe: 'M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6',
  tableau: 'M4 5h16v14H4zM4 10h16M4 15h16M10 5v14',
  schema: 'M9 4h6v5H9zM3 15h6v5H3zM15 15h6v5h-6zM12 9v3M6 15v-3h12v3',
  liste: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  calendrier: 'M4 6h16v14H4zM4 11h16M8 3v4M16 3v4',
  horloge: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8v4l3 2',
  alerte: 'M12 4 3 20h18zM12 10v4M12 17h.01',
  drapeau: 'M5 21V4M5 5h12l-2 4 2 4H5',
  etoile: 'm12 3 2.7 5.6 6.1.8-4.5 4.3 1.1 6.1L12 17l-5.4 2.8 1.1-6.1-4.5-4.3 6.1-.8z',
  cible: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 12h.01',
  code: 'm8 8-4 4 4 4M16 8l4 4-4 4M13.5 5l-3 14',
  document: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  serveur: 'M4 5h16v5H4zM4 14h16v5H4zM8 7.5h.01M8 16.5h.01',
  personne: 'M12 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM4 20c0-4 3.6-6 8-6s8 2 8 6',
};

export const NOMS_ICONES = Object.keys(ICONES);

// Le mot d'icône reconnu (casse ignorée), ou undefined. Un mot inconnu n'est pas une icône.
export function iconeValide(v: unknown): string | undefined {
  const mot = typeof v === 'string' ? v.trim().toLowerCase() : '';
  return Object.hasOwn(ICONES, mot) ? mot : undefined;
}
