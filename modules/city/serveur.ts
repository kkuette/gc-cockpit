// Module city : agents, beads en cours et mails, lus par l'API locale de Gas City en GET
// seulement, toutes les 15 s tant que la page est regardée. Les seules écritures du module : la
// réponse du user à une question, relayée au maire par maire.envoyer, et les fils des questions
// (question.ts), dans le dossier d'état de l'instance.
import { mkdir, open, readdir, readFile, realpath, rename, stat, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { isAbsolute, join, sep } from 'node:path';
import type { Contexte, ModuleServeur, Projet } from '../../serveur/src/contrat.ts';
import { chaine, file, indexerEvenements, nouveauTemps, PHASES, questions, refTicket, TABLE_PHASES, type Bead, type Chaine, type Question, type Graphe, type Livrable, type Phase, type Suite, type Temps, type Textes } from './chaines.ts';
import { attribuer, compilerPrise, famille, fusionner, PRISE_DEFAUT, reconnaitre, tableRoles, vueOrders, type Prise } from './orders.ts';
import { lotsDe, MAX_OCTETS, type VueLots } from './lots.ts';
import { connue, decouper, deChaine, plusieurs, RE_IDENTITE, type ProjetLu } from './maires.ts';
import { ligneSansProjet, rigsSansProjet, tableRigs, type TableRigs } from './projets.ts';
import { ajouter, nomFil, publiable, RE_CLE, signature } from './question.ts';
import { avancementLots, lireAvancement, mouvementDe, nouveauJournal, nourrirJournal, sessionsDeChaine, vueJournal, type Avancement, type Journal, type SessionSuivie, type VueJournal } from './suivi.ts';

type Json = Record<string, unknown>;
const pick = (x: Json, cles: string[]) => Object.fromEntries(cles.map((k) => [k, x[k] ?? null]));

export interface Groupe {
  subject: string;
  from: unknown;
  to: unknown;
  last: unknown;
  rig: unknown;
  n: number;
  read: boolean;
  system: boolean;
}

// Mails de même sujet → une ligne : nombre, date du dernier, tous lus ou non (jamais le corps).
// Alerte système = envoyée par l'alias `human` (le contrôleur de Gas City) ou escalade : elles
// vont dans un bloc à part, les mails d'agents (un BLOCKED au user compris) restent en vue.
export function groupesMails(mails: Json[]): Groupe[] {
  const groupes = new Map<string, Groupe>();
  const date = (m: Json) => String(m.created_at ?? '');
  const tries = [...mails].sort((a, b) => (date(a) < date(b) ? 1 : date(a) > date(b) ? -1 : 0)); // récent d'abord, stable
  for (const m of tries) {
    const sujet = String(m.subject ?? '');
    let g = groupes.get(sujet);
    if (!g) {
      g = {
        subject: sujet,
        from: m.from ?? null,
        to: m.to ?? null,
        last: m.created_at ?? null,
        rig: m.rig ?? null,
        n: 0,
        read: true,
        system: m.from === 'human' || sujet.startsWith('ESCALATION'),
      };
      groupes.set(sujet, g);
    }
    g.n += 1;
    g.read = g.read && !!m.read;
  }
  return [...groupes.values()];
}

// Les enveloppes de formule (racine, étapes) portent la formule et l'étape d'un agent qui travaille :
// on n'en garde que ces clés de métadonnées et le titre. Un agent dont `active_bead` est une étape
// n'a pas d'autre titre à montrer que celui de l'étape (ou de sa racine).
const meta = (b: Json) => (b.metadata as Json | undefined) ?? {};
const texte = (v: unknown) => (typeof v === 'string' ? v : null);

export function etapesDe(beads: Json[]) {
  const racines = new Map(beads.map((b) => [String(b.id), b]));
  return beads
    .filter((b) => b.status === 'in_progress' && 'gc.step_id' in meta(b))
    .map((b) => {
      const racine = racines.get(String(meta(b)['gc.root_bead_id']));
      return {
        id: String(b.id),
        step: texte(meta(b)['gc.step_id']),
        root: texte(meta(b)['gc.root_bead_id']),
        formula: texte(racine && meta(racine)['gc.formula_name']),
        title: texte(b.title),
        titre_racine: texte(racine?.title),
      };
    });
}

export function vueCity(status: Json, sessions: Json[], beads: Json[], mails: Json[], journaux?: Map<string, VueJournal | null>, table: TableRigs = tableRigs()) {
  // `suivi` : ce que la transcription de la session dit de ce qu'elle fait (suivi.ts) ; null sans journal (autre fournisseur, introuvable)
  const sess = sessions
    .filter((s) => s.running)
    .map((s) =>
      Object.assign(pick(s, ['id', 'alias', 'session_name', 'template', 'title', 'rig', 'state', 'activity', 'active_bead', 'last_active', 'context_pct', 'model']), {
        suivi: journaux?.get(String(s.id)) ?? null,
        projet: table(s.rig), // #95 : le projet du rig de la session ; null sans rig ou rig sans projet
      }),
    );
  // jamais `path` : le chemin d'un rig reste dans la city
  const rigs = (Array.isArray(status.rig_details) ? (status.rig_details as Json[]) : []).map((r) => ({ name: String(r.name ?? ''), suspended: r.suspended === true, projet: table(r.name) }));
  // les enveloppes de formule (racine, étapes) doublonnent le vrai bead de travail
  const travail = beads
    .filter((b) => b.status === 'in_progress' && !['gc.kind', 'gc.step_id'].some((k) => k in ((b.metadata as Json) ?? {})))
    .map((b) => pick(b, ['id', 'title', 'assignee', 'updated_at', 'priority']));
  const groupes = groupesMails(mails);
  return {
    city: status.name ?? null,
    uptime_s: status.uptime_sec ?? null,
    agents: status.agents ?? null,
    work: status.work ?? null,
    rigs,
    sessions: sess,
    beads: travail,
    etapes: etapesDe(beads),
    mail: groupes.filter((g) => !g.system).slice(0, 12),
    alertes: groupes.filter((g) => g.system).slice(0, 12),
    n_alertes: groupes.filter((g) => g.system).reduce((s, g) => s + g.n, 0),
  };
}

// Lecture seule : aucune autre méthode que GET ne part d'ici (recette dans les tests).
async function lire(url: string, o: { ms?: number; signal?: AbortSignal } = {}): Promise<Json> {
  const delai = AbortSignal.timeout(o.ms ?? 20_000);
  const r = await fetch(url, { method: 'GET', signal: o.signal ? AbortSignal.any([delai, o.signal]) : delai });
  if (!r.ok) throw new Error(`HTTP ${r.status} sur ${new URL(url).pathname}`);
  return (await r.json()) as Json;
}
const items = (j: Json) => (Array.isArray(j.items) ? (j.items as Json[]) : []);

// ------------------------------------------------------------------------------------------------ /status partagé (#80)

// Gas City calcule `/status` en interrogeant son runtime agent par agent, et continue un calcul dont le client est parti :
// des lectures relancées à la cadence de chaque source s'empilaient derrière le même plafond et ne finissaient plus. Les
// sources `etat`, `chaines` et `orders` passent donc par un seul lecteur, créé par `sources()` :
// - une réponse de moins de `status_cadence` s est resservie sans requête ;
// - au plus une lecture en vol : pendant qu'elle court, une source reçoit la dernière réponse connue ; sans réponse connue,
//   elle attend la lecture en cours dans la limite de son propre délai (`attenteMs`, `signal`), puis lève ;
// - la lecture n'est bornée que par `status_delai` : ni le délai ni le signal d'une source qui attend ne la coupent ;
// - après un échec (erreur ou délai dépassé), aucune lecture ne part avant `status_cadence` : la dernière réponse connue
//   sert, sinon l'erreur de cet échec est relevée ;
// - `ancien` : la réponse servie a plus de deux fois `status_cadence` ; la source le dit dans ses lacunes.
// `horloge` date les réponses et les échecs (injectée par les tests) ; les délais, eux, courent en temps réel.
export interface StatusLu {
  status: Json;
  ancien: boolean;
}
export interface LecteurStatus {
  lire(url: string, o?: { attenteMs?: number; signal?: AbortSignal }): Promise<StatusLu>;
  calme(): Promise<void>; // résolue quand aucune lecture n'est en vol, sa réponse ou son échec rangés (tests)
}
export const LACUNE_STATUS = 'status ancien';

export function lecteurStatus(c: { status_cadence?: unknown; status_delai?: unknown } = {}, horloge: () => number = Date.now): LecteurStatus {
  const cadenceMs = num(c.status_cadence, 30) * 1000;
  const delaiMs = num(c.status_delai, 120) * 1000;
  let connue: { url: string; status: Json; a: number } | null = null;
  let enVol: { url: string; p: Promise<Json> } | null = null;
  let echec: { url: string; erreur: unknown; a: number } | null = null;
  const servie = (d: { status: Json; a: number }): StatusLu => ({ status: d.status, ancien: horloge() - d.a > 2 * cadenceMs });
  // l'attente d'une source : la lecture en vol, jusqu'à `signal` au plus (la lecture, elle, continue)
  const attendre = (p: Promise<Json>, signal: AbortSignal) =>
    new Promise<Json>((ok, ko) => {
      const lacher = () => ko(signal.reason);
      if (signal.aborted) return lacher();
      signal.addEventListener('abort', lacher, { once: true });
      p.then(ok, ko).finally(() => signal.removeEventListener('abort', lacher));
    });
  const partir = (url: string) => {
    const vol = { url, p: lire(url, { ms: delaiMs }) };
    enVol = vol;
    vol.p.then(
      (status) => {
        enVol = null;
        connue = { url, status, a: horloge() };
        echec = null;
      },
      (erreur: unknown) => {
        enVol = null;
        echec = { url, erreur, a: horloge() };
      },
    );
    return vol;
  };
  return {
    async lire(url, o = {}) {
      const attente = AbortSignal.timeout(o.attenteMs ?? 10_000);
      const signal = o.signal ? AbortSignal.any([attente, o.signal]) : attente;
      for (;;) {
        const deja = connue?.url === url ? connue : null;
        if (deja && horloge() - deja.a < cadenceMs) return servie(deja);
        let vol = enVol;
        if (!vol) {
          if (echec?.url === url && horloge() - echec.a < cadenceMs) {
            if (deja) return servie(deja);
            throw echec.erreur;
          }
          vol = partir(url);
        }
        if (deja) return servie(deja);
        const status = await attendre(vol.p, signal);
        if (vol.url === url) return { status, ancien: false };
        // c'était la lecture d'une autre city (config changée) : la sienne part au tour suivant
      }
    },
    async calme() {
      for (let vol = enVol; vol; vol = enVol) await vol.p.catch(() => undefined);
    },
  };
}

// City suivie quand la config ne la nomme pas : la seule qui tourne (#49). Avec plusieurs, aucun choix au hasard.
export function cityQuiTourne(cities: Json[]): string {
  const n = cities.filter((x) => x.running).map((x) => String(x.name ?? ''));
  if (!n.length || !n[0]) throw new Error('aucune city ne tourne');
  if (n.length > 1) throw new Error(`plusieurs cities tournent (${n.join(', ')}) : fixe \`city\` dans la config`);
  return n[0];
}

// ------------------------------------------------------------------------------------------------ journaux des sessions (#40)

// Ce qui survit d'un passage à l'autre : l'état de chaque transcription suivie (indexé par session ET chemin : une reprise
// ou une compaction ouvre un autre fichier), et les sessions vues au dernier passage, que la source `chaines` relit.
export interface EtatTranscription {
  chemin: string;
  offset: number;
  journal: Journal;
}
export interface EtatSuivi {
  transcriptions: Map<string, EtatTranscription>;
  sessions: SessionSuivie[];
}
export const nouvelEtatSuivi = (): EtatSuivi => ({ transcriptions: new Map(), sessions: [] });

export const BORNE_LECTURE = 4 * 1024 * 1024; // octets lus d'une transcription par passage (une transcription pèse des dizaines de Mo)
const MAX_TRANSCRIPTIONS = 50;
const MAX_FICHIERS_JOURNAL = 500;

// Lit les octets ajoutés depuis `etat.offset` (au plus BORNE_LECTURE) ; premier passage, autre fichier, fichier rétréci ou
// trop de retard : état neuf sur le dernier BORNE_LECTURE, première ligne (peut-être coupée) écartée. Jamais `readFile`.
// Seules les lignes entières sont prises : une ligne en cours d'écriture attend le passage suivant.
export async function lireTranscription(chemin: string, etat: EtatTranscription | undefined): Promise<{ etat: EtatTranscription; lus: number; mtime: number }> {
  const f = await open(chemin, 'r');
  try {
    const st = await f.stat();
    const suite = etat && etat.chemin === chemin && st.size >= etat.offset && st.size - etat.offset <= BORNE_LECTURE;
    const e: EtatTranscription = suite ? etat : { chemin, offset: 0, journal: nouveauJournal() };
    const debut = suite ? e.offset : Math.max(0, st.size - BORNE_LECTURE);
    const n = st.size - debut;
    if (n <= 0) return { etat: e, lus: 0, mtime: st.mtimeMs };
    const tampon = Buffer.alloc(n);
    const { bytesRead } = await f.read(tampon, 0, n, debut);
    const lu = tampon.subarray(0, bytesRead);
    const fin = lu.lastIndexOf(0x0a);
    const deb = !suite && debut > 0 ? lu.indexOf(0x0a) + 1 : 0; // première ligne d'une lecture en cours de fichier : peut-être coupée
    if (fin >= 0) {
      if (fin >= deb) nourrirJournal(e.journal, lu.subarray(deb, fin + 1).toString('utf8').split('\n'));
      e.offset = debut + fin + 1;
    } else {
      e.offset = debut;
    }
    return { etat: e, lus: bytesRead, mtime: st.mtimeMs };
  } finally {
    await f.close();
  }
}

// Dossier des transcriptions de Claude Code : `journaux_dossier`, sinon `$CLAUDE_CONFIG_DIR/projects`, sinon `~/.claude/projects`.
const racineJournaux = (c: { journaux_dossier?: unknown }) =>
  typeof c.journaux_dossier === 'string' && c.journaux_dossier.trim()
    ? c.journaux_dossier.trim()
    : join(process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'projects');

// La transcription d'une session Claude Code : dans `<projets>/<dossier de travail, tout caractère non alphanumérique
// devenu « - »>`, le `.jsonl` modifié le plus récemment, s'il l'a été depuis le début de la session. Le dossier doit rester
// sous la racine (réelle) des journaux. Un chemin trop long (suffixe de hachage chez Claude Code), un dossier absent : null.
export async function trouverTranscription(racineReelle: string, workDir: string, creeA: number): Promise<string | null> {
  try {
    const dossier = await realpath(join(racineReelle, workDir.replace(/[^A-Za-z0-9]/g, '-')));
    if (!dossier.startsWith(racineReelle + sep)) return null;
    let meilleur: { chemin: string; mtime: number } | null = null;
    for (const nom of (await readdir(dossier)).filter((n) => n.endsWith('.jsonl')).slice(0, MAX_FICHIERS_JOURNAL)) {
      try {
        const st = await stat(join(dossier, nom));
        if (st.isFile() && st.mtimeMs >= creeA && (!meilleur || st.mtimeMs > meilleur.mtime)) meilleur = { chemin: join(dossier, nom), mtime: st.mtimeMs };
      } catch {
        /* fichier disparu entre-temps */
      }
    }
    return meilleur?.chemin ?? null;
  } catch {
    return null;
  }
}

// Le journal de chaque session de modèle (`activity` définie) de fournisseur Claude Code. Deux sessions vivantes qui
// partagent un dossier de travail n'ont de journal ni l'une ni l'autre : rien ne permet de les départager. Aucune erreur ne sort.
async function journauxDe(c: { journaux_dossier?: unknown }, sessions: Json[], suivi: EtatSuivi): Promise<Map<string, VueJournal | null>> {
  const vivantes = sessions.filter((s) => s.running);
  const vues = new Map<string, VueJournal | null>();
  let racine = '';
  try {
    racine = await realpath(racineJournaux(c));
  } catch {
    /* pas de dossier de transcriptions : aucun journal */
  }
  const dossiers = new Map<string, number>();
  for (const s of vivantes) if (typeof s.work_dir === 'string') dossiers.set(s.work_dir, (dossiers.get(s.work_dir) ?? 0) + 1);
  await enVol(vivantes, EN_VOL, async (s) => {
    const id = String(s.id);
    vues.set(id, null);
    const cree = Date.parse(String(s.created_at));
    if (!racine || s.provider !== 'claude' || !['in-turn', 'idle'].includes(String(s.activity)) || typeof s.work_dir !== 'string' || Number.isNaN(cree) || (dossiers.get(s.work_dir) ?? 0) > 1) return;
    try {
      const chemin = await trouverTranscription(racine, s.work_dir, cree);
      if (!chemin) return;
      const lu = await lireTranscription(chemin, suivi.transcriptions.get(id));
      garder(suivi.transcriptions, id, lu.etat, MAX_TRANSCRIPTIONS);
      vues.set(id, vueJournal(lu.etat.journal, lu.mtime));
    } catch {
      /* transcription illisible : repli sur l'état de la city */
    }
  });
  for (const id of [...suivi.transcriptions.keys()]) if (!vues.has(id)) suivi.transcriptions.delete(id);
  return vues;
}

// #95 : ce que les lectures du module savent des projets. `table` (sinon calculée de `projets`) range un rig dans un projet ;
// `journal` reçoit la ligne d'un rig sans projet, `deja` est l'ensemble des rigs déjà signalés (neuf à chaque chargement).
export interface OptionsProjets {
  projets?: readonly Projet[];
  table?: TableRigs;
  journal?: (message: string) => void;
  deja?: Set<string>;
}

// `/status` passe par `lecteur` (#80), partagé par `sources()` ; sans lui, un lecteur à cet appel. Une réponse ancienne
// ajoute `lacunes` à la vue (champ absent sinon ; la page ne l'affiche pas).
export async function lireCity(
  c: { api: string; city: string; dashboard: string; etat_cadence?: unknown; journaux_dossier?: unknown; status_cadence?: unknown; status_delai?: unknown },
  suivi?: EtatSuivi,
  lecteur: LecteurStatus = lecteurStatus(c),
  projets: OptionsProjets = {},
) {
  const table = projets.table ?? tableRigs(projets.projets);
  const api = c.api.replace(/\/$/, '');
  // le cœur coupe une lecture de source à max(10 s, sa cadence) : chaque GET tient dans la cadence ;
  // avec des sessions en pods, GET /sessions dépasse souvent 15 s (#32). `/status` n'attend que dans cette limite.
  const o = { ms: num(c.etat_cadence, 15) * 1000 };
  const nom = c.city || cityQuiTourne(items(await lire(`${api}/v0/cities`, o)));
  const b = `${api}/v0/city/${encodeURIComponent(nom)}`;
  const [lu, sessions, beads, mails] = await Promise.all([
    lecteur.lire(`${b}/status`, { attenteMs: o.ms }),
    lire(`${b}/sessions`, o),
    lire(`${b}/beads?status=in_progress`, o),
    lire(`${b}/mail`, o),
  ]);
  const journaux = suivi ? await journauxDe(c, items(sessions), suivi) : undefined;
  if (suivi) {
    suivi.sessions = items(sessions)
      .filter((s) => s.running)
      .map((s) => ({ id: String(s.id), alias: String(s.alias ?? ''), session_name: String(s.session_name ?? ''), active_bead: String(s.active_bead ?? ''), journal: journaux?.get(String(s.id)) ?? null }));
  }
  // #95 : un rig de la city que la config ne range dans aucun projet est signalé au journal, une fois (`deja`, du chargement)
  if (projets.journal) {
    const deja = projets.deja ?? new Set<string>();
    const rigs = Array.isArray(lu.status.rig_details) ? (lu.status.rig_details as Json[]) : [];
    for (const nomRig of rigsSansProjet(rigs.map((r) => r.name), table, deja)) projets.journal(ligneSansProjet(nomRig));
  }
  return { ...vueCity(lu.status, items(sessions), items(beads), items(mails), journaux, table), dashboard: c.dashboard, ...(lu.ancien ? { lacunes: [LACUNE_STATUS] } : {}) };
}

// ------------------------------------------------------------------------------------------------ chaînes (#12)

export interface ConfigChaines {
  api: string;
  city: string;
  dashboard: string;
  runs: number;
  chaines: number;
  phases: Record<string, Record<string, string>>;
  destinataires: string[];
  seuil_min: number;
  tickets: string;
  chaines_fermees_heures?: unknown;
  suivi_racines?: unknown;
  status_cadence?: unknown;
  status_delai?: unknown;
}

// Ce qui survit d'un passage à l'autre : graphes des racines fermées, beads lus par id fermés (attentes, lots), heures
// des événements (et le `seq` déjà vu par type), textes lus. Un redémarrage du module le reconstruit (H-3).
export interface EtatChaines {
  fermees: Map<string, { racine: Bead; graphe: Graphe }>;
  // racines de lot (`gc.drain_control_id`) déjà reconnues : leur graphe ne sert à rien en aval, il n'est plus lu (#97)
  lots: Map<string, true>;
  attentes: Map<string, Bead>;
  temps: Temps;
  seq: Map<string, number>;
  textes: Map<string, { mtime: number; taille: number; texte: string }>;
}
export const nouvelEtat = (): EtatChaines => ({ fermees: new Map(), lots: new Map(), attentes: new Map(), temps: nouveauTemps(), seq: new Map(), textes: new Map() });

const MAX_FERMEES = 500;
const MAX_TEXTES = 200;
const MAX_PAGES = 20; // pages de beads ouverts, par statut
const MAX_PAGES_EVENEMENTS = 10;
const EN_VOL = 4;
const TAIL_FICHIER = 64 * 1024;
const GARDE_EVENEMENTS_MS = 7 * 24 * 3600_000;
const TYPES_EVENEMENTS = ['execution.step_started', 'execution.step_completed'];

// Map bornée : au-delà de `max`, la plus ancienne entrée sort d'abord.
function garder<K, V>(m: Map<K, V>, k: K, v: V, max: number) {
  m.delete(k);
  m.set(k, v);
  for (const vieux of m.keys()) {
    if (m.size <= max) break;
    m.delete(vieux);
  }
}

async function enVol<T, R>(xs: T[], n: number, f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(xs.length);
  let i = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, xs.length) }, async () => {
      while (i < xs.length) {
        const k = i++;
        out[k] = await f(xs[k]);
      }
    }),
  );
  return out;
}

