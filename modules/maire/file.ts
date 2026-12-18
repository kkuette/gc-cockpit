// Fonctions pures et lectures bornées du chat du maire, sans Gas City : le catalogue des commandes
// proposées après `/`, la file du panneau (commandes `!` et `/` gardées pendant un tour du maire) et
// la file de Claude Code déduite des lignes `queue-operation`. Passées sous node par les tests du module.
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readdirSync, readSync, realpathSync } from 'node:fs';
import { join, sep } from 'node:path';
import { separer } from './regles-pieces.ts';

export interface EntreeCommande {
  nom: string;
  desc: string;
}

export const MAX_COMMANDES = 200; // entrées du catalogue, intégrées comprises
export const MAX_LU = 16 << 10; // octets lus par fichier de skill ou de commande
export const MAX_DESC = 120;
export const CACHE_MS = 60_000;

// ponytail: liste figée, à resynchroniser sur /help de Claude Code ; les skills des greffons n'y sont pas.
const INTEGREES: [string, string][] = [
  ['add-dir', 'Ajouter un dossier de travail'],
  ['agents', 'Gérer les sous-agents'],
  ['clear', 'Vider la conversation'],
  ['compact', 'Résumer la conversation pour libérer du contexte'],
  ['config', 'Ouvrir les réglages'],
  ['context', 'Voir l’occupation du contexte'],
  ['doctor', 'Diagnostiquer l’installation'],
  ['exit', 'Quitter Claude Code'],
  ['export', 'Exporter la conversation'],
  ['help', 'Aide et liste des commandes'],
  ['hooks', 'Voir les crochets configurés'],
  ['ide', 'Gérer l’intégration à l’éditeur'],
  ['init', 'Créer un CLAUDE.md pour le dépôt'],
  ['login', 'Se connecter'],
  ['logout', 'Se déconnecter'],
  ['mcp', 'Gérer les serveurs MCP'],
  ['memory', 'Éditer les fichiers de mémoire'],
  ['model', 'Changer de modèle'],
  ['output-style', 'Changer le style de sortie'],
  ['permissions', 'Voir et régler les permissions'],
  ['plugin', 'Gérer les greffons'],
  ['pr-comments', 'Lire les commentaires d’une demande de fusion'],
  ['resume', 'Reprendre une conversation passée'],
  ['review', 'Relire une demande de fusion'],
  ['rewind', 'Revenir à un point précédent'],
  ['security-review', 'Revue de sécurité des changements en cours'],
  ['status', 'Voir l’état de la session'],
  ['statusline', 'Régler la ligne d’état'],
  ['todos', 'Voir la liste des tâches'],
  ['usage', 'Voir la consommation et les limites'],
  ['vim', 'Basculer le mode d’édition vim'],
];

const RE_NOM = /^[\w.:-]{1,64}$/; // le nom repart dans le texte envoyé au maire : rien d'autre qu'un mot

