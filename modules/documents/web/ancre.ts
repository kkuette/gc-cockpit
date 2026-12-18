// Ancre d'un document dans l'adresse de la page : `#documents/<chemin encodé>[:ligne]`. Le chemin est encodé par
// encodeURIComponent (aucun `:` ne reste en clair), donc le dernier `:` suivi de chiffres est bien la ligne.
// Sans JSX ni DOM : passé sous node par les tests.
export interface Ancre {
  chemin: string;
  ligne?: number;
}

export const ancreDocument = (chemin: string, ligne?: number): string => `#documents/${encodeURIComponent(chemin)}${ligne ? `:${ligne}` : ''}`;

export function lireAncre(hash: string): Ancre | null {
  const m = /^#documents\/([^/]+)$/.exec(hash);
  if (!m) return null;
  const l = /^(.*):(\d{1,7})$/.exec(m[1] as string);
  try {
    const chemin = decodeURIComponent(l ? (l[1] as string) : (m[1] as string));
    return chemin ? { chemin, ...(l ? { ligne: Number(l[2]) } : {}) } : null;
  } catch {
    return null;
  }
}

export const taille = (n: number): string => (n < 1024 ? `${n} o` : n < 1024 * 1024 ? `${(n / 1024).toFixed(n < 10240 ? 1 : 0)} Kio` : `${(n / 1024 / 1024).toFixed(1)} Mio`);