// Lecture confinée (TS-003) : un `.md` absolu, dont le `realpath` reste sous la racine (réelle) d'un rig de la city, lu
// sur ses 64 Ko de fin (première ligne, peut-être coupée, retirée). Tout refus ou échec rend `null`, sans message : un
// chemin ne sort jamais d'ici.
async function lireConfineInfo(chemin: string, racines: string[], cache?: EtatChaines['textes']): Promise<{ texte: string; mtime: number } | null> {
  try {
    if (typeof chemin !== 'string' || !isAbsolute(chemin) || chemin.includes('\0') || !chemin.endsWith('.md')) return null;
    const reel = await realpath(chemin);
    if (!reel.endsWith('.md') || !sous(reel, racines)) return null;
    const f = await open(reel, 'r');
    try {
      const st = await f.stat();
      if (!st.isFile()) return null;
      const vu = cache?.get(reel);
      if (vu && vu.mtime === st.mtimeMs && vu.taille === st.size) return { texte: vu.texte, mtime: st.mtimeMs };
      const debut = Math.max(0, st.size - TAIL_FICHIER);
      const tampon = Buffer.alloc(st.size - debut);
      const { bytesRead } = await f.read(tampon, 0, tampon.length, debut);
      let texte = tampon.subarray(0, bytesRead).toString('utf8');
      if (debut > 0) texte = texte.slice(texte.indexOf('\n') + 1);
      if (cache) garder(cache, reel, { mtime: st.mtimeMs, taille: st.size, texte }, MAX_TEXTES);
      return { texte, mtime: st.mtimeMs };
    } finally {
      await f.close();
    }
  } catch {
    return null;
  }
}
export async function lireConfine(chemin: string, racines: string[], cache?: EtatChaines['textes']): Promise<string | null> {
  return (await lireConfineInfo(chemin, racines, cache))?.texte ?? null;
}
const sous = (reel: string, racines: string[]) => racines.some((r) => reel.startsWith(r.endsWith(sep) ? r : r + sep));

