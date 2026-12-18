// Lecture pure des chaînes de Gas City : phases, étapes, lots, tours, publication, heures, file d'attente et
// questions qui peuvent arrêter une chaîne. Aucune E/S : beads, graphes, événements, mails et textes arrivent en
// arguments (le serveur du module les lit). Formes relevées sur Gas City 1.5.0 ; toute forme inconnue est ignorée
// sans exception. N'importe du reste du module que des types (suivi.ts).
import type { Avancement, VueJournal } from './suivi.ts';

type Json = Record<string, unknown>;

// ---------------------------------------------------------------------------------------------- formes d'entrée

export interface Dependance {
  issue_id?: string;
  depends_on_id?: string;
  type?: string;
}
export interface Bead {
  id: string;
  title?: string;
  status?: string;
  assignee?: string;
  created_at?: string;
  metadata?: Json;
  dependencies?: Dependance[]; // beads ouverts de la liste (/beads?status=open)
}
// Graphe d'une racine (/beads/graph/<racine>) : `from` bloque `to` (genre `blocks`), `tracks` ne bloque pas.
export interface Graphe {
  beads: Bead[];
  deps: { from: string; to: string; kind: string }[];
}
// Heures lues dans les événements d'étape : par bead (début, fin) et par run (dernier événement).
export interface Temps {
  bead: Map<string, { debut: number | null; fin: number | null }>;
  run: Map<string, number>;
}

// ---------------------------------------------------------------------------------------------- constantes

export const PHASES = ['Exigences', 'Plan', 'Découpage', 'Implémentation', 'Revue', 'Finalisation', 'Publication', 'Installation'] as const;
export type Phase = (typeof PHASES)[number];

// Premier segment de l'étape (préfixe de formule retiré) → phase. Seul endroit où des noms de formule et d'étape sont
// écrits ; la config de l'instance le complète formule par formule.
const BUILD: Record<string, Phase> = {
  'prepare-requirements': 'Exigences',
  requirements: 'Exigences',
  'prepare-plan': 'Plan',
  plan: 'Plan',
  'plan-review': 'Plan',
  'prepare-decompose': 'Découpage',
  decompose: 'Découpage',
  'prepare-convoy': 'Découpage',
  implement: 'Implémentation',
  'prepare-review': 'Revue',
  review: 'Revue',
  'repair-review': 'Revue',
  finalize: 'Finalisation',
  publish: 'Publication',
  'workflow-finalize': 'Publication',
};
// Les tâches du module (`taches/formulas`, gc-cockpit#39) : une, trois ou cinq étapes tirées de la même liste.
const TACHE: Record<string, Phase> = { planifier: 'Plan', 'relire-plan': 'Plan', faire: 'Implémentation', relire: 'Revue', corriger: 'Revue' };
export const TABLE_PHASES: Record<string, Record<string, Phase>> = {
  'build-from-requirements': BUILD,
  'build-from-review': BUILD,
  tache: TACHE,
  'tache-relue': TACHE,
  'tache-planifiee': TACHE,
};
export const ENVELOPPES = ['scope', 'scope-check', 'spec']; // `gc.kind` jamais affichés
const MAX_TEXTE = 1200;
export const SEUIL_MS = 20 * 60_000;
const MAX_QUESTIONS = 30; // questions du bloc ; les questions passées ont leur propre plafond

// ---------------------------------------------------------------------------------------------- petits outils

const meta = (b: Bead): Json => (b && typeof b.metadata === 'object' && b.metadata ? b.metadata : {});
const str = (v: unknown): string => (typeof v === 'string' ? v : '');
const tab = <T>(v: unknown): T[] => (Array.isArray(v) ? (v as T[]) : []);
const ms = (v: unknown): number | null => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isNaN(t) ? null : t;
};
const couper = (s: string, n: number) => [...s].slice(0, n).join('');
const maxi = (xs: (number | null | undefined)[]): number | null => xs.reduce<number | null>((m, x) => (x == null ? m : m == null || x > m ? x : m), null);
const mini = (xs: (number | null | undefined)[]): number | null => xs.reduce<number | null>((m, x) => (x == null ? m : m == null || x < m ? x : m), null);
const echapper = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const dernierSegment = (s: string) => s.slice(s.lastIndexOf('/') + 1);

