// Disposition radiale du graphe de la city, sans React ni DOM : passée sous node par les tests du module.
// Entrée = identifiants et appartenance seulement ; l'état (actif, attend, inactif) n'y entre pas, donc une
// mise à jour qui ne change que des états laisse toutes les positions identiques (BR-008). Le résultat ne
// dépend ni de l'ordre des listes en entrée (tout est trié par code, pas par locale) ni de la plateforme
// (coordonnées arrondies au centième).
//
// Bandes radiales (revue R-3), du centre vers l'extérieur : le maire au centre ; l'anneau des rigs, un par
// secteur de 2π/R, triés par nom ; les anneaux d'agents ; la bande des beads ; la bande des contributions.
// Une bande ne commence qu'au-delà du rayon de la précédente plus les deux rayons circonscrits et la marge :
// comme la distance de deux points est au moins leur écart de rayon, deux nœuds de bandes différentes ne
// peuvent pas se recouvrir. Dans une bande, deux nœuds de secteurs différents sont séparés par la frontière
// des secteurs (aucun centre à moins de « rayon circonscrit + marge/2 » d'elle), et dans un même secteur les
// nœuds se répartissent en anneaux espacés d'un pas radial, chaque anneau portant au plus ce que sa corde permet.
//
// Éventail (revue R-2) : beads et contributions ne sont pas posés « sur l'axe » de leur parent, ce qui
// superposerait deux enfants d'un même parent ou deux parents d'anneaux différents au même angle. Ils se
// rangent dans le secteur du parent, en anneaux, dans l'ordre (rang du parent dans le secteur, puis id) :
// le rig d'abord, ses agents par id ensuite. Un parent inconnu n'a pas de secteur : son satellite est écarté.
//
// Rayons : calculés à partir de la charge maximale par secteur (le secteur le plus chargé fixe le nombre
// d'anneaux de chaque bande), donc ils grandissent avec la charge sans jamais faire chevaucher (OQ-004).

export type Genre = 'maire' | 'rig' | 'agent' | 'bead' | 'contribution';

export const ID_MAIRE = 'maire';
export const idRig = (nom: string) => `rig:${nom}`;

export interface Structure {
  rigs: string[]; // noms de rigs, y compris sans agent ; un agent d'un rig absent d'ici crée son secteur
  agents: { id: string; rig: string }[];
  satellites: { id: string; parent: string; genre: 'bead' | 'contribution' }[]; // parent : id d'agent ou idRig(nom)
}

export interface Point {
  x: number;
  y: number;
  genre: Genre;
}

export interface Disposition {
  positions: Record<string, Point>; // maire : ID_MAIRE ; rigs : idRig(nom) ; les autres : leur id
  viewBox: { x: number; y: number; largeur: number; hauteur: number };
}

// Boîte englobante (largeur, hauteur) de chaque genre, centrée sur sa position : le rendu y tient son disque,
// son libellé tronqué et sa marque d'état ; les tests s'en servent pour le non-recouvrement.
export const TAILLES: Record<Genre, { l: number; h: number }> = {
  maire: { l: 64, h: 64 },
  rig: { l: 72, h: 40 },
  agent: { l: 64, h: 40 },
  bead: { l: 96, h: 24 },
  contribution: { l: 96, h: 24 },
};
export const MARGE = 8;
const MARGE_VUE = 24;

const circ = (g: Genre) => Math.ceil(Math.hypot(TAILLES[g].l / 2, TAILLES[g].h / 2)); // rayon du cercle qui contient la boîte
const arrondi = (v: number) => Math.round(v * 100) / 100;
const cmp = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const uniques = (l: string[]) => [...new Set(l)].sort(cmp);

// Le rôle seul d'un agent (« rig/pack.rôle » → « rôle ») : le rig est déjà le cadre autour, le nom complet reste au survol (#33).
export const nomCourt = (nom: string) => nom.slice(Math.max(nom.lastIndexOf('/'), nom.lastIndexOf('.')) + 1) || nom;

// Garde les n premiers points de code et finit par « … » si le texte est plus long ; le texte complet reste au survol.
export function tronquer(texte: string, n: number): string {
  const c = Array.from(texte);
  if (c.length <= n) return texte;
  return n < 1 ? '' : `${c.slice(0, n - 1).join('')}…`;
}

// Combien de nœuds de rayon circonscrit `rc` tiennent sur l'anneau de rayon r d'un secteur de demi-angle `demi`
// (R secteurs), et leurs angles relatifs à l'axe du secteur, répartis sur toute la largeur utile.
function anneau(r: number, rc: number, secteurs: number) {
  const pas = 2 * Math.asin(Math.min(1, (2 * rc + MARGE) / (2 * r))); // angle entre deux centres voisins
  if (secteurs === 1) return { capacite: Math.max(1, Math.floor((2 * Math.PI) / pas)), largeur: 2 * Math.PI, plein: true };
  const largeur = 2 * (Math.PI / secteurs - Math.asin(Math.min(1, (rc + MARGE / 2) / r)));
  return { capacite: Math.max(1, Math.floor(largeur / pas) + 1), largeur, plein: false };
}

// Rayon minimal d'un anneau pour qu'un nœud tienne dans son secteur sans toucher la frontière.
const rayonMin = (rc: number, secteurs: number) => (secteurs === 1 ? 0 : (rc + MARGE / 2) / Math.sin(Math.PI / secteurs));

interface Bande {
  r0: number;
  anneaux: number;
  rc: number;
}