// Tête de branche d'un worktree : l'heure du `logs/HEAD` de son dépôt git (un commit, un changement de branche, un
// reset). Le worktree porte un fichier `.git` (« gitdir: <dossier> », 1 Kio au plus) dont le dossier doit lui aussi rester
// sous une racine admise. Tout refus ou échec : null.
async function mouvementTete(worktree: string, racines: string[]): Promise<number | null> {
  try {
    if (!isAbsolute(worktree) || worktree.includes('\0')) return null;
    const reel = await realpath(worktree);
    if (!sous(reel, racines)) return null;
    const git = join(reel, '.git');
    let gitdir = git;
    if ((await stat(git)).isFile()) {
      const f = await open(git, 'r');
      try {
        const tampon = Buffer.alloc(1024);
        const { bytesRead } = await f.read(tampon, 0, 1024, 0);
        const m = /^gitdir: (.+?)\s*$/m.exec(tampon.subarray(0, bytesRead).toString('utf8'));
        if (!m) return null;
        gitdir = await realpath(isAbsolute(m[1]) ? m[1] : join(reel, m[1]));
        if (!sous(gitdir, racines)) return null;
      } finally {
        await f.close();
      }
    }
    return (await stat(join(gitdir, 'logs', 'HEAD'))).mtimeMs;
  } catch {
    return null;
  }
}

// Fichier écrit le plus récemment sous des dossiers (largeur d'abord, ni `.git` ni `node_modules`, pas de lien suivi) ;
// dernier recours avant une alerte, donc borné. S'arrête dès qu'un fichier est plus récent que `assez`.
// ponytail: 5 000 entrées au plus, un fichier profond peut échapper ; relever la borne ou passer à un parcours git si besoin.
const MAX_ENTREES_PARCOURS = 5000;
async function dernierFichier(dossiers: string[], racines: string[], assez: number): Promise<number | null> {
  let meilleur: number | null = null;
  let vus = 0;
  const file: string[] = [];
  for (const d of dossiers) {
    try {
      const reel = await realpath(d);
      if (isAbsolute(d) && sous(reel, racines)) file.push(reel);
    } catch {
      /* dossier absent : rien à parcourir */
    }
  }
  while (file.length && vus < MAX_ENTREES_PARCOURS) {
    const dir = file.shift()!;
    let entrees;
    try {
      entrees = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entrees) {
      if (vus++ >= MAX_ENTREES_PARCOURS) break;
      if (e.isDirectory()) {
        if (e.name !== '.git' && e.name !== 'node_modules') file.push(join(dir, e.name));
      } else if (e.isFile()) {
        try {
          const t = (await stat(join(dir, e.name))).mtimeMs;
          if (meilleur === null || t > meilleur) meilleur = t;
          if (t >= assez) return meilleur;
        } catch {
          /* fichier disparu entre-temps */
        }
      }
    }
  }
  return meilleur;
}

