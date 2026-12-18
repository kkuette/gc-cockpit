// Les lots (gc-cockpit#36) : le travail qu'une city fait hors de ses chaînes, des jobs lancés à part qui écrivent un
// rapport. Le cockpit ne les lance pas et ne joint rien pour eux : il lit le fichier d'état que la city tient
// (`lots_fichier`, lu par serveur.ts) et publie ce qu'il contient de valide. Logique pure, partagée avec la page.

import { nomRig, tableRigs, type TableRigs } from './projets.ts';

export const ETATS_LOT = ['en_cours', 'fini', 'tombe'] as const;
export type EtatLot = (typeof ETATS_LOT)[number];

export interface Lot {
  id: string;
  etat: EtatLot;
  titre: string | null;
  ticket: string | null;
  debut: number | null; // ms depuis l'époque
  fin: number | null;
  modele: string | null;
  resume: string | null;
  rig: string | null; // #95 : champ facultatif de l'entrée (nom de rig valide, sinon absent)
  projet: string | null; // le projet de ce rig ; null : sans rig ou rig sans projet
}

export interface VueLots {
  configure: boolean; // faux sans `lots_fichier` : la section ne paraît pas
  now: number; // l'horloge du serveur, pour les âges (comme les chaînes)
  maj: number | null; // `maj` du fichier, sinon sa date de modification
  lots: Lot[];
  ecartes: number; // entrées invalides, ou au-delà du plafond
}

export const MAX_OCTETS = 1_000_000;
export const MAX_LOTS = 200;
const MAX_TEXTE = 300;

const texte = (v: unknown, max = MAX_TEXTE): string | null => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const date = (v: unknown): number | null => {
  if (typeof v !== 'string') return null;
  const t = Date.parse(v);
  return Number.isFinite(t) ? t : null;
};

// Le contenu du fichier, validé : `id` et `etat` obligatoires, textes bornés, dates ISO lues ou nulles.
export function lotsDe(brut: unknown, table: TableRigs = tableRigs()): { maj: number | null; lots: Lot[]; ecartes: number } {
  const o = brut && typeof brut === 'object' && !Array.isArray(brut) ? (brut as Record<string, unknown>) : null;
  if (!o || !Array.isArray(o.lots)) throw new Error('fichier des lots : un objet { "lots": [ … ] } est attendu');
  const lots: Lot[] = [];
  let ecartes = Math.max(0, o.lots.length - MAX_LOTS);
  for (const x of o.lots.slice(0, MAX_LOTS)) {
    const l = x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : null;
    const id = l ? texte(l.id, 100) : null;
    const etat = l && (ETATS_LOT as readonly unknown[]).includes(l.etat) ? (l.etat as EtatLot) : null;
    if (!l || !id || !etat) {
      ecartes++;
      continue;
    }
    const rig = nomRig(l.rig);
    lots.push({ id, etat, titre: texte(l.titre), ticket: texte(l.ticket, 100), debut: date(l.debut), fin: date(l.fin), modele: texte(l.modele, 60), resume: texte(l.resume), rig, projet: table(rig) });
  }
  return { maj: date(o.maj), lots, ecartes };
}
