// Pont entre `construire` (graphe.ts) et `disposer` (disposition.ts), sans React ni DOM : passé sous node par
// les tests du module. Entrée = `graphe.structure` (identifiants et appartenance de TOUS les nœuds, filtre ou
// non), donc les positions ne bougent ni avec l'état ni avec le filtre (BR-008).
//
// Le genre se lit au préfixe de l'identifiant (`rig:`, `agent:`, `bead:`, `secteur-city`, `centre`), tout le
// reste est une contribution. Le secteur `secteur-city` entre dans la disposition comme un rig de plus.
//
// Les enfants du centre (bead du maire, contributions rattachées au maire) n'ont ni secteur ni rang dans
// `disposer` : ils sont rangés en grille sous le graphe, hors de tout recouvrement, et la vue s'étend d'autant.
import { disposer, ID_MAIRE, idRig, TAILLES, type Disposition, type Genre, type Structure } from './disposition.ts';

export interface Placement {
  positions: Record<string, { x: number; y: number }>;
  viewBox: Disposition['viewBox'];
}

const SECTEUR = 'secteur-city';
const RIG_SECTEUR = '\0city'; // nom de rig qu'aucune city ne peut porter
const COLONNES = 6;
const MARGE_VUE = 24; // celle de `disposer`
const ECART = 8;

export function genreDe(id: string): Genre {
  if (id === 'centre') return 'maire';
  if (id === SECTEUR || id.startsWith('rig:')) return 'rig';
  if (id.startsWith('agent:')) return 'agent';
  if (id.startsWith('bead:')) return 'bead';
  return 'contribution';
}

const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

export function placer(structure: { id: string; parent?: string }[]): Placement {
  const rigs: string[] = [];
  const agents: Structure['agents'] = [];
  const satellites: Structure['satellites'] = [];
  const orphelins: string[] = []; // enfants du centre
  const nomRig = (id: string) => (id === SECTEUR ? RIG_SECTEUR : id.slice('rig:'.length));
  const idDe = (id: string) => (id === SECTEUR ? idRig(RIG_SECTEUR) : id);

  for (const { id, parent } of structure) {
    const g = genreDe(id);
    if (g === 'rig') rigs.push(nomRig(id));
    else if (g === 'agent') {
      if (parent && genreDe(parent) === 'rig') agents.push({ id, rig: nomRig(parent) });
    } else if (g === 'bead' || g === 'contribution') {
      if (parent === undefined) orphelins.push(id);
      else satellites.push({ id, parent: idDe(parent), genre: g });
    }
  }

  const d = disposer({ rigs, agents, satellites });
  const positions: Placement['positions'] = {};
  for (const [id, p] of Object.entries(d.positions)) positions[id === ID_MAIRE ? 'centre' : id] = { x: p.x, y: p.y };
  if (positions[idRig(RIG_SECTEUR)]) {
    positions[SECTEUR] = positions[idRig(RIG_SECTEUR)];
    delete positions[idRig(RIG_SECTEUR)];
  }

  if (orphelins.length === 0) return { positions, viewBox: d.viewBox };

  // Grille sous la disposition, centrée sur x = 0, par id ; chaque ligne est une rangée de COLONNES boîtes.
  orphelins.sort(cmp);
  const { y: y0, hauteur } = d.viewBox;
  let x0 = d.viewBox.x;
  let x1 = x0 + d.viewBox.largeur;
  const haut = Math.max(...orphelins.map((id) => TAILLES[genreDe(id)].h));
  const large = Math.max(...orphelins.map((id) => TAILLES[genreDe(id)].l));
  const bas = y0 + hauteur; // le bas de la disposition plus sa marge
  orphelins.forEach((id, i) => {
    const colonnes = Math.min(COLONNES, orphelins.length - Math.floor(i / COLONNES) * COLONNES);
    const x = Math.round((((i % COLONNES) - (colonnes - 1) / 2) * (large + ECART)) * 100) / 100;
    const y = bas + haut / 2 + Math.floor(i / COLONNES) * (haut + ECART);
    positions[id] = { x, y };
    x0 = Math.min(x0, x - large / 2 - MARGE_VUE);
    x1 = Math.max(x1, x + large / 2 + MARGE_VUE);
  });
  const lignes = Math.ceil(orphelins.length / COLONNES);
  return { positions, viewBox: { x: x0, y: y0, largeur: x1 - x0, hauteur: bas + lignes * haut + (lignes - 1) * ECART + MARGE_VUE - y0 } };
}
