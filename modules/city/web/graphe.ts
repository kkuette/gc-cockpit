// Correspondance données → graphe de la city, sans React ni DOM : passée sous node par les tests
// du module. `construire` prend la vue publiée par le serveur du module (`city.etat`) et les
// contributions agrégées par le cœur (`coeur.graphe`) et rend les nœuds, les liens et la
// structure complète (identifiants et appartenance seulement : c'est la seule entrée de la
// disposition, qui ne voit donc jamais l'état ni le filtre).
//
// Identifiants de nœuds : `centre`, `secteur-city`, `rig:<nom>`, `agent:<id de session>`,
// `bead:<id de session>` (un bead par agent, ce qui garde sa place indépendante du bead lui-même),
// `<module>:<id>` pour une contribution. Les libellés sont complets : la troncature à
// l'affichage appartient à la disposition (`tronquer`, disposition.ts), pas à ce fichier.
//
// Le centre est le maire (session sans rig dont `template` ou `alias` vaut `mayor`), sinon un
// nœud neutre « city ». Son bead et les contributions rattachées au maire ont le centre pour
// parent. Les autres sessions sans rig forment le secteur `secteur-city`.
import type { GrapheAgrege } from '../../../serveur/src/protocole.ts';

export type EtatAgent = 'travaille' | 'attend' | 'inactif';
export type EtatNoeud = EtatAgent | 'endormi';
export type Forme = 'plein-pulse' | 'plein-marque' | 'cercle' | 'grise';
export type Genre = 'centre' | 'secteur' | 'rig' | 'agent' | 'bead' | 'contribue';

// La couleur ne porte jamais l'état seule : libellé et forme accompagnent chaque nœud d'état.
export const LIBELLE_ETAT: Record<EtatNoeud, string> = { travaille: 'actif', attend: 'attend', inactif: 'inactif', endormi: 'endormi' };
export const FORME_ETAT: Record<EtatNoeud, Forme> = { travaille: 'plein-pulse', attend: 'plein-marque', inactif: 'cercle', endormi: 'grise' };

// Sous-ensemble de `vueCity` (modules/city/serveur.ts) dont le graphe a besoin.
interface SessionVue {
  id: string;
  alias?: string | null;
  session_name?: string | null;
  template?: string | null;
  title?: string | null;
  rig: string | null;
  projet?: string | null; // #95
  activity?: string | null;
  active_bead?: string | null;
  last_active?: string | null;
  model?: string | null;
}
interface BeadVue {
  id: string;
  title?: string | null;
  assignee?: string | null;
}
interface EtapeVue {
  id: string;
  step: string | null;
  root: string | null;
  formula: string | null;
  title: string | null;
  titre_racine: string | null;
}
interface MailVue {
  subject: string;
  from: unknown;
  to: unknown;
  last: unknown;
  n: number;
}
export interface VueGraphe {
  city?: string | null;
  rigs?: { name: string; suspended: boolean; projet?: string | null }[];
  sessions: SessionVue[];
  beads: BeadVue[];
  etapes?: EtapeVue[];
  mail?: MailVue[];
}

export interface Panneau {
  bead?: { id: string; titre: string };
  ticket?: string;
  workflow?: { formule?: string; etape: string; racine?: string };
  mails?: { sujet: string; de: string; a: string; dernier?: string; n: number }[];
}

export interface Noeud {
  id: string;
  genre: Genre;
  libelle: string;
  parent?: string; // absent = le centre
  etat?: EtatNoeud;
  libelleEtat?: string;
  forme?: Forme;
  ticket?: string; // « #2 », lu dans le titre du bead
  survol: Record<string, string>; // clé absente = donnée absente (jamais de valeur inventée)
  panneau: Panneau;
}
export interface Lien {
  de: string;
  vers: string;
  style: 'trait' | 'pointille';
}
export interface Graphe {
  noeuds: Noeud[]; // ce qui s'affiche (filtre appliqué)
  liens: Lien[];
  structure: { id: string; parent?: string }[]; // tout, filtre ou non : entrée de `disposer`
}
export interface Options {
  actifsSeulement?: boolean;
}

