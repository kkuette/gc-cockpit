// Copie dans le presse-papiers. `navigator.clipboard` n'existe qu'en contexte sûr (https ou localhost) : sur une adresse du
// réseau local en http, ou en cas de refus, on le dit (« copie impossible ») au lieu de faire semblant. Sans DOM : passé
// sous node par les tests, avec un presse-papiers factice.
export type Presse = { writeText(texte: string): Promise<void> } | undefined;

export async function copier(texte: string, presse: () => Presse = () => navigator.clipboard): Promise<boolean> {
  try {
    const p = presse();
    if (!p || typeof p.writeText !== 'function') return false;
    await p.writeText(texte);
    return true;
  } catch {
    return false;
  }
}