// Description du front matter (une ligne, sans YAML). Valeur vide ou `>` / `|` : la ligne suivante.
function description(texte: string): string {
  if (!texte.startsWith('---')) return '';
  const fin = texte.indexOf('\n---', 3);
  const lignes = texte.slice(0, fin < 0 ? undefined : fin).split('\n');
  const i = lignes.findIndex((l) => /^description:/.test(l));
  if (i < 0) return '';
  let v = lignes[i].replace(/^description:\s*/, '').trim();
  if (!v || /^[>|][-+]?$/.test(v)) v = (lignes[i + 1] ?? '').trim();
  return v.replace(/^(["'])(.*)\1$/, '$2').replace(/\s+/g, ' ').slice(0, MAX_DESC);
}

function lireDebut(chemin: string): string {
  const fd = openSync(chemin, 'r');
  try {
    const b = Buffer.alloc(MAX_LU);
    return b.toString('utf8', 0, readSync(fd, b, 0, MAX_LU, 0));
  } finally {
    closeSync(fd);
  }
}

// Un fichier lisible seulement s'il reste sous le dossier visé : un lien vers l'extérieur est écarté.
function dedans(racineReelle: string, chemin: string): string | null {
  try {
    const r = realpathSync(chemin);
    return r.startsWith(racineReelle + sep) ? r : null;
  } catch {
    return null;
  }
}

function lireDossier(base: string, sortie: Map<string, string>): void {
  for (const [sous, skill] of [['skills', true], ['commands', false]] as const) {
    let dossier: string;
    let noms: string[];
    try {
      dossier = realpathSync(join(base, '.claude', sous));
      noms = readdirSync(dossier).sort();
    } catch {
      continue; // dossier absent ou illisible : pas de commandes de ce côté
    }
    for (const f of noms) {
      if (sortie.size >= MAX_COMMANDES) return;
      const nom = skill ? f : f.replace(/\.md$/, '');
      if (!RE_NOM.test(nom) || (!skill && !f.endsWith('.md'))) continue;
      const chemin = dedans(dossier, join(dossier, f, ...(skill ? ['SKILL.md'] : [])));
      if (!chemin) continue;
      try {
        sortie.set(nom, description(lireDebut(chemin)));
      } catch {
        /* illisible : sans entrée */
      }
    }
  }
}

// Commandes proposées après `/` : les intégrées, puis les skills et commandes de `<maison>/.claude`
// et de `<racine>/.claude` (celle de la city l'emporte sur un même nom). Relu au plus une fois par
// minute par couple (maison, racine). Un cache par couple (BR-014) : deux maires de racines différentes ne s'évincent pas et ne se
// servent jamais le catalogue l'un de l'autre. Borné à MAX_MAIRES entrées (le plus ancien part d'abord).
export const MAX_MAIRES = 32;
const cache = new Map<string, { t: number; v: EntreeCommande[] }>();
export function catalogue({ maison, racine, maintenant }: { maison: string; racine: string; maintenant: number }): EntreeCommande[] {
  const cle = `${maison}\0${racine}`;
  const prise = cache.get(cle);
  if (prise && maintenant - prise.t < CACHE_MS) return prise.v;
  const m = new Map<string, string>(INTEGREES);
  for (const base of [maison, racine]) if (base) lireDossier(base, m);
  const v = [...m].slice(0, MAX_COMMANDES).map(([nom, desc]) => ({ nom, desc }));
  cache.delete(cle); // une entrée relue repart en queue de la Map
  cache.set(cle, { t: maintenant, v });
  while (cache.size > MAX_MAIRES) cache.delete(cache.keys().next().value as string);
  return v;
}

// ── Erreurs et blancs (partagés avec maire.ts, qui les réexporte) ───────────────────────────────────

export class ErreurMaire extends Error {
  constructor(code: number, message: string) {
    super(`${code} ${message}`);
  }
}
export const ecraser = (s: string) => s.split(/\s+/).filter(Boolean).join(' ');
export const RE_INVITE_GC = /^\[[^\]\s]+\] \S+ • \d{4}-\d\d-\d\dT/; // message que Gas City renvoie à chaque (re)démarrage

// ── Le maire est-il au repos ? ──────────────────────────────────────────────────────────────────────

// Fin du tour (OQ-002). Faux dès qu'une question ou une approbation est ouverte. Avec l'état en direct des
// crochets : `attente` ou `notification` sans outil en cours. Sans crochet : l'activité de Gas City.
export function auRepos(e: { live: { etat?: unknown; outil?: unknown } | null; activity: unknown; question: unknown; pending: unknown }): boolean {
  if (e.question || e.pending) return false;
  if (e.live?.etat) return (e.live.etat === 'attente' || e.live.etat === 'notification') && !e.live.outil;
  return e.activity === 'idle';
}

// ── File du panneau ─────────────────────────────────────────────────────────────────────────────────

export interface ElementFile {
  id: string;
  texte: string;
  ts: number; // ms, mise en file
  etat: 'attente' | 'envoi';
  erreur?: string; // envoi raté ou jamais vu exécuté : le vidage est suspendu jusqu'à modification ou retrait
  apres?: number; // n du dernier tour au moment de l'envoi : l'exécution est un tour plus récent
  depuis?: number; // ms, début de l'envoi
}

export const MAX_FILE = 20;
// Relecture de file.json : `remettre` dépasse MAX_FILE (des messages déjà partis chez Claude Code, les perdre serait pire) ;
// la borne couvre MAX_FILE plus la file de Claude Code, bornée à 400 événements.
export const MAX_RELU = MAX_FILE + 400;
export const MAX_MESSAGE = 20000;
export const estCommande = (texte: string) => /^\s*[!/]/.test(texte);
// `/cost` ouvre une boîte de dialogue qu'on ne ferme pas d'ici et n'écrit rien au transcript : refusée.
// ponytail: les autres commandes à dialogue ne sont pas relevées ; elles repartent en attente après le délai d'envoi.
export const REFUSEE = /^\s*\/cost(\s|$)/;
export function refuser(texte: string): void {
  if (REFUSEE.test(texte)) throw new ErreurMaire(400, '/cost ouvre une boîte de dialogue qu’on ne ferme pas d’ici : lance-la dans le terminal du maire');
}

const introuvable = () => new ErreurMaire(404, 'élément de la file introuvable : recharge le panneau');
const verrou = () => new ErreurMaire(409, 'envoi en cours : l’élément n’est plus modifiable');

export function ajouter(file: ElementFile[], id: string, texte: string, ts: number): ElementFile[] {
  if (file.length >= MAX_FILE) throw new ErreurMaire(429, `file pleine (${MAX_FILE} éléments)`);
  return [...file, { id, texte, ts, etat: 'attente' }];
}

// Un élément est modifié ou retiré tant que son envoi n'a pas commencé ; modifier efface l'erreur et relance.
export function modifier(file: ElementFile[], id: string, texte: string): ElementFile[] {
  const e = file.find((x) => x.id === id);
  if (!e) throw introuvable();
  if (e.etat === 'envoi') throw verrou();
  if (!texte.trim() || texte.length > MAX_MESSAGE) throw new ErreurMaire(400, 'message vide ou trop long');
  return file.map((x) => (x === e ? { id: x.id, texte: texte.trim(), ts: x.ts, etat: 'attente' } : x));
}

export function retirer(file: ElementFile[], id: string): ElementFile[] {
  const e = file.find((x) => x.id === id);
  if (!e) throw introuvable();
  if (e.etat === 'envoi') throw verrou();
  return file.filter((x) => x !== e);
}

// Messages repris de la file de Claude Code (annuler ou modifier un autre élément) : remis EN TÊTE, dans leur ordre, à
// l'état `attente`. Sans la borne MAX_FILE : ils étaient déjà partis, refuser le 429 les perdrait (« rien ne se perd »).
export function remettre(file: ElementFile[], items: { id: string; texte: string }[], ts: number): ElementFile[] {
  return [...items.map(({ id, texte }): ElementFile => ({ id, texte, ts, etat: 'attente' })), ...file];
}

export const tete = (file: ElementFile[]): ElementFile | undefined => file[0];

// Relu au démarrage : un élément trouvé en `envoi` revient en `attente`, mais avec une erreur (le module ne sait pas
// s'il est parti) ; ce qui n'a pas la forme d'un élément est écarté.
export function relire(brut: unknown): ElementFile[] {
  const l = brut && typeof brut === 'object' ? (brut as { file?: unknown }).file : null;
  const sortie: ElementFile[] = [];
  for (const x of Array.isArray(l) ? l : []) {
    const e = x && typeof x === 'object' ? (x as Partial<ElementFile>) : {};
    if (typeof e.id !== 'string' || typeof e.texte !== 'string' || !e.texte.trim() || e.texte.length > MAX_MESSAGE || sortie.length >= MAX_RELU) continue;
    const ts = typeof e.ts === 'number' ? e.ts : 0;
    const erreur = e.etat === 'envoi' ? 'envoi interrompu par un redémarrage : vérifie le fil avant de le relancer' : typeof e.erreur === 'string' ? e.erreur.slice(0, 300) : undefined;
    sortie.push({ id: e.id.slice(0, 64), texte: e.texte, ts, etat: 'attente', ...(erreur ? { erreur } : {}) });
  }
  return sortie;
}

// ── File de Claude Code ─────────────────────────────────────────────────────────────────────────────

// Ce qu'on garde d'une ligne du transcript pour rejouer la file : `enqueue`, `remove`, `dequeue`, `popAll` (lignes
// `queue-operation`, sans uuid) et `texte` (un message exécuté ou absorbé : bulle, commande, `attachment`).
// Forme lue sur Claude Code 2.1.322 : ↑ sur une saisie vide reprend TOUTE la file dans la saisie et écrit un `popAll`
// (avec son `content`) par élément, sauf les éléments `unlogged` ou en cours de contrôle, repris sans ligne.
export interface EvtFile {
  i: number; // rang d'arrivée, croissant
  ts: number; // ms
  op: 'enqueue' | 'remove' | 'dequeue' | 'popAll' | 'texte';
  texte: string;
}
export type SortieFile = 'popAll' | 'dequeue' | 'remove' | 'texte'; // comment un élément a quitté la file
export interface ElementClaude {
  // `c<rang de l'enqueue>-<8 hexa du SHA-1 du texte normé>` : le rang seul ne désigne pas un message (il repart de zéro
  // à un redémarrage du module, et `evts` est élagué) ; l'empreinte refuse un id qui vise désormais un autre message.
  id: string;
  texte: string;
  origine: 'terminal' | 'panneau';
  ts: number;
  // Texte d'origine de l'envoi du panneau qui donne l'origine `panneau` (avec son `!`, que Claude Code retire de la file) ;
  // `texte` pour un élément du terminal. C'est lui qu'on remet dans la file du panneau ou dans le brouillon.
  envoi: string;
  // Commande shell `!` : ↑ ne la reprend pas (elle reste en file chez Claude Code, relevé sur 2.1.322 : seuls les messages et
  // les commandes `/` passent dans la saisie). Ni « annuler » ni « modifier » ne la visent, et ↑ ne la touche pas.
  shell: boolean;
}

const horodatage = (x: unknown) => (typeof x === 'string' && Date.parse(x)) || 0;
// Le `!` est retiré de la file de Claude Code : on compare le texte tapé, sans lui.
const norme = (t: string) => ecraser(t.replace(/^\s*!\s*/, ''));

// Ligne `queue-operation` → événement, sinon null.
export function evtQueue(m: Record<string, unknown>): Omit<EvtFile, 'i'> | null {
  const op = m.operation;
  if (m.type !== 'queue-operation' || (op !== 'enqueue' && op !== 'remove' && op !== 'dequeue' && op !== 'popAll')) return null;
  return { ts: horodatage(m.timestamp), op, texte: typeof m.content === 'string' ? m.content.slice(0, MAX_MESSAGE) : '' };
}

// Tour du fil → événement `texte` (message du user, commande `!` ou `/`), sinon null. Le texte d'une commande est celui
// de la file de Claude Code : `!` retiré pour le shell, `/nom arguments` pour une commande.
export function evtTour(t: { role: string; text: string; tool: boolean; ts?: string; cmd?: { genre: string; ligne?: string; args?: string } }): Omit<EvtFile, 'i'> | null {
  if (t.role !== 'user' || t.tool) return null;
  const c = t.cmd;
  if (c?.genre === 'sortie') return null;
  const texte = c ? (c.genre === 'shell' ? (c.ligne ?? '') : [c.ligne, c.args].filter(Boolean).join(' ')) : t.text;
  return texte.trim() ? { ts: horodatage(t.ts), op: 'texte', texte: texte.slice(0, MAX_MESSAGE) } : null;
}

const empreinte = (t: string) => createHash('sha1').update(norme(t)).digest('hex').slice(0, 8);
export const idClaude = (rang: number, texte: string) => `c${rang}-${empreinte(texte)}`;

// La file de Claude Code, rejouée dans l'ordre d'arrivée. Un `dequeue` sort le premier élément (relevé : un seul
// à la fois, sans contenu), un `remove` ou un `popAll` celui du même contenu ; le `texte` qui suit l'exécution d'un
// `dequeue` ou d'un `remove` ne touche donc pas la file (jeton de sortie). Un `popAll` n'est suivi d'aucune exécution :
// pas de jeton. Sans sortie vue, le `texte` d'un message de même contenu retire l'élément.
// `origine` : `panneau` si le texte égale un envoi du panneau des 10 minutes qui précèdent, sinon `terminal`.
// `sorties` : comment chaque élément connu de ce rejeu a quitté la file, par id.
export function rejouerFile(evts: EvtFile[], envois: { texte: string; ts: number }[]): { file: ElementClaude[]; sorties: Map<string, SortieFile> } {
  let file: ElementClaude[] = [];
  const sorties = new Map<string, SortieFile>();
  const sortis: string[] = []; // textes sortis de la file dont l'exécution n'est pas encore vue
  const sortir = (k: number, cause: SortieFile) => {
    sorties.set(file[k].id, cause);
    if (cause !== 'popAll') {
      sortis.push(norme(file[k].texte));
      if (sortis.length > 50) sortis.shift();
    }
    file = file.filter((_, j) => j !== k);
  };
  for (const e of evts) {
    if (e.op === 'enqueue') {
      const n = norme(e.texte);
      const envoi = envois.find((x) => norme(x.texte) === n && x.ts <= e.ts + 5000 && e.ts - x.ts <= 600_000);
      file.push({ id: idClaude(e.i, e.texte), texte: e.texte, origine: envoi ? 'panneau' : 'terminal', ts: e.ts, envoi: envoi ? envoi.texte.trim() : e.texte, shell: !!envoi && /^\s*!/.test(envoi.texte) });
    } else if (e.op === 'dequeue') {
      if (file.length) sortir(0, 'dequeue');
    } else if (e.op === 'remove') {
      const k = file.findIndex((x) => norme(x.texte) === norme(e.texte));
      if (file.length) sortir(k < 0 ? 0 : k, 'remove');
    } else if (e.op === 'popAll') {
      const k = file.findIndex((x) => norme(x.texte) === norme(e.texte));
      if (k >= 0) sortir(k, 'popAll');
    } else {
      const n = norme(e.texte);
      const j = sortis.indexOf(n);
      if (j >= 0) sortis.splice(j, 1);
      else {
        const k = file.findIndex((x) => norme(x.texte) === n);
        if (k >= 0) {
          sorties.set(file[k].id, 'texte');
          file = file.filter((_, i) => i !== k);
        }
      }
    }
  }
  return { file, sorties };
}

export const fileClaude = (evts: EvtFile[], envois: { texte: string; ts: number }[]): ElementClaude[] => rejouerFile(evts, envois).file;

// ── Historique ↑ ↓ ──────────────────────────────────────────────────────────────────────────────────

export const MAX_HISTORIQUE = 200; // messages rendus
export const MAX_JOURNAL = 400; // lignes de envois.jsonl avant réécriture ; la réécrite garde la moitié
export const MAX_LECTURE = 2 << 20; // octets lus en fin de fichier (history.jsonl, envois.jsonl)
// ponytail: un message de plus de 4000 caractères n'est pas rappelé (le tronquer enverrait un message coupé) ;
// 200 messages bornent ainsi la réponse à ~800 Ko. Une limite plus fine demanderait une page à la demande.
export const MAX_RAPPEL = 4000;
const RE_COLLE_REF = /\[Pasted text #(\d+)[^\]]*\]/g;

// Fin d'un fichier, au plus `max` octets, sans la première ligne si elle est coupée ; rien n'est gardé entre deux appels.
// Absent ou illisible : aucune ligne. Un octet de coupe en plein caractère UTF-8 ne touche que la ligne sautée.
export function lireFin(chemin: string, max = MAX_LECTURE): string[] {
  let fd: number;
  try {
    fd = openSync(chemin, 'r');
  } catch {
    return [];
  }
  try {
    const taille = fstatSync(fd).size;
    const debut = Math.max(0, taille - max);
    const b = Buffer.alloc(taille - debut);
    const lu = readSync(fd, b, 0, b.length, debut);
    const lignes = b.toString('utf8', 0, lu).split('\n');
    if (debut > 0) lignes.shift();
    return lignes.filter(Boolean);
  } catch {
    return [];
  } finally {
    closeSync(fd);
  }
}

const sansFin = (c: string) => c.replace(/\/+$/, '');

// Les messages à rappeler avec ↑, du plus récent au plus ancien : les envois du panneau (journal) et les messages
// tapés dans le terminal du maire (`history.jsonl` de Claude Code, lignes brutes). Le filtre de projet passe
// AVANT tout le reste (BR-013) : une entrée d'un autre projet n'est ni lue plus loin ni rendue. Sans racine connue,
// le terminal est sauté. Les erreurs de forme écartent la ligne, sans jamais citer son contenu.
export function historique({ envois, lignesClaude, racine, max = MAX_HISTORIQUE, sansMarque = (t) => t }: { envois: { ts: number; texte: string }[]; lignesClaude: string[]; racine: string; max?: number; sansMarque?: (t: string) => string }): string[] {
  const tous: { ts: number; texte: string }[] = [];
  const garder = (ts: number, texte: string) => {
    const t = separer(sansMarque(texte)).texte.trim(); // les lignes de pièce jointe (#54) ne sont pas rappelées ; #121 : la marque du mode appel est retirée d'abord
    if (!t || t.length > MAX_RAPPEL) return;
    // injections connues : invite de démarrage de Gas City, rappels et notifications du système, relais de planche
    if (RE_INVITE_GC.test(t) || t.startsWith('<system-reminder>') || t.startsWith('<task-notification>') || t.startsWith('[Planche ')) return;
    tous.push({ ts, texte: t });
  };
  for (const x of envois) garder(x.ts, x.texte);
  const cible = sansFin(racine);
  for (const brut of cible ? lignesClaude : []) {
    let e: Record<string, unknown>;
    try {
      const v: unknown = JSON.parse(brut);
      if (!v || typeof v !== 'object') continue;
      e = v as Record<string, unknown>;
    } catch {
      continue;
    }
    if (typeof e.project !== 'string' || sansFin(e.project) !== cible || typeof e.display !== 'string') continue;
    const colles = e.pastedContents && typeof e.pastedContents === 'object' ? (e.pastedContents as Record<string, unknown>) : {};
    let complet = true;
    const texte = e.display.replace(RE_COLLE_REF, (ref, n: string) => {
      const c = colles[n];
      const contenu = c && typeof c === 'object' ? (c as { content?: unknown }).content : undefined;
      if (typeof contenu === 'string') return contenu;
      complet = false; // contenu collé introuvable : l'entrée n'a plus de sens
      return ref;
    });
    if (complet) garder(typeof e.timestamp === 'number' ? e.timestamp : 0, texte);
  }
  tous.sort((a, b) => b.ts - a.ts);
  const sortie: string[] = [];
  let avant = '';
  for (const { texte } of tous) {
    const k = ecraser(texte);
    if (k !== avant) sortie.push(texte);
    avant = k;
    if (sortie.length >= max) break;
  }
  return sortie;
}

// Lignes de envois.jsonl → envois ; une ligne qui n'a pas la forme {ts, texte} est écartée. Une ligne `annule: true`
// (annulation d'un message en file chez Claude Code) retire le dernier envoi de même texte qui la précède ; sans envoi à
// retirer (coupe du journal), elle est ignorée.
export function lireEnvois(lignes: string[]): { ts: number; texte: string }[] {
  const sortie: { ts: number; texte: string }[] = [];
  for (const l of lignes) {
    try {
      const v = JSON.parse(l) as { ts?: unknown; texte?: unknown; annule?: unknown };
      if (typeof v.ts !== 'number' || typeof v.texte !== 'string') continue;
      if (v.annule === true) {
        const k = sortie.findLastIndex((x) => x.texte === v.texte);
        if (k >= 0) sortie.splice(k, 1);
      } else sortie.push({ ts: v.ts, texte: v.texte });
    } catch {
      /* ligne coupée ou étrangère : sautée */
    }
  }
  return sortie;
}
