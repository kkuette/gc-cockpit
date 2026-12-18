// Tâches de fond du maire, lues dans le transcript de sa session : commandes en arrière-plan, surveillances,
// sous-agents et workflows. Fonctions pures (`noter`, `taches`) et lectures bornées et confinées (fichiers de
// sortie, registre des sessions). Formes relevées sur Claude Code 2.1.306 et 2.1.321 ; toute ligne de forme inconnue est
// ignorée sans erreur. N'importe que `file.ts` : pas de cycle avec `maire.ts`.
import { closeSync, fstatSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { ecraser, lireFin } from './file.ts';

export type Sorte = 'commande' | 'surveillance' | 'sous-agent' | 'workflow';
export type EtatTache = 'en_cours' | 'finie' | 'echouee' | 'arretee' | 'expiree' | 'perdue';

// Une ligne du bloc (surveillances réarmées fusionnées).
export interface Tache {
  id: string; // identifiant de tâche du dernier armement
  sorte: Sorte;
  description: string; // description, sinon les 80 premiers caractères de la commande, sinon l'id
  etat: EtatTache;
  debut: number; // ms, premier armement
  fin?: number; // ms
  code?: number; // code de sortie annoncé par la notification
  armements?: number; // surveillance
  evenements?: number; // surveillance : total, sans l'avis d'expiration
  dernier?: { texte: string; a: number }; // surveillance : dernier événement
  agent?: string; // sous-agent : `subagent_type` du lancement, quand il le donne
  modele?: string; // sous-agent : `resolvedModel` du résultat, sinon `model` du lancement
  actions?: number; // sous-agent : outils appelés, compté dans son transcript par le serveur du maire (jamais par le relevé)
  parent?: string; // sous-agent lancé par un sous-agent : l'identifiant du parent (champ `agentId` de la ligne qui l'a lancé)
  sortieFichier?: string; // chemin annoncé par le transcript : JAMAIS publié (retiré par la vue)
}

// Ce qui part vers la page : la `Tache` sans le chemin annoncé, plus ce que le serveur du maire lit dans les fichiers
// de sortie : les dernières lignes (commande, surveillance) ou la dernière action d'un sous-agent, déjà mise en forme.
export type TacheVue = Omit<Tache, 'sortieFichier'> & { sortie?: string[]; action?: { nom: string; desc: string } | null };

interface Lancement {
  outil: string;
  description: string;
  commande: string;
  idTache: string; // TaskStop : input.task_id
  agent: string; // Agent : input.subagent_type
  modele: string; // Agent : input.model
  parent: string; // Agent lancé depuis le transcript d'un sous-agent : son `agentId`
  debut: number;
}
// La tâche telle que le relevé la tient : `commande` ne sert qu'à relier les réarmements d'une surveillance.
type Brute = Tache & { commande: string };

export interface Releve {
  lancements: Map<string, Lancement>; // par tool_use_id, jusqu'à la vue du résultat
  taches: Map<string, Brute>; // par identifiant de tâche
  parLancement: Map<string, string>; // tool_use_id → identifiant de tâche
  notifications: Map<string, { file: number; remise: number }>; // par contenu : lignes vues sur chaque voie
  // Fin notifiée d'une tâche pas encore connue, par identifiant de tâche : le lancement d'un enfant de sous-agent n'est lu qu'avec
  // le transcript de son parent, souvent après sa fin (relevé reconstruit, enfant très court). Appliquée à son lancement.
  attente: Map<string, { contenu: string; ts: number }>;
}

export const GARDE_MS = 7_200_000; // une tâche finie reste visible 2 h
export const REARMEMENT_MS = 120_000; // une surveillance lancée dans les 2 min d'une fin est un réarmement
export const MAX_LANCEMENTS = 200; // lancements sans résultat gardés : un maire de longue session n'en accumule pas
export const MAX_NOTIFICATIONS = 1000; // contenus gardés pour apparier les deux voies (quelques secondes d'écart)
export const MAX_ATTENTE = 200; // fins d'enfants en attente de leur lancement
export const MAX_FINIS = 100; // sous-agents finis gardés toute la session : les plus récents
const MAX_DESC = 200;
const MAX_EVENEMENT = 200;
const MAX_NOM = 64; // type d'agent, modèle

export const nouveauReleve = (): Releve => ({ lancements: new Map(), taches: new Map(), parLancement: new Map(), notifications: new Map(), attente: new Map() });

const RE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const RE_BASH = /Command running in background with ID: ([A-Za-z0-9_-]+)\. Output is being written to: (\S+?\.output)/;
const RE_MONITOR = /Monitor started \(task ([A-Za-z0-9_-]+)/;
const RE_WORKFLOW = /task[ _-]?id:?\s*([A-Za-z0-9_-]+)/i;
const RE_AGENT_ID = /agentId: ([A-Za-z0-9_-]+)/;
const RE_AGENT_SORTIE = /output_file: (\S+?\.output)/;
const RE_ARRET = /Successfully stopped task: ([A-Za-z0-9_-]+)/;
const RE_CODE = /\(exit code (-?\d+)\)/;

const objet = (x: unknown): Record<string, unknown> | null => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : null);
const chaine = (x: unknown): string => (typeof x === 'string' ? x : '');
const horodatage = (x: unknown): number => (typeof x === 'string' ? Date.parse(x) || 0 : 0);
const couper = (s: string, n: number): string => [...s].slice(0, n).join('');
const balise = (s: string, nom: string): string => new RegExp(`<${nom}>([\\s\\S]*?)</${nom}>`).exec(s)?.[1].trim() ?? '';

// Texte d'un tool_result : une chaîne, ou des blocs `text`. Tout autre contenu donne une chaîne vide.
function texteResultat(content: unknown): string {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map((b) => (objet(b)?.type === 'text' ? chaine(objet(b)?.text) : '')).join('\n');
}

function ajouter(r: Releve, t: Brute, idLancement: string): boolean {
  if (r.taches.has(t.id)) return false; // rejeu de la même ligne
  r.taches.set(t.id, t);
  r.parLancement.set(idLancement, t.id);
  const fin = t.parent ? r.attente.get(t.id) : undefined;
  if (fin) {
    r.attente.delete(t.id);
    notification(r, fin.contenu, fin.ts);
  }
  return true;
}

// Première fin notée gagne : une tâche finie, arrêtée ou expirée n'est pas réécrite.
function finir(t: Brute, etat: EtatTache, fin: number, code?: number): boolean {
  if (t.fin !== undefined) return false;
  t.etat = etat;
  t.fin = fin;
  if (code !== undefined) t.code = code;
  return true;
}

function lancements(r: Releve, ligne: Record<string, unknown>, ts: number): boolean {
  const contenu = objet(ligne.message)?.content;
  if (!Array.isArray(contenu)) return false;
  let change = false;
  for (const b of contenu) {
    const bloc = objet(b);
    const id = chaine(bloc?.id);
    const entree = objet(bloc?.input);
    if (bloc?.type !== 'tool_use' || !id || !entree) continue;
    const outil = chaine(bloc.name);
    // Agent : suivi quelle que soit l'entrée (2.1.321 lance en arrière-plan sans `run_in_background`) ; le résultat tranche.
    if (!(outil === 'Bash' || outil === 'Monitor' || outil === 'Workflow' || outil === 'TaskStop' || outil === 'Agent')) continue;
    // Une ligne de la conversation d'un sous-agent (`isSidechain`) porte son `agentId` : c'est le parent de ce qu'elle lance.
    const parent = ligne.isSidechain === true && RE_ID.test(chaine(ligne.agentId)) ? chaine(ligne.agentId) : '';
    r.lancements.set(id, { outil, description: chaine(entree.description), commande: chaine(entree.command), idTache: chaine(entree.task_id), parent, agent: couper(chaine(entree.subagent_type), MAX_NOM), modele: couper(chaine(entree.model), MAX_NOM), debut: ts });
    for (const vieux of r.lancements.keys()) {
      if (r.lancements.size <= MAX_LANCEMENTS) break;
      r.lancements.delete(vieux);
    }
    change = true;
  }
  return change;
}

function resultats(r: Releve, ligne: Record<string, unknown>, ts: number): boolean {
  const contenu = objet(ligne.message)?.content;
  if (!Array.isArray(contenu)) return false;
  const brut = objet(ligne.toolUseResult);
  let change = false;
  for (const b of contenu) {
    const bloc = objet(b);
    const idLancement = chaine(bloc?.tool_use_id);
    const l = r.lancements.get(idLancement);
    if (bloc?.type !== 'tool_result' || !l) continue;
    r.lancements.delete(idLancement); // le relevé ne grossit qu'avec les tâches réelles
    if (bloc.is_error === true) continue;
    const texte = texteResultat(bloc.content);
    const nouvelle = (sorte: Sorte, id: string, sortieFichier?: string, plus: Partial<Tache> = {}) =>
      ajouter(r, { id, sorte, description: l.description, commande: l.commande, etat: 'en_cours', debut: l.debut, ...(sortieFichier ? { sortieFichier } : {}), ...plus }, idLancement);
    if (l.outil === 'Bash') {
      const m = RE_BASH.exec(texte);
      if (m) change = nouvelle('commande', m[1], m[2]) || change;
    } else if (l.outil === 'Monitor') {
      const id = chaine(brut?.taskId) || (RE_MONITOR.exec(texte)?.[1] ?? '');
      const fichier = chaine(brut?.outputFile);
      if (RE_ID.test(id)) change = nouvelle('surveillance', id, fichier.endsWith('.output') ? fichier : undefined) || change;
    } else if (l.outil === 'Agent') {
      // Lancé en arrière-plan seulement si le résultat annonce l'identifiant ET le fichier de sortie : un résultat rendu
      // dans le tour n'a pas de fichier de sortie (et peut porter un agentId pour reprise).
      const id = chaine(brut?.agentId) || (RE_AGENT_ID.exec(texte)?.[1] ?? '');
      const fichier = chaine(brut?.outputFile) || (RE_AGENT_SORTIE.exec(texte)?.[1] ?? '');
      const modele = couper(chaine(brut?.resolvedModel), MAX_NOM) || l.modele; // une valeur absente est omise, jamais inventée
      if (RE_ID.test(id) && fichier.endsWith('.output')) change = nouvelle('sous-agent', id, fichier, { ...(l.agent ? { agent: l.agent } : {}), ...(modele ? { modele } : {}), ...(l.parent ? { parent: l.parent } : {}) }) || change;
    } else if (l.outil === 'Workflow') {
      const id = chaine(brut?.taskId) || (RE_WORKFLOW.exec(texte)?.[1] ?? '');
      if (RE_ID.test(id)) change = nouvelle('workflow', id) || change; // format non relevé : sans identifiant, ignoré
    } else if (l.outil === 'TaskStop' && texte.includes('Successfully stopped task')) {
      const t = r.taches.get(l.idTache || (RE_ARRET.exec(texte)?.[1] ?? ''));
      if (t) change = finir(t, 'arretee', ts) || change;
    }
  }
  return change;
}

// Une notification s'écrit deux fois au transcript, au même contenu : mise en file (`queue-operation` `enqueue`),
// puis remise au modèle (message `user` entre deux tours, pièce `queued_command` absorbée en plein tour). Le flux raw
// de Gas City ne rejoue que la remise : après un redémarrage du cockpit, c'est la seule trace (gc-cockpit#14).
function voieNotification(ligne: Record<string, unknown>): { voie: 'file' | 'remise'; contenu: string } | null {
  const piece = objet(ligne.attachment);
  let contenu = '';
  if (ligne.type === 'user') contenu = chaine(objet(ligne.message)?.content);
  else if (ligne.type === 'attachment' && piece?.type === 'queued_command') contenu = chaine(piece.prompt);
  else if (ligne.type === 'queue-operation' && ligne.operation === 'enqueue') contenu = chaine(ligne.content);
  if (!contenu.trimStart().startsWith('<task-notification>')) return null;
  return { voie: ligne.type === 'queue-operation' ? 'file' : 'remise', contenu };
}

// Un contenu ne compte que si sa voie en a vu plus que l'autre : la seconde trace d'une notification est ignorée,
// deux événements identiques restent deux.
function nouvelle(r: Releve, voie: 'file' | 'remise', contenu: string): boolean {
  const n = r.notifications.get(contenu) ?? { file: 0, remise: 0 };
  r.notifications.delete(contenu); // réinsérée en fin : les plus anciennes partent d'abord
  r.notifications.set(contenu, n);
  for (const vieux of r.notifications.keys()) {
    if (r.notifications.size <= MAX_NOTIFICATIONS) break;
    r.notifications.delete(vieux);
  }
  n[voie]++;
  return n[voie] > n[voie === 'file' ? 'remise' : 'file'];
}

function notification(r: Releve, contenu: string, ts: number): boolean {
  const t =r.taches.get(balise(contenu, 'task-id')) ?? r.taches.get(r.parLancement.get(balise(contenu, 'tool-use-id')) ?? '');
  if (!t) {
    const id = balise(contenu, 'task-id');
    if (RE_ID.test(id)) {
      r.attente.delete(id);
      r.attente.set(id, { contenu, ts });
      for (const vieux of r.attente.keys()) {
        if (r.attente.size <= MAX_ATTENTE) break;
        r.attente.delete(vieux);
      }
    }
    return false;
  }
  const resume = balise(contenu, 'summary');
  if (resume.startsWith('Monitor event:')) {
    const evenement = balise(contenu, 'event');
    if (!evenement) return false;
    if (evenement.startsWith('[Monitor expired')) return finir(t, 'expiree', ts);
    t.evenements = (t.evenements ?? 0) + 1;
    t.dernier = { texte: couper(evenement.split('\n')[0], MAX_EVENEMENT), a: ts };
    return true;
  }
  const statut = balise(contenu, 'status');
  const code = RE_CODE.exec(resume);
  const n = code ? Number(code[1]) : undefined;
  if (statut === 'killed' || statut === 'stopped') return finir(t, 'arretee', ts, n);
  return finir(t, statut === 'failed' || statut === 'error' || (n !== undefined && n !== 0) ? 'echouee' : 'finie', ts, n);
}

// Nourrit le relevé d'une ligne du transcript. Rend vrai si la ligne l'a changé (le serveur republie alors).
export function noter(r: Releve, ligne: Record<string, unknown>): boolean {
  const ts = horodatage(ligne.timestamp);
  if (!ts) return false; // une ligne qu'on ne sait pas dater ne sert à rien
  const n = voieNotification(ligne);
  if (n) return nouvelle(r, n.voie, n.contenu) && notification(r, n.contenu, ts);
  if (ligne.type === 'assistant') return lancements(r, ligne, ts);
  if (ligne.type === 'user') return resultats(r, ligne, ts);
  return false;
}

const libelle = (t: Brute): string => couper(t.description, MAX_DESC) || couper(ecraser(t.commande), 80) || t.id;

// Les lignes du relevé, au moment `finSession` : les perdues marquées, les réarmements fusionnés. `finSession` : voir
// `finSession()` ; null quand la session est vivante et que rien ne la remplace, ou quand on ne sait pas.
function lignes(r: Releve, finSession: number | null): Brute[] {
  // 1. Perdues : aucune fin connue, et le processus qui les a lancées n'existe plus.
  const toutes = [...r.taches.values()].map((t): Brute => {
    const c = { ...t, description: libelle(t) };
    if (c.fin === undefined && finSession !== null && c.debut < finSession) {
      c.etat = 'perdue';
      c.fin = finSession;
    }
    return c;
  });
  // 2. Réarmements : une surveillance de même description et de même commande, lancée avant la fin de la précédente
  // ou dans les 2 min qui suivent, forme avec elle une seule ligne.
  const lignes: Brute[] = [];
  const dernierGroupe = new Map<string, Brute>();
  for (const t of toutes.sort((a, b) => a.debut - b.debut)) {
    if (t.sorte !== 'surveillance') {
      lignes.push(t);
      continue;
    }
    const cle = `${t.description}\0${t.commande}`;
    const g = dernierGroupe.get(cle);
    if (g && t.debut <= (g.fin ?? Infinity) + REARMEMENT_MS) {
      // g est la ligne fusionnée : début du premier armement, état, fin et code du dernier
      const dernier = [g.dernier, t.dernier].filter((x) => x !== undefined).sort((a, b) => b.a - a.a)[0];
      Object.assign(g, { id: t.id, etat: t.etat, fin: t.fin, code: t.code, sortieFichier: t.sortieFichier, armements: (g.armements ?? 1) + 1, evenements: (g.evenements ?? 0) + (t.evenements ?? 0), dernier });
      if (t.fin === undefined) delete g.fin;
      if (t.code === undefined) delete g.code;
      if (t.sortieFichier === undefined) delete g.sortieFichier;
      if (dernier === undefined) delete g.dernier;
      continue;
    }
    t.armements = 1;
    t.evenements ??= 0;
    dernierGroupe.set(cle, t);
    lignes.push(t);
  }
  return lignes;
}

const sansCommande = ({ commande: _commande, ...t }: Brute): Tache => t;
const sousAgentFini = (t: Brute): boolean => t.sorte === 'sous-agent' && t.fin !== undefined;
const parFin = (a: Brute, b: Brute): number => b.fin! - a.fin!;

// La liste des tâches à montrer. 3. Garde : une tâche finie depuis plus de 2 h quitte la liste. Un sous-agent fini n'y
// est jamais : il est dans `finis()`, toute la session. 4. Ordre : en cours (début décroissant), puis finies (fin décroissante).
export function taches(r: Releve, { maintenant, finSession }: { maintenant: number; finSession: number | null }): Tache[] {
  return lignes(r, finSession)
    .filter((t) => !sousAgentFini(t) && (t.fin === undefined || t.fin >= maintenant - GARDE_MS))
    .sort((a, b) => (a.fin === undefined ? (b.fin === undefined ? b.debut - a.debut : -1) : b.fin === undefined ? 1 : b.fin - a.fin))
    .map(sansCommande);
}

// Les sous-agents finis, gardés tant que le relevé l'est (celui de la session suivie) : les `MAX_FINIS` plus récents,
// fin décroissante, et leur total.
export function finis(r: Releve, { finSession }: { finSession: number | null }): { finis: Tache[]; nFinis: number } {
  const tous = lignes(r, finSession).filter(sousAgentFini).sort(parFin);
  return { finis: tous.slice(0, MAX_FINIS).map(sansCommande), nFinis: tous.length };
}

// Commodité des tests : les lignes d'un coup.
export const lire = (lignes: Record<string, unknown>[], o: { maintenant: number; finSession: number | null }): Tache[] => {
  const r = nouveauReleve();
  for (const l of lignes) noter(r, l);
  return taches(r, o);
};
export const lireFinis = (lignes: Record<string, unknown>[], o: { finSession: number | null }): ReturnType<typeof finis> => {
  const r = nouveauReleve();
  for (const l of lignes) noter(r, l);
  return finis(r, o);
};

// ── Lectures bornées et confinées ───────────────────────────────────────────────────────────────────

const reel = (p: string): string | null => {
  try {
    return realpathSync(p);
  } catch {
    return null;
  }
};

// Le fichier de sortie annoncé pour la tâche `id`, à lire, ou null. Le chemin annoncé doit être exactement
// `<dossierTasks>/<id>.output` ; son realpath, le même fichier (commande, surveillance) ou le transcript
// `<dossierSubagents>/agent-<id>.jsonl` vers lequel pointe le lien d'un sous-agent. Un fichier ordinaire seulement
// (un tube bloquerait la lecture). On lit ensuite le chemin réel rendu ici, pas l'annonce.
export function sortieConfinee(annonce: string, dossierTasks: string, dossierSubagents: string, id: string): string | null {
  if (!RE_ID.test(id) || !isAbsolute(annonce) || resolve(annonce) !== resolve(dossierTasks, `${id}.output`)) return null;
  const r = reel(annonce);
  const t = reel(dossierTasks);
  const s = reel(dossierSubagents);
  if (r === null || (r !== (t && join(t, `${id}.output`)) && r !== (s && join(s, `agent-${id}.jsonl`)))) return null;
  try {
    return statSync(r).isFile() ? r : null;
  } catch {
    return null;
  }
}

const RE_ANSI = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const RE_CONTROLE = /[\x00-\x08\x0b-\x1f\x7f]/g;
const RE_FIN_SORTIE = /^\[(?:exited with code -?\d+|killed)\]$/;
export const MAX_SORTIE = 16 << 10; // octets lus en fin d'un fichier de sortie
export const MAX_LIGNES_SORTIE = 20;
export const MAX_LIGNE_SORTIE = 300;
export const MAX_ACTION = 64 << 10; // octets lus en fin du transcript d'un sous-agent

// Les dernières lignes d'un fichier de sortie : sans séquences ANSI ni caractères de contrôle, sans la ligne finale
// `[exited with code N]` ou `[killed]`.
export function lireSortie(chemin: string): string[] {
  const lignes = lireFin(chemin, MAX_SORTIE)
    .map((l) => l.replace(RE_ANSI, '').replace(RE_CONTROLE, '').trimEnd())
    .filter(Boolean);
  if (RE_FIN_SORTIE.test(lignes.at(-1)?.trim() ?? '')) lignes.pop();
  return lignes.slice(-MAX_LIGNES_SORTIE).map((l) => couper(l, MAX_LIGNE_SORTIE));
}

// La dernière action d'un sous-agent : le dernier outil appelé dans la fin de son transcript. Rien d'autre n'en est gardé.
export function derniereAction(chemin: string): { nom: string; entree: unknown } | null {
  const lignes = lireFin(chemin, MAX_ACTION);
  for (let i = lignes.length - 1; i >= 0; i--) {
    let ligne: unknown;
    try {
      ligne = JSON.parse(lignes[i]);
    } catch {
      continue;
    }
    const contenu = objet(objet(ligne)?.message)?.content;
    if (objet(ligne)?.type !== 'assistant' || !Array.isArray(contenu)) continue;
    const outil = contenu.map(objet).findLast((b) => b?.type === 'tool_use' && chaine(b.name));
    if (outil) return { nom: chaine(outil.name), entree: outil.input };
  }
  return null;
}

// ── Conversation d'un sous-agent : lecture par tranches ─────────────────────────────────────────────

export const MAX_TRANCHE = 256 << 10; // octets lus par appel : la fin du fichier à l'ouverture, puis les tranches d'avant, ou la suite

export interface Tranche {
  lignes: string[]; // les lignes complètes de la tranche, sans `\n`
  debut: number; // début de la première ligne gardée : le `avant` du « voir plus haut » ; < fin de la tranche, donc la remontée avance toujours
  fin: number; // ce qui suit la dernière ligne complète : le `apres` du suivi ; ne dépasse jamais la taille
  taille: number;
  trop?: true; // une ligne plus longue que `ligneMax` a été sautée en tête de la tranche
}

// Une tranche d'au plus MAX_TRANCHE octets de `chemin` (déjà confiné), sans aucun état gardé :
// - ni `avant` ni `apres` : la fin du fichier ;
// - `avant` : la tranche qui finit à cette position, un `debut` rendu plus tôt ;
// - `apres` : la suite depuis cette position, un `fin` rendu plus tôt (au-delà de la taille : rien, `fin` = la taille).
// Une tranche qui commence à d > 0 jette sa tête jusqu'au premier `\n`, sauf si l'octet d - 1 est un `\n` : cette ligne a
// son début avant d, la tranche d'avant la rend entière. Un fragment final sans `\n` est jeté (ligne en cours d'écriture,
// ou coupée par un `avant` qui n'est pas un début de ligne) ; `fin` le laisse à la lecture suivante. Une ligne plus
// longue qu'une tranche n'est complète dans aucune : elle est sautée, et la lecture avance quand même.
// `ligneMax` (défaut MAX_TRANCHE : le comportement ci-dessus) : une tranche qui commence au milieu d'une ligne la reprend
// dès son début, quitte à lire plus d'une tranche, si cette ligne ne dépasse pas `ligneMax` octets ; au-delà elle est
// sautée et `trop` le dit (une image de capture d'écran fait ~500 Kio sur une seule ligne).
// null : fichier illisible.
export function tranche(chemin: string, { avant, apres, ligneMax = MAX_TRANCHE }: { avant?: number; apres?: number; ligneMax?: number } = {}): Tranche | null {
  let fd: number | undefined;
  try {
    fd = openSync(chemin, 'r');
    const st = fstatSync(fd);
    if (!st.isFile()) return null;
    const taille = st.size;
    let d: number;
    let e: number;
    if (avant !== undefined) {
      e = Math.min(avant, taille);
      d = Math.max(0, e - MAX_TRANCHE);
    } else if (apres !== undefined) {
      d = Math.min(apres, taille);
      e = Math.min(taille, d + MAX_TRANCHE);
    } else {
      e = taille;
      d = Math.max(0, taille - MAX_TRANCHE);
    }
    let trop = false;
    if (ligneMax > MAX_TRANCHE && d > 0) {
      const debutLigne = debutDeLigne(fd, d, ligneMax);
      if (debutLigne === null) trop = true;
      else d = debutLigne;
    }
    const pre = d > 0 ? 1 : 0; // l'octet d - 1 dit si la tranche commence au début d'une ligne
    const tampon = Buffer.alloc(e - d + pre);
    const lus = tampon.length ? readSync(fd, tampon, 0, tampon.length, d - pre) : 0;
    const tete = pre === 0 || tampon[0] === 10;
    const corps = tampon.subarray(pre, lus);
    const premier = corps.indexOf(10);
    const dernier = corps.lastIndexOf(10);
    const s = tete ? 0 : premier < 0 ? null : premier + 1; // début de la première ligne gardée, dans le corps
    const lignes = s !== null && dernier >= s ? corps.toString('utf8', s, dernier + 1).split('\n').filter(Boolean) : [];
    return {
      lignes,
      debut: s !== null && s < corps.length ? d + s : d,
      fin: avant !== undefined ? d + corps.length : dernier >= 0 ? d + dernier + 1 : corps.length >= MAX_TRANCHE ? d + corps.length : d,
      taille,
      ...(trop ? { trop: true as const } : {}),
    };
  } catch {
    return null;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

// Début de la ligne qui contient l'octet d - 1 (donc une position ≤ d), cherché en remontant d'au plus `max` octets ; d si
// l'octet d - 1 est un `\n` ; null si le début est plus loin que `max`.
function debutDeLigne(fd: number, d: number, max: number): number | null {
  const bloc = Buffer.alloc(64 << 10);
  let fin = d;
  while (fin > 0 && d - fin < max) {
    const debut = Math.max(0, fin - bloc.length);
    const n = readSync(fd, bloc, 0, fin - debut, debut);
    const k = bloc.subarray(0, n).lastIndexOf(10);
    if (k >= 0) return debut + k + 1;
    fin = debut;
  }
  return fin === 0 ? 0 : null; // aucun `\n` jusqu'à l'octet 0 : la ligne commence là
}

// La consigne reçue du maire : le texte de la ligne 0 d'un transcript de sous-agent, un message `user` à contenu texte.
export const consigneDe = (ligne: unknown): string | null => {
  const m = objet(ligne);
  const contenu = objet(m?.message)?.content;
  return m?.type === 'user' && !m.isMeta && typeof contenu === 'string' ? contenu : null;
};

// La ligne 0 de `chemin`, quand elle est complète dans la première tranche et que c'est une consigne.
export function consigne(chemin: string): string | null {
  const t = tranche(chemin, { apres: 0 });
  if (!t || t.debut !== 0 || !t.lignes.length) return null;
  try {
    return consigneDe(JSON.parse(t.lignes[0]));
  } catch {
    return null;
  }
}

// ── Compte des actions d'un sous-agent ──────────────────────────────────────────────────────────────

// Le compteur d'un sous-agent : où la lecture en est, et ce qu'elle a compté. Rien d'autre n'est gardé du transcript.
export interface Compteur {
  off: number; // début de la première ligne pas encore comptée
  n: number; // blocs `tool_use` des lignes `assistant`
  saute: boolean; // au milieu d'une ligne de plus de MAX_LIGNE_COMPTEE : on cherche sa fin sans l'analyser
  atteint: boolean; // la lecture a rejoint la fin du fichier au moins une fois : `n` est un compte, pas un début de rattrapage
}
export const nouveauCompteur = (): Compteur => ({ off: 0, n: 0, saute: false, atteint: false });
export const MAX_LIGNE_COMPTEE = 1 << 20; // une ligne plus longue est sautée sans être analysée
export const BUDGET_COMPTE = 8 << 20; // octets lus par tic, tous les agents ensemble : le rattrapage d'une longue session ne bloque pas la boucle

// Les outils appelés par une ligne du transcript d'un sous-agent : les blocs `tool_use` d'un message `assistant`.
function actionsDe(ligne: string): number {
  if (!ligne.includes('"tool_use"')) return 0; // la plupart des lignes : pas d'analyse
  try {
    const m = objet(JSON.parse(ligne));
    const contenu = objet(m?.message)?.content;
    return m?.type === 'assistant' && Array.isArray(contenu) ? contenu.filter((b) => objet(b)?.type === 'tool_use').length : 0;
  } catch {
    return 0; // forme inconnue ou ligne illisible : ignorée
  }
}

// Fait avancer le compteur de `chemin` (déjà confiné) sur au plus `budget` octets lus, par lignes complètes. Rend les
// octets lus. Une ligne pas encore terminée par `\n` n'est pas comptée : elle le sera quand elle le sera. Un fichier
// plus court que le décalage (réécrit) repart de zéro.
// `surLigne` reçoit les lignes qui peuvent lancer un sous-agent (appel d'outil `Agent`, ou son résultat) : le serveur les
// verse au relevé, qui y lit les sous-agents lancés par celui-ci. Une ligne sautée (plus de 1 Mio) n'en donne pas.
export function compterActions(c: Compteur, chemin: string, budget: number, surLigne?: (ligne: string) => void): number {
  if (budget <= 0) return 0;
  let fd: number | undefined;
  let lu = 0;
  try {
    fd = openSync(chemin, 'r');
    const taille = fstatSync(fd).size;
    if (taille < c.off) Object.assign(c, nouveauCompteur());
    const tampon = Buffer.allocUnsafe(Math.min(MAX_LIGNE_COMPTEE + 1, Math.max(taille - c.off, 1)));
    let rejoint = true; // faux dès que le budget empêche d'aller jusqu'au bout
    while (c.off < taille) {
      const voulu = Math.min(tampon.length, taille - c.off, budget - lu);
      if (voulu <= 0) {
        rejoint = false;
        break;
      }
      const n = readSync(fd, tampon, 0, voulu, c.off);
      if (n <= 0) break;
      lu += n;
      const bloc = tampon.subarray(0, n);
      if (c.saute) {
        const i = bloc.indexOf(10);
        c.off += i < 0 ? n : i + 1;
        if (i >= 0) c.saute = false;
        continue;
      }
      const dernier = bloc.lastIndexOf(10);
      if (dernier < 0) {
        if (n > MAX_LIGNE_COMPTEE) {
          // pas de fin de ligne en plus d'1 Mio : sautée
          c.saute = true;
          c.off += n;
          continue;
        }
        rejoint = n === taille - c.off; // un début de ligne en bout de fichier, ou un budget trop court pour la finir
        break;
      }
      for (let d = 0; d <= dernier; ) {
        const e = bloc.indexOf(10, d);
        const ligne = bloc.toString('utf8', d, e);
        c.n += actionsDe(ligne);
        if (surLigne && (ligne.includes('"Agent"') || ligne.includes('agentId: '))) surLigne(ligne);
        d = e + 1;
      }
      c.off += dernier + 1;
    }
    if (rejoint) c.atteint = true;
  } catch {
    /* fichier disparu ou illisible : le compte reste ce qu'il était */
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
  return lu;
}

// Fin de la session `sessionId` d'après le registre de Claude Code (`<pid>.json`, jamais les `.key`) :
// - une entrée vivante : le plus grand `startedAt` (les tâches lancées avant ce processus sont perdues) ;
// - aucune entrée vivante : la session est morte, `mtimeTranscript` date sa fin ;
// - dossier absent ou illisible : null, car un état inconnu ne vaut pas « perdue ».
// ponytail: pid réutilisé non détecté (procStart ignoré) ; comparer /proc/<pid>/stat si un faux « vivant » se voit.
export function finSession(dossierSessions: string, sessionId: string, mtimeTranscript: number): number | null {
  let noms: string[];
  try {
    noms = readdirSync(dossierSessions);
  } catch {
    return null;
  }
  let debut: number | null = null;
  for (const nom of noms.filter((n) => /^\d+\.json$/.test(n))) {
    try {
      const chemin = join(dossierSessions, nom);
      if (statSync(chemin).size > 64 << 10) continue;
      const e = objet(JSON.parse(readFileSync(chemin, 'utf8')));
      const pid = e?.pid;
      if (e?.sessionId !== sessionId || typeof pid !== 'number' || !Number.isInteger(pid) || pid < 1 || typeof e.startedAt !== 'number' || !vivant(pid)) continue;
      debut = Math.max(debut ?? 0, e.startedAt);
    } catch {
      /* fichier disparu, coupé ou étranger : sauté */
    }
  }
  return debut ?? mtimeTranscript;
}

function vivant(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM'; // le processus existe, mais n'est pas à nous
  }
}
