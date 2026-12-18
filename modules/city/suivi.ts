// Suivi du travail des agents (gc-cockpit#40) : la liste que l'agent tient (`avancement.md`), et, plus bas, ce que
// la transcription de sa session dit de ce qu'il fait. Aucune E/S : textes et lignes arrivent en arguments (le
// serveur du module les lit). Toute forme inconnue est ignorée sans exception. Ne tire du reste du module que des types.
import type { Lot, VuePhase } from './chaines.ts';

// ---------------------------------------------------------------------------------------------- avancement.md

export interface Point {
  fait: boolean;
  texte: string;
}
// `courant` : le point en cours (le premier non fait ; pour des lots, celui qui tourne), null quand tout est fait.
export interface Avancement {
  points: Point[];
  enCeMoment: string | null;
  courant: number | null;
}

export const MAX_POINTS = 50;
export const MAX_TEXTE = 200;
const RE_POINT = /^\s*[-*]\s+\[([ xX])\]\s+(.+?)\s*$/;
const RE_MOMENT = /^\s*(?:[-*>]\s*)?(?:\*\*)?En ce moment\s*:(?:\*\*)?\s*(.*?)\s*$/i;

export const couper = (s: string, n: number) => {
  const cs = [...s];
  return cs.length > n ? `${cs.slice(0, Math.max(1, n - 1)).join('')}…` : s;
};
const plat = (s: string) => s.replace(/\s+/g, ' ').trim();

// Les lignes `- [x]` / `- [ ]` (50 au plus, 200 caractères chacune) et la dernière ligne `En ce moment : …`. Rien de
// reconnu (fichier vide, prose, cases illisibles) : null, et le cockpit retombe sur le reste.
export function lireAvancement(texte: string): Avancement | null {
  const points: Point[] = [];
  let moment: string | null = null;
  for (const l of String(texte ?? '').split(/\r?\n/)) {
    const m = RE_MOMENT.exec(l);
    if (m) {
      moment = m[1] ? couper(plat(m[1]), MAX_TEXTE) : null;
      continue;
    }
    const p = RE_POINT.exec(l);
    if (p && points.length < MAX_POINTS) points.push({ fait: p[1] !== ' ', texte: couper(plat(p[2]), MAX_TEXTE) });
  }
  if (!points.length && !moment) return null;
  const courant = points.findIndex((p) => !p.fait);
  return { points, enCeMoment: moment, courant: courant < 0 ? null : courant };
}

// Une chaîne de pack compte ses lots comme une tâche ses points, depuis ce que le module sait déjà d'eux (`VuePhase`,
// phase Implémentation) : le titre du lot sans son `WI-n`, les lots que le manifeste annonce sans les connaître en « lot k ».
export function avancementLots(phase: Pick<VuePhase, 'lots' | 'total'> | undefined): Avancement | null {
  const lots: Lot[] = phase?.lots ?? [];
  if (!lots.length) return null;
  const points: Point[] = lots.slice(0, MAX_POINTS).map((l) => ({ fait: l.etat === 'faite', texte: couper(plat(l.titre.replace(/^WI-\d+\s*[:—–-]?\s*/, '')) || l.membre || l.id, MAX_TEXTE) }));
  for (let k = points.length; k < Math.min(phase?.total ?? 0, MAX_POINTS); k++) points.push({ fait: false, texte: `lot ${k + 1}` });
  const tourne = lots.findIndex((l) => l.etat === 'en_cours');
  const premier = points.findIndex((p) => !p.fait);
  return { points, enCeMoment: null, courant: tourne >= 0 && tourne < points.length ? tourne : premier < 0 ? null : premier };
}

// ---------------------------------------------------------------------------------------------- journal d'une session

// Ce que la page reçoit d'une transcription : jamais une ligne de commande, jamais un résultat d'outil, jamais un chemin.
// Seuls la dernière phrase de l'agent, la `description` des commandes (à défaut le nom de l'outil), leur heure.
export interface Encours {
  texte: string;
  depuis: number;
}
export interface VueJournal {
  phrase: { texte: string; a: number } | null;
  commande: Encours | null; // au premier plan : un `tool_use` sans résultat
  fond: Encours[]; // en arrière-plan, lancées et pas encore notifiées finies
  recentes: string[]; // les dernières descriptions, de la plus ancienne à la plus récente
  ecrit: number | null; // dernière écriture du fichier (posée par le serveur)
}
// État d'une transcription d'un passage à l'autre : le serveur lui donne les lignes ajoutées.
export interface Journal {
  phrase: VueJournal['phrase'];
  ouverts: Map<string, Encours & { fond: boolean }>; // `tool_use` sans `tool_result`, par id
  fond: Map<string, Encours>; // commandes d'arrière-plan, par id de tâche
  recentes: string[];
  dernier: number; // dernier horodatage lu
}