// Beads ouverts d'un statut, toutes les pages (`next_cursor`), bornées.
async function beadsDe(b: string, statut: string, g: (u: string) => Promise<Json>): Promise<Bead[]> {
  const out: Bead[] = [];
  let cursor = '';
  for (let p = 0; p < MAX_PAGES; p++) {
    const j = await g(`${b}/beads?status=${statut}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    out.push(...(items(j) as unknown as Bead[]));
    cursor = typeof j.next_cursor === 'string' ? j.next_cursor : '';
    if (!cursor) break;
  }
  return out;
}

// Événements d'étape du plus récent au plus ancien, jusqu'au `seq` déjà vu (premier passage : 48 h).
async function lireEvenements(b: string, etat: EtatChaines, g: (u: string) => Promise<Json>, maintenant: number) {
  for (const type of TYPES_EVENEMENTS) {
    const vu = etat.seq.get(type) ?? 0;
    let cursor = '';
    for (let p = 0; p < MAX_PAGES_EVENEMENTS; p++) {
      const q = cursor ? `cursor=${encodeURIComponent(cursor)}` : vu ? '' : 'since=48h';
      const evs = await g(`${b}/events?type=${type}&limit=1000${q ? `&${q}` : ''}`);
      const page = items(evs);
      etat.seq.set(type, Math.max(etat.seq.get(type) ?? 0, indexerEvenements(page, etat.temps)));
      cursor = typeof evs.next_cursor === 'string' ? evs.next_cursor : '';
      const plusAncien = Math.min(...page.map((e) => (typeof e.seq === 'number' ? e.seq : Infinity)));
      if (!cursor || !page.length || plusAncien <= vu) break;
    }
  }
  const limite = maintenant - GARDE_EVENEMENTS_MS;
  for (const [id, t] of etat.temps.bead) if (Math.max(t.debut ?? 0, t.fin ?? 0) < limite) etat.temps.bead.delete(id);
  for (const [id, ts] of etat.temps.run) if (ts < limite) etat.temps.run.delete(id);
}

const num = (v: unknown, defaut: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : defaut);
// `chaines_fermees_heures` (#38) : un nombre d'heures ≥ 0, sinon null (sans limite).
const heures = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : null);

// Table des phases : celle du code, complétée formule par formule par `city.phases` (valeurs hors PHASES ignorées).
function tablePhases(extra: unknown): Record<string, Record<string, Phase>> {
  const table: Record<string, Record<string, Phase>> = Object.fromEntries(Object.entries(TABLE_PHASES).map(([f, t]) => [f, { ...t }]));
  if (extra && typeof extra === 'object') {
    for (const [f, t] of Object.entries(extra as Json)) {
      if (!t || typeof t !== 'object') continue;
      for (const [etape, phase] of Object.entries(t as Json)) if ((PHASES as readonly unknown[]).includes(phase)) (table[f] ??= {})[etape] = phase as Phase;
    }
  }
  return table;
}

// Lecture qui dégrade : un échec note `quoi` dans `lacunes` (jamais l'erreur, donc jamais une URL) et rend `defaut`.
const tenteDans =
  (lacunes: string[]) =>
  async <T>(quoi: string, f: () => Promise<T>, defaut: T): Promise<T> => {
    try {
      return await f();
    } catch {
      lacunes.push(quoi);
      return defaut;
    }
  };

// GET seulement. Une erreur de `/status` ou des beads ouverts fait lever la source (le cœur garde les dernières
// données) ; `/runs`, une racine, les attentes, les événements et le mail dégradent : `lacunes` les nomme.
// `o.sessions` : les sessions vues au dernier passage de la source `etat` (journaux compris), partagées par `sources()` ;
// vide au tout premier passage, et jusqu'à 15 s en retard : la chaîne n'a alors pas de suivi de session, rien de plus.
// Les livrables que cherche le lecteur dans le dossier d'une tâche : nom d'affichage → nom de fichier.
export const LIVRABLES_DOSSIER: readonly (readonly [string, string])[] = [['consigne', 'consigne.md'], ['ticket', 'ticket.md'], ['plan', 'plan.md'], ['relecture du plan', 'relecture-plan.md'], ['rapport', 'rapport.md'], ['relecture', 'relecture.md']];
export type Resoudre = (chemins: string[]) => Promise<{ brut?: string; chemin: string }[]>;
export const ancreDocument = (chemin: string) => `#documents/${encodeURIComponent(chemin)}`;

// Résolus en UN appel par chaîne ouverte : seuls les chemins que le lecteur retient (sous une racine déclarée, fichier
// ordinaire, pas un secret) donnent un lien. Module absent, racines vides ou échec : `[]`, sans journal ni lacune.
// Le lecteur de documents est un autre module : absent ou en panne, on ne le redemande pas à chaque passage pendant 30 s.
let documentsAbsentJusqua = 0;
export async function resoudreDocuments(ctx: Pick<Contexte, 'commande'>, chemins: string[]): Promise<{ brut?: string; chemin: string }[]> {
  if (Date.now() < documentsAbsentJusqua) throw new Error('lecteur absent');
  try {
    return (await ctx.commande('documents.resoudre', { chemins })) as { brut?: string; chemin: string }[];
  } catch (e) {
    documentsAbsentJusqua = Date.now() + 30_000;
    throw e;
  }
}

export async function livrablesDe(resoudre: Resoudre, candidats: readonly (readonly [string, string])[]): Promise<Livrable[]> {
  const chemins = [...new Set(candidats.map(([, c]) => c).filter((c) => c && isAbsolute(c) && !c.includes('\0')))];
  if (chemins.length === 0) return [];
  let retenus: { brut?: string; chemin: string }[];
  try {
    retenus = await resoudre(chemins);
  } catch {
    return [];
  }
  if (!Array.isArray(retenus)) return [];
  const out: Livrable[] = [];
  const vus = new Set<string>();
  for (const [nom, c] of candidats) {
    const r = retenus.find((x) => x && x.brut === c && typeof x.chemin === 'string');
    if (r && !vus.has(r.chemin)) {
      vus.add(r.chemin);
      out.push({ nom, lien: ancreDocument(r.chemin) });
    }
  }
  return out;
}

// #94 : ce que la lecture des chaînes sait des maires. `projets` (ceux du cœur) : au moins deux identités = mode plusieurs maires (D-1) ;
// `journal` reçoit la ligne d'une chaîne sans projet, `deja` est l'ensemble des chaînes déjà signalées (neuf à chaque chargement).
export interface OptionsMaires {
  projets?: readonly ProjetLu[];
  journal?: (ligne: string) => void;
  deja?: Set<string>;
  // reçoit, à chaque lecture, la table `id de chaîne → maire` (vide à un seul maire) : elle ne part jamais vers la page (F-2)
  surChaines?: (table: ReadonlyMap<string, AdresseQuestion>) => void;
}

// Le maire d'une chaîne : une seule règle, pour la question de la chaîne et pour la table `id → maire` (F-2).
const maireDeChaine = (c: Chaine | undefined, projets: readonly ProjetLu[]) => deChaine(c?.lanceur ?? null, c?.rig ?? null, projets);

// `id de chaîne → maire`, à plusieurs maires seulement ; une chaîne sans identité exploitable n'a pas d'entrée.
export function adressesChainesDe(chaines: readonly Chaine[], projets: readonly ProjetLu[]): Map<string, AdresseQuestion> {
  const t = new Map<string, AdresseQuestion>();
  if (!plusieurs(projets)) return t;
  for (const c of chaines) {
    const m = maireDeChaine(c, projets);
    if (m.identite !== null) t.set(c.id, { maire: m.identite, maireParDefaut: m.parDefaut });
  }
  return t;
}

// La question d'une chaîne va au maire qui l'a lancée (BR-26 à BR-29). Un seul maire (ou aucun) : la liste est rendue telle quelle,
// sans aucun champ nouveau (D-1). Plusieurs : `maire` et `maireParDefaut` sur chaque question, une ligne de journal par chaîne
// sans projet et par chargement (ni valeur de config ni texte : l'identifiant de la chaîne seulement).
export function adresserQuestions(qs: Question[], chaines: readonly Chaine[], o: OptionsMaires = {}): Question[] {
  const projets = o.projets ?? [];
  if (!plusieurs(projets)) return qs;
  const parId = new Map(chaines.map((c) => [c.id, c]));
  return qs.map((q) => {
    const c = parId.get(q.chaine);
    const m = maireDeChaine(c, projets);
    if (m.identite === null) return q;
    if (m.sansProjet && c && o.journal && !(o.deja ?? new Set<string>()).has(c.id)) {
      o.deja?.add(c.id);
      o.journal(ligneChaineSansProjet(c.id));
    }
    return { ...q, maire: m.identite, maireParDefaut: m.parDefaut };
  });
}
export const ligneChaineSansProjet = (id: string): string => `city : chaîne ${String(id).replace(RE_CTRL, ' ').slice(0, 64)} sans projet : question adressée au premier maire`;

export async function lireChaines(
  c: ConfigChaines,
  etat: EtatChaines,
  o: { signal?: AbortSignal; timeoutMs?: number; maintenant?: number; sessions?: SessionSuivie[]; resoudre?: Resoudre; status?: LecteurStatus; table?: TableRigs; maires?: OptionsMaires } = {},
) {
  const rigProjet = o.table ?? tableRigs();
  const maintenant = o.maintenant ?? Date.now();
  const delai = AbortSignal.timeout(60_000); // borne d'un passage entier : une API lente ne retarde pas les autres sources
  const signal = o.signal ? AbortSignal.any([o.signal, delai]) : delai;
  const g = (u: string) => lire(u, { ms: o.timeoutMs ?? 10_000, signal });
  const api = c.api.replace(/\/$/, '');
  const nom = c.city || cityQuiTourne(items(await g(`${api}/v0/cities`)));
  const b = `${api}/v0/city/${encodeURIComponent(nom)}`;
  const lacunes: string[] = [];
  const tente = tenteDans(lacunes);

  // 1-2. rigs (les chemins restent ici) et beads ouverts ; `/status` par le lecteur partagé (#80)
  const lu = await (o.status ?? lecteurStatus(c)).lire(`${b}/status`, { attenteMs: o.timeoutMs ?? 10_000, signal });
  if (lu.ancien) lacunes.push(LACUNE_STATUS);
  const status = lu.status;
  const racinesRigs: string[] = [];
  for (const r of Array.isArray(status.rig_details) ? (status.rig_details as Json[]) : []) {
    try {
      if (typeof r.path === 'string' && r.path) racinesRigs.push(await realpath(r.path));
    } catch {
      /* rig sans dossier lisible : aucune lecture de fichier sous lui */
    }
  }
  // le dossier d'une tâche et son worktree vivent sous le dossier de la city, pas sous un rig (#40)
  const racinesSuivi = [...racinesRigs];
  try {
    if (typeof status.path === 'string' && status.path) racinesSuivi.push(await realpath(status.path));
  } catch {
    /* city sans dossier lisible : seuls les rigs sont admis */
  }
  // dossiers déclarés en plus (#41) : un partage hors de la city ; un chemin non absolu ou illisible est noté, sans casser
  for (const d of Array.isArray(c.suivi_racines) ? c.suivi_racines : []) {
    try {
      if (typeof d !== 'string' || !isAbsolute(d) || d.includes('\0')) throw new Error();
      racinesSuivi.push(await realpath(d));
    } catch {
      if (!lacunes.includes('suivi_racines')) lacunes.push('suivi_racines');
    }
  }
  const ouverts = [...(await beadsDe(b, 'open', g)), ...(await beadsDe(b, 'in_progress', g))];
  const meta = (x: Bead) => x.metadata ?? {};
  const racinesOuvertes = ouverts.filter((x) => meta(x)['gc.kind'] === 'workflow' && !meta(x)['gc.drain_control_id']);
  // #97 : une racine de lot ouverte est reconnue sans aucune lecture ; son graphe ne sert à aucune chaîne
  for (const x of ouverts) if (meta(x)['gc.kind'] === 'workflow' && meta(x)['gc.drain_control_id']) garder(etat.lots, x.id, true, MAX_FERMEES);

  // 3. racines récentes (découverte seulement)
  const runs = await tente('runs', async () => {
    const j = await g(`${b}/runs?limit=${num(c.runs, 200)}`);
    return Array.isArray(j.runs) ? (j.runs as Json[]) : items(j); // Gas City 1.5.0 : `runs` ; `items` en repli
  }, [] as Json[]);
  const ids = [...new Set([...racinesOuvertes.map((x) => x.id), ...runs.map((r) => String(r.run_id ?? '')).filter(Boolean)])];

  // 4. graphes : une racine fermée n'est plus relue une fois toutes ses étapes fermées (#35 : workflow-finalize ferme la
  // racine avant de se fermer, et un graphe lu entre les deux figerait cette étape ouverte)
  const lus = await enVol(ids, EN_VOL, async (id) => {
    if (etat.lots.has(id)) return null; // racine de lot : jamais relue (#97)
    const connu = etat.fermees.get(id);
    if (connu) return connu;
    try {
      const j = await g(`${b}/beads/graph/${encodeURIComponent(id)}`);
      const racine = (j.root && typeof j.root === 'object' ? j.root : racinesOuvertes.find((x) => x.id === id)) as Bead | undefined;
      if (!racine || racine.id !== id) return null;
      if (meta(racine)['gc.drain_control_id']) {
        garder(etat.lots, id, true, MAX_FERMEES); // reconnue à la lecture : une seule fois (#97)
        return null;
      }
      const vu = { racine, graphe: { beads: (Array.isArray(j.beads) ? j.beads : []) as Bead[], deps: (Array.isArray(j.deps) ? j.deps : []) as Graphe['deps'] } };
      if (racine.status === 'closed' && vu.graphe.beads.every((x) => x.status === 'closed')) garder(etat.fermees, id, vu, MAX_FERMEES);
      return vu;
    } catch {
      if (!lacunes.includes('graphes')) lacunes.push('graphes');
      return null;
    }
  });
  // BR-009 : une racine fermée sans ticket n'est pas gardée ; une racine de lot (`gc.drain_control_id`), ouverte ou fermée, n'est pas une chaîne
  const table = tablePhases(c.phases);
  const sorties = lus
    .filter((x): x is NonNullable<typeof x> => !!x)
    .filter((x) => !meta(x.racine)['gc.drain_control_id'])
    .filter((x) => x.racine.status !== 'closed' || refTicket(x.racine));

  // 6. événements (avant les chaînes : elles en tirent leurs heures)
  await tente('evenements', () => lireEvenements(b, etat, g, maintenant), undefined);

  // premier calcul sans la suite, pour connaître les beads d'attente et les lots des chaînes gardées
  const calcul = (suite?: Suite) =>
    sorties
      .map((x) => chaine(x.racine, x.graphe, etat.temps, maintenant, table, suite))
      .sort((p, q) => (q.debut ?? 0) - (p.debut ?? 0))
      .slice(0, num(c.chaines, 20));
  const premier = calcul();
  const ouvertsParId = new Map(ouverts.map((x) => [x.id, x]));
  // 5. beads lus par id (attentes ; racines et ancres des lots absentes des ouverts) : un bead fermé n'est plus relu
  const parIds = async (ids: string[], quoi: string) =>
    (
      await enVol(ids, EN_VOL, async (id) => {
        const connu = etat.attentes.get(id);
        if (connu) return connu;
        try {
          const j = await g(`${b}/bead/${encodeURIComponent(id)}`);
          const bead = (typeof j.id === 'string' ? j : j.bead) as Bead | undefined;
          if (!bead || bead.id !== id) return null;
          if (bead.status === 'closed') garder(etat.attentes, id, bead, MAX_FERMEES);
          return bead;
        } catch {
          if (!lacunes.includes(quoi)) lacunes.push(quoi);
          return null;
        }
      })
    ).filter((x): x is Bead => !!x);
  const attentes = await parIds([...new Set(premier.flatMap((x) => x.attentes))], 'attentes');
  // lots : la racine do-work, et l'ancre quand la racine est absente ou que son titre ne porte pas `WI-n` (le titre du
  // lot vient alors de l'ancre) ; prises dans les ouverts, sinon lues par id (une fermée n'est lue qu'une fois)
  const lireLots = async (ids: string[]) => {
    const uniques = [...new Set(ids)].filter(Boolean);
    return [...uniques.flatMap((id) => ouvertsParId.get(id) ?? []), ...(await parIds(uniques.filter((id) => !ouvertsParId.has(id)), 'lots'))];
  };
  const lotsPremier = premier.flatMap((x) => (x.phases ?? []).flatMap((p) => p.lots ?? []));
  const racinesLots = await lireLots(lotsPremier.map((l) => l.id));
  const titrees = new Set(racinesLots.filter((x) => /^WI-\d+\b/.test(String(x.title ?? ''))).map((x) => x.id));
  const lots = [...racinesLots, ...(await lireLots(lotsPremier.filter((l) => !titrees.has(l.id)).map((l) => l.membre)))];
  const brutes = calcul({ attentes, ouverts, lots });
  const seuilMs = num(c.seuil_min, 20) * 60_000;
  const suivies = await enVol(brutes, EN_VOL, (ch) => suivre(ch));
  const chaines = o.resoudre ? await Promise.all(suivies.map((ch) => (ch.ouverte ? livrables(ch) : ch))) : suivies;

  // 6c. livrables ouvrables dans le lecteur de documents (#65) : consigne, plan, rapport… de la tâche, exigences et plan
  // de la chaîne. Rien ne part sans résolveur ; la vue ne porte que les liens que le lecteur a retenus.
  async function livrables(ch: Chaine): Promise<Chaine> {
    const racine = sorties.find((x) => x.racine.id === ch.id)?.racine;
    if (!racine || !o.resoudre) return ch;
    const m = meta(racine);
    const texte = (k: string) => (typeof m[k] === 'string' ? (m[k] as string) : '');
    const dossier = texte('gc.var.dossier');
    const artefacts = texte('gc.var.artifact_root');
    const candidats: [string, string][] = [
      ...(dossier ? LIVRABLES_DOSSIER.map(([nom, f]): [string, string] => [nom, join(dossier, f)]) : []),
      ['exigences', texte('gc.var.requirements_path') || (artefacts ? join(artefacts, 'requirements.md') : '')],
      ['plan de la chaîne', texte('gc.var.plan_path') || (artefacts ? join(artefacts, 'plan.md') : '')],
    ];
    return { ...ch, livrables: await livrablesDe(o.resoudre, candidats) };
  }

  // 6b. suivi des chaînes ouvertes (#40) : leur liste de points, les sessions qui les tiennent, et un mouvement qui compte
  // aussi le journal, les commandes qui tournent, la tête de branche et les fichiers écrits
  async function suivre(ch: Chaine): Promise<Chaine> {
    const racine = sorties.find((x) => x.racine.id === ch.id)?.racine;
    if (!racine || !ch.ouverte || !ch.enCours) return ch;
    const m = meta(racine);
    const dossier = typeof m['gc.var.dossier'] === 'string' ? (m['gc.var.dossier'] as string) : '';
    const worktree = typeof m['gc.var.worktree'] === 'string' ? (m['gc.var.worktree'] as string) : '';
    const sessions = sessionsDeChaine(new Set(ch.ids), ouverts, o.sessions ?? []).slice(0, 3);
    let avancement: Avancement | null = null;
    let maj: number | null = null;
    if (dossier) {
      // la liste d'une étape précédente n'est pas la sienne : seulement un fichier écrit depuis le début de l'étape en cours
      const lu = await lireConfineInfo(join(dossier, 'avancement.md'), racinesSuivi, etat.textes);
      const a = lu ? lireAvancement(lu.texte) : null;
      if (lu && a && (ch.enCours.depuis == null || lu.mtime >= ch.enCours.depuis)) [avancement, maj] = [a, lu.mtime];
    } else if (ch.phases?.find((p) => p.nom === 'Implémentation')?.etat === 'en_cours') {
      avancement = avancementLots(ch.phases.find((p) => p.nom === 'Implémentation'));
    }
    const tete = worktree ? await mouvementTete(worktree, racinesSuivi) : null;
    const journaux = sessions.map((s) => s.journal);
    let { mouvement, actif } = mouvementDe(ch.mouvement, { journaux, tete, maintenant });
    if (!actif && (dossier || worktree) && (mouvement == null || maintenant - mouvement > seuilMs)) {
      ({ mouvement, actif } = mouvementDe(mouvement, { journaux, fichier: await dernierFichier([dossier, worktree].filter(Boolean), racinesSuivi, maintenant - seuilMs), maintenant }));
    }
    return { ...ch, mouvement, actif, suivi: { avancement, maj, sessions: sessions.map((s) => ({ id: s.id, journal: s.journal })) } };
  }

  // 7. mail (le corps reste ici, sauf l'extrait d'une question retenue)
  const mails = await tente('mail', async () => items(await g(`${b}/mail?status=all`)), [] as Json[]);

  // 8. textes des chaînes ouvertes
  const textes = new Map<string, Textes>();
  for (const x of sorties) {
    const m = meta(x.racine);
    if (x.racine.status === 'closed') continue;
    const racine = typeof m['gc.var.artifact_root'] === 'string' ? (m['gc.var.artifact_root'] as string) : '';
    const chemin = (cle: string, defaut: string) => (typeof m[cle] === 'string' && m[cle] ? (m[cle] as string) : racine ? join(racine, defaut) : '');
    textes.set(x.racine.id, {
      exigences: await lireConfine(chemin('gc.var.requirements_path', 'requirements.md'), racinesRigs, etat.textes),
      plan: await lireConfine(chemin('gc.var.plan_path', 'plan.md'), racinesRigs, etat.textes),
    });
  }

  // 9. vue publiée : aucun chemin, hors les liens que le lecteur de documents a retenus (`livrables`)
  const dashboard = c.dashboard ? c.dashboard.replace(/\/?$/, '/') : '';
  o.maires?.surChaines?.(adressesChainesDe(chaines, o.maires.projets ?? []));
  return {
    now: maintenant,
    city: nom,
    dashboard: c.dashboard,
    tickets: c.tickets || null,
    fermees_heures: heures(c.chaines_fermees_heures),
    chaines: chaines.map(({ lanceur: _lanceur, ...x }) => ({ ...x, projet: rigProjet(x.rig), lien: dashboard ? `${dashboard}city/${encodeURIComponent(nom)}/runs/${encodeURIComponent(x.id)}` : null })),
    file: file(chaines, ouverts, attentes),
    questions: adresserQuestions(questions(chaines, mails, textes, { maintenant, seuilMs: num(c.seuil_min, 20) * 60_000, destinataires: Array.isArray(c.destinataires) ? c.destinataires.map(String) : undefined }), chaines, o.maires),
    lacunes,
  };
}

// ------------------------------------------------------------------------------------------------ orders (#22)

export interface ConfigOrders {
  api: string;
  city: string;
  orders_city: string[];
  orders_roles: Record<string, string>;
  prise: string;
  orders_prises: number;
  status_cadence?: unknown;
  status_delai?: unknown;
}

// Ce qui survit d'un cycle à l'autre : les prises gardées (24 h, aussi écrites dans le dossier d'état de l'instance),
// si ce fichier a été lu, si le rattrapage du premier cycle est fait, et la dernière écriture (pour n'écrire que sur changement).
export interface EtatOrders {
  prises: Prise[];
  charge: boolean;
  rattrape: boolean;
  ecrit: string;
}
export const nouvelEtatOrders = (): EtatOrders => ({ prises: [], charge: false, rattrape: false, ecrit: '' });

const MAX_PAGES_RATTRAPAGE = 5;
const MAX_RELECTURES = 20;
const GARDE_PRISES_MS = 24 * 3600_000;
const STATUTS_PRISE = ['open', 'in_progress', 'closed'];

const fichierPrises = (ctx: Pick<Contexte, 'instance'>) => (ctx.instance.etat ? join(ctx.instance.etat, 'orders', 'prises.json') : '');
const nb = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const ch = (v: unknown) => (typeof v === 'string' ? v : null);

// Fichier absent, illisible ou abîmé : on repart de zéro. Seuls les champs d'une Prise sont repris.
async function lirePrises(fichier: string): Promise<Prise[]> {
  try {
    const j: unknown = JSON.parse(await readFile(fichier, 'utf8'));
    if (!Array.isArray(j)) return [];
    const out: Prise[] = [];
    for (const x of j as Json[]) {
      const [bead, ref, titre, a] = [ch(x?.bead), ch(x?.ref), ch(x?.titre), nb(x?.a)];
      if (!bead || !ref || titre === null || a === null || !STATUTS_PRISE.includes(x.statut as string)) continue;
      out.push({ bead, ref, titre, a, statut: x.statut as Prise['statut'], ferme_a: nb(x.ferme_a), ...(ch(x.order) !== null && { order: ch(x.order) as string }) });
    }
    return out;
  } catch {
    return [];
  }
}

async function ecrirePrises(fichier: string, prises: Prise[]) {
  await mkdir(join(fichier, '..'), { recursive: true });
  const tmp = `${fichier}.tmp`;
  await writeFile(tmp, JSON.stringify(prises));
  await rename(tmp, fichier);
}

// GET seulement. Une erreur de `/orders` fait lever la source (le cœur garde les dernières données) ; le contrôle, un
// historique, les rigs, les beads et la relecture d'une prise dégradent : `lacunes` les nomme (jamais une URL).
export async function lireOrders(
  c: ConfigOrders,
  etat: EtatOrders,
  ctx: Pick<Contexte, 'instance'>,
  o: { signal?: AbortSignal; timeoutMs?: number; maintenant?: number; prise?: RegExp; status?: LecteurStatus; table?: TableRigs } = {},
) {
  const maintenant = o.maintenant ?? Date.now();
  const re = o.prise ?? compilerPrise(c.prise);
  const delai = AbortSignal.timeout(60_000);
  const signal = o.signal ? AbortSignal.any([o.signal, delai]) : delai;
  const g = (u: string) => lire(u, { ms: o.timeoutMs ?? 10_000, signal });
  const api = c.api.replace(/\/$/, '');
  const nom = c.city || cityQuiTourne(items(await g(`${api}/v0/cities`)));
  const b = `${api}/v0/city/${encodeURIComponent(nom)}`;
  const lacunes: string[] = [];
  const tente = tenteDans(lacunes);
  const ordersCity = Array.isArray(c.orders_city) ? c.orders_city.map(String) : [];
  let complet = true; // le rattrapage n'est acquis que si toutes les lectures de beads ont réussi

  // 0. prises du cycle précédent (ou du fichier, au premier cycle)
  const fichier = fichierPrises(ctx);
  if (!etat.charge) {
    if (fichier) etat.prises = await lirePrises(fichier);
    etat.charge = true;
  }

  // 1-2. orders (lève) et contrôles
  const liste = await g(`${b}/orders`);
  const orders = Array.isArray(liste.orders) ? (liste.orders as Json[]) : items(liste);
  const verifs = await tente('controle', async () => {
    const j = await g(`${b}/orders/check`);
    return Array.isArray(j.checks) ? (j.checks as Json[]) : items(j);
  }, null);

  // 3. historique des seuls orders de la city
  const cle = (x: Json) => String(x.scoped_name ?? x.name);
  const deLaCity = orders.filter((x) => famille(x, ordersCity) === 'city');
  const historiques = new Map<string, number[] | null>();
  await enVol(deLaCity, EN_VOL, async (x) => {
    historiques.set(
      cle(x),
      await tente(`historique ${String(x.name ?? cle(x)).slice(0, 200)}`, async () => {
        const j = await g(`${b}/orders/history?scoped_name=${encodeURIComponent(cle(x))}&limit=100`);
        const entrees = Array.isArray(j.entries) ? (j.entries as Json[]) : items(j);
        return entrees.map((e) => Date.parse(String(e.created_at))).filter(Number.isFinite);
      }, null),
    );
  });

  // 4. beads des rigs : une page fermée (rattrapage : jusqu'à 5 pages tant que la plus ancienne a moins de 24 h),
  // une page ouverte, une page en cours
  const limite = num(c.orders_prises, 100);
  const rigs = await tente('rigs', async () => {
    const lu = await (o.status ?? lecteurStatus(c)).lire(`${b}/status`, { attenteMs: o.timeoutMs ?? 10_000, signal });
    if (lu.ancien) lacunes.push(LACUNE_STATUS);
    const st = lu.status;
    return (Array.isArray(st.rig_details) ? (st.rig_details as Json[]) : []).map((r) => String(r.name ?? '')).filter(Boolean);
  }, null);
  if (rigs === null) complet = false;
  const beads: Json[] = [];
  const page = async (rig: string, statut: string, cursor: string) => {
    const j = await g(`${b}/beads?status=${statut}&rig=${encodeURIComponent(rig)}&limit=${limite}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`);
    return { liste: items(j), suite: typeof j.next_cursor === 'string' ? j.next_cursor : '' };
  };
  await enVol(rigs ?? [], EN_VOL, async (rig) => {
    for (const statut of ['closed', 'open', 'in_progress']) {
      const ok = await tente(`beads ${rig}`, async () => {
        let cursor = '';
        for (let p = 0; p < (statut === 'closed' && !etat.rattrape ? MAX_PAGES_RATTRAPAGE : 1); p++) {
          const { liste: pg, suite } = await page(rig, statut, cursor);
          beads.push(...pg);
          const plusAncien = Math.min(...pg.map((x) => Date.parse(String(x.created_at))).filter(Number.isFinite));
          if (!suite || !pg.length || !(plusAncien >= maintenant - GARDE_PRISES_MS)) break;
          cursor = suite;
        }
        return true;
      }, false);
      if (!ok) complet = false;
    }
  });
  if (complet) etat.rattrape = true;

  // 5. reconnaître et attribuer. Une prise sans passage (EX-010) n'est pas gardée, sauf si on la connaît déjà : une
  // prise de moins de 120 s n'est pas retenue, le cycle suivant la relit dans les listes et voit alors son passage.
  const passages = new Map([...historiques].filter((e): e is [string, number[]] => e[1] !== null));
  const connues = new Map(etat.prises.map((p) => [p.bead, p]));
  const vus = new Set<string>();
  const vues: Prise[] = [];
  const voir = (x: Json) => {
    const p = reconnaitre(x, re);
    if (!p) return;
    vus.add(p.bead);
    const order = attribuer(p, passages);
    if (order !== null) vues.push({ ...p, order });
    else if (connues.has(p.bead)) vues.push(p);
  };
  for (const x of beads) voir(x);

  // une prise gardée encore ouverte, absente des listes de ce cycle : relue par son id (borne : moins de 24 h)
  const absentes = etat.prises.filter((p) => p.statut !== 'closed' && !vus.has(p.bead) && p.a >= maintenant - GARDE_PRISES_MS).slice(0, MAX_RELECTURES);
  await enVol(absentes, EN_VOL, async (p) => {
    const x = await tente('prises', async () => {
      const j = await g(`${b}/bead/${encodeURIComponent(p.bead)}`);
      return (typeof j.id === 'string' ? j : (j.bead as Json | undefined)) ?? null;
    }, null);
    if (x && x.id === p.bead) voir(x);
  });

  // 6. fusion et persistance (écriture atomique, sur changement seulement ; hors instance : en mémoire)
  etat.prises = fusionner(etat.prises, vues, maintenant);
  const contenu = JSON.stringify(etat.prises);
  if (fichier && contenu !== etat.ecrit) {
    try {
      await ecrirePrises(fichier, etat.prises);
      etat.ecrit = contenu;
    } catch {
      lacunes.push('persistance');
    }
  }

  // 7. vue publiée : aucun exec, aucun chemin
  return {
    now: maintenant,
    city: nom,
    ...vueOrders(orders, verifs ?? [], etat.prises, { ordersCity, roles: tableRoles(c.orders_roles), historiques, controle: verifs !== null, table: o.table }),
    lacunes: [...new Set(lacunes)],
  };
}

// Schéma du champ `maire` (copie du motif du module maire : un module n'importe rien d'un autre) ; la grammaire vient de maires.ts.
const S_MAIRE = { type: 'string', maxLength: 49, pattern: RE_IDENTITE.source } as const;

const VEILLE_MS = 50;
const RE_CTRL = /[\x00-\x1f\x7f]+/g;
const MAX_REPONSE = 18000; // laisse sous les 20 000 de maire.envoyer l'en-tête du relais (200 + 200 + 500 au plus)

export function racineFils(ctx: Pick<Contexte, 'instance'>): string {
  if (!ctx.instance.etat) throw new Error("dossier d'état de l'instance inconnu : les fils des questions n'ont nulle part où vivre");
  return join(ctx.instance.etat, 'questions');
}

// Dans l'en-tête du relais, ni caractère de contrôle ni « ] » : le maire lit le préfixe jusqu'au premier « ] ».
const entete = (s: string) => s.replace(RE_CTRL, ' ').replace(/\]/g, ')').trim();

// La réponse du user est relayée au maire comme un message du panneau (maire.envoyer : mêmes
// règles, 409 si une question est ouverte), puis écrite au fil, toujours : le fil est la trace
// du user, même quand le maire a déjà répondu à la main.
//
// #94 (D-9), plusieurs maires : la réponse va au maire de la question. La source `chaines` tient une table `clé → maire` (remplacée
// à chaque lecture) ; l'identité que la page envoie est rejugée contre `ctx.projets` (`404 maire inconnu`), la table fait foi
// quand elle connaît la question (`409` si la page en désigne un autre), sinon l'identité de la page sert, sinon `400`. Un seul
// maire : `maire.envoyer` sans champ, comme avant.
export interface AdresseQuestion {
  maire: string;
  maireParDefaut: boolean;
}
let adresses: ReadonlyMap<string, AdresseQuestion> = new Map();
export const poserAdresses = (table: ReadonlyMap<string, AdresseQuestion>): void => {
  adresses = table;
};
// #94 (F-2) : la page fabrique elle-même les questions de décision de ticket (`decision:<ref>:<id de chaîne>`), que la source
// `chaines` ne publie pas : le maire de la chaîne retenue vient de cette seconde table (`id de chaîne → maire`), remplacée en
// entier à chaque lecture comme `adresses`. Une chaîne inconnue de la table n'a pas d'adresse : on ne la devine pas.
let adressesChaines: ReadonlyMap<string, AdresseQuestion> = new Map();
export const poserAdressesChaines = (table: ReadonlyMap<string, AdresseQuestion>): void => {
  adressesChaines = table;
};
// La chaîne d'une clé de décision : le dernier segment après « : » (une chaîne dont l'id porte « : » n'est pas déduite).
function chaineDeDecision(cle: string): string | undefined {
  if (!cle.startsWith('decision:')) return undefined;
  const cid = cle.slice(cle.lastIndexOf(':') + 1);
  return cid === '' ? undefined : cid;
}
export const adressesDe = (qs: readonly Question[]): Map<string, AdresseQuestion> =>
  new Map(qs.flatMap((q): [string, AdresseQuestion][] => (typeof q.maire === 'string' ? [[q.cle, { maire: q.maire, maireParDefaut: q.maireParDefaut === true }]] : [])));

export async function relayer(
  ctx: Pick<Contexte, 'instance' | 'commande'> & { projets?: readonly ProjetLu[] },
  { cle, texte, chaine: lot, question, maire: page }: { cle: string; texte: string; chaine: string; question: string; maire?: string },
  table: ReadonlyMap<string, AdresseQuestion> = adresses,
  tableChaines: ReadonlyMap<string, AdresseQuestion> = adressesChaines,
): Promise<{ relaye: true }> {
  const rac = racineFils(ctx);
  if (!texte.trim()) throw new Error('400 réponse vide');
  try {
    nomFil(cle);
  } catch (e) {
    throw new Error(`400 ${(e as Error).message}`);
  }
  const projets = ctx.projets ?? [];
  const plusieursMaires = plusieurs(projets);
  // l'identité envoyée par la page est toujours rejugée, même avec un seul maire (rien n'en part alors)
  if (page !== undefined && (decouper(page) === null || !connue(page, projets))) throw new Error('404 maire inconnu');
  let cible: string | undefined;
  if (plusieursMaires) {
    const cid = chaineDeDecision(cle);
    const connu = table.get(cle) ?? (cid === undefined ? undefined : tableChaines.get(cid));
    if (connu !== undefined) {
      if (page !== undefined && page !== connu.maire) throw new Error('409 cette question est adressée à un autre maire');
      if (!connue(connu.maire, projets)) throw new Error('404 maire inconnu');
      cible = connu.maire;
    } else cible = page;
    if (cible === undefined) throw new Error('400 champ maire requis : plusieurs maires configurés');
  }
  const message = `[Question ${cle} · ${entete(lot)} « ${entete(question)} »] ${texte.trim()}`;
  if (texte.length > MAX_REPONSE || message.length > 20000) throw new Error('400 réponse trop longue');
  try {
    await ctx.commande('maire.envoyer', cible === undefined ? { message } : { message, maire: cible });
  } catch (e) {
    if (/^409\b/.test((e as Error).message)) throw new Error("409 le maire attend déjà une réponse dans son panneau : réponds-y d'abord");
    throw e;
  }
  try {
    ajouter(rac, cle, 'user', texte, cible === undefined ? {} : { maire: cible });
  } catch (e) {
    throw new Error(`500 relayé au maire, mais pas écrit dans le fil : ${(e as Error).message}`);
  }
  return { relaye: true };
}

// Le fichier d'état des lots (gc-cockpit#36). Aucun chemin ne part vers la page : un fichier absent ou illisible lève
// avec un message qui ne le nomme pas.
export async function lireEtatLots(c: { lots_fichier?: unknown }, maintenant = Date.now(), table?: TableRigs): Promise<VueLots> {
  const f = typeof c.lots_fichier === 'string' ? c.lots_fichier.trim() : '';
  if (!f) return { configure: false, now: maintenant, maj: null, lots: [], ecartes: 0 };
  let s;
  try {
    s = await stat(f);
  } catch {
    throw new Error('fichier des lots introuvable');
  }
  if (s.size > MAX_OCTETS) throw new Error(`fichier des lots trop gros : ${s.size} octets, au plus ${MAX_OCTETS}`);
  let brut: unknown;
  try {
    brut = JSON.parse(await readFile(f, 'utf8'));
  } catch {
    throw new Error('fichier des lots illisible : du JSON est attendu');
  }
  const v = lotsDe(brut, table);
  return { configure: true, now: maintenant, maj: v.maj ?? s.mtimeMs, lots: v.lots, ecartes: v.ecartes };
}

export default {
  nom: 'city',
  defauts: {
    api: 'http://127.0.0.1:8372',
    city: '',
    dashboard: 'http://localhost:8372/',
    runs: 200, // racines récentes consultées
    chaines: 20, // plafond affiché
    phases: {}, // complète la table des phases, formule par formule : { "<formule>": { "<étape>": "<phase>" } }
    destinataires: ['mayor', 'human'], // à qui s'adresse un mail qui vaut une question
    seuil_min: 20, // minutes sans mouvement avant « coincée »
    tickets: 'tickets.donnees', // sujet de la page qui dit quels tickets sont ouverts
    chaines_fermees_heures: null, // heures pendant lesquelles une chaîne finie reste visible si son ticket est ouvert ; null : sans limite, 0 : elle sort à sa fin
    etat_cadence: 15, // secondes entre deux lectures de l'onglet City (status, sessions, beads, mail), et le temps accordé à chacune (pour status : le temps d'attente)
    status_cadence: 30, // secondes pendant lesquelles une réponse de /status sert sans requête, et pause après un échec (#80)
    status_delai: 120, // secondes accordées à une lecture de /status, quelle que soit la source qui l'attend (#80)
    suivi_racines: [], // chemins absolus où lire aussi avancement.md et le worktree d'une chaîne, en plus de la city et des rigs (#41)
    journaux_dossier: '', // transcriptions des sessions Claude Code ; vide : $CLAUDE_CONFIG_DIR/projects, sinon ~/.claude/projects (lecture seule)
    orders_cadence: 30, // secondes entre deux lectures des orders
    orders_city: [], // noms d'orders à ranger parmi ceux de la city quel que soit leur exec
    orders_roles: {}, // complète la table des rôles des orders du pack : { "<order>": "sante|menage|base|evenement|autres" }
    prise: PRISE_DEFAUT, // titre du bead d'une prise : deux groupes, la référence du ticket puis son titre
    orders_prises: 100, // beads lus par page et par rig pour reconnaître les prises
    lots_fichier: '', // fichier d'état des lots, tenu par la city (JSON, lots.ts) ; vide : pas de section Lots
    lots_cadence: 30, // secondes entre deux lectures de ce fichier
  },
  sujets: { fils: { genre: 'etat' } },
  commandes: {
    repondre: {
      schema: {
        type: 'object',
        properties: {
          cle: { type: 'string', pattern: RE_CLE.source },
          texte: { type: 'string', minLength: 1, maxLength: MAX_REPONSE },
          chaine: { type: 'string', maxLength: 200 },
          question: { type: 'string', maxLength: 500 },
          maire: S_MAIRE, // #94 : facultatif ; la page l'envoie quand la question en porte un
        },
        required: ['cle', 'texte', 'chaine', 'question'],
        additionalProperties: false,
      },
      traiter: (args: { cle: string; texte: string; chaine: string; question: string; maire?: string }, ctx) => relayer(ctx, args),
    },
  },
  demarrer(ctx) {
    let sig: string | undefined;
    let rev = 0;
    const veiller = () => {
      if (ctx.signal.aborted) return;
      try {
        const rac = racineFils(ctx);
        const s = signature(rac); // avant la lecture : un changement entre les deux sera revu
        if (s !== sig) {
          sig = s;
          ctx.publier('fils', { rev: ++rev, fils: publiable(rac) });
        }
      } catch (e) {
        if (sig !== 'erreur') ctx.publier('fils', { rev: ++rev, fils: {}, erreur: (e as Error).message });
        sig = 'erreur';
      }
      setTimeout(veiller, VEILLE_MS);
    };
    veiller();
  },
  sources: (config: Record<string, unknown>, projets?: readonly Projet[]) => { // `projets` absent : cœur d'avant #95, projet implicite
    const table = tableRigs(projets);
    const deja = new Set<string>(); // rigs sans projet déjà signalés : un par rig et par chargement (#95)
    const dejaChaines = new Set<string>(); // chaînes sans projet déjà signalées : une par chaîne et par chargement (#94)
    poserAdresses(new Map()); // la table des questions est neuve à chaque chargement (D-9)
    poserAdressesChaines(new Map());
    const chaines = nouvelEtat();
    const orders = nouvelEtatOrders();
    const status = lecteurStatus(config); // le seul lecteur de /status du module (#80), partagé par etat, chaines et orders
    const suivi = nouvelEtatSuivi(); // partagé par `etat` (qui lit /sessions et les transcriptions) et `chaines` (qui en relit le résultat)
    // `sources` ne lève jamais : une expression de prise invalide est gardée, la source `orders` la lève à chaque cycle
    let prise: RegExp | Error;
    try {
      prise = compilerPrise(config.prise);
    } catch (e) {
      prise = e as Error;
    }
    return [
      {
        nom: 'etat',
        libelle: 'City',
        cadence: num(config.etat_cadence, 15),
        lire: (ctx) => lireCity(ctx.config as { api: string; city: string; dashboard: string; etat_cadence?: unknown; journaux_dossier?: unknown }, suivi, status, { table, journal: ctx.journal, deja }),
      },
      {
        nom: 'chaines',
        libelle: 'Chaînes',
        cadence: 15,
        lire: async (ctx) => {
          const vue = await lireChaines(ctx.config as unknown as ConfigChaines, chaines, { signal: ctx.signal, sessions: suivi.sessions, resoudre: (chemins) => resoudreDocuments(ctx, chemins), status, table, maires: { projets, journal: ctx.journal, deja: dejaChaines, surChaines: poserAdressesChaines } });
          poserAdresses(adressesDe(vue.questions)); // remplacée en entier à chaque lecture
          return vue;
        },
      },
      {
        nom: 'orders',
        libelle: 'Orders',
        cadence: num(config.orders_cadence, 30),
        lire: async (ctx) => {
          if (prise instanceof Error) throw prise;
          return lireOrders(ctx.config as unknown as ConfigOrders, orders, ctx, { signal: ctx.signal, prise, status, table });
        },
      },
      {
        nom: 'lots',
        libelle: 'Lots',
        cadence: num(config.lots_cadence, 30),
        lire: (ctx) => lireEtatLots(ctx.config as { lots_fichier?: unknown }, Date.now(), table),
      },
    ];
  },
} satisfies ModuleServeur;
