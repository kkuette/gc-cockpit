// Projets de la city (#95) : à quel projet appartient un rig. Logique pure, partagée par le serveur du module (agents,
// chaînes, lots, orders) : le champ `projet` publié est l'id d'un projet de la config, ou `null` (« sans projet »).
// Le rig est le seul lien : la config d'un projet liste ses rigs (`projets[].rigs`). Rien d'autre de la config ne passe ici.
import type { Projet } from '../../serveur/src/contrat.ts';

export type TableRigs = (rig: unknown) => string | null;

const PROJET_IMPLICITE = 'principal'; // id du projet d'une config sans `projets` (serveur/src/projets.ts)
const MAX_RIG = 64;
const RE_CONTROLE = /[\x00-\x1f\x7f]/;

// Un nom de rig tel que le cœur le tolère : texte de 1 à 64 caractères sans caractère de contrôle. Autre chose = absent.
export function nomRig(v: unknown): string | null {
  return typeof v === 'string' && v.length >= 1 && v.length <= MAX_RIG && !RE_CONTROLE.test(v) ? v : null;
}

// `rig → id du projet`. Config sans `projets` (le projet implicite, ou aucun projet donné : contexte d'avant #96) : tout rig
// valide est de ce projet. Projets explicites : le projet qui liste le rig, sinon `null`. Un élément sans rig (ou au rig
// invalide) n'a jamais de projet.
export function tableRigs(projets?: readonly Projet[]): TableRigs {
  const implicite = !projets?.length || (projets.length === 1 && projets[0]?.implicite === true);
  if (implicite) {
    const id = projets?.[0]?.id ?? PROJET_IMPLICITE;
    return (rig) => (nomRig(rig) === null ? null : id);
  }
  const par = new Map<string, string>();
  for (const p of projets) for (const r of p.rigs) if (!par.has(r)) par.set(r, p.id);
  return (rig) => {
    const nom = nomRig(rig);
    return nom === null ? null : (par.get(nom) ?? null);
  };
}

// Les rigs connus de la city qu'aucun projet ne porte et qu'on n'a pas encore signalés (`deja`, complété). Les noms sont
// nettoyés : un nom invalide (vide, trop long, contrôle) n'est jamais signalé, et la ligne n'en dit pas plus que le nom.
export function rigsSansProjet(rigsConnus: readonly unknown[], table: TableRigs, deja: Set<string>): string[] {
  const nouveaux: string[] = [];
  for (const r of rigsConnus) {
    const nom = nomRig(r);
    if (nom === null || table(nom) !== null || deja.has(nom)) continue;
    deja.add(nom);
    nouveaux.push(nom);
  }
  return nouveaux;
}

export const ligneSansProjet = (rig: string): string => `city : rig « ${rig} » rattaché à aucun projet, affiché sous « sans projet »`;
