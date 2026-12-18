// Sections d'un onglet, avant (`tete`) ou après (`pied`) son contenu. `place` absent = `pied` : un manifeste
// d'avant le champ garde son rendu. Pure, pour être testée sous node.
export function sectionsDe<S extends { onglet: string; place?: 'tete' | 'pied' }>(sections: S[], onglet: string, place: 'tete' | 'pied'): S[] {
  return sections.filter((s) => s.onglet === onglet && (s.place ?? 'pied') === place);
}