// Pose, secteur par secteur, les listes `parSecteur` (déjà ordonnées) en anneaux à partir du rayon r0.
function poser(
  parSecteur: string[][],
  genre: Genre,
  r0: number,
  angles: number[],
  sortie: Record<string, Point>,
): Bande {
  const rc = circ(genre);
  const pasRadial = 2 * rc + MARGE;
  const S = parSecteur.length;
  const charge = Math.max(0, ...parSecteur.map((l) => l.length));
  const depart = Math.max(r0, rayonMin(rc, S));
  let anneaux = 0;
  for (let reste = charge; reste > 0; anneaux++) reste -= anneau(depart + anneaux * pasRadial, rc, S).capacite;
  parSecteur.forEach((ids, s) => {
    let i = 0;
    for (let k = 0; i < ids.length; k++) {
      const r = depart + k * pasRadial;
      const a = anneau(r, rc, S);
      const lot = ids.slice(i, i + a.capacite);
      i += lot.length;
      lot.forEach((id, j) => {
        const rel = a.plein ? (j * 2 * Math.PI) / lot.length : lot.length === 1 ? 0 : -a.largeur / 2 + (j * a.largeur) / (lot.length - 1);
        const ang = angles[s] + rel;
        sortie[id] = { x: arrondi(r * Math.cos(ang)), y: arrondi(r * Math.sin(ang)), genre };
      });
    }
  });
  return { r0: depart, anneaux, rc };
}

export function disposer(structure: Structure): Disposition {
  const positions: Record<string, Point> = { [ID_MAIRE]: { x: 0, y: 0, genre: 'maire' } };

  const agents = new Map<string, string>(); // id → rig (le premier par ordre d'id l'emporte si un id est doublé)
  for (const a of [...structure.agents].sort((p, q) => cmp(p.id, q.id) || cmp(p.rig, q.rig))) if (!agents.has(a.id)) agents.set(a.id, a.rig);
  const rigs = uniques([...structure.rigs, ...agents.values()]);
  const S = rigs.length;
  if (S === 0) return { positions, viewBox: vue(positions) };

  const secteurDe = new Map(rigs.map((nom, s) => [nom, s]));
  const angles = rigs.map((_, s) => -Math.PI / 2 + ((s + 0.5) * 2 * Math.PI) / S);

  // Anneau des rigs : hors du maire, et assez grand pour que deux rigs voisins ne se touchent pas.
  const rcRig = circ('rig');
  let rRig = circ('maire') + rcRig + MARGE;
  if (S > 1) rRig = Math.max(rRig, (2 * rcRig + MARGE) / (2 * Math.sin(Math.PI / S)));
  rigs.forEach((nom, s) => {
    positions[idRig(nom)] = { x: arrondi(rRig * Math.cos(angles[s])), y: arrondi(rRig * Math.sin(angles[s])), genre: 'rig' };
  });

  // Agents : par secteur, par id.
  const parSecteur: string[][] = rigs.map(() => []);
  for (const [id, rig] of agents) parSecteur[secteurDe.get(rig) as number].push(id);
  parSecteur.forEach((l) => l.sort(cmp));
  const bandeAgents = poser(parSecteur, 'agent', rRig + rcRig + circ('agent') + MARGE, angles, positions);
  let fin = bandeAgents.r0 + Math.max(0, bandeAgents.anneaux - 1) * (2 * bandeAgents.rc + MARGE);
  let rcFin = bandeAgents.anneaux > 0 ? bandeAgents.rc : rcRig;
  if (bandeAgents.anneaux === 0) fin = rRig;

  // Satellites : secteur et rang du parent, puis id ; un parent inconnu écarte le satellite.
  const rang = new Map<string, [number, number]>();
  rigs.forEach((nom, s) => rang.set(idRig(nom), [s, 0]));
  parSecteur.forEach((ids, s) => ids.forEach((id, k) => rang.set(id, [s, k + 1])));
  const vus = new Set<string>();
  for (const genre of ['bead', 'contribution'] as const) {
    const lots: string[][] = rigs.map(() => []);
    const tries = structure.satellites
      .filter((x) => x.genre === genre && rang.has(x.parent) && !(x.id in positions))
      .sort((p, q) => {
        const a = rang.get(p.parent) as [number, number];
        const b = rang.get(q.parent) as [number, number];
        return a[1] - b[1] || cmp(p.parent, q.parent) || cmp(p.id, q.id);
      });
    for (const x of tries) {
      if (vus.has(x.id)) continue; // id doublé : le premier par ordre de parent et d'id l'emporte
      vus.add(x.id);
      lots[(rang.get(x.parent) as [number, number])[0]].push(x.id);
    }
    if (!lots.some((l) => l.length)) continue;
    const rc = circ(genre);
    const b = poser(lots, genre, fin + rcFin + rc + MARGE, angles, positions);
    fin = b.r0 + (b.anneaux - 1) * (2 * rc + MARGE);
    rcFin = rc;
  }
  return { positions, viewBox: vue(positions) };
}

// Enveloppe des boîtes de tous les nœuds, plus une marge.
function vue(positions: Record<string, Point>): Disposition['viewBox'] {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of Object.values(positions)) {
    const { l, h } = TAILLES[p.genre];
    x0 = Math.min(x0, p.x - l / 2);
    x1 = Math.max(x1, p.x + l / 2);
    y0 = Math.min(y0, p.y - h / 2);
    y1 = Math.max(y1, p.y + h / 2);
  }
  return { x: arrondi(x0 - MARGE_VUE), y: arrondi(y0 - MARGE_VUE), largeur: arrondi(x1 - x0 + 2 * MARGE_VUE), hauteur: arrondi(y1 - y0 + 2 * MARGE_VUE) };
}
