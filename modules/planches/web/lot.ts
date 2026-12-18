// Le lot de commentaires du navigateur : ce qu'on a mis de côté sur une planche avant de l'envoyer
// au maire d'une traite. Pur et sans dépendance (que ../commentaire.ts, partagé avec le serveur),
// passé sous node par les tests du module : l'interface (planche.tsx) ne fait que l'appeler.
// Chaque fonction rend un nouveau lot ; le numéro d'un commentaire est son rang dans la liste.
import { controle, MAX_LOT, MAX_TEXTE, pointsPropres, type Commentaire } from '../commentaire.ts';

export type Lot = Commentaire[];
export type Refus = { raison: string }; // raison vide : rien à dire (le bouton est désactivé)

// Ce que lot.ts demande au stockage du navigateur ; l'interface minimale évite la lib DOM, que le
// tsc du serveur (qui compile aussi ce fichier) n'a pas.
export interface Stockage {
  getItem(cle: string): string | null;
  setItem(cle: string, valeur: string): void;
  removeItem(cle: string): void;
}

const MAX_OCTETS_ENVOI = 60000; // marge sous la trame de 64 Kio du bus (au-delà, ws coupe la connexion)
const MAX_OCTETS_LOT = 600000; // 20 × (20 000 caractères + 20 points) : au-delà, ce n'est pas notre écriture
const REFUS_POINTS_SANS_TEXTE = 'ajoute un texte aux points sélectionnés, ou vide la sélection';
const REFUS_TROP_LOURD = 'le lot est trop lourd pour un seul envoi';

// Un commentaire tel qu'il est gardé et envoyé : texte rogné, points nettoyés comme le fait le serveur.
const propre = (c: Commentaire): Commentaire => ({ texte: c.texte.trim(), ancres: pointsPropres(c.ancres) });

// Le brouillon rejoint la fin du lot, ou la raison du refus (le brouillon reste alors tel quel).
export function ajouterAuLot(lot: Lot, brouillon: Commentaire, id: string, titre: string): { lot: Lot } | Refus {
  if (!brouillon.texte.trim()) return { raison: '' };
  try {
    const suite = [...lot, propre(brouillon)];
    const raison = controle(id, titre, suite);
    return raison === null ? { lot: suite } : { raison };
  } catch (e) {
    return { raison: (e as Error).message };
  }
}

export const retirerDuLot = (lot: Lot, i: number): Lot => lot.filter((_, k) => k !== i);

// Le commentaire i sort du lot et devient le brouillon. Jamais par-dessus un brouillon : null.
export function reprendre(lot: Lot, i: number, brouillonVide: boolean): { lot: Lot; brouillon: Commentaire } | null {
  if (!brouillonVide || !lot[i]) return null;
  return { lot: retirerDuLot(lot, i), brouillon: { texte: lot[i].texte, ancres: [...lot[i].ancres] } };
}

// Ce qui part : le lot, puis le brouillon s'il a un texte. Des points sans texte bloquent l'envoi
// plutôt que d'être perdus. Un commentaire seul n'a que ses propres bornes (controle) ; la borne de
// taille de la trame ne vaut qu'à partir de deux, pour que l'envoi seul reste ce qu'il était.
export function aEnvoyer(lot: Lot, brouillon: Commentaire, id: string, titre: string): Commentaire[] | Refus {
  try {
    const texte = brouillon.texte.trim();
    if (!texte && brouillon.ancres.length) return { raison: REFUS_POINTS_SANS_TEXTE };
    const cs = texte ? [...lot, propre(brouillon)] : lot;
    if (!cs.length) return { raison: '' };
    const raison = controle(id, titre, cs);
    if (raison !== null) return { raison };
    if (cs.length > 1 && new TextEncoder().encode(JSON.stringify(argsEnvoi(id, cs))).length > MAX_OCTETS_ENVOI) return { raison: REFUS_TROP_LOURD };
    return cs;
  } catch (e) {
    return { raison: (e as Error).message };
  }
}

// Les arguments de `planches.commenter` : la forme d'avant les lots pour un seul commentaire.
export function argsEnvoi(id: string, cs: Commentaire[]): Record<string, unknown> {
  if (cs.length > 1) return { id, commentaires: cs };
  return cs[0].ancres.length ? { id, texte: cs[0].texte, ancres: cs[0].ancres } : { id, texte: cs[0].texte };
}

// Pour chaque point cité par le lot, les numéros des commentaires qui le citent : ["barre B", "1 · 3"].
// Un commentaire sans point n'en produit aucun (il n'est que dans la liste).
export function reperes(lot: Lot): [string, string][] {
  const par = new Map<string, number[]>();
  lot.forEach((c, i) => c.ancres.forEach((a) => par.set(a, [...(par.get(a) ?? []), i + 1])));
  return [...par].map(([nom, numeros]) => [nom, numeros.join(' · ')]);
}

// Une clé par planche, dans la convention des clés du cockpit.
export const cleLot = (id: string): string => `gc-cockpit.planches.lot.${id}`;

// Relit un lot de ce qu'on a rangé : valeur étrangère, donc revalidée de bout en bout. Tout ce qui
// n'est pas conforme (absent, illisible, hors bornes) se lit comme un lot vide, sans erreur.
// `persistant: false` quand le stockage lui-même refuse (ou n'existe pas) : le lot vivra en mémoire.
export function lireLot(st: Stockage | null, id: string): { lot: Lot; persistant: boolean } {
  let brut: string | null;
  try {
    if (!st) return { lot: [], persistant: false };
    brut = st.getItem(cleLot(id));
  } catch {
    return { lot: [], persistant: false };
  }
  return { lot: brut === null ? [] : lotValide(brut, id), persistant: true };
}

function lotValide(brut: string, id: string): Lot {
  try {
    if (brut.length > MAX_OCTETS_LOT) return [];
    const v: unknown = JSON.parse(brut);
    if (!Array.isArray(v) || v.length > MAX_LOT) return [];
    const lot = v.map((c: unknown): Commentaire => {
      const o = c as { texte?: unknown; ancres?: unknown };
      if (!c || typeof c !== 'object' || typeof o.texte !== 'string' || o.texte.length > MAX_TEXTE) throw new Error('commentaire mal formé');
      return propre({ texte: o.texte, ancres: o.ancres as string[] });
    });
    // titre inconnu ici : la taille du message est contrôlée avec un titre vide, le serveur refera le compte
    return lot.every((c) => c.texte) && controle(id, '', lot) === null ? lot : [];
  } catch {
    return [];
  }
}

// Range le lot ; un lot vide retire la clé. false si le stockage refuse (le lot reste en mémoire).
export function ecrireLot(st: Stockage | null, id: string, lot: Lot): boolean {
  try {
    if (!st) return false;
    if (lot.length) st.setItem(cleLot(id), JSON.stringify(lot));
    else st.removeItem(cleLot(id));
    return true;
  } catch {
    return false;
  }
}