// « 25 min », « 1 h 42 » : durée lisible.
export function duree(msDuree: number): string {
  const min = Math.max(0, Math.round(msDuree / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}

// Étape d'une formule : `<formule>.` retiré s'il est en tête (`gc.step_id` est tantôt complet, tantôt court).
export const etapeCourte = (stepId: string, formule: string) => (stepId.startsWith(`${formule}.`) ? stepId.slice(formule.length + 1) : stepId);
export const segment = (stepId: string, formule: string) => etapeCourte(stepId, formule).split('.')[0];

// ---------------------------------------------------------------------------------------------- ticket

// GitLab à plusieurs niveaux (`groupe/sous/projet#12`), GitHub (`owner/repo#12`), nom court (`depot#7`).
export const RE_REF = /^([A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*)#(\d+)$/;
const RE_PREFIXE = /^([A-Za-z0-9_./-]+#\d+)\s*:/;

export function refTicket(racine: Bead): string | null {
  const t = str(meta(racine)['gc.var.ticket']);
  if (RE_REF.test(t)) return t;
  return RE_PREFIXE.exec(str(racine.title))?.[1] ?? null;
}
// #94 : le maire qui a lancé la chaîne = `gc.var.maire` de la racine (passé par le lanceur) : une chaîne de 1 à 128 caractères
// sans caractère de contrôle, sinon `null`. `created_by` n'est jamais lu (BR-24) : ce n'est pas un maire.
export function lanceurDe(racine: Bead): string | null {
  const v = meta(racine)['gc.var.maire'];
  return typeof v === 'string' && v.length >= 1 && v.length <= 128 && !/[\x00-\x1f\x7f]/.test(v) ? v : null;
}
const depot = (ref: string) => ref.slice(0, ref.lastIndexOf('#'));
// Même dépôt : même chemin, ou même dernier segment quand l'un des deux est un nom court.
const memeDepot = (a: string, b: string) => depot(a) === depot(b) || ((!depot(a).includes('/') || !depot(b).includes('/')) && dernierSegment(depot(a)) === dernierSegment(depot(b)));

// ---------------------------------------------------------------------------------------------- temps

export const nouveauTemps = (): Temps => ({ bead: new Map(), run: new Map() });

// Nourrit `temps` avec les événements `execution.step_started|step_completed` ; rend le plus grand `seq` vu (lecture
// incrémentale : le serveur redemande depuis ce `seq`).
export function indexerEvenements(evs: Json[], temps: Temps): number {
  let seq = 0;
  for (const e of tab<Json>(evs)) {
    if (!e || typeof e !== 'object') continue;
    const type = str(e.type);
    const ts = ms(e.ts);
    const n = typeof e.seq === 'number' ? e.seq : 0;
    if (n > seq) seq = n;
    if (ts == null || (type !== 'execution.step_started' && type !== 'execution.step_completed')) continue;
    const run = str(e.run_id);
    if (run) temps.run.set(run, Math.max(temps.run.get(run) ?? 0, ts));
    const bead = str(e.subject);
    if (!bead) continue;
    const t = temps.bead.get(bead) ?? { debut: null, fin: null };
    if (type === 'execution.step_started') t.debut = mini([t.debut, ts]);
    else t.fin = maxi([t.fin, ts]);
    temps.bead.set(bead, t);
  }
  return seq;
}

// ---------------------------------------------------------------------------------------------- chaîne

export interface Etape {
  id: string;
  step: string; // `gc.step_id` sans le préfixe de formule
  titre: string;
  etat: 'faite' | 'en_cours' | 'prete' | 'a_venir' | 'bloquee' | 'echec';
  agent: string | null; // le preneur, sinon la cible de routage
  assigne: boolean; // un preneur a pris l'étape
  debut: number | null;
  fin: number | null;
  pret: number | null; // état `prete` : heure à laquelle la dernière étape qui la bloquait s'est terminée
}
export interface Lot {
  id: string; // racine du lot
  membre: string;
  titre: string; // titre de la racine do-work, ou celui de l'ancre quand il porte le `WI-n` que la racine n'a pas
  etat: 'faite' | 'en_cours' | 'a_venir' | 'echec';
  agent: string | null;
  debut: number | null;
  fin: number | null;
}
export interface VuePhase {
  nom: string;
  etat: 'faite' | 'en_cours' | 'a_venir' | 'echec' | 'attente' | 'absente';
  debut: number | null;
  fin: number | null;
  note: string | null;
  etapes: Etape[];
  lots?: Lot[];
  total?: number; // lots du drain (phase Implémentation)
  tours?: number;
}
export interface Publication {
  statut: string;
  action: string;
  raison: string;
  extras: { cle: string; valeur: string }[];
}
// Ce que le serveur tire du travail en cours d'une chaîne ouverte (#40) : sa liste de points (avancement.md d'une
// tâche, lots d'un pack), et le journal des sessions qui la tiennent. Ajouté après le calcul pur, jamais par `chaine()`.
export interface SuiviChaine {
  avancement: Avancement | null;
  maj: number | null; // heure d'écriture d'avancement.md (null pour des lots)
  sessions: { id: string; journal: VueJournal | null }[];
}
// Un livrable ouvrable : son nom d'affichage et l'ancre `#documents/…` que le serveur du lecteur a retenue (jamais un chemin brut).
export interface Livrable {
  nom: string;
  lien: string;
}
export interface Chaine {
  id: string;
  titre: string;
  ticket: string | null;
  objet?: string | null; // ce que fait la chaîne, en une phrase : le résumé des exigences de la racine (formules de build)
  rig: string | null;
  lanceur?: string | null; // #94 : `gc.var.maire` de la racine (valeur brute, rapprochée d'un maire par le serveur) ; jamais publié tel quel
  projet?: string | null; // #95 : le projet du rig (posé par la lecture du module) ; null : sans rig ou rig sans projet
  formule: string;
  ouverte: boolean;
  issue: 'pass' | 'fail' | null;
  debut: number | null;
  fin: number | null;
  mouvement: number | null; // dernier événement connu d'un bead de la chaîne ou d'un lot ; le serveur y ajoute journal, commit et fichiers écrits (#40)
  actif?: boolean; // une session de la chaîne a une commande qui tourne, au premier ou à l'arrière-plan (#40) : pas d'alerte « sans mouvement »
  suivi?: SuiviChaine;
  livrables?: Livrable[]; // documents de la chaîne que le lecteur de documents peut ouvrir (gc-cockpit#65) ; absent sans lecteur
  phases: VuePhase[] | null; // null : formule hors table (BR-010)
  etapes: Etape[]; // à plat, dans l'ordre des dépendances
  enCours: { phase: string | null; etape: string; agent: string | null; depuis: number | null } | null;
  publication: Publication | null;
  attentes: string[];
  ids: string[]; // racine, étapes et lots : sert à reconnaître une chaîne citée dans un mail
}
// Ce que la phase Installation lit : les beads d'attente (lus par id) et les beads ouverts de la city ; ce que les
// lots lisent : leurs racines do-work et leurs ancres (lues par id, ou prises dans les ouverts).
export interface Suite {
  attentes: Bead[];
  ouverts: Bead[];
  lots?: Bead[];
}

const agentDe = (b: Bead): string | null => {
  const r = str(meta(b)['gc.routed_to']);
  return (r && dernierSegment(r)) || str(b.assignee) || null;
};

function etat(b: Bead, preds: Bead[]): Etape['etat'] {
  const s = str(b.status);
  if (s === 'closed') return str(meta(b)['gc.outcome']) === 'fail' ? 'echec' : 'faite';
  if (s === 'in_progress') return 'en_cours';
  if (s === 'blocked') return 'bloquee';
  return s === 'open' && preds.every((p) => str(p.status) === 'closed') ? 'prete' : 'a_venir';
}

// Lot d'implémentation : lignes du `gc.drain_manifest.v1` du bead `drain` (forme inconnue → aucun lot), pour l'ordre
// et le total seulement. L'état d'une ligne reste celui du câblage (`wired`) pendant tout le drain : celui du lot vient
// de sa racine do-work (statut, `gc.outcome`), à défaut de son ancre, à défaut du manifeste.
const ETAT_MANIFESTE: Record<string, Lot['etat']> = { succeeded: 'faite', failed: 'echec', running: 'en_cours' };
const lotFerme = (l: Lot) => l.etat === 'faite' || l.etat === 'echec';
const RE_WI = /^WI-(\d+)\b/;
function lotsDe(drain: Bead | undefined, temps: Temps, parId: Map<string, Bead>): { lots: Lot[]; total: number } | null {
  if (!drain) return null;
  let rows: Json[] = [];
  try {
    const m = JSON.parse(str(meta(drain)['gc.drain_manifest.v1'])) as Json;
    rows = tab<Json>(m.rows).filter((r) => r && typeof r === 'object');
  } catch {
    return null;
  }
  if (!rows.length) return null;
  const lots = rows.map((r): Lot => {
    const id = str(r.item_root_id);
    const membre = str(r.member_id);
    const b = parId.get(id) ?? parId.get(membre);
    const titres = [parId.get(id), parId.get(membre)].map((x) => (x ? str(x.title) : '')).filter(Boolean);
    const titre = titres.find((t) => RE_WI.test(t)) ?? titres[0] ?? '';
    const s = b ? str(b.status) : '';
    const etat = s === 'closed' ? (str(meta(b!)['gc.outcome']) === 'fail' ? 'echec' : 'faite') : s === 'in_progress' ? 'en_cours' : s ? 'a_venir' : (ETAT_MANIFESTE[str(r.status)] ?? 'a_venir');
    const l: Lot = { id, membre, titre, etat, agent: b ? agentDe(b) : null, debut: b ? ms(meta(b)['gc.claimed_at']) : null, fin: null };
    if (lotFerme(l)) l.fin = temps.run.get(id) ?? null;
    return l;
  });
  const total = Number(meta(drain)['gc.drain_count']);
  return { lots, total: Number.isFinite(total) && total > 0 ? total : lots.length };
}

// Tours de la boucle de revue : le plus grand `gc.iteration` des beads de la phase (à défaut `gc.attempt`).
const tours = (bs: Bead[]): number | null => {
  const max = (cle: string) => maxi(bs.map((b) => Number(meta(b)[cle])).filter(Number.isFinite));
  return max('gc.iteration') ?? max('gc.attempt');
};

function publicationDe(racine: Bead): Publication | null {
  const m = meta(racine);
  const statut = str(m['gc.build.publish_status']);
  if (!statut) return null;
  const extras = Object.keys(m)
    .filter((k) => k.startsWith('gc.build.publish_') && !['status', 'action', 'reason'].includes(k.slice(17)) && !/_(path|recorded_at)$/.test(k))
    .sort()
    .map((k) => ({ cle: k.slice('gc.build.publish_'.length), valeur: couper(String(m[k] ?? ''), 300) }));
  return { statut, action: str(m['gc.build.publish_action']), raison: str(m['gc.build.publish_reason']), extras };
}

// Installation (« Suite ») : l'attente ouverte vaut ⏸ ; fermée, ses dépendants ouverts la tiennent en cours ; sans
// dépendant ouvert, elle est faite. Une attente non lue vaut ouverte.
function installation(attentes: string[], suite: Suite | undefined): VuePhase {
  const vide = { nom: 'Installation', debut: null, fin: null, note: null, etapes: [] };
  if (!attentes.length) return { ...vide, etat: 'absente' };
  const lues = new Map((suite?.attentes ?? []).map((b) => [b.id, b]));
  const ouverte = attentes.some((id) => !lues.has(id) || str(lues.get(id)!.status) !== 'closed');
  if (ouverte) return { ...vide, etat: 'attente' };
  const dependants = (suite?.ouverts ?? []).some((b) => tab<Dependance>(b.dependencies).some((d) => attentes.includes(str(d.depends_on_id)) && str(d.type) === 'blocks'));
  return { ...vide, etat: dependants ? 'en_cours' : 'faite' };
}

export function chaine(racine: Bead, graphe: Graphe, temps: Temps, maintenant: number, table: Record<string, Record<string, Phase>> = TABLE_PHASES, suite?: Suite): Chaine {
  const rm = meta(racine);
  const formule = str(rm['gc.formula_name']);
  const beads = tab<Bead>(graphe.beads).filter((b) => b && typeof b.id === 'string');
  const parId = new Map(beads.map((b) => [b.id, b]));
  const deps = tab<{ from: string; to: string; kind: string }>(graphe.deps).filter((d) => d && d.kind === 'blocks' && parId.has(d.from) && parId.has(d.to));
  // Boucle d'un bead de tour : `gc.logical_bead_id`, à défaut la boucle (`ralph`) dont le `gc.step_id` vaut son `gc.ralph_step_id`.
  const boucles = new Map(beads.filter((b) => str(meta(b)['gc.kind']) === 'ralph' && str(meta(b)['gc.step_id'])).map((b) => [str(meta(b)['gc.step_id']), b.id]));
  const boucleDe = (b: Bead): string | undefined => {
    const l = str(meta(b)['gc.logical_bead_id']);
    return l && parId.has(l) ? l : boucles.get(str(meta(b)['gc.ralph_step_id']));
  };
  // Un bead de tour bloque comme la racine de sa boucle, sauf un bead de la même boucle (#37) : un tour fermé ne libère
  // pas l'étape qui suit la boucle tant que la racine est ouverte.
  const bloquants = (id: string) => {
    const propre = boucleDe(parId.get(id)!);
    return [...new Set(deps.filter((d) => d.to === id).map((d) => {
      const r = boucleDe(parId.get(d.from)!);
      return r && r !== id && r !== propre ? r : d.from;
    }))];
  };

  const estEtape = (b: Bead) => b.id !== racine.id && !ENVELOPPES.includes(str(meta(b)['gc.kind'])) && str(meta(b)['gc.kind']) !== 'ralph' && !!str(meta(b)['gc.step_id']);
  const steps = beads.filter(estEtape);
  const ids = new Set(steps.map((b) => b.id));

  // Étapes qui précèdent directement une étape, en traversant les beads masqués (enveloppes, boucles) qui les relient.
  const precedentes = (id: string): string[] => {
    const vus = new Set<string>();
    const out = new Set<string>();
    const pile = bloquants(id);
    while (pile.length) {
      const p = pile.pop()!;
      if (vus.has(p) || p === id) continue;
      vus.add(p);
      if (ids.has(p)) out.add(p);
      else pile.push(...bloquants(p));
    }
    return [...out];
  };

  const etapes = new Map<string, Etape>();
  for (const b of steps) {
    const t = temps.bead.get(b.id);
    const preds = precedentes(b.id);
    const e = etat(b, bloquants(b.id).map((p) => parId.get(p)!));
    etapes.set(b.id, {
      id: b.id,
      step: etapeCourte(str(meta(b)['gc.step_id']), formule),
      titre: str(b.title),
      etat: e,
      agent: agentDe(b),
      assigne: !!str(b.assignee),
      debut: t?.debut ?? ms(meta(b)['gc.claimed_at']),
      fin: t?.fin ?? null,
      // une boucle (masquée) compte par sa fin si elle est connue, sinon par la fin de son dernier tour
      pret: e === 'prete' ? maxi([...preds, ...bloquants(b.id)].map((p) => temps.bead.get(p)?.fin)) : null,
    });
  }

  // Ordre à plat : tri topologique (Kahn), égalités par id ; un cycle est rompu par l'ordre des ids.
  const ordre: Etape[] = [];
  const reste = new Map(steps.map((b) => [b.id, new Set(precedentes(b.id))]));
  while (reste.size) {
    const pretes = [...reste].filter(([, p]) => [...p].every((x) => !reste.has(x))).map(([id]) => id).sort();
    const prochain = pretes[0] ?? [...reste.keys()].sort()[0];
    ordre.push(etapes.get(prochain)!);
    reste.delete(prochain);
  }

  const drain = beads.find((b) => str(meta(b)['gc.kind']) === 'drain');
  const lots = lotsDe(drain, temps, new Map((suite?.lots ?? []).map((b) => [b.id, b])));
  const issue = str(rm['gc.outcome']) === 'pass' ? 'pass' : str(rm['gc.outcome']) === 'fail' ? 'fail' : null;
  const attentes = str(rm['gc.var.apres_fusion']).split(/[,\s]+/).filter(Boolean);
  const phaseDe = (e: Etape) => table[formule]?.[segment(e.step, formule)];

  let phases: VuePhase[] | null = null;
  if (table[formule]) {
    let echecPose = false;
    phases = PHASES.map((nom): VuePhase => {
      if (nom === 'Installation') return installation(attentes, suite);
      const es = ordre.filter((e) => phaseDe(e) === nom);
      if (!es.length) return { nom, etat: 'absente', debut: null, fin: null, note: null, etapes: [] };
      const faites = es.filter((e) => e.etat === 'faite').length;
      let etat: VuePhase['etat'] = faites === es.length ? 'faite' : es.some((e) => e.etat === 'en_cours') || faites ? 'en_cours' : 'a_venir';
      const lotsPhase = nom === 'Implémentation' && lots ? lots.lots : [];
      // Le bead `drain` reste ouvert sans preneur pendant tout le drain : ses lots font la phase.
      const fermes = lotsPhase.filter(lotFerme).length;
      if (lots && lotsPhase.length && etat !== 'faite') etat = fermes === lots.total ? 'faite' : fermes || lotsPhase.some((l) => l.etat === 'en_cours') ? 'en_cours' : etat;
      if (es.some((e) => e.etat === 'echec') || (issue === 'fail' && !echecPose && etat !== 'faite')) {
        etat = 'echec';
        echecPose = true;
      }
      const v: VuePhase = { nom, etat, debut: mini([...es.map((e) => e.debut), ...lotsPhase.map((l) => l.debut)]), fin: etat === 'faite' ? maxi([...es.map((e) => e.fin), ...lotsPhase.map((l) => l.fin)]) : null, note: null, etapes: es };
      if (lots && lotsPhase.length) {
        v.lots = lotsPhase;
        v.total = lots.total;
        v.note = fermes === lots.total ? `${lots.total} lot${lots.total > 1 ? 's' : ''}` : `lots ${fermes}/${lots.total}`;
      }
      if (nom === 'Revue') {
        const n = tours(beads.filter((b) => b.id !== racine.id && table[formule][segment(str(meta(b)['gc.step_id']), formule)] === 'Revue'));
        if (n) {
          v.tours = n;
          v.note = `${n} tour${n > 1 ? 's' : ''}`;
        }
      }
      return v;
    });
  }

  const cours = ordre.find((e) => e.etat === 'en_cours');
  // Pendant le drain (un lot pris, un autre pas fermé), la chaîne est au lot en cours, sinon au prochain.
  const ls = lots?.lots ?? [];
  const eDrain = drain ? etapes.get(drain.id) : undefined;
  const lot = !cours && ls.some((l) => l.etat !== 'a_venir') ? (ls.find((l) => l.etat === 'en_cours') ?? ls.find((l) => l.etat === 'a_venir')) : undefined;
  const ouverte = str(racine.status) !== 'closed';
  const debut = mini(ordre.map((e) => e.debut)) ?? ms(racine.created_at);
  const lotsRuns = ls.flatMap((l) => [temps.run.get(l.id), l.debut]);
  const mouvement = maxi([temps.run.get(racine.id), ...lotsRuns, ...ordre.map((e) => e.debut), ...ordre.map((e) => e.fin)]);
  return {
    id: racine.id,
    titre: str(racine.title),
    ticket: refTicket(racine),
    objet: couper(str(rm['gc.build.requirements_summary']) || str(rm['gc.build.design_summary']), 300) || null,
    rig: str(rm['gc.root_store_ref']).replace(/^rig:/, '') || null,
    lanceur: lanceurDe(racine),
    formule,
    ouverte,
    issue,
    debut,
    fin: ouverte ? null : maxi([temps.run.get(racine.id), ...ordre.map((e) => e.fin)]),
    mouvement,
    phases,
    etapes: ordre,
    enCours: cours
      ? { phase: phaseDe(cours) ?? null, etape: cours.step, agent: cours.agent, depuis: cours.debut }
      : lot
        ? { phase: (eDrain && phaseDe(eDrain)) ?? null, etape: eDrain?.step ?? '', agent: lot.agent, depuis: lot.debut }
        : null,
    publication: publicationDe(racine),
    attentes,
    ids: [racine.id, ...ordre.map((e) => e.id), ...ls.flatMap((l) => [l.id, l.membre])].filter(Boolean),
  };
}

// ---------------------------------------------------------------------------------------------- file d'attente

export interface NoeudFile {
  id: string;
  sorte: 'chaine' | 'file';
  libelle: string;
}
export interface LienFile {
  de: string;
  vers: string;
  etat: 'attente' | 'levee';
  motif: 'fusion' | 'meme-depot' | 'fin';
}

const libelle = (b: Bead) => RE_PREFIXE.exec(str(b.title))?.[1] ?? couper(str(b.title) || b.id, 60);
const bloqueurs = (b: Bead) => tab<Dependance>(b.dependencies).filter((d) => d && str(d.type) === 'blocks').map((d) => str(d.depends_on_id));
const SAUTS = 3;

// Ce que les chaînes débloquent : les beads ouverts qu'un bead d'attente d'une chaîne (ou un autre bead de la file, à
// 3 sauts au plus) bloque. `ouverts` = beads ouverts de la city, `attentes` = beads d'attente lus par id. Un bloqueur
// absent des ouverts est fermé (les dépendances fermées restent listées) : il n'est pas un nœud.
export function file(chaines: Chaine[], ouverts: Bead[], attentes: Bead[]): { noeuds: NoeudFile[]; liens: LienFile[] } {
  const lues = new Map(attentes.map((b) => [b.id, b]));
  const deChaine = new Map<string, Chaine>(); // bead d'attente → chaîne
  for (const c of chaines) for (const a of c.attentes) if (!deChaine.has(a)) deChaine.set(a, c);
  const racines = new Set(chaines.map((c) => c.id));
  const candidats = ouverts.filter((b) => !racines.has(b.id));
  const parId = new Map(candidats.map((b) => [b.id, b]));

  const noeuds = new Set<string>();
  let front = new Set(deChaine.keys());
  for (let saut = 0; saut < SAUTS; saut++) {
    const suivant = new Set<string>();
    for (const b of candidats) if (!noeuds.has(b.id) && bloqueurs(b).some((d) => front.has(d))) suivant.add(b.id);
    suivant.forEach((id) => noeuds.add(id));
    front = suivant;
  }

  const liens: LienFile[] = [];
  const cles = new Set<string>();
  const ajouter = (l: LienFile) => {
    const k = `${l.de}>${l.vers}`;
    if (cles.has(k)) return;
    cles.add(k);
    liens.push(l);
  };
  for (const id of [...noeuds]) {
    const q = parId.get(id)!;
    const ref = RE_PREFIXE.exec(str(q.title))?.[1];
    for (const d of bloqueurs(q)) {
      const c = deChaine.get(d);
      if (c) {
        const attente = chaines.filter((x) => x.attentes.includes(d));
        const ouverte = !lues.has(d) || str(lues.get(d)!.status) !== 'closed';
        ajouter({ de: attente[0].id, vers: id, etat: ouverte ? 'attente' : 'levee', motif: c.ticket && ref && memeDepot(c.ticket, ref) ? 'meme-depot' : 'fusion' });
      } else if (parId.has(d)) {
        noeuds.add(d); // bloqueur ouvert hors de portée : un nœud de plus, sans suite
        ajouter({ de: d, vers: id, etat: 'attente', motif: 'fin' });
      }
    }
  }
  return {
    noeuds: [
      ...chaines.map((c): NoeudFile => ({ id: c.id, sorte: 'chaine', libelle: c.ticket ?? couper(c.titre, 60) })),
      ...[...noeuds].map((id): NoeudFile => ({ id, sorte: 'file', libelle: libelle(parId.get(id)!) })),
    ],
    liens,
  };
}

// ---------------------------------------------------------------------------------------------- textes sources

export interface Entree {
  id: string;
  titre: string;
  texte: string;
  corps: string; // le texte de la puce après le titre en gras, espaces repliés
  defaut: string | null;
  sansReponse: string | null;
}

// Lignes de la section dont le titre suit `re`, jusqu'au titre suivant de même niveau ou plus haut.
function section(texte: string, re: RegExp): string[] {
  const lignes = texte.split(/\r?\n/);
  const i = lignes.findIndex((l) => re.test(l));
  if (i < 0) return [];
  const niveau = /^#+/.exec(lignes[i])![0].length;
  const out: string[] = [];
  for (const l of lignes.slice(i + 1)) {
    const h = /^(#+)\s/.exec(l);
    if (h && h[1].length <= niveau) break;
    out.push(l);
  }
  return out;
}

// Puces `- **<ID>…**` d'une section : titre en gras, corps jusqu'à la puce suivante (ou au titre suivant).
function entrees(lignes: string[], re: RegExp): Entree[] {
  const out: { id: string; titre: string; lignes: string[]; reste: string }[] = [];
  let cur: (typeof out)[number] | null = null;
  for (const l of lignes) {
    const m = re.exec(l);
    if (m) out.push((cur = { id: m[1], titre: m[2].replace(/\.$/, ''), lignes: [l], reste: l.slice(m[0].length) }));
    else if (/^#+\s/.test(l) || /^- /.test(l)) cur = null;
    else if (cur) cur.lignes.push(l);
  }
  return out.map((e) => {
    const texte = couper(e.lignes.join('\n').trim(), MAX_TEXTE);
    const plat = texte.replace(/\s+/g, ' ');
    const corps = [e.reste, ...e.lignes.slice(1)].join(' ').replace(/\s+/g, ' ').trim();
    return { id: e.id, titre: e.titre, texte, corps, defaut: /Défaut retenu.*?\.(?=\s|$)/.exec(plat)?.[0] ?? null, sansReponse: /(?:^|\s)(Si [^.]*\.)/.exec(plat)?.[1] ?? null };
  });
}

// Section `## Open Questions` des exigences : une entrée par `- **OQ-… — titre.**`.
export const entreesOuvertes = (texte: string): Entree[] => entrees(section(texte, /^##\s+Open Questions/), /^- \*\*(OQ-\d+)\s*(?:—\s*)?(.*?)\*\*/);

const questionsRestantes = (plan: string) => section(plan, /^##\s+Questions restantes/);

// Hypothèses `- **H-n — …**` du plan que la section « Questions restantes » donne à confirmer ou à vérifier.
export function hypotheses(textePlan: string): Entree[] {
  const citees = new Set(questionsRestantes(textePlan).filter((l) => /confirmer|vérifier/i.test(l)).flatMap((l) => l.match(/\bH-\d+\b/g) ?? []));
  return entrees(section(textePlan, /^#{2,3}\s+Hypothèses/), /^- \*\*(H-\d+)\s*(?:—\s*)?(.*?)\*\*/).filter((e) => citees.has(e.id));
}

// La réponse par défaut d'une entrée : la première phrase après « Défaut retenu : » ou « Défaut : », point final retiré.
export function reponseDefaut(corps: string): string | null {
  const m = /Défaut(?: retenu)?\s*:\s*(.+)/.exec(corps);
  if (!m) return null;
  const phrase = /^.*?(?:\.(?=\s|$)|$)/.exec(m[1])![0].replace(/\.$/, '').trim();
  return phrase || null;
}

// Avant quel lot répondre : le premier `WI-n` de la ligne qui cite l'entrée dans « Questions restantes ».
const echeanceWI = (id: string, plan: string | null): string | null => {
  const ligne = (plan ? questionsRestantes(plan) : []).find((l) => new RegExp(`(?<![\\w-])${echapper(id)}(?![\\w-])`).test(l));
  return (ligne && /\bWI-\d+\b/.exec(ligne)?.[0]) || null;
};
const echeance = (id: string, plan: string | null): string => {
  const wi = echeanceWI(id, plan);
  return wi ? `avant ${wi}` : "avant l'implémentation";
};

// Le lot que vise un `WI-n` : celui dont le titre commence par ce `WI-n`, à défaut celui de ce rang dans le manifeste.
export function rangDe(lots: Lot[], wi: string): { lot: Lot; rang: number } | null {
  const n = Number(/^WI-(\d+)$/.exec(wi)?.[1]);
  const i = lots.findIndex((l) => RE_WI.exec(l.titre)?.[1] === String(n));
  const j = i >= 0 ? i : n >= 1 && n <= lots.length ? n - 1 : -1;
  return j >= 0 ? { lot: lots[j], rang: j + 1 } : null;
}

// ---------------------------------------------------------------------------------------------- questions

export interface Question {
  cle: string;
  sorte: 'bloquante' | 'coincee' | 'confirmer';
  a: number; // ms, pour l'ordre
  chaine: string;
  ticket: string | null;
  titre: string;
  question: string;
  auteur: { agent: string | null; etape: string | null; bead: string | null; canal: string } | null;
  bloque: string | null;
  sansReponse: string | null;
  options: string | null;
  defaut: string | null;
  echeance: string | null;
  repondre: { genre: 'maire'; citation: string } | { genre: 'ticket'; ref: string } | { genre: 'lien'; url: string };
  extrait: string | null;
  // #94, seulement avec plusieurs maires (D-1) : le maire à qui s'adresse la question (identité `<projet>/<maire>`) et si c'est un repli
  maire?: string;
  maireParDefaut?: boolean;
  // Champs des seules questions `confirmer` (facultatifs : les clients existants ne les lisent pas)
  genre?: 'defaut' | 'hypothese'; // OQ des exigences, H du plan
  reponse?: string | null; // OQ : la réponse par défaut sans préfixe ; H : le corps coupé à 300 caractères
  vise?: { lot: { rang: number; total: number; titre: string; etat: Lot['etat'] } } | { phase: 'Implémentation'; etat: VuePhase['etat'] };
  choisi?: { agent: string | null; a: number | null }; // étape `requirements` (OQ) ou `plan` (H) : agent, heure de fin (à défaut de début)
  revue?: number | null; // H : fin de l'étape `plan-review`, null tant qu'elle n'est pas faite
  source?: string; // « OQ-3 », « H-1 » : la ligne « source » du détail seulement
  passee?: boolean; // le lot (ou la phase) visé a commencé : l'entrée sort du bloc
}
export interface Textes {
  exigences?: string | null;
  plan?: string | null;
}
export interface OptionsQuestions {
  maintenant: number;
  seuilMs?: number;
  destinataires?: string[];
}

const RANG = { bloquante: 0, coincee: 1, confirmer: 2 } as const;
// Alias d'un agent : dernier segment, suffixe de pool `-N` retiré (`rig/gc.worker-2` → `gc.worker`).
const alias = (s: string) => dernierSegment(s.trim().toLowerCase()).replace(/-\d+$/, '');
const estAgent = (from: string, agent: string) => alias(from) === alias(agent) || alias(from).endsWith(`-${alias(agent)}`);
const estDestinataire = (s: string, dest: string[]) => dest.some((d) => alias(s) === alias(d));

export function questions(chaines: Chaine[], mails: Json[], textes: Map<string, Textes>, o: OptionsQuestions): Question[] {
  const seuil = o.seuilMs ?? SEUIL_MS;
  const dest = o.destinataires ?? ['mayor', 'human'];
  const out: Question[] = [];
  const base = (c: Chaine, sorte: Question['sorte'], a: number, cle: string) => ({ cle, sorte, a, chaine: c.id, ticket: c.ticket, bloque: null, sansReponse: null, options: null, defaut: null, echeance: null, extrait: null });
  const citation = (c: Chaine, texte: string) => `${c.ticket ?? c.titre} : ${texte}`;

  // ⛔ mails : un mail n'est attribué qu'à une chaîne, celle qu'il cite d'abord, sinon celle d'un de ses agents.
  const ouvertes = chaines.filter((c) => c.ouverte);
  const lus = tab<Json>(mails).filter((m) => m && typeof m === 'object');
  for (const m of lus) {
    const to = str(m.to);
    const cree = ms(m.created_at);
    if (!estDestinataire(to, dest) || cree == null) continue;
    const thread = str(m.thread_id);
    if (thread && lus.some((r) => str(r.thread_id) === thread && estDestinataire(str(r.from), dest) && (ms(r.created_at) ?? 0) > cree)) continue; // réponse connue (OQ-003)
    const texte = `${str(m.subject)}\n${str(m.body)}`;
    const pose = /\?\s*$/m.test(str(m.body)) || /bloqu|BLOCKED|en attente de|je n'ai ni/i.test(texte);
    if (!pose) continue; // BR-008 : un mail d'information n'est pas une question
    let choix: { c: Chaine; cite: string | null } | null = null;
    for (const c of ouvertes) {
      if (cree < (c.debut ?? 0)) continue;
      const cites = [...c.ids, ...(c.ticket ? [c.ticket] : [])].filter((id) => new RegExp(`(?<![\\w-])${echapper(id)}(?![\\w-])`).test(texte));
      if (cites.length) {
        choix = { c, cite: c.ids.find((id) => cites.includes(id)) ?? null };
        break;
      }
      if (!choix && c.etapes.some((e) => e.agent && estAgent(str(m.from), e.agent))) choix = { c, cite: null };
    }
    if (!choix) continue;
    const { c, cite } = choix;
    const courante = c.etapes.filter((e) => e.debut != null && e.debut <= cree && (e.fin == null || e.fin >= cree)).sort((a, b) => b.debut! - a.debut!)[0];
    const etapeCitee = c.etapes.find((e) => e.id === cite);
    const sujet = str(m.subject);
    out.push({
      ...base(c, 'bloquante', cree, `mail:${str(m.id)}`),
      titre: couper(sujet, 120),
      question: couper(sujet, MAX_TEXTE),
      auteur: { agent: str(m.from) || null, etape: etapeCitee?.step ?? null, bead: cite, canal: 'mail' },
      bloque: (courante ?? etapeCitee)?.step ?? c.enCours?.etape ?? null,
      repondre: { genre: 'maire', citation: `${sujet} (mail ${str(m.id)})` },
      extrait: couper(str(m.body), MAX_TEXTE) || null,
    });
  }

  for (const c of chaines) {
    // ⛔ étape bloquée
    for (const e of c.etapes.filter((x) => x.etat === 'bloquee')) {
      out.push({ ...base(c, 'bloquante', e.debut ?? c.debut ?? 0, `bloquee:${e.id}`), titre: couper(`étape bloquée : ${e.step}`, 120), question: couper(e.titre || e.step, MAX_TEXTE), auteur: { agent: e.agent, etape: e.step, bead: e.id, canal: 'bead' }, bloque: e.step, repondre: { genre: 'maire', citation: citation(c, `étape ${e.step} bloquée`) } });
    }
    // ⚠ étape en cours sans mouvement (aucune autre alarme : OQ-002)
    if (c.ouverte && c.enCours && !c.actif && c.mouvement != null && o.maintenant - c.mouvement > seuil) {
      const t = `sans mouvement depuis ${duree(o.maintenant - c.mouvement)}`;
      out.push({ ...base(c, 'coincee', c.mouvement, `coincee:${c.id}`), titre: t, question: `${c.enCours.etape} ${t}`, auteur: { agent: c.enCours.agent, etape: c.enCours.etape, bead: null, canal: 'chaine' }, bloque: c.enCours.etape, repondre: { genre: 'maire', citation: citation(c, `${c.enCours.etape} ${t}`) } });
    }
    // ⚠ étape prête sans preneur depuis plus que le seuil (sans heure connue, pas de question)
    for (const e of c.etapes.filter((x) => x.etat === 'prete' && !x.assigne && x.pret != null && o.maintenant - x.pret > seuil)) {
      const t = `prête sans preneur depuis ${duree(o.maintenant - e.pret!)}`;
      out.push({ ...base(c, 'coincee', e.pret!, `sans-preneur:${e.id}`), titre: couper(`${e.step} ${t}`, 120), question: couper(`${e.titre || e.step} ${t}`, MAX_TEXTE), auteur: { agent: null, etape: e.step, bead: e.id, canal: 'bead' }, bloque: e.step, repondre: { genre: 'maire', citation: citation(c, `${e.step} ${t}`) } });
    }
    // ⚠ publication en échec
    if (c.publication?.statut === 'failed') {
      out.push({ ...base(c, 'coincee', c.fin ?? c.mouvement ?? c.debut ?? 0, `publication:${c.id}`), titre: 'publication en échec', question: couper(c.publication.raison || 'publication en échec', MAX_TEXTE), auteur: null, bloque: 'publication', repondre: { genre: 'maire', citation: citation(c, 'publication en échec') } });
    }
    // ❓ à confirmer : gardées tant que la chaîne est ouverte, `passee` dès que le lot visé a commencé (BR-006)
    const t = textes.get(c.id);
    if (!c.ouverte || !t) continue;
    const impl = c.phases?.find((p) => p.nom === 'Implémentation');
    const revuePlan = c.etapes.find((x) => x.step === 'plan-review');
    const choisiPar = (step: string) => {
      const x = c.etapes.find((y) => y.step === step);
      return { agent: x?.agent ?? null, a: x ? (x.fin ?? x.debut) : null };
    };
    const sources: [Entree, string][] = [...entreesOuvertes(t.exigences ?? '').map((e): [Entree, string] => [e, 'exigences']), ...hypotheses(t.plan ?? '').map((e): [Entree, string] => [e, 'plan'])];
    for (const [e, canal] of sources) {
      const wi = echeanceWI(e.id, t.plan ?? null);
      const cible = wi && impl?.lots ? rangDe(impl.lots, wi) : null;
      const vise: Question['vise'] = cible
        ? { lot: { rang: cible.rang, total: Math.max(impl!.total ?? 0, impl!.lots!.length), titre: cible.lot.titre, etat: cible.lot.etat } }
        : { phase: 'Implémentation', etat: impl?.etat ?? 'absente' };
      const passee = 'lot' in vise ? vise.lot.etat !== 'a_venir' : ['en_cours', 'faite', 'echec'].includes(vise.etat);
      const hypothese = canal === 'plan';
      const etape = hypothese ? 'plan' : 'requirements';
      out.push({
        ...base(c, 'confirmer', c.debut ?? 0, `confirmer:${c.id}:${e.id}`),
        titre: couper(`${e.id} ${e.titre}`, 120),
        question: couper(e.titre, MAX_TEXTE),
        auteur: { agent: null, etape, bead: null, canal },
        sansReponse: e.sansReponse,
        defaut: e.defaut,
        echeance: echeance(e.id, t.plan ?? null),
        repondre: { genre: 'maire', citation: citation(c, `${e.id} : ${e.titre}`) },
        extrait: e.texte,
        genre: hypothese ? 'hypothese' : 'defaut',
        reponse: hypothese ? (e.corps.length > 300 ? `${couper(e.corps, 300)}…` : e.corps) : reponseDefaut(e.corps),
        vise,
        choisi: choisiPar(etape),
        ...(hypothese ? { revue: revuePlan?.etat === 'faite' ? (revuePlan.fin ?? revuePlan.debut) : null } : {}),
        source: e.id,
        passee,
      });
    }
  }

  const vus = new Set<string>();
  const tri = out
    .filter((q) => !vus.has(q.cle) && (vus.add(q.cle), true))
    .sort((x, y) => Number(!!x.passee) - Number(!!y.passee) || RANG[x.sorte] - RANG[y.sorte] || x.a - y.a);
  // les questions passées ont leur plafond : elles ne prennent la place d'aucune question du bloc
  return [...tri.filter((q) => !q.passee).slice(0, MAX_QUESTIONS), ...tri.filter((q) => q.passee).slice(0, MAX_QUESTIONS)];
}