const MAX_MAILS = 5;

// Dernier « (#N) » du titre → « #N » ; le titre rendu n'a plus cette marque (le ticket va à part).
export function ticket(titre: string | null | undefined): { ticket?: string; titre: string } {
  const t = titre ?? '';
  const tous = [...t.matchAll(/\(#(\d+)\)/g)];
  const dernier = tous.at(-1);
  if (!dernier) return { titre: t.trim() };
  const i = dernier.index;
  return { ticket: `#${dernier[1]}`, titre: `${t.slice(0, i)}${t.slice(i + dernier[0].length)}`.replace(/\s+/g, ' ').trim() };
}

const designe = (s: SessionVue, v: unknown) => typeof v === 'string' && (v === s.id || v === s.alias || v === s.session_name);
const estMaire = (s: SessionVue) => s.rig === null && (s.template === 'mayor' || s.alias === 'mayor');

// Table d'état (OQ-003) : en tour = travaille ; hors tour avec un bead = attend ; sinon inactif.
// Gas City n'expose ni « attend une permission » ni l'outil en cours : rien n'en est inventé.
function etatDe(s: SessionVue, aBead: boolean): EtatAgent {
  if (s.activity === 'in-turn') return 'travaille';
  return aBead ? 'attend' : 'inactif';
}

const avecEtat = (e: EtatNoeud) => ({ etat: e, libelleEtat: LIBELLE_ETAT[e], forme: FORME_ETAT[e] });

export function construire(vue: VueGraphe, contributions: GrapheAgrege | null | undefined, opt: Options = {}): Graphe {
  const sessions = [...vue.sessions].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const etapes = vue.etapes ?? [];
  const noeuds: Noeud[] = [];
  const cache = new Set<string>(); // ids masqués par le filtre
  const liens: Lien[] = [];

  const maire = sessions.find(estMaire);
  noeuds.push({ id: 'centre', genre: 'centre', libelle: maire ? (maire.title ?? 'maire') : (vue.city ?? 'city'), survol: {}, panneau: {} });

  // rigs : ceux de la city et ceux vus dans les sessions
  const suspendus = new Map((vue.rigs ?? []).map((r) => [r.name, r.suspended]));
  const nomsRigs = [...new Set([...suspendus.keys(), ...sessions.flatMap((s) => (s.rig ? [s.rig] : []))])].sort();
  if (sessions.some((s) => s.rig === null && s !== maire)) noeuds.push({ id: 'secteur-city', genre: 'secteur', libelle: 'city', survol: {}, panneau: {} });
  for (const nom of nomsRigs) {
    const endormi = suspendus.get(nom) === true;
    noeuds.push({ id: `rig:${nom}`, genre: 'rig', libelle: nom, ...(endormi ? avecEtat('endormi') : {}), survol: {}, panneau: {} });
    if (endormi && opt.actifsSeulement) cache.add(`rig:${nom}`);
  }

  const idAgent = new Map<string, string>(); // session → id de nœud (parent des contributions)
  for (const s of sessions) {
    const parentAgent = s === maire ? undefined : s.rig ? `rig:${s.rig}` : 'secteur-city';
    const id = s === maire ? 'centre' : `agent:${s.id}`;
    idAgent.set(s.id, id);

    // bead de travail : celui qui est assigné à la session, sinon son bead actif (souvent une étape)
    const assigne = vue.beads.find((b) => designe(s, b.assignee));
    const idBead = assigne?.id ?? s.active_bead ?? undefined;
    const etape = etapes.find((e) => e.id === s.active_bead) ?? etapes.find((e) => e.id === (idBead ?? ''));
    const titreBrut = assigne?.title ?? vue.beads.find((b) => b.id === idBead)?.title ?? etape?.title ?? null;
    const { ticket: tk, titre } = ticket(titreBrut);
    const tkRacine = tk ?? ticket(etape?.titre_racine).ticket;
    const bead = idBead ? { id: idBead, titre: titre || idBead } : undefined;
    const workflow = etape?.step ? { etape: etape.step, ...(etape.formula ? { formule: etape.formula } : {}), ...(etape.root ? { racine: etape.titre_racine ?? etape.root } : {}) } : undefined;

    const survol: Record<string, string> = {};
    if (s.model) survol.modele = s.model;
    if (workflow) survol.etape = workflow.formule ? `${workflow.formule} › ${workflow.etape}` : workflow.etape;
    if (s.last_active) survol.derniere_activite = s.last_active;

    const mails = (vue.mail ?? [])
      .filter((m) => designe(s, m.from) || designe(s, m.to))
      .slice(0, MAX_MAILS)
      .map((m) => ({ sujet: m.subject, de: String(m.from ?? ''), a: String(m.to ?? ''), ...(typeof m.last === 'string' ? { dernier: m.last } : {}), n: m.n }));

    const etat = etatDe(s, !!idBead);
    const masque = (opt.actifsSeulement && etat === 'inactif') || (parentAgent !== undefined && cache.has(parentAgent));
    const panneau: Panneau = { ...(bead ? { bead } : {}), ...(tkRacine ? { ticket: tkRacine } : {}), ...(workflow ? { workflow } : {}), mails };

    if (s !== maire) {
      noeuds.push({ id, genre: 'agent', libelle: s.title ?? s.alias ?? s.id, parent: parentAgent, ...avecEtat(etat), survol, panneau });
      if (masque) cache.add(id);
    } else {
      // le maire reste au centre quel que soit le filtre ; il porte son état
      Object.assign(noeuds[0], avecEtat(etat), { survol, panneau });
    }
    if (bead) {
      const nb = `bead:${s.id}`;
      noeuds.push({
        id: nb,
        genre: 'bead',
        libelle: bead.titre,
        parent: id === 'centre' ? undefined : id,
        ...(tkRacine ? { ticket: tkRacine } : {}),
        survol: workflow ? { etape: survol.etape } : {},
        panneau: { bead, ...(tkRacine ? { ticket: tkRacine } : {}), ...(workflow ? { workflow } : {}) },
      });
      liens.push({ de: id, vers: nb, style: 'trait' });
      if (cache.has(id)) cache.add(nb);
    }
  }

  // contributions d'autres modules : rattachées à un rig ou à un agent connu, sinon ignorées
  const vus = new Set(noeuds.map((n) => n.id));
  for (const { module, noeuds: liste } of contributions ?? []) {
    for (const c of liste) {
      const id = `${module}:${c.id}`;
      const cible = c.rig !== undefined ? (nomsRigs.includes(c.rig) ? `rig:${c.rig}` : undefined) : idAgent.get(sessions.find((s) => designe(s, c.agent))?.id ?? '');
      if (!cible || vus.has(id)) continue;
      vus.add(id);
      noeuds.push({
        id,
        genre: 'contribue',
        libelle: c.libelle,
        parent: cible === 'centre' ? undefined : cible,
        ...(c.etat ? avecEtat(c.etat) : {}),
        survol: c.detail ? { detail: c.detail } : {},
        panneau: {},
      });
      liens.push({ de: cible, vers: id, style: c.lien ?? 'pointille' });
      if (cache.has(cible)) cache.add(id);
    }
  }

  return {
    noeuds: noeuds.filter((n) => !cache.has(n.id)),
    liens: liens.filter((l) => !cache.has(l.de) && !cache.has(l.vers)),
    structure: noeuds.map((n) => ({ id: n.id, ...(n.parent ? { parent: n.parent } : {}) })),
  };
}
