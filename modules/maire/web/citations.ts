// Partie pure des chemins cités (gc-cockpit#65), sans JSX ni cœur : passée sous node par les tests. documents.tsx la
// branche sur `documents.resoudre`. Ne retient que ce que le SERVEUR du lecteur a retenu.
import { cheminsCandidats } from './fil.ts';

export interface CarteDoc {
  brut: string;
  chemin: string;
  nom: string;
  type: string;
  taille: number;
  ligne?: number;
}
export type Resoudre = (args: { chemins: string[]; cwd?: string; session?: string; ts?: string }) => Promise<CarteDoc[]>;
export type Liens = ReadonlyMap<string, string>; // texte exact → ancre `#documents/…`
export interface Citations {
  liens: Liens;
  cartes: CarteDoc[];
}
export const MAX_CARTES = 3;
export const AUCUNE: Citations = { liens: new Map(), cartes: [] };

// L'ancre d'un document : `#documents/<chemin encodé>[:ligne]` (même forme que modules/documents/web/ancre.ts ; un
// module n'importe pas le code d'un autre).
export const ancreDoc = (chemin: string, ligne?: number): string => `#documents/${encodeURIComponent(chemin)}${ligne ? `:${ligne}` : ''}`;

// Pure : candidats → ce que le serveur a retenu → liens (texte exact → ancre) et cartes (3 au plus, un chemin une fois).
export async function citer(resoudre: Resoudre, texte: string, cwd: string | undefined, ctx: { session?: string; ts?: string } = {}): Promise<Citations> {
  const candidats = cheminsCandidats(texte);
  if (candidats.length === 0) return AUCUNE;
  let retenus: CarteDoc[];
  try {
    retenus = await resoudre({ chemins: candidats, ...(cwd ? { cwd } : {}), ...ctx });
  } catch {
    return AUCUNE; // module absent, refus, délai : aucune citation, rien à dire
  }
  if (!Array.isArray(retenus)) return AUCUNE;
  const liens = new Map<string, string>();
  const vus = new Set<string>();
  const cartes: CarteDoc[] = [];
  for (const c of retenus) {
    if (!c || typeof c.brut !== 'string' || !candidats.includes(c.brut) || typeof c.chemin !== 'string') continue; // seulement ce qu'on a demandé
    liens.set(c.brut, ancreDoc(c.chemin, c.ligne));
    if (!vus.has(c.chemin) && cartes.length < MAX_CARTES) {
      vus.add(c.chemin);
      cartes.push(c);
    }
  }
  return { liens, cartes };
}

