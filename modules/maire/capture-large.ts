// Capture large du guet (#106, #115) : la ligne composée `display-message -p '#{pane_height}' ; capture-pane -p -S -120` et sa
// découpe en écran visible (les H dernières lignes, exactement `capture-pane -p`) et historique.

// Lignes d'historique lues en plus de l'écran visible quand le début de la question n'y est pas : l'horizon du guet, le seul que la liaison connaît.
export const LIGNES_HISTORIQUE = 120;

// Arguments de la ligne composée du guet et de la lecture d'une réponse : la hauteur de l'écran, puis la capture avec l'historique proche.
// Un gabarit déjà fermé de la liaison (`ligneLiaison`) : aucune forme nouvelle.
export function argsCaptureLarge(cible: string): string[] {
  return ['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', cible, '-p', '-S', '-' + LIGNES_HISTORIQUE];
}

// Sortie de `display-message -p '#{pane_height}' ; capture-pane -p -S -120` : la hauteur H sur la première ligne, puis la capture
// large (historique, puis les H lignes de l'écran visible, vides comprises, chacune terminée par `\n`). Rend la capture large et les
// H dernières lignes, qui sont exactement `capture-pane -p` ; null si la hauteur est illisible ou la capture plus courte que H.
export function decouperCapture(sortie: string): { visible: string; large: string } | null {
  const nl = sortie.indexOf('\n');
  if (nl <= 0 || !/^\d{1,4}$/.test(sortie.slice(0, nl))) return null;
  const h = Number(sortie.slice(0, nl));
  const large = sortie.slice(nl + 1);
  if (h === 0 || !large.endsWith('\n')) return null;
  const lignes = large.slice(0, -1).split('\n');
  return lignes.length >= h ? { visible: lignes.slice(-h).join('\n') + '\n', large } : null;
}

// Ce que `decouperCapture` a rendu au-dessus de l'écran visible : la capture large moins ses `visible` dernières lignes.
export function historiqueDe(c: { visible: string; large: string }): string {
  return c.large.slice(0, c.large.length - c.visible.length);
}