export const MAX_FOND = 10;
export const MAX_RECENTES = 5;
const MAX_SUIVIS = 50; // `tool_use` et tâches retenus : au-delà, la plus ancienne sort
// Ces outils attendent le user, pas une commande : un `tool_use` sans résultat n'y est pas du travail en cours.
const OUTILS_ATTENTE = ['AskUserQuestion', 'ExitPlanMode'];

export const nouveauJournal = (): Journal => ({ phrase: null, ouverts: new Map(), fond: new Map(), recentes: [], dernier: 0 });

// Chemin absolu (au moins deux segments) ou `~/…` → « …/dernier-segment » ; les adresses (`https://hote/a/b`) restent.
const RE_CHEMIN = /(?<![\w.:/~-])(?:~|(?:\/[^\s/'"`<>()[\]{},;|&]+){2,})(?:\/[^\s'"`<>()[\]{},;|&]*)*/g;
export function masquerChemins(s: string): string {
  return s.replace(RE_CHEMIN, (m) => {
    const bout = m.replace(/\/+$/, '');
    return `…/${bout.slice(bout.lastIndexOf('/') + 1)}`;
  });
}
const sur = (s: string) => couper(plat(masquerChemins(s)), MAX_TEXTE);

// Dernière phrase du texte : dernière ligne portant des lettres, marque de liste ou de titre retirée, puis sa dernière phrase.
export function dernierePhrase(texte: string): string | null {
  const l = texte.split(/\r?\n/).map((x) => x.trim()).filter((x) => /[\p{L}\p{N}]/u.test(x)).at(-1);
  if (!l) return null;
  const sans = l.replace(/^(?:[-*>#]+\s+|\d+[.)]\s+)/, '').replace(/[`*_]/g, '');
  const phrase = sans.split(/(?<=[.!?…])\s+/).filter(Boolean).at(-1) ?? sans;
  return sur(phrase) || null;
}

const tab = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const FINS = ['completed', 'failed', 'killed'];
const RE_ID_TACHE = /\bID:\s*`?([A-Za-z0-9_-]{3,64})/;

function plafonner<K, V>(m: Map<K, V>) {
  while (m.size > MAX_SUIVIS) m.delete(m.keys().next().value as K);
}
const texteDe = (c: unknown): string => (typeof c === 'string' ? c : tab(c).map((b) => (typeof obj(b).text === 'string' ? (obj(b).text as string) : '')).join('\n'));

// Applique des lignes JSONL (une par événement) à l'état. Une ligne illisible, d'une forme inconnue, d'un sous-agent
// (`isSidechain`) ou d'une requête (`api-request*`) n'apporte rien et ne fait pas échouer le reste.
export function nourrirJournal(j: Journal, lignes: string[]): void {
  for (const brut of lignes) {
    if (!brut.trim()) continue;
    let l: Record<string, unknown>;
    try {
      l = obj(JSON.parse(brut));
    } catch {
      continue;
    }
    const type = typeof l.type === 'string' ? l.type : '';
    if (type.startsWith('api-request') || l.isSidechain === true) continue;
    const t = typeof l.timestamp === 'string' ? Date.parse(l.timestamp) : NaN;
    if (!Number.isNaN(t)) j.dernier = Math.max(j.dernier, t);
    const a = Number.isNaN(t) ? j.dernier : t;
    // la fin d'une commande d'arrière-plan arrive en notification, dans une ligne dont la forme varie selon la version
    if (brut.includes('<task-notification>')) {
      for (const bloc of brut.split('<task-notification>').slice(1)) {
        const id = /<task-id>([^<]{1,64})<\/task-id>/.exec(bloc)?.[1];
        const statut = /<status>([a-z]+)<\/status>/.exec(bloc)?.[1];
        if (id && statut && FINS.includes(statut)) j.fond.delete(id);
      }
    }
    const contenu = obj(l.message).content;
    if (type === 'assistant') {
      for (const b of tab(contenu).map(obj)) {
        if (b.type === 'text' && typeof b.text === 'string') {
          const p = dernierePhrase(b.text);
          if (p) j.phrase = { texte: p, a };
        } else if (b.type === 'tool_use' && typeof b.id === 'string' && typeof b.name === 'string' && !OUTILS_ATTENTE.includes(b.name)) {
          const entree = obj(b.input);
          const d = typeof entree.description === 'string' ? entree.description : '';
          const texte = sur(d) || sur(b.name);
          j.ouverts.set(b.id, { texte, depuis: a, fond: entree.run_in_background === true });
          plafonner(j.ouverts);
          j.recentes.push(texte);
          j.recentes = j.recentes.slice(-MAX_RECENTES);
        }
      }
    } else if (type === 'user') {
      for (const b of tab(contenu).map(obj)) {
        if (b.type !== 'tool_result' || typeof b.tool_use_id !== 'string') continue;
        const o = j.ouverts.get(b.tool_use_id);
        j.ouverts.delete(b.tool_use_id);
        const tache = o?.fond ? RE_ID_TACHE.exec(texteDe(b.content))?.[1] : undefined;
        if (o && tache) {
          j.fond.set(tache, { texte: o.texte, depuis: o.depuis });
          plafonner(j.fond);
        }
      }
    }
  }
}

export function vueJournal(j: Journal, ecrit: number | null = null): VueJournal {
  const premierPlan = [...j.ouverts.values()].filter((o) => !o.fond).sort((p, q) => q.depuis - p.depuis)[0];
  return {
    phrase: j.phrase,
    commande: premierPlan ? { texte: premierPlan.texte, depuis: premierPlan.depuis } : null,
    fond: [...j.fond.values()].sort((p, q) => q.depuis - p.depuis).slice(0, MAX_FOND),
    recentes: [...j.recentes],
    ecrit,
  };
}

// ---------------------------------------------------------------------------------------------- mouvement d'une chaîne

// Ce qui compte comme du mouvement : une commande qui tourne (premier plan ou arrière-plan), une écriture du journal, et,
// côté serveur, un fichier écrit dans le dossier de la tâche ou son worktree, un commit.
// ponytail: un `tool_use` de premier plan sans résultat ne vaut mouvement que 60 min (AskUserQuestion et ExitPlanMode
// sont déjà écartés, mais un dialogue de permission laisse le même vide : l'alerte doit y revenir) et un arrière-plan 12 h
// (jamais notifié fini si la session a été tuée) ; à revoir si un run légitime dure davantage.
export const PREMIER_PLAN_MAX = 60 * 60_000;
export const FOND_MAX = 12 * 3600_000;

export const actif = (v: VueJournal | null | undefined, maintenant: number): boolean =>
  !!v && (v.fond.some((f) => maintenant - f.depuis < FOND_MAX) || (v.commande !== null && maintenant - v.commande.depuis < PREMIER_PLAN_MAX));

export function mouvementDe(base: number | null, o: { journaux: (VueJournal | null)[]; tete?: number | null; fichier?: number | null; maintenant: number }): { mouvement: number | null; actif: boolean } {
  const heures = [base, o.tete, o.fichier, ...o.journaux.map((j) => j?.ecrit)].filter((x): x is number => typeof x === 'number');
  return { mouvement: heures.length ? Math.max(...heures) : null, actif: o.journaux.some((j) => actif(j, o.maintenant)) };
}

// Une session vue au dernier passage de la source `etat` : de quoi la relier à une chaîne.
export interface SessionSuivie {
  id: string;
  alias: string;
  session_name: string;
  active_bead: string;
  journal: VueJournal | null;
}
export interface BeadLie {
  id: string;
  status?: string;
  assignee?: string;
  metadata?: Record<string, unknown>;
}

// Les sessions qui tiennent une chaîne. Un bead `in_progress` de la chaîne (ou d'un de ses lots) désigne sa session par
// `gc.session_id` (agent nommé comme worker de pool), à défaut par son `assignee` (id, nom de session ou alias) ; une
// session dont le bead actif est de la chaîne la tient aussi. Plusieurs sessions possibles (voies de revue en parallèle).
export function sessionsDeChaine(ids: ReadonlySet<string>, ouverts: BeadLie[], sessions: SessionSuivie[]): SessionSuivie[] {
  const lies = ouverts.filter((b) => b && b.status === 'in_progress' && (ids.has(b.id) || ids.has(String(b.metadata?.['gc.root_bead_id'] ?? ''))));
  const designes = new Set(lies.flatMap((b) => [String(b.metadata?.['gc.session_id'] ?? ''), String(b.assignee ?? '')]).filter(Boolean));
  return sessions.filter((s) => [s.id, s.session_name, s.alias].some((x) => x && designes.has(x)) || (s.active_bead !== '' && (ids.has(s.active_bead) || lies.some((b) => b.id === s.active_bead))));
}
