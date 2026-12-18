// Suivi de la session du maire et relais vers elle. Logique du module, sans le cœur : les
// tests la pilotent avec un faux Gas City et un faux tmux. Page wiki : Conception, « Portage ».
//
// Lecture, sans dépendre du superviseur de Gas City (#69) : la session du maire se trouve dans tmux (`GC_TEMPLATE` et
// `GC_SESSION_ID` de ses sessions) et le fil se lit dans le fichier de conversation de Claude Code (JSONL) que désignent
// les crochets : sa fin au chargement, les lignes ajoutées par décalage (veille toutes les VEILLE_MS), l'historique par
// tranches avant ce qui est chargé ; chemin borné au dossier des transcripts, retard de plus de RETARD_MAX = fil rechargé.
// L'API de Gas City reste le secours (session hors tmux, transcript introuvable : flux « raw », segment courant d'abord,
// puis une ligne par message, `/transcript` pour remonter) et la seule source de l'activité et des autorisations en
// attente. Le fil vient d'UNE source à la fois (`source`) ; il est numéroté, en mémoire, et chaque ligne fusionne par uuid
// (le flux raw rejoue son segment à chaque reconnexion ; on ne raccroche qu'au silence de plus de FLUX_MS, Gas City bat
// toutes les ~15 s). Les crochets de session (crochets/question.mjs, crochets/etat.mjs) posent la question ouverte avant
// même l'affichage du dialogue, l'état en direct et le chemin du transcript.
//
// Écriture, seule exception à la lecture seule : un message (submit de Gas City, ou collé dans
// tmux quand la ligne de l'enquête de Claude Code est à l'écran ou que Gas City refuse la connexion), la réponse à une approbation
// (respond), ou la réponse à une question, tapée dans le terminal tmux du maire seulement si
// son dialogue est à l'écran, chaque touche après que l'écran a bougé, fermeture vérifiée. S'y ajoutent, depuis #72, trois
// gestes à touches fixes (`Up`, `C-u`, `BSpace`, `Escape` : jamais un texte venu de la page), seulement si la session est celle
// du maire, que rien n'attend de réponse (question, approbation, invite, dialogue) et que la saisie est vide : annuler ou
// modifier un message en file chez Claude Code (↑ reprend la file dans la saisie, prouvé par les `popAll` du transcript, puis
// la saisie est effacée) et interrompre le tour (Échap).
import { AsyncLocalStorage } from 'node:async_hooks';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { appendFileSync, readFileSync, realpathSync, statSync, openSync, readSync, closeSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { estHistorique, etiquetteDe, HISTORIQUE } from './identite.ts';
import { ChuteLiaison, ErreurCommandeLiaison, Liaison, ligneLiaison, type ChangementLiaison, type OptionsLiaison } from './liaison.ts';
import { argsCaptureLarge, decouperCapture, historiqueDe } from './capture-large.ts';
import {
  ajouter,
  auRepos,
  catalogue,
  ecraser,
  ErreurMaire,
  estCommande,
  evtQueue,
  evtTour,
  historique,
  idClaude,
  lireEnvois,
  lireFin,
  MAX_JOURNAL,
  modifier,
  RE_INVITE_GC,
  rejouerFile,
  relire,
  remettre,
  retirer,
  refuser,
  tete,
  type ElementClaude,
  type ElementFile,
  type EntreeCommande,
  type EvtFile,
  type SortieFile,
} from './file.ts';
import type { Pieces } from './pieces.ts';
import { composer, PIECES_SANS_PARTAGE } from './regles-pieces.ts';
import { lireVoix, type VoixMaire } from './voix-cle.ts';
import { BUDGET_COMPTE, type Compteur, compterActions, consigne, consigneDe, derniereAction, finis, finSession, lireSortie, noter, nouveauCompteur, nouveauReleve, sortieConfinee, taches, type Tache, type TacheVue, tranche } from './taches.ts';

export { ecraser, ErreurMaire, RE_INVITE_GC };

export const MAX_TOURS = 3000;
export const PAGE = 100; // tours par page envoyés au navigateur
export const FLUX_MS = 40_000; // silence plus long que 2 battements de Gas City = flux mort
export const VEILLE_MS = 50; // veille des fichiers des crochets et du transcript
export const INVITE_MS = 2000; // relecture de l'écran du maire, pour une invite que Gas City ne voit pas
export const ECRAN_MS = 1000; // capture de l'écran interactif, vue ouverte seulement
export const CAPTURE_MS = 10_000; // borne d'une commande tmux (capture d'avant envoi comprise)
export const SUBMIT_MS = 20_000; // borne du `submit` de Gas City, qui ne répond qu'une fois le message livré
// Âge au plus admis d'une capture du guet pour l'envoi (#106) : la moitié d'`INVITE_MS`, donc jamais deux tours de guet. Une
// capture plus vieille, ou que quoi que ce soit a touchée depuis (`epoqueEcran`), est refaite comme avant #106.
export const AGE_CAPTURE_MS = 1000;
// Suivi de la livraison (#106). Un `suivi` donné par la page : `envoyer` répond « remis » dès que les gardes sont passées et que la
// livraison est lancée, et publie l'issue dans `livraisons` pendant `GARDE_ISSUE_MS` (20 issues au plus). Au plus `MAX_EN_ATTENTE`
// envois attendent derrière celui qui part : au-delà, 409 avant « remis ». Dans le pire cas, le dernier envoi d'une file pleine
// finit après (MAX_EN_ATTENTE + 1) × (CAPTURE_MS + SUBMIT_MS) : `BORNE_SUIVI_MS` (page) et `GARDE_ISSUE_MS` sont réglées au-dessus.
export const MAX_EN_ATTENTE = 3;
export const GARDE_ISSUE_MS = 180_000;
export const MARGE_GARDES = 2000; // gardes locales avant « remis » (aucun réseau) : marge ajoutée à CAPTURE_MS dans l'essai de bornes
const MAX_ISSUES = 20;
const TROP_EN_ATTENTE = 'trop d’envois en attente : rien n’est parti';
export const CONFIRME_MS = 500; // l'ouverture de la vue exige deux captures d'accord à cet écart
export const STABLE_MS = 2000; // une forme d'écran inconnue (sans pied d'aide reconnu) n'ouvre la vue qu'après ce temps de captures d'accord (#110)
export const CROCHET_MS = 30_000; // question du crochet jamais vue au fil : ignorée passé ce délai (requête annexe sans dialogue)
export const TACHES_MS = 2000; // veille des tâches de fond : sorties, registre des sessions, passage du temps
const MAX_TACHES = 40; // lignes publiées : toutes les tâches en cours, puis les finies les plus récentes
export const RETARD_MAX = 8 << 20; // au-delà, le retard de lecture du transcript est sauté (le flux l'a)
const ASK = 'AskUserQuestion';
const RE_COLLE = /<\/?pasted_content\b[^>]*>/g; // enveloppe des textes collés : bruit à l'écran
const RE_CTRL = /[\x00-\x1f\x7f]+/g;

export type Json = Record<string, unknown>;
export interface Tour {
  n: number;
  role: 'user' | 'assistant';
  text: string;
  ts?: string;
  tool: boolean;
  sys?: string | null;
  e?: string; // clé de la session suivie : un tour d'une autre clé n'est pas du même fil
  outil?: Outil; // appel d'outil : de quoi faire sa rangée
  res?: Resultat; // résultat : l'appel qu'il clôt, en erreur ou non
  cmd?: Cmd; // entrée `!` ou `/` : carte au lieu d'une bulle
  vocal?: true; // #121 : message envoyé en mode appel (la marque du cockpit a été retirée du texte publié) ; présent seulement quand vrai
}
// Appel d'outil. Edit : `ancien`, `nouveau`, `tous` (replace_all) ; Write : `contenu` ; AskUserQuestion :
// `questions` (bornées). Chaque champ passe par `plafond` ; `tronque` dit qu'un champ a été coupé.
export interface Outil {
  id: string;
  nom: string;
  desc?: string;
  ancien?: string;
  nouveau?: string;
  tous?: boolean;
  contenu?: string;
  questions?: Question['questions'];
  tronque?: boolean;
  arg?: string; // argument principal pour l'en-tête façon CLI (`argPrincipal`) : première ligne, 200 caractères ; vide = aucun argument
}
// Hunk d'une différence structurée : `a` = 1re ligne de l'ancien, `b` = 1re ligne du nouveau, `lignes` préfixées
// par ` `, `+` ou `-`.
export interface Hunk {
  a: number;
  b: number;
  lignes: string[];
}
// Résultat d'outil. `patch` (Edit, Write) : la différence que Claude Code a calculée, posée seulement si elle
// porte au moins une ligne ; `cree` : Write d'un fichier neuf ; `reponses` : AskUserQuestion répondue ; `issue` : refusé (par le
// user ou par un contrôle) ou interrompu (session finie avant le résultat), lu sur le texte d'une erreur ; `outils` : noms
// des outils chargés par ToolSearch ; `images` : métadonnées des images du résultat (les octets restent côté serveur, `cle`
// = leur clé en mémoire, absente quand l'image n'est pas servie).
export interface Resultat {
  id: string;
  err: boolean;
  patch?: Hunk[];
  cree?: boolean;
  reponses?: { question: string; reponse: string }[];
  tronque?: boolean;
  issue?: 'refus' | 'interrompu';
  outils?: string[];
  images?: ImageRes[];
}
export interface ImageRes {
  cle?: string;
  type: string;
  octets: number;
}
// Entrée de commande du transcript, typée : `shell` (`!`) ou `commande` (`/`) avec leur ligne, leurs
// arguments et, si elle est dans la même entrée, leur sortie ; `sortie` quand la sortie arrive seule
// (le navigateur la rattache à la commande qui la précède).
export interface Cmd {
  genre: 'shell' | 'commande' | 'sortie';
  ligne?: string;
  args?: string;
  sortie?: string;
  erreur?: string;
}
export interface Question {
  id: string;
  ts?: string;
  questions: { question: string; header: string; multiSelect: boolean; options: { label: string; description: string }[] }[];
}
export type Reponse = { option?: number; options?: number[]; text?: string };

const obj = (x: unknown): Json => (x && typeof x === 'object' && !Array.isArray(x) ? (x as Json) : {});

// City suivie quand la config ne la nomme pas : la seule qui tourne (#49). Avec plusieurs, aucun choix au hasard.
// Même règle que `cityQuiTourne` du module city (un module n'importe pas un autre module).
export function cityQuiTourne(cities: Json[]): string {
  const n = cities.filter((x) => x.running).map((x) => String(x.name ?? ''));
  if (!n.length || !n[0]) throw new Error('aucune city ne tourne');
  if (n.length > 1) throw new Error(`plusieurs cities tournent (${n.join(', ')}) : fixe \`city\` dans la config`);
  return n[0];
}
const str = (x: unknown) => (typeof x === 'string' ? x : '');
const SANS_CIBLE = new Set(['load-buffer', 'delete-buffer', 'list-sessions', 'show-environment']); // delete-buffer (#109) : commande sans `-t`, nommée par son tampon
const GESTES_ECRAN = new Set(['send-keys', 'paste-buffer', 'load-buffer']); // commandes tmux qui peuvent changer l'écran du maire (D-4)
// Terminal du maire (#113) : la session tmux n'est pas reconnue. Trois mots fermés publiés (`Tete.terminal`) ; les textes du journal et
// des refus viennent de listes fermées, jamais d'un nom de session, d'un chemin, d'un code ni d'un stderr.
export type RaisonTerminal = 'variables-absentes' | 'aucune-session' | 'acces-en-echec';
export const RAISONS_TERMINAL: Record<RaisonTerminal, string> = {
  'variables-absentes': 'variables absentes de la session',
  'aucune-session': 'aucune session',
  'acces-en-echec': 'commande d’accès en échec',
};
export const TERMINAL_INJOIGNABLE = 'terminal du maire injoignable';
const RIEN_TAPE = ' (rien n’est tapé)';
const SESSION_AUTRE = `la session tmux n’est plus celle que suit le panneau : réessaie dans un instant${RIEN_TAPE}`;
const CIBLE_CHANGEE = `la session tmux du maire a changé pendant le geste${RIEN_TAPE}`;
// Réponse à une question (#115) : deux refus fermés, statut 409. Ni écran, ni question, ni option, ni nom de session dans le texte.
export const DIALOGUE_INTROUVABLE = `dialogue introuvable à l’écran du maire${RIEN_TAPE} : réponds dans le terminal`;
export const DIALOGUE_AUTRE_VOLET = `le dialogue du maire n’est plus sur sa première question${RIEN_TAPE} : finis d’y répondre dans le terminal`;
// Longueur minimale (après `ecraser`) d'une marque distinctive d'un volet.
export const SEUIL_MARQUE = 12;
// Envoi par tmux d'abord (#109). Seuil du collage : relevé dans le code embarqué de Claude Code 2.1.322 (`iZ`) : au-delà de 800 caractères,
// ou de plus de `min(lignes du terminal − 10, 2)` sauts de ligne, le programme remplace le collage par une étiquette `[Pasted text #N …]`.
// À relever de nouveau quand le programme du maire change de version.
export const SEUIL_COLLAGE = 800;
export const VERIF_MS = 3000; // borne de la vérification du collage (aucune Entrée avant le verdict `vu`)
export const ISSUE_MS = 3000; // borne de la lecture de l'issue après Entrée (la valeur d'`attente` de `taper`)
// Textes fermés des refus de la voie tmux : aucune valeur reçue, et chacun dit où est le message.
const COLLAGE_NON_VU = 'collage non vu à l’écran du maire : Entrée n’est pas tapée, le message n’est pas parti ; vérifie la saisie du terminal du maire (rien n’est renvoyé)';
const COLLAGE_AUTRE = 'la saisie du maire porte un autre texte que le message : Entrée n’est pas tapée, le message est resté dans la saisie du maire ; vérifie dans le terminal (rien n’est renvoyé)';
const COLLAGE_FORME = 'forme de la saisie du maire non reconnue après le collage : Entrée n’est pas tapée, le message est resté dans la saisie du maire ; vérifie dans le terminal (rien n’est renvoyé)';
const COLLAGE_INCERTAIN = 'collage incertain : le message est peut-être dans la saisie du maire, Entrée n’est pas tapée ; vérifie dans le terminal (rien n’est renvoyé)';
const COLLE_NON_VALIDE = 'collé, non validé : la session tmux du maire a changé avant Entrée ; le message est resté dans la saisie du maire (rien n’est renvoyé)';
const RESTE_SAISIE = 'message resté dans la saisie du maire : vérifie dans le terminal';
export const REEVALUATION_MS = 5 * INVITE_MS; // cadence de la réévaluation de la cible tmux (au plus une exploration par période)
// Relance d'une session (#116) : le geste « Relancer » appelle la seule route `POST <base>/session/<sid>/kill` du superviseur. Constantes de
// garde, dites dans le guide. `RELANCE_MIN_MS` : au moins les 120 s que le relevé a tenues entre deux remplacements, loin de « trois
// remplacements rapprochés » que la ville met à l'écart. `RETOUR_MS` : 2,6 fois le plus long retour relevé (68 s). Bornes d'une commande :
// l'attente de la première relecture pendant la pause (`sessionMs`, 10 s) + `BUDGET_RELANCE_MS` restent sous les 30 s du cœur
// (`DELAI_COMMANDE_MS`), avec de la marge : la réponse est alors toujours le texte fermé du module, jamais le délai générique du cœur.
export const RELANCE_MIN_MS = 180_000;
export const RETOUR_MS = 180_000;
export const LECTURE_AVANT_MS = 5000; // lecture de la session juste avant le `kill`
export const KILL_MS = 12_000; // borne de l'appel `kill`
export const BUDGET_RELANCE_MS = 17_000; // total de la commande : base, lecture d'avant et `kill` (somme de leurs bornes, sans l'attente de la pause)
export const LECTURE_RETOUR_MS = 5000; // au plus une lecture du retour par période, une seule en vol
export const REVENUE_MS = 10_000; // durée de publication de « revenue »
export const FIN_MESSAGE_MS = 60_000; // durée de publication de « pas revenue » ou « pas vue repartir » après la borne
// Les seules lignes du journal qui commencent par `relance :` (aucun identifiant de session, nom de pod, corps, adresse ni clé).
export const MOTS_RELANCE: readonly string[] = [
  'relance : demandée',
  'relance : incertaine',
  'relance : incertaine (5xx)',
  'relance : échec (injoignable)',
  'relance : refusée (non offerte)',
  'relance : refusée (en cours)',
  'relance : refusée (trop proche)',
  'relance : refusée (session inconnue)',
  'relance : refusée (état de la session)',
  'relance : refusée par le superviseur (404)',
  'relance : refusée par le superviseur (403)',
  'relance : refusée par le superviseur (409)',
  'relance : refusée par le superviseur (422)',
  'relance : refusée par le superviseur (4xx)',
  'relance : revenue',
  'relance : pas revenue dans le délai',
  'relance : pas vue repartir dans le délai',
  // #120 : le message d'office. Une ligne par issue, jamais le texte, l'heure ni un identifiant.
  'relance : maire prévenu',
  'relance : prévenir reporté',
  'relance : maire non prévenu (attente d’une réponse)',
  'relance : maire non prévenu (message du user d’abord)',
  'relance : maire non prévenu (session changée)',
  'relance : maire non prévenu (délai dépassé)',
  'relance : maire non prévenu (échec d’envoi)',
  'relance : maire non prévenu (relance incertaine)',
  'relance : maire non prévenu (retour non vu)',
  'relance : maire non prévenu (nouvelle relance)',
];
const RELANCE_NON_OFFERTE = 'la relance n’est pas offerte pour ce maire (rien n’est relancé)'; // #119 : texte fermé, ni clé, ni valeur, ni identifiant
const RELANCE_EN_COURS = 'relance déjà en cours : attends le retour du maire (rien n’est relancé)';
const RELANCE_TROP_PROCHE = 'relance trop proche de la précédente : attends un peu avant de relancer de nouveau (rien n’est relancé)';
export const RELANCE_EN_COURS_ECRITURE = 'relance en cours : attends le retour du maire (rien n’est parti)';
const RELANCE_ETAT = 'la session n’est pas dans un état où la relancer est sûr : vérifie dans le terminal (rien n’est relancé)';
const RELANCE_INJOIGNABLE = 'superviseur injoignable : la relance n’est pas partie';
const RELANCE_INCERTAINE = 'réponse non reçue : la relance est peut-être partie ; vérifie le terminal (rien n’est renvoyé)';
const RELANCE_5XX = 'erreur du superviseur : la relance est peut-être partie ; vérifie le terminal (rien n’est renvoyé)';
const RELANCE_404 = 'session inconnue du superviseur : rien n’est relancé';
const RELANCE_409 = 'une relance est déjà en cours côté ville : rien de plus n’est relancé'; // #120 : le 409 du superviseur pendant la recréation
const RELANCE_REFUSEE = 'relance refusée par le superviseur';
const SESSION_MAIRE_INCONNUE = 'session du maire inconnue';
// Le message d'office (#120, option A du user) : un seul message, à texte fixe, envoyé au maire relancé une fois sa session revenue. Le texte est
// une constante du module ; `{heure}` (HH:MM UTC de l'acceptation de la relance) est la seule partie variable et `messageRelance` n'a pas d'autre
// argument : rien de la page, d'un message, d'une planche, d'une question, d'une chaîne, de la config ni de l'état n'y entre.
export const MESSAGE_RELANCE =
  '[cockpit] Ta session a été relancée depuis le cockpit à {heure} UTC. Tout ce qui tournait chez toi est perdu : tâches de fond, guets de workflow, commandes en arrière-plan. Repose tes guets et vérifie l’état de tes workflows en cours. Message automatique, sans réponse attendue.';
export function messageRelance(depuis: number): string | null {
  if (typeof depuis !== 'number' || !Number.isInteger(depuis) || depuis < 0) return null;
  try {
    return MESSAGE_RELANCE.replace('{heure}', () => new Date(depuis * 1000).toISOString().slice(11, 16));
  } catch {
    return null; // date hors bornes
  }
}
// Au plus `PREVENIR_ESSAIS` appels refusés avant que rien parte, dans les `PREVENIR_FENETRE_MS` qui suivent le retour vu : puis l'abandon, dit en mots.
export const PREVENIR_ESSAIS = 5;
export const PREVENIR_FENETRE_MS = 300_000;
export const MOTIFS_PREVENIR = [
  'attente d’une réponse',
  'message du user d’abord',
  'session changée',
  'délai dépassé',
  'échec d’envoi, vérifie le terminal',
  'relance incertaine',
  'retour non vu',
  'nouvelle relance',
] as const;
type Motif = (typeof MOTIFS_PREVENIR)[number];
type EtatPrevenir = 'en attente' | 'prêt' | 'envoi en cours' | 'prévenu' | 'non prévenu';
// Classes d'issue d'un `expedier` refusé AVANT que rien parte : on peut retenter (bornée). Toute autre classe d'échec : la livraison a pu partir, jamais de second envoi.
const REPRISES_PREVENIR: ReadonlyMap<string, Motif> = new Map<string, Motif>([
  ['refusé : annulation en cours', 'message du user d’abord'],
  ['refusé : file pleine', 'message du user d’abord'],
  ['refusé : envoi en cours', 'message du user d’abord'],
  ['refusé : invite', 'attente d’une réponse'],
  ['refusé : question ouverte', 'attente d’une réponse'],
  ['refusé : autorisation en attente', 'attente d’une réponse'],
]);
interface Prevenir {
  relance: Relance; // l'objet de la relance acceptée : l'identité de l'objet, pas le sid, dit « la même relance »
  sid: string;
  depuis: number; // r.depuis à l'acceptation : la seule entrée de `messageRelance`
  etat: EtatPrevenir;
  motif?: Motif; // `non prévenu` seulement
  attente?: Motif; // dernier motif d'attente vu (motif d'abandon à la fin de la fenêtre)
  retour?: number; // horloge du retour vu
  tentatives: number; // appels refusés avant départ
  fin?: number; // horloge : fin de la publication d'un état final
}
type EtatRelance = 'en vol' | 'demandée' | 'incertaine' | 'revenue' | 'pas revenue' | 'pas partie';
interface Relance {
  etat: EtatRelance;
  t0: number; // horloge (monotone), début de la relance acceptée : la borne de retour se compte depuis là
  depuis: number; // secondes, `Date.now() / 1000` : publié
  sid: string; // la session visée : celle que le module suivait quand la relance a été acceptée
  parti: boolean; // le départ de la session a été vu (lecture : pas `active` et `running`)
  lu: number; // horloge de la dernière lecture du retour
  lecture: boolean; // une lecture du retour est en vol
  fin?: number; // horloge : fin de la publication d'un état final
}
// Échec d'une commande tmux, classé en interne : `sansServeur` dit « tmux n'a pas de serveur à ce socket » (lu sur son stderr, qui n'est
// ni gardé ni publié). Le message reste celui d'avant.
class ErreurTmux extends Error {
  readonly sansServeur: boolean;
  constructor(message: string, sansServeur: boolean) {
    super(message);
    this.sansServeur = sansServeur;
  }
}
const RE_SANS_SERVEUR = /no server running|error connecting to/;
const RE_ID = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/; // nom de session tmux ou identifiant Gas City lu hors de la config : ni `/` ni `:`
// Connexion refusée : rien n'a pu partir (à la différence d'un délai, d'un `ECONNRESET` ou d'une erreur HTTP, où la requête a pu arriver).
const refusee = (e: unknown) => {
  const c = (e as { cause?: { code?: string; errors?: { code?: string }[] } } | null)?.cause;
  return c?.code === 'ECONNREFUSED' || (!!c?.errors?.length && c.errors.every((x) => x.code === 'ECONNREFUSED'));
};
const injoignable = (e: unknown) => e instanceof TypeError || (e instanceof Error && e.name === 'TimeoutError'); // fetch sans réponse (pas un refus HTTP)
// `follow` ne trouve la session du maire nulle part : jamais tue en mode fichier (le fil lu serait celui d'un maire disparu).
// `api` : ce que `state.api` dit alors, `injoignable` seulement si le superviseur n'a pas répondu.
class SansSession extends Error {
  api: string | null;
  constructor(message: string, api: string | null) {
    super(message);
    this.api = api;
  }
}
// Lignes JSONL → objets ; une ligne illisible ou qui n'est pas un objet est sautée.
function analyser(lignes: string[]): Json[] {
  const out: Json[] = [];
  for (const l of lignes) {
    try {
      const m: unknown = JSON.parse(l);
      if (m && typeof m === 'object' && !Array.isArray(m)) out.push(m as Json);
    } catch {
      /* ligne illisible : sautée */
    }
  }
  return out;
}
const dormir = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
export const tilde = (c: string) => c.replace(/^~(?=\/|$)/, homedir());

// Une ligne pour un appel d'outil : « [Bash] git status ».
export function ligneOutil(nom: unknown, entree: unknown): string {
  const inp = obj(entree);
  let arg: string;
  if (nom === ASK) {
    arg = (Array.isArray(inp.questions) ? inp.questions : []).map((q) => str(obj(q).question)).join(' / ');
  } else {
    const k = ['command', 'file_path', 'pattern', 'description', 'url', 'query'].find((x) => typeof inp[x] === 'string');
    arg = (k ? (inp[k] as string) : '') || JSON.stringify(inp);
  }
  return `[${String(nom)}] ${[...arg].slice(0, 2000).join('')}`;
}

// Argument principal d'un appel, pour l'en-tête « Bash(git status) » : une clé par outil connu ; pour tout autre nom (outil
// MCP, outil apparu après cette version) le 1er champ texte d'une liste usuelle, sinon le 1er champ texte, sinon le JSON
// compact. Entrée `{}` : aucun argument (l'en-tête ne porte que le nom). Première ligne non vide seulement, 200 caractères.
const ARG_PAR_OUTIL: Record<string, string[]> = {
  Bash: ['command'],
  Read: ['file_path'],
  Edit: ['file_path'],
  MultiEdit: ['file_path'],
  Write: ['file_path'],
  NotebookEdit: ['notebook_path'],
  Grep: ['pattern'],
  Glob: ['pattern'],
  Agent: ['description'],
  Task: ['description'],
  Skill: ['skill'],
  ToolSearch: ['query'],
  WebFetch: ['url'],
  WebSearch: ['query'],
  Monitor: ['description'],
  TaskStop: ['task_id'],
  CronCreate: ['cron'],
  CronDelete: ['id'],
  SendMessage: ['to'],
  ScheduleWakeup: ['reason'],
  SendFeedback: ['title'],
  LSP: ['operation', 'filePath'],
  Workflow: ['name'],
  Artifact: ['action', 'file_path'],
};
const ARG_USUELS = ['command', 'file_path', 'path', 'pattern', 'query', 'url', 'description', 'skill', 'name', 'title', 'id', 'prompt'];
export function argPrincipal(nom: unknown, entree: unknown): string {
  const inp = obj(entree);
  const texte = (k: string) => (typeof inp[k] === 'string' ? (inp[k] as string) : '');
  let arg = (ARG_PAR_OUTIL[String(nom)] ?? []).map(texte).filter(Boolean).join(' ');
  if (!arg.trim()) {
    const k = ARG_USUELS.find((x) => texte(x).trim()) ?? Object.keys(inp).find((x) => texte(x).trim());
    arg = k ? texte(k) : Object.keys(inp).length ? JSON.stringify(inp) : '';
  }
  const lignes = arg.split('\n').map((x) => x.trim()).filter(Boolean);
  const [t, coupe] = borne(lignes[0] ?? '', 200);
  return t + (coupe || lignes.length > 1 ? '…' : '');
}

// Images d'un résultat : seuls ces types sont servis (jamais SVG), 1 Mio décodé au plus.
const IMAGES_SERVIES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp']);
export const MAX_IMAGE = 1 << 20;
export const MAX_IMAGES = 64; // images gardées en mémoire (les plus récentes)
const MAX_IMAGES_RESULTAT = 8;
const RE_ID_IMAGE = /^[A-Za-z0-9_-]{1,80}$/;
export const RE_CLE_IMAGE = /^[A-Za-z0-9_-]{1,80}-\d{1,2}$/;
const octetsBase64 = (b64: string) => Math.floor((b64.length * 3) / 4) - (b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0);
const ko = (octets: number) => `${Math.max(1, Math.round(octets / 1024))} Ko`;

type ImageBrute = { type: string; octets: number; b64: string };
// Blocs d'un résultat : texte, noms des `tool_reference` (ToolSearch), images en base64 (les autres sources ne sont pas servies).
function blocsResultat(contenu: unknown): { textes: string[]; outils: string[]; images: ImageBrute[] } {
  const r = { textes: [] as string[], outils: [] as string[], images: [] as ImageBrute[] };
  if (!Array.isArray(contenu)) {
    r.textes.push(str(contenu));
    return r;
  }
  for (const x of contenu) {
    const b = obj(x);
    if (b.type === 'tool_reference') r.outils.push(str(b.tool_name));
    else if (b.type === 'image') {
      const src = obj(b.source);
      const b64 = src.type === 'base64' ? str(src.data) : '';
      r.images.push({ type: str(src.media_type) || 'image', octets: b64 ? octetsBase64(b64) : 0, b64 });
    } else if (typeof b.text === 'string') r.textes.push(b.text);
  }
  return r;
}

function texteResultat(contenu: unknown): string {
  const { textes, outils, images } = blocsResultat(contenu);
  const lignes = [...textes, ...images.map((i) => `[image ${i.type.replace(/^image\//, '')}, ${ko(i.octets)}]`)];
  if (outils.length) lignes.push(`${outils.length} outil${outils.length > 1 ? 's' : ''} chargé${outils.length > 1 ? 's' : ''} : ${outils.filter(Boolean).slice(0, 20).join(', ')}`);
  return '[result] ' + [...lignes.join('\n')].slice(0, 2000).join('');
}

// Refus et interruption d'un appel, lus en tête du texte d'une erreur (Claude Code 2.1.322).
const TEXTES_REFUS = ["The user doesn't want to proceed with this tool use", 'Permission for this command was denied by', 'Permission for this action was denied by'];
const TEXTES_INTERROMPU = ["[Tool call interrupted: the session ended before this call's result was recorded"];
function issueResultat(contenu: unknown): 'refus' | 'interrompu' | undefined {
  const t = blocsResultat(contenu).textes.join('\n').trimStart();
  if (TEXTES_REFUS.some((x) => t.startsWith(x))) return 'refus';
  if (TEXTES_INTERROMPU.some((x) => t.startsWith(x))) return 'interrompu';
  return undefined;
}

// Champs d'un résultat tirés de ses blocs : issue (erreur seulement), outils chargés, images. `garder` reçoit les octets d'une
// image servie et rend sa clé `<tool_use_id>-<rang>` ; sans `garder` (sous-agent) aucune clé : l'image n'est pas servie.
function champsBlocs(id: string, contenu: unknown, err: boolean, garder?: (cle: string, type: string, corps: Buffer) => void): Partial<Resultat> {
  const { outils, images } = blocsResultat(contenu);
  const issue = err ? issueResultat(contenu) : undefined;
  return {
    ...(issue ? { issue } : {}),
    ...(outils.length ? { outils: outils.filter(Boolean).slice(0, 20) } : {}),
    ...(images.length
      ? {
          images: images.slice(0, MAX_IMAGES_RESULTAT).map((i, rang): ImageRes => {
            const cle = `${id}-${rang}`;
            if (!garder || !IMAGES_SERVIES.has(i.type) || i.octets > MAX_IMAGE || !i.octets || !RE_ID_IMAGE.test(id)) return { type: i.type, octets: i.octets };
            garder(cle, i.type, Buffer.from(i.b64, 'base64'));
            return { cle, type: i.type, octets: i.octets };
          }),
        }
      : {}),
  };
}

// Texte entièrement enveloppé dans `<system-reminder>` : jamais tapé par le user (réveils différés de Gas City,
// rappels). Un texte du user suivi ou précédé d'un tel bloc n'y répond pas : il reste une bulle, sans perte.
const RE_RAPPEL = /^<system-reminder>[\s\S]*<\/system-reminder>\s*$/;
// Réveils différés que Gas City tape quand la session redevient libre, sans enveloppe.
const RE_RAPPELS_LIBRES = /^Deferred reminders:\n[\s\S]*\nThese were queued until the session went idle\.\s*$/;
// Items d'un réveil de Gas City : `- [source] message`.
const RE_SOURCE = /^- \[([^\]\n]+)\] /gm;

// Nature d'un message qui n'est pas du user, à replier en une ligne, ou null (bulle du user). Champs de la ligne
// d'abord (`origin` de Claude Code), puis l'enveloppe des réveils de Gas City, qui arrivent tapés dans tmux.
function natureSys(m: Json, texte: string): string | null {
  if (m.isCompactSummary) return 'résumé de compaction';
  if ((obj(m.origin).kind ?? obj(obj(m.attachment).origin).kind) === 'task-notification' || texte.startsWith('<task-notification>')) return 'notification de tâche';
  if (RE_INVITE_GC.test(texte)) return 'message de démarrage de Gas City';
  if (RE_RAPPEL.test(texte) || RE_RAPPELS_LIBRES.test(texte)) {
    const sources = [...texte.matchAll(RE_SOURCE)].map((x) => x[1]);
    return sources.length && sources.every((s) => s === 'mail') ? 'courrier' : 'rappel';
  }
  return null;
}

const PLAFOND = 20000;
const plafond = (x: string) => [...x].slice(0, PLAFOND).join('');
// Un champ borné : [texte, coupé ?].
const borne = (x: string, max = PLAFOND): [string, boolean] => {
  const c = [...x];
  return c.length > max ? [c.slice(0, max).join(''), true] : [x, false];
};
// Séquences ANSI (ESC réels), puis les restes « [2m » que laissent certains rendus sans ESC.
const sansAnsi = (x: string) => x.replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '').replace(/\[\d+(;\d+)*m/g, '');
const BALISES = new Set(['bash-input', 'bash-stdout', 'bash-stderr', 'command-name', 'command-message', 'command-args', 'local-command-stdout', 'local-command-stderr']);

// Texte entièrement fait de balises connues, bien fermées → nom → contenu ; sinon null (le texte
// reste une bulle, sans perte).
export function balises(texte: string): Map<string, string> | null {
  const r = new Map<string, string>();
  let reste = texte;
  for (let m = /^\s*<([a-z-]+)>([\s\S]*?)<\/\1>/.exec(reste); m; m = /^\s*<([a-z-]+)>([\s\S]*?)<\/\1>/.exec(reste)) {
    if (!BALISES.has(m[1]) || r.has(m[1])) return null;
    r.set(m[1], m[2]);
    reste = reste.slice(m[0].length);
  }
  return r.size && !reste.trim() ? r : null;
}

// Une sortie : sans ANSI, bornée, `(no content)` = vide.
const propre = (x = '') => {
  const t = plafond(sansAnsi(x).trim());
  return t === '(no content)' ? '' : t;
};

// Entrée balisée → commande typée, ou null.
function cmdDe(texte: string): Cmd | null {
  const b = balises(texte);
  if (!b) return null;
  const sortie = propre(b.get('bash-stdout') ?? b.get('local-command-stdout'));
  const erreur = propre(b.get('bash-stderr') ?? b.get('local-command-stderr'));
  const sorties = { ...(sortie ? { sortie } : {}), ...(erreur ? { erreur } : {}) };
  const shell = b.get('bash-input');
  const nom = b.get('command-name')?.trim();
  if (shell != null) return { genre: 'shell', ligne: plafond(shell.trim()), ...sorties };
  if (nom) return { genre: 'commande', ligne: plafond(nom), args: plafond((b.get('command-args') ?? '').trim()), ...sorties };
  return b.has('bash-stdout') || b.has('bash-stderr') || b.has('local-command-stdout') || b.has('local-command-stderr') ? { genre: 'sortie', ...sorties } : null;
}

// Texte de repli d'un tour de commande (recherche, bulle optimiste du navigateur).
const texteCmd = (c: Cmd) => (c.genre === 'shell' ? `!${c.ligne}` : c.genre === 'commande' ? [c.ligne, c.args].filter(Boolean).join(' ') : [c.sortie, c.erreur].filter(Boolean).join('\n'));

// Clé de déduplication d'une ligne : son uuid ; sinon (queue-operation, attachment sans uuid) son
// identifiant de livraison, sinon type, horodatage, opération et contenu. null = ligne sans clé, ignorée.
export function cleLigne(m: Json): string | null {
  const u = str(m.uuid);
  if (u) return u;
  const a = obj(m.attachment);
  const id = str(m.deliveryId) || str(a.delivery_id) || str(m.commandUuid) || str(a.source_uuid);
  if (id) return `id:${id}`;
  return str(m.type) && str(m.timestamp) ? `${str(m.type)}:${str(m.timestamp)}:${str(m.operation)}:${str(m.content)}` : null;
}

// Champs ajoutés à l'appel d'un outil (Edit, Write, AskUserQuestion), bornés ; rien pour les autres.
function champsAppel(nom: unknown, entree: unknown): Partial<Outil> {
  const inp = obj(entree);
  if (nom === 'Edit') {
    const [ancien, a] = borne(str(inp.old_string));
    const [nouveau, n] = borne(str(inp.new_string));
    return { ancien, nouveau, ...(inp.replace_all === true ? { tous: true } : {}), ...(a || n ? { tronque: true } : {}) };
  }
  if (nom === 'Write') {
    const [contenu, c] = borne(str(inp.content));
    return { contenu, ...(c ? { tronque: true } : {}) };
  }
  if (nom === ASK) {
    const v = vueQuestion('', entree, undefined);
    if (!v) return {};
    let coupe = v.questions.length > 4;
    const bn = (x: string, max: number) => {
      const [t, c] = borne(x, max);
      coupe ||= c;
      return t;
    };
    const questions = v.questions.slice(0, 4).map((q) => {
      coupe ||= q.options.length > 8;
      return {
        question: bn(q.question, 500),
        header: bn(q.header, 200),
        multiSelect: q.multiSelect,
        options: q.options.slice(0, 8).map((o) => ({ label: bn(o.label, 500), description: bn(o.description, 500) })),
      };
    });
    return { questions, ...(coupe ? { tronque: true } : {}) };
  }
  return {};
}

// Champs ajoutés au résultat d'un outil, lus dans `toolUseResult` (champ interne de Claude Code : lu
// défensivement, jamais d'erreur). Lu seulement quand la ligne ne porte qu'un `tool_result` : sinon le
// résultat ne s'attribue pas à coup sûr. `originalFile` n'est jamais repris.
function champsResultat(m: Json): Partial<Resultat> {
  const r = obj(m.toolUseResult);
  const sortie: Partial<Resultat> = {};
  if (Array.isArray(r.structuredPatch)) {
    let reste = PLAFOND;
    const patch: Hunk[] = [];
    for (const h of r.structuredPatch.map(obj)) {
      if (reste <= 0) {
        sortie.tronque = true;
        break;
      }
      const lignes: string[] = [];
      for (const l of Array.isArray(h.lines) ? h.lines : []) {
        if (typeof l !== 'string') continue;
        const [t, c] = borne(l, reste);
        if (c) sortie.tronque = true;
        lignes.push(t);
        reste -= [...t].length;
        if (reste <= 0) {
          sortie.tronque = true;
          break;
        }
      }
      if (lignes.length) patch.push({ a: Number(h.oldStart) || 1, b: Number(h.newStart) || 1, lignes });
    }
    if (patch.length) sortie.patch = patch; // `[]` (Write d'un fichier neuf) n'est pas une différence
  }
  if (r.type === 'create') sortie.cree = true;
  if (r.answers && typeof r.answers === 'object' && !Array.isArray(r.answers)) {
    const reponses = Object.entries(r.answers as Json)
      .slice(0, 10)
      .map(([q, v]) => ({ question: borne(q, 500)[0], reponse: borne(typeof v === 'string' ? v : JSON.stringify(v) ?? '', 2000)[0] }));
    if (reponses.length) sortie.reponses = reponses;
  }
  return sortie;
}

// Une ligne JSONL de Claude Code → tours. Pensées, méta et lignes techniques sont tues ; un
// appel d'outil et son résultat sont marqués (le navigateur les replie), comme les longs
// messages système (`sys` = leur nature) ; enveloppes de collage retirées (affichage
// seulement : Gas City garde le fil intact). Entrées de commande (`!`, `/`, balisées) typées
// en `cmd` ; un message absorbé en cours de tour (`attachment` `queued_command`) devient la bulle
// du user. Les lignes d'un sous-agent (`isSidechain`) sont tues, sauf pour sa propre conversation (`laterale`).
export function toursBruts(m: Json, { laterale = false, image }: { laterale?: boolean; image?: (cle: string, type: string, corps: Buffer) => void } = {}): Omit<Tour, 'n'>[] {
  const genre = m.type;
  if (m.isMeta || (m.isSidechain && !laterale)) return [];
  const ts = typeof m.timestamp === 'string' ? m.timestamp : undefined;
  if (genre === 'system') {
    const cmd = m.subtype === 'local_command' ? cmdDe(str(m.content)) : null;
    return cmd ? [{ role: 'user', text: texteCmd(cmd), ts, tool: false, sys: null, cmd }] : [];
  }
  if (genre === 'attachment') {
    const a = obj(m.attachment);
    const p = a.type === 'queued_command' && a.commandMode === 'prompt' ? str(a.prompt) : '';
    if (!p.trim()) return [];
    const text = plafond(p.replace(RE_COLLE, ''));
    return [{ role: 'user', text, ts, tool: false, sys: natureSys(m, text.trimStart()) }];
  }
  if (genre !== 'user' && genre !== 'assistant') return [];
  const c = obj(m.message).content;
  const blocs: unknown[] = typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : [];
  const sortie: Omit<Tour, 'n'>[] = [];
  for (const brut of blocs) {
    const b = obj(brut);
    if (b.type === 'text' && str(b.text).trim()) {
      const cmd = genre === 'user' ? cmdDe(str(b.text)) : null;
      if (cmd) {
        sortie.push({ role: 'user', text: texteCmd(cmd), ts, tool: false, sys: null, cmd });
        continue;
      }
      const text = plafond(str(b.text).replace(RE_COLLE, ''));
      sortie.push({ role: genre, text, ts, tool: false, sys: genre === 'user' ? natureSys(m, text.trimStart()) : null });
    } else if (b.type === 'tool_use') {
      const desc = str(obj(b.input).description);
      const arg = argPrincipal(b.name, b.input);
      const outil: Outil = { id: str(b.id), nom: String(b.name), ...(desc ? { desc: [...desc].slice(0, 200).join('') } : {}), arg, ...champsAppel(b.name, b.input) };
      sortie.push({ role: genre, text: ligneOutil(b.name, b.input), ts, tool: true, outil });
    } else if (b.type === 'tool_result') {
      const seul = blocs.filter((x) => obj(x).type === 'tool_result').length === 1;
      const id = str(b.tool_use_id);
      const err = b.is_error === true;
      sortie.push({ role: genre, text: texteResultat(b.content), ts, tool: true, res: { id, err, ...champsBlocs(id, b.content, err, image), ...(seul ? champsResultat(m) : {}) } });
    }
  }
  return sortie;
}

export function vueQuestion(id: unknown, entree: unknown, ts: unknown): Question | null {
  const qs = (Array.isArray(obj(entree).questions) ? (obj(entree).questions as unknown[]) : [])
    .filter((q) => q && typeof q === 'object' && !Array.isArray(q))
    .map((x) => {
      const q = obj(x);
      return {
        question: str(q.question),
        header: str(q.header),
        multiSelect: !!q.multiSelect,
        options: (Array.isArray(q.options) ? q.options : [])
          .filter((o) => o && typeof o === 'object' && !Array.isArray(o))
          .map((o) => ({ label: str(obj(o).label), description: str(obj(o).description) })),
      };
    });
  return qs.length ? { id: id as string, ts: typeof ts === 'string' ? ts : undefined, questions: qs } : null;
}

// Réponses du panneau → touches tmux, dans l'ordre du dialogue de Claude Code (relevé sur une
// session jetable) :
// - choix simple : le chiffre de l'option choisit et passe à la question suivante ; réponse
//   libre = chiffre de « Type something » (n+1), le texte, Entrée ;
// - choix multiple : chaque chiffre coche sans bouger le curseur, resté sur la 1re ligne ;
//   « Submit » est n+1 lignes plus bas, puis Entrée ;
// - l'écran de revue final (« Submit answers » = 1) est traité par l'appelant.
// Erreur si les réponses ne collent pas aux questions.
export function touchesReponse(questions: Question['questions'], reponses: unknown): string[][] {
  if (!Array.isArray(reponses) || reponses.length !== questions.length) throw new Error('une réponse par question');
  const touches: string[][] = [];
  questions.forEach((q, i) => {
    const a = reponses[i] as Reponse;
    const n = q.options.length;
    if (!a || typeof a !== 'object' || Array.isArray(a) || n < 1 || n > 8) throw new Error('réponse illisible');
    const entier = (k: unknown): k is number => Number.isInteger(k) && (k as number) >= 1 && (k as number) <= n;
    if (q.multiSelect) {
      const opts = a.options;
      if (!Array.isArray(opts) || !opts.length || new Set(opts).size !== opts.length || !opts.every(entier)) {
        throw new Error('choix multiple : options 1..n');
      }
      touches.push(...[...opts].sort((x, y) => x - y).map((k) => ['-l', String(k)]), ...Array.from({ length: n + 1 }, () => ['Down']), ['Enter']);
    } else if (entier(a.option)) {
      touches.push(['-l', String(a.option)]);
    } else if (typeof a.text === 'string' && a.text.replace(RE_CTRL, ' ').trim()) {
      touches.push(['-l', String(n + 1)], ['-l', [...a.text.replace(RE_CTRL, ' ').trim()].slice(0, 2000).join('')], ['Enter']);
    } else {
      throw new Error('option 1..n ou texte libre');
    }
  });
  return touches;
}

// Flux text/event-stream lu par morceaux → événements {event, data, id}.
export class LecteurSse {
  private reste = '';
  private ev: Record<string, string> = {};
  pousser(texte: string): Record<string, string>[] {
    const sortie: Record<string, string>[] = [];
    const lignes = (this.reste + texte).split('\n');
    this.reste = lignes.pop() ?? '';
    for (const brute of lignes) {
      const l = brute.replace(/\r$/, '');
      if (!l) {
        if (Object.keys(this.ev).length) sortie.push(this.ev);
        this.ev = {};
      } else if (!l.startsWith(':')) {
        const i = l.indexOf(':');
        const k = i < 0 ? l : l.slice(0, i);
        let v = i < 0 ? '' : l.slice(i + 1);
        if (v.startsWith(' ')) v = v.slice(1);
        this.ev[k] = k === 'data' && k in this.ev ? `${this.ev[k]}\n${v}` : v;
      }
    }
    return sortie;
  }
}

// Le dialogue de cette question est-il à l'écran du maire ?
// Début (40 caractères, blancs ramenés à une espace) sous lequel une question se reconnaît à l'écran.
const debutQuestion = (texte: string) => ecraser(texte).slice(0, 40);
export function dialogueOuvert(ecran: string, question: string): boolean {
  const p = ecraser(ecran);
  return p.includes('Enter to select') && p.includes(debutQuestion(question));
}

export type VerdictDialogue = 'reconnu' | 'autre volet' | 'introuvable';

// Le dialogue de la PREMIÈRE question est-il celui qui est ouvert, quand le début de sa question a pu sortir de l'écran visible (#115) ?
// `visible` = l'écran (les H dernières lignes), `historique` = ce qui est au-dessus, au plus `LIGNES_HISTORIQUE` lignes. Le pied « Enter to
// select » et les marques ne comptent QUE dans la partie visible : un texte resté dans l'historique ne reconnaît jamais un dialogue seul.
// Un doute vaut `introuvable` ou `autre volet` (refus, rien n'est tapé), jamais `reconnu`.
export function reconnaitreDialogue(visible: string, historique: string, questions: Question['questions']): VerdictDialogue {
  const q0 = questions[0];
  if (!q0) return 'introuvable';
  const V = ecraser(visible);
  if (!V.includes('Enter to select')) return 'introuvable';
  if (inviteTerminal(visible) !== null) return 'introuvable';
  if (V.includes('Ready to submit your answers?')) return 'autre volet';
  if (V.includes(debutQuestion(q0.question))) return dialogueOuvert(visible, q0.question) ? 'reconnu' : 'introuvable';
  const textes = questions.map((q) => [q.question, ...q.options.flatMap((o) => [o.label, o.description])].map((t) => ecraser(t)));
  const marques = (k: number) =>
    [...(k > 0 ? [questions[k].question] : []), ...questions[k].options.flatMap((o) => [o.label, o.description])]
      .map(debutQuestion)
      .filter((m) => m.length >= SEUIL_MARQUE && !textes.some((t, i) => i !== k && t.some((x) => x.includes(m))));
  const m0 = marques(0).some((m) => V.includes(m));
  const mk = questions.some((_, k) => k > 0 && marques(k).some((m) => V.includes(m)));
  const L = ecraser(historique + '\n' + visible);
  if (m0 && !mk && L.includes(debutQuestion(q0.question))) return 'reconnu';
  if (!m0 && mk) return 'autre volet';
  return 'introuvable';
}

// Options de l'enquête de satisfaction de Claude Code. Avant chaque envoi, Gas City cherche une
// ligne qui les porte toutes dans les 120 dernières lignes du terminal, enquête vivante ou
// simple texte affiché, et tape « 0 » puis Entrée : Claude Code soumet ce « 0 » comme un
// message, et le vrai texte attend la fin du tour. Coupées pour qu'aucune ligne de ce fichier
// ne déclenche ce motif.
export const OPTIONS_ENQUETE = ['1: Bad', '2: ' + 'Fine', '3: Good', '0: ' + 'Dismiss'];
export const ligneEnquete = (ecran: string) => ecran.split('\n').some((l) => OPTIONS_ENQUETE.every((o) => l.includes(o)));

// Invite d'autorisation de Claude Code dans le bas de l'écran du maire (ex. « Dangerous rm operation… », affichée même sans
// demande de permission, et que `pending` ne connaît pas) : sa question, ou null. Entrée y choisirait « 1. Yes ».
export function inviteTerminal(ecran: string): string | null {
  const l = ecran.split('\n').map((x) => x.replace(/^[\s│]+|[\s│]+$/g, '')).filter(Boolean).slice(-12);
  const q = l.find((x, i) => x.startsWith('Do you want to ') && /^❯\s*1\.\s*Yes/.test(l[i + 1] ?? ''));
  return q?.slice(0, 300) ?? null;
}

// Contenu de la zone de saisie : la dernière ligne « ❯ » de l'écran.
export function saisie(ecran: string): string {
  const l = ecran.split('\n').filter((x) => x.trimStart().startsWith('❯'));
  return l.length ? ecraser(l[l.length - 1].trimStart().slice(1)) : '';
}

// ── Écran du maire : zone de saisie et dialogues (annuler, modifier, interrompre) ───────────────────

const RE_FILET = /^[\s│]*─{3,}[\s│]*$/;
// Formes lues sur Claude Code 2.1.322 : la saisie est entre deux filets `───` (le dernier couple de l'écran) ; vide pendant
// qu'une file existe, elle porte l'indication ci-dessous (le `❯` aussi). Sans deux filets, la zone est inconnue (null).
const INDICATION_FILE = /^Press up to edit queued messages(, Enter to send them immediately)?$/;
const ENVOI_EN_COURS = 'un envoi est en cours : réessaie dans un instant (rien n’est tapé)';

// Refus d'un geste nommé (#110) : textes fermés, jamais l'écran ni une valeur reçue.
const TEXTE_REFUS_GESTE: Record<string, string> = {
  terminal: TERMINAL_INJOIGNABLE + RIEN_TAPE,
  echap: 'un Échap vient d’être envoyé : attends un instant (rien n’est tapé)',
  envoi: ENVOI_EN_COURS,
  attente: 'une question, une autorisation ou une invite attend ta réponse : réponds-y d’abord (rien n’est tapé)',
  dialogue: 'un dialogue est ouvert à l’écran du maire : réponds-y dans le terminal d’abord (rien n’est tapé)',
  saisie: 'la saisie du terminal du maire n’est pas vide : quelqu’un y tape, ou l’écran est inconnu (rien n’est tapé)',
  'etat-fond': 'le maire n’est pas en train d’exécuter une commande au premier plan (rien n’est tapé)',
  'etat-retour': 'le maire n’est pas au repos, saisie vide (rien n’est tapé)',
};

// Dialogues qu'Échap ou une touche de reprise fermerait ou validerait : questions, autorisations, sélecteur de retour
// (« Rewind » : Échap deux fois de suite sur une saisie vide ; relevé sur 2.1.322 : « Restore the code and/or conversation… »,
// « Enter to continue · Esc to cancel », sans filets `───`), boîtes de commande. Cherchés sur tout l'écran visible.
const MARQUEURS_DIALOGUE = ['Enter to select', 'Enter to confirm', 'Enter to continue', 'Esc to cancel', 'Restore the code and/or conversation', 'Restore conversation', 'Restore code'];

// Toutes les lignes de la zone de saisie (entre les deux derniers filets), ou null si l'écran n'en montre pas.
export function zoneSaisie(ecran: string): string | null {
  const l = ecran.split('\n');
  const f = l.flatMap((x, i) => (RE_FILET.test(x) ? [i] : []));
  return f.length < 2 ? null : l.slice(f[f.length - 2] + 1, f[f.length - 1]).join('\n');
}

// La saisie est-elle vide (toutes ses lignes) ? Zone inconnue : non, par prudence.
export function saisieVide(ecran: string): boolean {
  const z = zoneSaisie(ecran);
  if (z === null) return false;
  const t = ecraser(z).replace(/^❯\s*/, '');
  return t === '' || INDICATION_FILE.test(t);
}

// Une invite ou un dialogue est-il à l'écran ?
export const dialogueEcran = (ecran: string): boolean => inviteTerminal(ecran) !== null || MARQUEURS_DIALOGUE.some((m) => ecran.includes(m));

// ── Envoi par tmux d'abord (#109) : forme admise et reconnaissance du collage ─────────────────────────────────────
// Références de collage que la saisie de Claude Code reconnaît dans un texte (relevé dans le code embarqué de 2.1.322, regex `tX`) :
// `[Pasted text #N…]`, `[Image #N]`, `[...Truncated text #N +M lines...]`. Un texte qui en porte une n'est jamais collé ; à l'écran elle vaut refus.
export const RE_REFERENCE_COLLAGE = /\[(?:Pasted text|Image|\.\.\.Truncated text) #\d+/;
const RE_CLASSES_REFUSEES = /[\p{C}\p{M}\p{Zl}\p{Zp}]/u;

// Le texte peut-il partir par tmux d'abord ? Pure. Une seule ligne de `SEUIL_COLLAGE` caractères au plus (jamais d'étiquette de collage,
// quelle que soit la hauteur du terminal), sans caractère de contrôle (tabulation comprise), de format (invisibles, bidirectionnels), de
// combinaison, ni hors du plan multilingue de base (largeur d'affichage non établie) ; ni `#` ni `&` en tête (caractère de mode possible,
// non relevé ; `!` et `/` sont des commandes, hors voie) ; aucune référence de collage. Hors forme : Gas City livre, sans perte.
export function formeAdmise(msg: string): boolean {
  if (msg.length === 0 || msg.length > SEUIL_COLLAGE) return false;
  if (/[\n\r]/.test(msg) || RE_CLASSES_REFUSEES.test(msg)) return false;
  for (const c of msg) if ((c.codePointAt(0) ?? 0) > 0xffff) return false;
  const tete = msg.trimStart()[0];
  if (tete === undefined || tete === '#' || tete === '&') return false;
  return !RE_REFERENCE_COLLAGE.test(msg);
}

export type VerdictCollage = 'vu' | 'en cours' | 'absent' | 'autre' | 'forme inconnue';
const sansBlancs = (t: string): string => t.replace(/\s+/gu, '');

// La zone de saisie, sans le `❯` de tête ni les bords `│`, tous blancs retirés.
const zoneNormee = (zone: string): string => sansBlancs(zone.replace(/^[\s│]*❯/u, '').replace(/│/gu, ''));

// Le collage de `texte` est-il arrivé dans la saisie ? Pure : n'écrit ni ne journalise rien. Compare la zone ENTIÈRE au texte, tous blancs
// retirés (le programme replie les lignes à sa largeur et peut couper un mot) ; une zone qui porte autre chose, même en plus, n'est jamais
// `vu`. Un dialogue, une invite, l'absence de zone, une étiquette de collage : `forme inconnue` (jamais une validation).
export function reconnaitreCollage(texte: string, ecran: string): VerdictCollage {
  if (dialogueEcran(ecran) || inviteTerminal(ecran) !== null) return 'forme inconnue';
  const zone = zoneSaisie(ecran);
  if (zone === null || RE_REFERENCE_COLLAGE.test(zone)) return 'forme inconnue';
  const z = zoneNormee(zone);
  const t = sansBlancs(texte);
  if (z === '' || INDICATION_FILE.test(zone.replace(/^[\s│]*❯\s*/u, '').trim())) return 'absent';
  if (z === t) return 'vu';
  return t.startsWith(z) ? 'en cours' : 'autre';
}

// ── Écran de commande (#74, #110) : /login, /model, /config, /tasks… ────────────────────────────────────────────
// Formes lues sur Claude Code 2.1.322 : ces écrans n'ont aucune zone de saisie (pas deux filets `───` autour d'une ligne `❯`) et
// portent, le plus souvent, dans leurs dernières lignes un pied d'aide : « Esc to cancel », « Enter to set as default · s to use
// this session only · Esc to cancel », « Type to filter · Enter/↓ to select · ↑ to tabs · Esc to clear », « Press Enter to
// continue… ». Depuis #110 le pied n'est plus exigé : tout écran qui n'est pas la saisie normale est un écran de commande (forme
// `inconnue` sans pied reconnu), mais une forme inconnue ne s'ouvre qu'après `stableMs` d'écrans qui le restent. Un doute sur
// la saisie (deux filets, un tour qui se redessine, une invite, l'enquête) vaut non : rien ne s'ouvre pendant un tour normal.
const RE_PIED = /(^|·\s*)(Esc|Enter(\/\S+)?|Press Enter)\s+to\s+\w+/;
const RE_TOUR = /\besc to interrupt\b/i; // l'indication d'un tour en cours (fixtures `TOUR_EN_COURS`, `FILET_SEUL`)
export type FormeEcran = 'reconnue' | 'inconnue';

// Les lignes de l'écran sans bords `│` ni blancs de début et de fin, lignes vides ôtées (même nettoyage que `inviteTerminal`).
export function lignesUtiles(ecran: string): string[] {
  return ecran.split('\n').map((x) => x.replace(/^[\s│]+|[\s│]+$/g, '')).filter(Boolean);
}

// Un doute vaut null. `reconnue` : un pied d'aide dans les 4 dernières lignes utiles ; `inconnue` : tout autre écran sans saisie.
export function ecranCommande(ecran: string): FormeEcran | null {
  const l = lignesUtiles(ecran);
  if (!l.length) return null; // écran vide ou illisible
  if (zoneSaisie(ecran) !== null) return null; // la saisie normale (deux filets)
  if (inviteTerminal(ecran) !== null || ligneEnquete(ecran)) return null; // traités à part
  if (l.slice(-6).some((x) => RE_TOUR.test(x))) return null; // « esc to interrupt » : un tour qui se redessine
  return l.slice(-4).some((x) => RE_PIED.test(x)) ? 'reconnue' : 'inconnue';
}

// Ce que le sujet `ecran` publie : les lignes de l'écran capturé (200 au plus, 500 caractères chacune, fin de ligne et lignes
// vides finales retirées) et la largeur de la plus longue (= la largeur du terminal tant qu'un lien est coupé par la CLI).
export interface VueEcran {
  ouvert: boolean;
  lignes: string[];
  largeur: number;
  forme?: FormeEcran; // seulement dans une vue ouverte (#110) : un mot fermé, rien d'autre
}
const VUE_FERMEE: VueEcran = { ouvert: false, lignes: [], largeur: 0 };
export function vueDe(ecran: string, forme?: FormeEcran): VueEcran {
  const brutes = ecran.split('\n').map((x) => x.replace(/\s+$/, ''));
  while (brutes.length && !brutes[brutes.length - 1]) brutes.pop();
  const lignes = brutes.slice(-200).map((x) => [...x].slice(0, 500).join(''));
  const v: VueEcran = { ouvert: true, lignes, largeur: Math.max(0, ...lignes.map((x) => [...x].length)) };
  if (forme) v.forme = forme;
  return v;
}

// Touches que la vue transmet : une liste fermée (noms de touches tmux), ou un texte littéral borné sans caractère de contrôle.
export const TOUCHES = ['Up', 'Down', 'Left', 'Right', 'Enter', 'Escape', 'Tab', 'BTab', 'BSpace', 'Space'] as const;
export const MAX_TEXTE_TOUCHES = 4096;
const RE_TEXTE_TOUCHES = /^[^\x00-\x1f\x7f-\x9f]+$/u;

// ── Gestes de la barre (#110) ─────────────────────────────────────────────────────────────────────────────────────
// Un geste = un nom, une suite de touches de TOUCHES_GESTES, des conditions d'écran, un libellé, sa source. Table fermée, corrigeable en
// une ligne. « interrompre » garde sa commande (`interrompre`) ; la commande `geste` n'accepte que `fond` et `retour`.
export type NomGeste = 'interrompre' | 'fond' | 'retour';
interface Geste {
  libelle: string;
  touches: readonly string[];
  conditions: 'tour' | 'premier-plan' | 'repos-saisie-vide';
  source: string;
}
export const TOUCHES_GESTES = ['Escape', 'C-b'] as const; // C-b n'est jamais accepté par `touches` ; aucune touche d'interruption du programme
export const GESTES = {
  interrompre: { libelle: 'Interrompre', touches: ['Escape'], conditions: 'tour', source: 'relevé 2.1.322 (#72)' },
  fond: { libelle: 'Passer en tâche de fond', touches: ['C-b'], conditions: 'premier-plan', source: 'table embarquée 2.1.322 (Task : ctrl+b) ; essai tmux jetable' },
  retour: { libelle: 'Revenir en arrière', touches: ['Escape', 'Escape'], conditions: 'repos-saisie-vide', source: 'relevé 2.1.322 (Rewind) ; espacement porté par tmux, non établi côté programme' },
} as const satisfies Record<NomGeste, Geste>;
export const NOMS_GESTES = Object.keys(GESTES) as NomGeste[]; // ordre de la barre
// Le seul `run-shell` du module : deux Échap espacés par tmux, en une invocation, voie processus. Aucune valeur de la page ni de la config
// n'y entre ; `ESPACE_RETOUR` est une constante numérique du code, non établie côté programme (ne jamais la rendre réglable).
const ESPACE_RETOUR = '0.2'; // secondes
const RUN_SHELL = 'run-shell';
export const LIGNE_RETOUR = (cible: string): readonly string[] => ['send-keys', 'Escape', ';', RUN_SHELL, `sleep ${ESPACE_RETOUR}`, ';', 'send-keys', '-t', cible, 'Escape'];
export const RE_FOND = /\bctrl\+b(?: ctrl\+b)?(?: \(twice\))? to (?:run in )?background\b/; // forme déduite du code embarqué, non relevée à l'écran

// Ce que juge `gestesPossibles` en plus de l'écran : l'état du maire, sans rien d'autre (fonction pure, mêmes règles pour l'état publié
// et pour le jugement du geste).
export interface EtatGeste {
  tmux: string | null;
  sid: string | null;
  attente: boolean; // question, approbation ou invite à traiter d'abord
  repos: boolean; // `auRepos()`
  fileClaude: number; // éléments en file chez le programme du maire
  occupe: boolean; // envoi en vol ou reprise en cours
  echapRecent: boolean; // un Échap est parti depuis moins de `interruptionMs`
}
export type RefusGeste = 'terminal' | 'etat' | 'echap' | 'envoi' | 'attente' | 'dialogue' | 'saisie';

// Pourquoi ce geste ne peut pas partir sur cet écran, ou null s'il le peut. Ordre : terminal, état propre au geste, Échap récent, envoi
// en vol, puis les contrôles communs d'avant toute touche (comme `avantTouche`).
export function refusGeste(nom: NomGeste, ecran: string, e: EtatGeste): RefusGeste | null {
  if (!e.tmux || !e.sid) return 'terminal';
  const g = GESTES[nom];
  if (g.conditions === 'tour' && e.repos) return 'etat';
  if (g.conditions === 'premier-plan' && (e.repos || !lignesUtiles(ecran).slice(-8).some((x) => RE_FOND.test(x)))) return 'etat';
  if (g.conditions === 'repos-saisie-vide' && (!e.repos || e.fileClaude > 0)) return 'etat';
  if ((g.touches as readonly string[]).includes('Escape') && e.echapRecent) return 'echap';
  if (e.occupe) return 'envoi';
  if (e.attente) return 'attente';
  if (dialogueEcran(ecran)) return 'dialogue';
  if (!saisieVide(ecran)) return 'saisie';
  return null;
}

// Les gestes possibles à cet instant sur cette capture, dans l'ordre de la barre.
export const gestesPossibles = (ecran: string, e: EtatGeste): NomGeste[] => NOMS_GESTES.filter((n) => refusGeste(n, ecran, e) === null);

// Argument de `send-keys -l -- <texte>` qui fait taper exactement `texte`. `--` : un texte qui commence par `-` n'est pas une
// option. Mais tmux lit chaque argument comme une fin de commande possible AVANT les options : un `;` final est retiré, et les
// antislashs qui le précèdent sont rognés de deux (`abc;` → `abc`, `de\;` → `de;`). Deux `\` insérés avant le dernier `;` rendent
// le texte exact, quel que soit le nombre d'antislashs déjà là (un seul `\` ne suffit pas : `de\;` donnerait `de;`).
// Vu sur tmux 3.3a, par aller-retour sur un socket jetable (`;`, `;;`, `abc;`, `de\;`, `de\\;`, … jusqu'à cinq antislashs).
export const texteTmux = (texte: string): string => (texte.endsWith(';') ? `${texte.slice(0, -1)}\\\\;` : texte);

export interface ConfigMaire {
  api: string; // API locale de Gas City
  city: string; // nom de la city ; vide = la première qui tourne
  modele: string; // gabarit de la session suivie
  tmux: string; // socket tmux de la city ; vide = /tmp/tmux-<uid>/<city>, celui de Gas City
  crochets: string; // dossier des fichiers des crochets (question-<session>.json, etat-<session>.json)
  transcripts: string; // seul dossier dont on lit un transcript désigné par le crochet
  racine?: string; // racine de la city (skills et commandes de son .claude) ; vide = le `path` de la city
  historique?: string; // history.jsonl de Claude Code, lu en fin de fichier pour le rappel ↑ ; seule source du chemin
  sessions?: string; // registre des sessions de Claude Code (`<pid>.json`), lu pour reconnaître une tâche perdue ; vide = pas de détection
  // Commande d'accès au tmux du maire quand il vit dans un autre conteneur (#76) : liste d'arguments placée devant `tmux`,
  // lancée sans shell (par exemple `kubectl exec -i … --`). Absente ou vide : `tmux` seul, comme avant. Éteinte par défaut ;
  // elle ne vient que de la config de l'instance (lireAcces), jamais de la page ni d'un message.
  acces?: string[];
  // Liaison permanente avec le tmux du maire (#108) : un processus `tmux -C attach-session` tenu ouvert, où ne passent que des lignes
  // fermées (`liaison.ts`). Éteinte par défaut, config de l'instance seulement (`lireLiaison`) ; jamais dans `DEFAUTS`.
  liaison?: boolean;
  // Relance d'une session (#116, #119) : le bouton « Relancer » et la commande `relancer`. Éteinte par défaut, config de l'instance seulement
  // (`lireRelance`) ; jamais dans `DEFAUTS`, jamais dans un exemple de `deploiement/`. Ne se pose en service qu'après l'essai V34 du guide.
  relance?: boolean;
  // Voie d'un message du champ de saisie (#109) : `tmux` (défaut) colle dans le terminal du maire, vérifie le collage à l'écran, puis tape Entrée ;
  // `gascity` revient à Gas City d'abord (l'état d'avant), sans redéployer. Config de l'instance seulement (`lireEnvoi`) ; jamais dans `DEFAUTS`.
  envoi?: 'tmux' | 'gascity';
  // Pièces jointes d'un maire qui lit un autre volume que le cockpit (#114) : `{ dossier, chez_le_maire, lecture? }`. `dossier` est la racine où le
  // cockpit écrit les pièces de CE maire (vue du cockpit), `chez_le_maire` la même racine vue du maire. Absente : le code d'avant, à l'octet.
  // Config de l'instance seulement (`lirePieces`) ; jamais dans `DEFAUTS`, jamais dans un exemple de `deploiement/`.
  pieces?: unknown;
  // Mode appel (#121, étape 1) : `{ gabarit, distantes? }`, le chemin, vu du maire, du fichier qui dit comment répondre à voix haute ; `distantes: true`
  // (#126) admet les voix distantes du navigateur pour CE maire (le texte prononcé part alors chez l'éditeur du navigateur). Absente (défaut) : le
  // code d'avant, à l'octet. Config de l'instance seulement (`lireVoix`) ; jamais dans `DEFAUTS`, jamais dans un exemple de `deploiement/`.
  voix?: unknown;
}

export const MAX_ACCES = 16;
export const MAX_ARG_ACCES = 256;
// Commandes qui interpréteraient leur argv (shell, ssh vers un shell distant) ou en changeraient le sens : refusées où qu'elles
// soient dans la liste, car le texte de `touches` (`send-keys -l`) y deviendrait du code.
const ACCES_INTERDITS = new Set(['sh', 'bash', 'dash', 'zsh', 'ksh', 'mksh', 'fish', 'csh', 'tcsh', 'ash', 'ssh', 'env', 'busybox', 'su', 'runuser']);
const RE_CONTROLE = /[\u0000-\u001f\u007f-\u009f]/;

// `maire.acces` validée au chargement. Le message ne cite jamais la valeur (elle peut nommer un espace, un pod, un hôte).
// `nom` est le début du message de refus : « `maire.acces` » pour le maire historique (texte d'origine), « `acces` du maire
// <projet>/<maire> » pour une identité explicite (BR-024) : l'opérateur sait quel maire de la config est en cause.
export function lireAcces(v: unknown, nom = '`maire.acces`'): string[] {
  if (v === undefined) return [];
  const refus = (m: string) => new Error(`${nom} ${m}`);
  if (!Array.isArray(v)) throw refus('doit être une liste de chaînes (la commande et ses arguments, sans shell)');
  if (v.length === 0) return [];
  if (v.length > MAX_ACCES) throw refus(`: ${MAX_ACCES} éléments au plus`);
  v.forEach((x, i) => {
    if (typeof x !== 'string' || x.length === 0 || x.length > MAX_ARG_ACCES) throw refus(`[${i}] : une chaîne de 1 à ${MAX_ARG_ACCES} caractères`);
    if (RE_CONTROLE.test(x)) throw refus(`[${i}] : caractère de contrôle refusé`);
    if (ACCES_INTERDITS.has(basename(x))) throw refus(`[${i}] : shell, ssh ou lanceur qui réinterprète ses arguments refusé (seule une commande qui transmet son argv tel quel convient)`);
  });
  if (!isAbsolute(v[0] as string)) throw refus('[0] : chemin absolu attendu (pas de recherche dans le PATH)');
  return [...(v as string[])];
}

// `maire.liaison` validée au chargement : un booléen, absent = éteinte. Le message nomme la clé et jamais la valeur.
export function lireLiaison(v: unknown, nom = '`maire.liaison`'): boolean {
  if (v === undefined) return false;
  if (typeof v !== 'boolean') throw new Error(`${nom} doit être un booléen (true ou false)`);
  return v;
}

// `maire.relance` validée au chargement (#119) : un booléen, absent = éteinte. Le message nomme la clé et jamais la valeur.
export function lireRelance(v: unknown, nom = '`maire.relance`'): boolean {
  if (v === undefined) return false;
  if (typeof v !== 'boolean') throw new Error(`${nom} doit être un booléen (true ou false)`);
  return v;
}

// `maire.envoi` validée au chargement : `"tmux"` ou `"gascity"`, absent = `tmux`. Le message nomme la clé et les deux valeurs, jamais la valeur reçue.
export function lireEnvoi(v: unknown, nom = '`maire.envoi`'): 'tmux' | 'gascity' {
  if (v === undefined) return 'tmux';
  if (v !== 'tmux' && v !== 'gascity') throw new Error(`${nom} doit valoir "tmux" ou "gascity"`);
  return v;
}

// Les pièces d'un maire en pod (#114) : la racine vue du cockpit, la même vue du maire, et le droit de lecture donné au maire
// (`proprietaire` : 700/600, le défaut, quand les deux pods tournent sous le même utilisateur ; `groupe` : 750/640, groupe du volume).
export interface PiecesPartagees {
  dossier: string;
  chezLeMaire: string;
  lecture: 'proprietaire' | 'groupe';
}
const CHAMPS_PIECES = ['dossier', 'chez_le_maire', 'lecture'] as const;
const RE_FORMAT = /\p{Cf}/u;

// `pieces` d'un maire validée au chargement (#114) : absente = `null` (le code d'avant). Le message nomme la clé et le NOM de champ attendu,
// jamais la valeur reçue ni un champ reçu (un chemin peut nommer un volume, un pod, un hôte). Les deux chemins sont normalisés une fois lus.
export function lirePieces(v: unknown, nom = '`maire.pieces`'): PiecesPartagees | null {
  if (v === undefined) return null;
  const refus = (m: string) => new Error(`${nom} ${m}`);
  if (typeof v !== 'object' || v === null || Array.isArray(v)) throw refus('doit être un objet { dossier, chez_le_maire, lecture? }');
  const o = v as Record<string, unknown>;
  if (Object.keys(o).some((k) => !(CHAMPS_PIECES as readonly string[]).includes(k))) throw refus(`ne porte que les champs ${CHAMPS_PIECES.join(', ')}`);
  const chemin = (champ: 'dossier' | 'chez_le_maire'): string => {
    const x = o[champ];
    if (x === undefined) throw refus(`: le champ ${champ} est requis`);
    if (typeof x !== 'string' || x.length === 0 || x.length > 4096) throw refus(`: ${champ} doit être une chaîne de 1 à 4096 caractères`);
    if (RE_CONTROLE.test(x) || RE_FORMAT.test(x)) throw refus(`: ${champ} ne doit porter aucun caractère de contrôle ou de mise en forme`);
    if (!isAbsolute(x)) throw refus(`: ${champ} doit être un chemin absolu`);
    if (x.split('/').includes('..')) throw refus(`: ${champ} ne doit contenir aucun segment « .. »`);
    const n = normalize(x).replace(/\/+$/, '');
    if (n === '') throw refus(`: ${champ} doit être un dossier, pas la racine du système`);
    return n;
  };
  const dossier = chemin('dossier');
  const chezLeMaire = chemin('chez_le_maire');
  const lecture = o.lecture === undefined ? 'proprietaire' : o.lecture;
  if (lecture !== 'proprietaire' && lecture !== 'groupe') throw refus(': lecture doit valoir "proprietaire" ou "groupe"');
  return { dossier, chezLeMaire, lecture };
}

// La marque constante d'un message vocal : posée par le serveur, jamais par la page. Une seule variable, le chemin du gabarit.
export const MARQUE_APPEL = '[Message vocal : ta réponse sera lue à voix haute ; règles de réponse dans {gabarit}]';
export const PREFIXE_MARQUE = '[message vocal'; // forme normée (casse, blancs), voir `imiteMarque`
export const marqueDe = (gabarit: string): string => MARQUE_APPEL.replace('{gabarit}', () => gabarit);
export const marquer = (msg: string, gabarit: string): string => `${marqueDe(gabarit)} ${msg}`;
// Retire la marque que ce maire pose, et elle seule : marque entière de CE chemin, suivie de l'espace, en tête. Tout le reste rend le texte tel quel.
export function demarquer(texte: string, gabarit: string): { texte: string; vocal: boolean } {
  const m = `${marqueDe(gabarit)} `;
  return texte.startsWith(m) ? { texte: texte.slice(m.length), vocal: true } : { texte, vocal: false };
}
// Un message qui commence comme la marque (casse ignorée, blancs de tête retirés, blancs internes réduits à un, espace après `[` ignorée) est refusé,
// jamais retiré en silence. N-1 : les caractères de format de largeur nulle (`[​Message vocal`) ne sont PAS retirés ici : sans effet de
// sécurité, un tel texte ne peut pas passer pour la marque à la relecture (`demarquer` compare à l'octet) et sort de la voie tmux par `formeAdmise` (`\p{Cf}`).
export const imiteMarque = (texte: string): boolean =>
  texte.trimStart().toLowerCase().replace(/\s+/gu, ' ').replace(/^\[ /, '[').startsWith(PREFIXE_MARQUE);

// Textes fermés du mode appel : ni chemin, ni config, ni ville.
export const APPEL_ETEINT = 'le mode appel n’est pas ouvert pour ce maire (rien n’est parti)';
export const APPEL_SANS_PIECE = 'pas de pièce jointe en mode appel (rien n’est parti)';
export const MARQUE_IMITEE = 'un message ne peut pas commencer par la marque « [Message vocal » : elle est posée par le cockpit (rien n’est parti)';
// Les seules lignes du journal qui commencent par `appel :` (ni texte, ni chemin, ni identifiant).
export const MOTS_APPEL: readonly string[] = ['appel : refusé (voix éteinte)', 'appel : refusé (pièce jointe)', 'appel : refusé (marque imitée)'];

export interface Sortie {
  publier(etat: unknown): void;
  ajouter(...tours: Tour[]): void;
  vider(): void;
  journal(m: string): void;
  // Tâches de fond : la vue du bloc et la valeur de l'indicateur du bandeau ; `undefined` = inchangé depuis la dernière fois.
  taches?(vue: unknown, indicateur: unknown): void;
  // Écran interactif (#74) : la vue ouverte, refermée (`ouvert: false`, rien d'autre) ou rafraîchie.
  ecran?(vue: VueEcran): void;
}

interface Lecture {
  cle: string; // `${mtimeMs}:${taille}` du fichier lu
  sortie?: string[];
  action?: TacheVue['action'];
}

// La tâche pour la page : jamais le chemin annoncé par le transcript (BR-001).
const sansChemin = ({ sortieFichier: _chemin, ...v }: Tache): TacheVue => v;

// Dernière action d'un sous-agent, pour la page : le nom de l'outil et la ligne lisible, jamais l'entrée brute.
const actionVue = (a: ReturnType<typeof derniereAction>): TacheVue['action'] => (a ? { nom: a.nom, desc: ligneOutil(a.nom, a.entree) } : null);

interface Tete {
  sid: string | null;
  tmux: string | null;
  epoch: number;
  activity: unknown;
  pending: Json | null;
  question: Question | null;
  error: string | null;
  api: string | null; // panne du superviseur de Gas City (raison courte, sans chemin), null = joignable
  ts: number;
  modele?: string; // modèle de la session, pris sur la dernière réponse du maire (jamais d'un sous-agent)
  effort?: string;
  cwd?: string; // dossier de travail de la session (champ `cwd` des lignes du transcript) : base d'un chemin relatif cité
  terminal?: RaisonTerminal; // #113 : la session tmux du maire n'est pas reconnue (un mot fermé ; champ omis quand elle l'est)
  rafraichit?: true; // #111 : le suivi de Gas City reprend après une pause, le fil n'est pas encore relu (champ omis sinon, comme `livraisons`)
}

// La session du maire, suivie tant que quelqu'un regarde ou que quelque chose la retient (#111, `actif`) : tours numérotés (n croissant ; les plus anciens,
// chargés à la demande, prennent des n négatifs), question ouverte, activité, approbation.
export class Maire {
  readonly cfg: ConfigMaire;
  readonly sortie: Sortie;
  invite: string | null = null; // invite d'autorisation vue à l'écran du maire
  state: Tete = { sid: null, tmux: null, epoch: 0, activity: null, pending: null, question: null, error: 'pas encore lu', api: null, ts: 0 };
  live: Json | null = null;
  turns: Tour[] = [];
  fluxMs = FLUX_MS;
  older = true;
  private seen = new Set<string>();
  private hi = 0;
  private lo = 1;
  private firstUuid: string | null = null;
  private asks = new Map<string, Question & { mid: unknown }>();
  private closed = new Set<string>();
  private orphelines = new Set<string>(); // questions du crochet ignorées, journalisées une fois
  private mtimes = new Map<string, string | null>();
  private releve = nouveauReleve(); // tâches de fond, nourri par `merge`
  private nMessages = 0; // réponses visibles du maire arrivées par `merge` dans l'époque du fil (#101, D-4) ; jamais par `prepend`
  private dernierMessage = 0; // instant (secondes) de la dernière ; survit à `viderFil` : seule l'époque change
  private dossierTasks: { session: string; dir: string } | null = null; // `…/<session>/tasks`, déduit des chemins annoncés par le transcript
  private lectures = new Map<string, Lecture>(); // sortie ou action déjà lue, par fichier et par (mtime, taille)
  private compteurs = new Map<string, Compteur>(); // actions comptées par sous-agent listé, par fichier
  private publiees: { vue?: string; indicateur?: string } = {};
  private tail = { path: null as string | null, off: 0, buf: Buffer.alloc(0) };
  // Images des résultats d'outils, servies à une adresse signée (`image_adresse`, `document`) : les 64 plus récentes, 1 Mio décodé
  // chacune, en mémoire seulement (réinstaller le module, ou recharger le fil, les relit depuis le fichier de conversation).
  private images = new Map<string, { type: string; corps: Buffer }>();
  // Le fil lu dans le fichier a sauté une ligne plus longue que RETARD_MAX : un appel sans résultat peut en être l'effet, pas une
  // interruption (la page dit « résultat trop gros, non chargé »).
  private tropGros = false;
  // D'où vient le fil : le fichier de conversation que désigne le crochet, ou le flux de Gas City (secours). Une seule source à
  // la fois : deux sources dans le même fil se dédoubleraient ou se désordonneraient (le segment du flux remonte plus loin que
  // la fenêtre lue dans le fichier).
  source: 'fichier' | 'api' | null = null;
  private hist: { chemin: string; debut: number } | null = null; // « charger plus » dans le fichier : octet où commence ce qui est chargé
  private rechargerAuFlux = false; // le fichier est perdu : le prochain lot du flux repart d'un fil neuf
  private raccroche = false; // le flux a été coupé exprès (fichier perdu) : follow en rouvre un, sans erreur
  private arretFlux: AbortController | null = null;
  private panne: string | null = null; // dernière panne journalisée (chiffres effacés) : une ligne de journal par changement, pas par tour
  private cityConnue = ''; // nom de la city trouvé par l'API, gardé pour le socket tmux quand elle ne répond plus
  private readonly demarrage = randomUUID().slice(0, 8);
  private publication = false;
  private frappe: Promise<unknown> = Promise.resolve(); // une frappe tmux à la fois
  ecranMs = ECRAN_MS;
  confirmeMs = CONFIRME_MS;
  stableMs = STABLE_MS;
  toucheEcranMs = 150; // attente du redessin de la CLI après une touche, avant de republier l'écran
  private vue: VueEcran = VUE_FERMEE; // vue de l'écran interactif, telle que publiée
  private vuePubliee = JSON.stringify(VUE_FERMEE); // JSON de la dernière vue publiée : republiée seulement si elle change (fermée au départ : rien à dire)
  private minuteurEcran: ReturnType<typeof setInterval> | null = null;
  private captureEcran = false; // une capture de la vue est en cours
  private confirmation: Promise<void> | null = null; // seconde capture d'une ouverture en cours
  private rupture = 0; // monte à chaque capture qui n'est plus un écran de commande : une confirmation commencée avant ne peut plus ouvrir la vue
  private nb = 0;
  // File du panneau : commandes `!` et `/` gardées pendant un tour, envoyées une à une au repos. Durable dans
  // `<etat>/file.json` quand le module a un dossier d'état de l'instance, en mémoire sinon.
  calmeMs = 1000; // repos tenu avant de vider ou de sortir un élément : un `!` est suivi d'un tour du modèle, pas toujours aussitôt
  delaiMs = 120_000; // un élément envoyé et jamais vu exécuté repasse en attente, avec son erreur
  private file: ElementFile[] = [];
  private evts: EvtFile[] = []; // de quoi rejouer la file de Claude Code (400 derniers événements)
  private nEvt = 0;
  private envoisPanneau: { texte: string; ts: number }[] = []; // envois acceptés, pour l'origine des éléments de la file de Claude Code
  private reprises = new Set<string>(); // éléments de la file de Claude Code repris dans la saisie sans ligne `popAll` (ils ne sont plus en file)
  // Mesure des envois et capture réutilisée (#106). `horloge` est monotone (remplacée dans les essais) ; `epoqueEcran` monte à
  // chaque chose qui a pu changer l'écran du maire ; `ecranGuet` est la dernière capture large du guet (jamais publiée,
  // journalisée ni écrite), réutilisable par `expedier` seulement tant qu'elle est assez jeune et que l'époque n'a pas bougé.
  horloge: () => number = () => performance.now();
  private epoqueEcran = 0;
  reevaluationMs = REEVALUATION_MS; // réglable par les essais, comme `fluxMs`
  private cibleDouteuse = false; // la cible tmux a peut-être changé de nom : la prochaine veille réévalue (#113)
  private explorationLe = 0; // ms (Date.now) de la dernière exploration du suivi ou de la réévaluation
  private reevaluation: Promise<void> | null = null; // une seule réévaluation à la fois
  private ecranGuet: { texte: string; t: number; epoque: number; sid: string | null; tmux: string | null } | null = null;
  private chaineEnvoi: Promise<void> = Promise.resolve(); // les envois d'un maire partent l'un après l'autre, dans l'ordre des clics (#106)
  private generation = 0; // monte à chaque `reset` : un envoi qui attendait sa place ne part pas vers une autre session
  private suivis = new Set<string>(); // `suivi` d'envois dont la livraison court
  private issues = new Map<string, { etat: 'livre' | 'echec'; erreur?: string; t: number }>(); // issues publiées (`livraisons`)
  private inconnus = new Map<string, number>(); // `suivi` dont l'issue est inconnue (#109) : jamais publié, mais jamais renvoyé (même durée de garde)
  // Où est un message envoyé par la voie tmux (#109, `positions`) : par `suivi`, au plus `MAX_ISSUES`, gardé `GARDE_ISSUE_MS`. `norme` (le texte normé) reste en
  // mémoire : jamais publié, journalisé ni écrit. `rang` = `nEvt` au collage : seuls les événements de la file qui suivent comptent pour ce message.
  private position = new Map<string, Position>();
  private envoisEnVol = 0; // `expedier` en cours (Gas City colle peut-être encore) : ni reprise ni Échap tant que ce n'est pas 0
  private reprise = 0; // annulation ou modification en cours : rien ne part de la file du panneau, la saisie porte des messages repris
  private dernierEchap = 0; // ms, dernier Échap envoyé, de quelque origine (« interrompre », `touches`) : un second ne part pas dans `interruptionMs` (Échap deux fois = sélecteur de retour)
  private readonly horlogeEchap: () => number; // #131 : horloge du délai d'Échap (option de construction, défaut Date.now), injectable par les essais seulement
  private ecranVu: { texte: string; t: number } | null = null; // dernière capture visible du guet (jamais publiée ni journalisée) : juge les `gestes` publiés (#110)
  private gestesVus = ''; // les gestes du dernier état publié, pour republier quand ils changent
  preuveMs = 5000; // attente du `popAll` de l'élément visé après ↑
  graceMs = 1000; // délai laissé aux `popAll` des autres éléments, une fois celui de l'élément visé vu
  interruptionMs = 3000;
  toucheMs = 1000; // attente d'un changement d'écran après une touche d'effacement
  private repos: { i: number; t: number } | null = null; // repos en cours : rang d'événement et instant de son début
  private vuA = new Map<string, number>(); // élément de la file → instant où son exécution a été vue
  private vidage: Promise<void> | null = null;
  private relance = false;
  private readonly relanceCle: boolean; // #119 : la clé `relance` de ce maire (éteinte par défaut) ; ne pas confondre avec `relance` ci-dessus
  // Relance d'une session (#116). `relanceSession` : la relance en cours ou son dernier état publié ; `relanceDerniere` : la dernière relance dont le
  // `kill` a pu partir (délai minimal, publié `attente`/`offert_a`) ; `relancePubliee` : JSON du champ publié, pour republier quand il change.
  // Les bornes de l'appel sont des champs pour que les essais les resserrent ; les valeurs d'usage sont les constantes exportées.
  lectureAvantMs = LECTURE_AVANT_MS;
  killMs = KILL_MS;
  budgetRelanceMs = BUDGET_RELANCE_MS;
  private relanceSession: Relance | null = null;
  private relanceDerniere: { t: number; depuis: number; offertA: number } | null = null;
  private relancePubliee = '';
  private prevenir: Prevenir | null = null; // #120 : le message d'office de la relance acceptée ; en mémoire seulement, jamais écrit sur disque
  // Pause du suivi de Gas City (#111). `regarde` vient du cœur (vrai par défaut : essais et contextes d'avant). `enCommande` compte les
  // commandes en vol qui visent ce maire (montées par `tenir`). `reveil` réveille `run` (attente de pause ou sommeil) ; `coupePause`
  // dit que le flux a été coupé pour la pause (et non par une erreur) ; `sessionAttendue` : commandes qui attendent la première relecture.
  private readonly regarde: () => boolean;
  private enCommande = 0;
  private reveil: (() => void) | null = null;
  private coupePause = false;
  private sessionAttendue = new Set<() => void>();
  sessionMs = 10_000; // borne d'attente de la session par une commande qui arrive pendant la pause
  private readonly fichierFile: string;
  private readonly fichierEnvois: string; // journal des envois du panneau (une ligne {ts, texte} par envoi accepté), source rappelée par ↑
  private nEnvois = 0; // lignes du journal

  private readonly pieces: Pieces | undefined;
  readonly identite: string; // `<projet>/<maire>` (#114 : une pièce est liée à son maire)
  readonly piecesPartagees: PiecesPartagees | null; // clé `pieces` (#114), `null` sans clé
  readonly voix: VoixMaire | null; // clé `voix` (#121), `null` sans clé : le mode appel est éteint
  private readonly acces: string[]; // commande d'accès au tmux du maire (#76) ; vide = tmux seul
  private readonly etiquette: string; // `<projet>.<maire>` : fait partie du nom de tampon tmux (BR-012)
  // Liaison tmux (#108) : `null` clé éteinte (aucun appel nouveau, aucun processus, aucune ligne). `geste` compte les commandes tmux
  // d'un geste par voie (les veilles et la vue, hors geste, n'y entrent pas). `inactifDepuis` : début de la pause, jugé par `jugerLiaison`.
  private readonly liaison: Liaison | null;
  private readonly envoi: 'tmux' | 'gascity'; // voie d'un message du champ de saisie (#109)
  private regionEnvoi: 'avant frappe' | 'après frappe' | null = null; // frontière de `livrerTmux` : lue par les essais seulement
  private readonly geste_ = new AsyncLocalStorage<{ liaison: number; processus: number }>();
  private inactifDepuis: number | null = null;
  private sockCache: string | null = null; // socket tmux, connu seulement une fois le nom de la city lu (la liaison est ouverte de façon synchrone)

  // `opts.identite` : `<projet>/<maire>` (identite.ts) ; absente = `principal/maire`, l'identité d'avant #93, dont rien ne change.
  constructor(cfg: ConfigMaire, sortie: Sortie, etat = '', pieces?: Pieces, opts: { identite?: string; regarde?: () => boolean; liaison?: Pick<OptionsLiaison, 'maintenant' | 'planifier' | 'temoin'>; horlogeEchap?: () => number } = {}) {
    const identite = opts.identite ?? HISTORIQUE;
    this.regarde = opts.regarde ?? (() => true);
    this.horlogeEchap = opts.horlogeEchap ?? (() => Date.now());
    this.etiquette = etiquetteDe(identite); // lève sur une identité hors grammaire (jamais de valeur libre dans un nom de tampon)
    this.acces = lireAcces(cfg.acces, estHistorique(identite) ? undefined : `\`acces\` du maire ${identite}`); // refus au chargement : le module ne démarre pas
    const liaisonAllumee = lireLiaison(cfg.liaison, estHistorique(identite) ? undefined : `\`liaison\` du maire ${identite}`); // idem
    this.relanceCle = lireRelance(cfg.relance, estHistorique(identite) ? undefined : `\`relance\` du maire ${identite}`); // idem
    this.envoi = lireEnvoi(cfg.envoi, estHistorique(identite) ? undefined : `\`envoi\` du maire ${identite}`); // idem
    this.piecesPartagees = lirePieces(cfg.pieces, estHistorique(identite) ? undefined : `\`pieces\` du maire ${identite}`); // idem (#114)
    this.voix = lireVoix(cfg.voix, estHistorique(identite) ? undefined : `\`voix\` du maire ${identite}`); // idem (#121)
    this.identite = identite;
    this.liaison = liaisonAllumee ? new Liaison({ lancer: (cible) => this.lancerLiaison(cible), auChangement: (c) => this.diresLiaison(c), ...(opts.liaison ?? {}) }) : null;
    this.cfg = cfg;
    this.sortie = sortie;
    this.pieces = pieces;
    this.fichierFile = etat ? join(etat, 'file.json') : '';
    this.fichierEnvois = etat ? join(etat, 'envois.jsonl') : '';
    if (this.fichierEnvois) {
      const lignes = lireFin(this.fichierEnvois);
      this.nEnvois = lignes.length;
      this.envoisPanneau = lireEnvois(lignes).slice(-200); // l'origine « panneau » de la file de Claude Code survit au redémarrage
    }
    if (!this.fichierFile) return;
    try {
      this.file = relire(JSON.parse(readFileSync(this.fichierFile, 'utf8')));
    } catch {
      /* pas de file gardée, ou illisible : on repart de zéro */
    }
    if (this.file.length) this.garder(); // un élément trouvé en `envoi` est réécrit en attente
  }

  // File du panneau écrite en atomique (mode 600) ; un échec est journalisé, la file reste en mémoire.
  private garder(): void {
    if (!this.fichierFile) return;
    try {
      mkdirSync(dirname(this.fichierFile), { recursive: true, mode: 0o700 });
      writeFileSync(this.fichierFile + '.tmp', JSON.stringify({ v: 1, file: this.file }), { mode: 0o600 });
      renameSync(this.fichierFile + '.tmp', this.fichierFile);
    } catch (e) {
      this.sortie.journal(`file du panneau non écrite (${message(e)})`.slice(0, 300));
    }
  }

  get cle(): string {
    return `${this.demarrage}:${this.state.epoch}`;
  }

  // Le fil suivi, pour le sujet `maire.maires` (#101, D-4) : `n` messages du maire dans l'époque `e`, le dernier à l'instant
  // `dernier` (secondes, 0 = aucun vu).
  fil(): { n: number; e: string; dernier: number } {
    return { n: this.nMessages, e: this.cle, dernier: this.dernierMessage };
  }

  // Le fil, vidé : tours, lignes vues, questions, relevé des tâches, événements de la file de Claude Code. Ni la session
  // (`sid`, `tmux`) ni l'état en direct du crochet (`live`, `mtimes`) ne bougent.
  private viderFil(): void {
    this.turns = [];
    this.seen = new Set();
    this.asks = new Map();
    this.closed = new Set();
    this.orphelines = new Set();
    this.hi = 0;
    this.lo = 1;
    this.firstUuid = null;
    this.older = true;
    this.releve = nouveauReleve();
    this.nMessages = 0;
    this.dossierTasks = null;
    this.evts = [];
    this.reprises = new Set();
    this.hist = null;
    this.tail = { path: null, off: 0, buf: Buffer.alloc(0) };
    this.images = new Map();
    this.tropGros = false;
    this.state.question = null;
    this.state.epoch++;
  }

  reset(sid: string, tmux: string | null): void {
    this.liaison?.fermer('cible changée'); // d'abord, de façon synchrone : rien de lu pour l'ancienne session n'est servi (#108)
    this.fermerVue(); // #110 : la vue de l'ancienne session ne reste pas affichée pour la nouvelle
    this.viderFil();
    Object.assign(this.state, { sid, tmux });
    delete this.state.modele;
    delete this.state.effort;
    delete this.state.cwd;
    delete this.state.terminal; // un autre identifiant est un autre état : `follow` le redit dans le journal vidé
    this.cibleDouteuse = false;
    this.live = null;
    this.source = null;
    this.rechargerAuFlux = false;
    this.mtimes = new Map();
    this.lectures = new Map();
    this.compteurs = new Map();
    this.repos = null;
    this.vuA = new Map();
    this.epoqueEcran++; // autre session : aucune capture d'avant n'est plus la sienne
    this.generation++; // et aucun envoi encore en attente de sa place ne part vers elle
    this.ecranGuet = null;
    this.ecranVu = null;
    this.sortie.vider();
    this.bump();
  }

  // Le fil repart d'une autre source (flux → fichier, retard trop grand, fichier remplacé) : nouvelle époque, la page repart de
  // la clé. Contrairement à `reset`, garde `sid`, `tmux`, `live` et `mtimes` : l'état du crochet fait foi pendant le
  // rechargement. Avec `live` effacé un tic, l'activité de Gas City, peut-être périmée, déciderait d'un envoi de la file.
  private recharger(): void {
    this.viderFil();
    this.sortie.vider();
    this.bump();
  }

  // Quelque chose a changé : l'état repart au navigateur, une fois par tour de boucle.
  bump(): void {
    if (this.publication) return;
    this.publication = true;
    setImmediate(() => {
      this.publication = false;
      this.sortie.publier(this.etat());
      void this.vider();
    });
  }

  // Question ouverte = AskUserQuestion sans résultat, tant que le maire n'est pas passé à autre
  // chose (nouveau message, ou texte du user).
  private track(m: Json): void {
    const msg = obj(m.message);
    const blocs = Array.isArray(msg.content) ? (msg.content as unknown[]).map(obj) : [];
    const avant = new Set(this.asks.keys());
    const cwd = str(m.cwd);
    if (cwd && cwd.length <= 4096 && !cwd.includes('\0')) this.state.cwd = cwd; // base des chemins relatifs cités ; le serveur du lecteur revalide tout
    if (m.type === 'assistant') {
      const modele = str(msg.model);
      if (!m.isSidechain && !m.isMeta && modele && modele !== '<synthetic>') {
        this.state.modele = borne(modele, 80)[0];
        const effort = borne(str(m.effort), 80)[0];
        if (effort) this.state.effort = effort;
        else delete this.state.effort;
      }
      const mid = msg.id;
      this.asks = new Map([...this.asks].filter(([, v]) => v.mid === mid));
      for (const b of blocs) {
        if (b.type === 'tool_use' && b.name === ASK) {
          const v = vueQuestion(b.id, b.input, m.timestamp);
          if (v) this.asks.set(b.id as string, { ...v, mid });
        }
      }
    } else if (m.type === 'user' && !m.isMeta) {
      if (!Array.isArray(msg.content) || blocs.some((b) => b.type === 'text')) this.asks = new Map(); // le user a écrit
      const faits = new Set(blocs.filter((b) => b.type === 'tool_result').map((b) => b.tool_use_id));
      this.asks = new Map([...this.asks].filter(([k]) => !faits.has(k)));
    }
    for (const k of avant) if (!this.asks.has(k)) this.closed.add(k);
    const q = [...this.asks.values()].at(-1);
    this.state.question = q ? { id: q.id, ts: q.ts, questions: q.questions } : null;
  }

  // Question ouverte : le fichier du crochet d'abord (posé avant même l'affichage du
  // dialogue), sauf si le fil l'a déjà vue se refermer, ou ne l'a jamais vue passé CROCHET_MS
  // (requête annexe de la session, sans dialogue ni PostToolUse) ; sinon celle du fil.
  question(): Question | null {
    try {
      const h = obj(JSON.parse(readFileSync(join(tilde(this.cfg.crochets), `question-${this.state.sid}.json`), 'utf8')));
      const id = typeof h.id === 'string' && !this.closed.has(h.id) ? h.id : null;
      // fil pas encore lu (démarrage, instantané en route) : le fichier fait foi
      const vue = id !== null && (this.asks.has(id) || this.seen.size === 0 || Date.now() - Date.parse(str(h.ts)) < CROCHET_MS);
      if (id !== null && !vue && !this.orphelines.has(id)) {
        this.orphelines.add(id);
        this.sortie.journal(`question du crochet ${id} jamais vue au fil : ignorée`.slice(0, 300));
      }
      const v = vue ? vueQuestion(id, h.input, h.ts) : null;
      if (v) return v;
    } catch {
      /* pas de question posée par le crochet */
    }
    const q = this.state.question;
    return q && !this.closed.has(q.id) ? q : null;
  }

  // Lignes raw (instantané ou ajout) → fil. Déjà vue = ignorée. Plus d'une page de neufs
  // d'un coup (instantané) : le journal repart de la dernière page, « charger plus » a le reste.
  merge(messages: unknown[]): void {
    const neufs: Tour[] = [];
    for (const brut of messages) {
      const m = obj(brut);
      const u = cleLigne(m);
      if (!u) continue;
      // Les lignes `queue-operation` n'ont pas d'uuid : deux `popAll` de même contenu (↑ sur deux messages identiques) portent
      // le même horodatage à la milliseconde et se confondraient. Lues dans le fichier, par décalage, elles n'arrivent jamais
      // deux fois : pas de déduplication ; le flux de Gas City, lui, rejoue son segment (relevé sur 2.1.322).
      const sansCle = m.type === 'queue-operation' && !str(m.uuid) && this.source === 'fichier';
      if (!sansCle) {
        if (this.seen.has(u)) continue;
        this.seen.add(u);
      }
      if (str(m.uuid)) this.firstUuid ??= str(m.uuid);
      this.track(m);
      noter(this.releve, m);
      const q = evtQueue(m);
      if (q) this.noterEvt(q);
      for (const t of toursBruts(m, { image: (c, ty, co) => this.garderImage(c, ty, co, false) })) {
        const tour = { n: ++this.hi, ...t };
        this.turns.push(tour);
        neufs.push(tour);
        if (tour.role === 'assistant' && !tour.tool && !tour.sys && tour.text.trim()) {
          this.nMessages++;
          const ms = Date.parse(tour.ts ?? '');
          this.dernierMessage = Math.floor((Number.isFinite(ms) ? ms : Date.now()) / 1000);
        }
        const e = evtTour(tour);
        if (e) this.noterEvt(e);
      }
    }
    if (this.turns.length > MAX_TOURS) {
      this.turns.splice(0, this.turns.length - MAX_TOURS);
      this.lo = this.turns[0].n;
      if (this.source !== 'fichier') this.older = true; // dans le fichier, l'octet `hist.debut` dit s'il reste de l'ancien
    }
    if (neufs.length > PAGE) this.sortie.vider();
    if (neufs.length) this.sortie.ajouter(...neufs.slice(-PAGE).map((t) => ({ ...this.publie(t), e: this.cle })));
    this.bump();
  }

  // Garde une image servie. `ancienne` (page d'avant, « charger plus ») : jamais au détriment d'une plus récente, mémoire pleine.
  private garderImage(cle: string, type: string, corps: Buffer, ancienne: boolean): void {
    if (ancienne && this.images.size >= MAX_IMAGES && !this.images.has(cle)) return;
    this.images.delete(cle);
    this.images.set(cle, { type, corps });
    while (this.images.size > MAX_IMAGES) this.images.delete(this.images.keys().next().value as string);
  }

  // Une image gardée (type de la liste fermée, octets), ou null.
  image(cle: string): { type: string; corps: Buffer } | null {
    return RE_CLE_IMAGE.test(cle) ? (this.images.get(cle) ?? null) : null;
  }

  // Segment plus ancien, chargé à la demande (« charger plus ») ; rend le nombre de tours ajoutés. `older` est à l'appelant
  // (fin de l'historique du flux, ou octet 0 du fichier).
  private prepend(messages: unknown[]): number {
    const neufs: Omit<Tour, 'n'>[] = [];
    for (const brut of messages) {
      const m = obj(brut);
      const u = cleLigne(m);
      if (u && !this.seen.has(u)) {
        this.seen.add(u);
        neufs.push(...toursBruts(m, { image: (c, ty, co) => this.garderImage(c, ty, co, true) }));
      }
    }
    const premier = str(obj(messages.find((x) => str(obj(x).uuid))).uuid);
    if (premier) this.firstUuid = premier;
    const n = neufs.length;
    for (const t of neufs.reverse()) this.turns.unshift({ n: --this.lo, ...t });
    return n;
  }

  apply(ev: Record<string, string>): void {
    const nom = ev.event ?? 'message';
    const data = (ev.data ?? '').startsWith('{') ? obj(JSON.parse(ev.data)) : {};
    const st = this.state;
    if ((nom === 'message' || nom === 'turn') && Array.isArray(data.messages)) {
      if (this.source !== 'fichier') {
        // sinon le fil se lit dans le fichier : le flux ne sert qu'à l'activité et aux autorisations
        this.source = 'api';
        if (this.rechargerAuFlux) {
          this.rechargerAuFlux = false;
          this.recharger();
        }
        this.merge(data.messages);
      }
    } else if (nom === 'activity') st.activity = data.activity;
    else if (nom === 'pending') st.pending = data;
    else if (nom === 'pending_cleared' && st.pending?.request_id === data.request_id) st.pending = null;
    this.bump();
  }

  // Veille : fichiers des crochets (question, état) et suite du transcript. Un changement
  // republie l'état.
  pollFiles(): void {
    const sid = this.state.sid;
    if (!sid) return;
    let change = false;
    for (const genre of ['question', 'etat']) {
      const p = join(tilde(this.cfg.crochets), `${genre}-${sid}.json`);
      let k: string | null;
      try {
        const st = statSync(p, { bigint: true });
        k = `${st.mtimeNs}:${st.size}`;
      } catch {
        k = null;
      }
      if ((this.mtimes.get(genre) ?? null) === k) continue;
      this.mtimes.set(genre, k);
      change = true;
      if (genre === 'etat') {
        try {
          const l: unknown = JSON.parse(readFileSync(p, 'utf8'));
          this.live = l && typeof l === 'object' && !Array.isArray(l) ? (l as Json) : null;
        } catch {
          this.live = null;
        }
      }
    }
    this.readTail(this.live?.transcript);
    if (change) this.bump();
    void this.vider();
  }

  // Le fil, lu dans le fichier de conversation que désigne le crochet (chemin confiné sous `cfg.transcripts`). Premier passage
  // sur un fichier : sa fin (`tranche`, 256 Kio) est chargée, le reste vient par « charger plus ». Ensuite : les lignes
  // ajoutées, par décalage. Un fichier neuf dans la même session (`/clear`) est lu depuis son début, ce qui précède reste
  // atteignable dans l'ancien. Fil venu du flux, fichier tronqué ou retard de plus de RETARD_MAX : `recharger`.
  private readTail(chemin: unknown): void {
    if (typeof chemin !== 'string') return; // le crochet n'annonce rien : la source reste ce qu'elle est
    let p: string;
    let taille: number;
    try {
      if (!chemin.endsWith('.jsonl')) throw new Error('pas un transcript');
      p = realpathSync(chemin);
      if (!p.startsWith(realpathSync(tilde(this.cfg.transcripts)) + sep)) throw new Error('hors du dossier des transcripts');
      taille = statSync(p).size;
    } catch {
      this.perdreFichier();
      return;
    }
    const T = this.tail;
    const neuf = T.path !== p;
    if (neuf || taille < T.off || taille - T.off > RETARD_MAX) {
      if (neuf && this.source === 'fichier' && T.path !== null && taille <= RETARD_MAX) {
        Object.assign(T, { path: p, off: 0, buf: Buffer.alloc(0) });
      } else {
        if (this.turns.length) this.recharger();
        this.chargerFin(p);
        return;
      }
    }
    if (taille === T.off) return;
    const data = Buffer.alloc(taille - T.off);
    const fd = openSync(p, 'r');
    try {
      readSync(fd, data, 0, data.length, T.off);
    } finally {
      closeSync(fd);
    }
    T.off += data.length;
    const tout = Buffer.concat([T.buf, data]);
    const fin = tout.lastIndexOf(0x0a);
    T.buf = tout.subarray(fin + 1);
    const msgs = analyser(tout.subarray(0, Math.max(0, fin)).toString('utf8').split('\n'));
    if (msgs.length) this.merge(msgs);
  }

  // La fin du fichier devient le fil. Le relevé des tâches de fond passe d'abord sur ce qui précède la fenêtre (ordre
  // chronologique : un lancement avant son résultat), sans en faire des tours.
  private chargerFin(p: string): void {
    const r = tranche(p, { ligneMax: RETARD_MAX });
    if (!r) return; // illisible : la veille réessaie au tic suivant
    if (r.trop) this.tropGros = true;
    this.releverAvant(p, r.debut);
    this.source = 'fichier';
    this.hist = { chemin: p, debut: r.debut };
    this.older = r.debut > 0;
    this.tail = { path: p, off: r.fin, buf: Buffer.alloc(0) };
    this.merge(analyser(r.lignes));
  }

  // ponytail: lecture synchrone de RETARD_MAX (8 Mio) au plus et JSON.parse de chaque ligne, une fois par chargement
  // (quelques dizaines de ms). Une tâche lancée plus tôt et toujours en cours n'apparaît pas après un redémarrage du module ;
  // une lecture par morceaux sous la veille si cela gêne.
  private releverAvant(p: string, debut: number): void {
    const tranches: string[][] = [];
    for (let d = debut, lu = 0; d > 0 && lu < RETARD_MAX; ) {
      const r = tranche(p, { avant: d });
      if (!r || r.debut >= d) break;
      lu += d - r.debut;
      tranches.push(r.lignes);
      d = r.debut;
    }
    for (const lignes of tranches.reverse()) for (const m of analyser(lignes)) noter(this.releve, m);
  }

  // Le crochet n'a plus de transcript lisible (supprimé, hors du dossier) : le fil repart du flux de Gas City. Le flux est
  // raccroché pour qu'il rejoue son segment, et son premier lot remplace le fil (jamais deux sources dans le même fil).
  private perdreFichier(): void {
    if (this.source !== 'fichier') return;
    this.source = 'api';
    this.hist = null;
    this.tail = { path: null, off: 0, buf: Buffer.alloc(0) };
    this.rechargerAuFlux = true;
    this.raccroche = true;
    this.arretFlux?.abort();
  }

  // Tâches de fond du maire (relevé du transcript) : à chaque tic de la veille, la liste et l'indicateur sont
  // recalculés, et un sujet n'est republié que si son contenu a changé. Aucun chemin n'en sort (BR-001).
  majTaches(maintenant = Date.now()): void {
    if (!this.sortie.taches) return;
    const transcript = this.tail.path; // realpath déjà confiné sous `cfg.transcripts` par readTail
    const session = transcript ? basename(transcript, '.jsonl') : '';
    let fin: number | null = null;
    if (transcript && this.cfg.sessions && this.releve.taches.size) {
      try {
        fin = finSession(tilde(this.cfg.sessions), session, statSync(transcript).mtimeMs);
      } catch {
        /* transcript disparu : état inconnu, rien n'est perdu */
      }
    }
    const toutes = taches(this.releve, { maintenant, finSession: fin });
    const gardes = finis(this.releve, { finSession: fin }); // sous-agents finis, toute la session
    const enCours = toutes.filter((t) => t.etat === 'en_cours').length;
    if (transcript && this.dossierTasks?.session !== session) {
      const f = [...toutes, ...gardes.finis].find((t) => t.sortieFichier && isAbsolute(t.sortieFichier) && dirname(t.sortieFichier).endsWith(`${sep}${session}${sep}tasks`))?.sortieFichier;
      this.dossierTasks = f ? { session, dir: dirname(f) } : null;
    }
    const dir = this.dossierTasks?.session === session ? this.dossierTasks.dir : null;
    const subagents = transcript ? join(dirname(transcript), session, 'subagents') : '';
    const confine = (t: Tache): string | null => {
      const annonce = t.sortieFichier ?? (t.sorte === 'surveillance' && dir ? join(dir, `${t.id}.output`) : '');
      return dir && annonce ? sortieConfinee(annonce, dir, subagents, t.id) : null;
    };
    // Actions comptées dans le transcript des sous-agents : en cours d'abord, puis les finis les plus récents, sous une
    // borne de lecture commune à tout le tic. Un compte pas encore rattrapé est omis, jamais inventé.
    const actions = new Map<string, number>();
    const compteurs = new Map<string, Compteur>();
    let budget = BUDGET_COMPTE;
    // Un sous-agent lancé par un sous-agent : son lancement est dans le transcript du parent, que ce passage lit déjà.
    // Les lignes d'`Agent` vont au même relevé que celles du maire : la fin de l'enfant arrive, elle, dans le transcript du maire.
    const surLigne = (l: string) => {
      try {
        const m = JSON.parse(l) as unknown;
        if (m && typeof m === 'object' && !Array.isArray(m)) noter(this.releve, m as Json);
      } catch {
        /* ligne coupée ou étrangère : sautée */
      }
    };
    for (const t of [...toutes.filter((x) => x.sorte === 'sous-agent' && x.etat === 'en_cours'), ...gardes.finis]) {
      const chemin = confine(t);
      if (!chemin) continue;
      const c = this.compteurs.get(chemin) ?? nouveauCompteur();
      compteurs.set(chemin, c);
      budget -= compterActions(c, chemin, budget, surLigne);
      if (c.atteint) actions.set(t.id, c.n);
    }
    this.compteurs = compteurs;
    const avecActions = (t: TacheVue): TacheVue => (actions.has(t.id) ? { ...t, actions: actions.get(t.id) } : t);
    const lectures = new Map<string, Lecture>();
    const vue = toutes.slice(0, Math.max(MAX_TACHES, enCours)).map((t): TacheVue => {
      const v = sansChemin(t);
      const chemin = confine(t);
      if (!chemin) return avecActions(v);
      let cle: string;
      try {
        const st = statSync(chemin);
        cle = `${st.mtimeMs}:${st.size}`;
      } catch {
        return avecActions(v);
      }
      let l = this.lectures.get(chemin);
      if (l?.cle !== cle) l = { cle, ...(t.sorte === 'sous-agent' ? { action: actionVue(derniereAction(chemin)) } : { sortie: lireSortie(chemin) }) };
      lectures.set(chemin, l);
      return avecActions({ ...v, ...(l.sortie ? { sortie: l.sortie } : {}), ...(l.action !== undefined ? { action: l.action } : {}) });
    });
    this.lectures = lectures;
    // Les finis gardés ne portent ni sortie ni dernière action : une ligne repliée, sans lecture de fichier.
    const donnees = { taches: vue, finis: gardes.finis.map((t) => avecActions(sansChemin(t))), nFinis: gardes.nFinis };
    const indicateur = { compte: enCours, texte: `⚙ ${enCours} en fond`, titre: `${enCours} tâche${enCours > 1 ? 's' : ''} de fond en cours : ouvrir l’onglet Maire` };
    const jv = JSON.stringify(donnees);
    const ji = JSON.stringify(indicateur);
    if (jv === this.publiees.vue && ji === this.publiees.indicateur) return;
    this.sortie.taches(jv === this.publiees.vue ? undefined : { now: maintenant, ...donnees }, ji === this.publiees.indicateur ? undefined : indicateur);
    this.publiees = { vue: jv, indicateur: ji };
  }

  private noterEvt(e: Omit<EvtFile, 'i'>): void {
    this.evts.push({ i: ++this.nEvt, ...e });
    if (this.evts.length > 400) this.evts.splice(0, this.evts.length - 400);
  }

  // Le maire est-il au repos (fin du tour, sans question ni approbation) ? Voir `auRepos` (file.ts).
  auRepos(): boolean {
    // Une invite d'autorisation à l'écran vaut une approbation ouverte, même sans `pending` (superviseur arrêté) : la file attend.
    return auRepos({ live: this.live, activity: this.state.activity, question: this.question(), pending: this.state.pending ?? this.invite });
  }

  // Repos suivi dans le temps : la fin d'un tour se constate sur la durée, pas sur un instant.
  private reposActuel(): boolean {
    const r = this.auRepos();
    if (!r) this.repos = null;
    else this.repos ??= { i: this.nEvt, t: Date.now() };
    return r;
  }

  private reposStable(): boolean {
    return this.repos !== null && Date.now() - this.repos.t >= this.calmeMs;
  }

  // Ce que Claude Code a en file. Ce qui date d'avant un repos tenu est resté sans suite (ligne perdue) : oublié.
  private claude(): ElementClaude[] {
    return this.rejeu().file;
  }

  // La file de Claude Code rejouée, sans les éléments repris sans `popAll` (`reprises`) ; `sorties` dit comment chaque élément est parti.
  private rejeu(): { file: ElementClaude[]; sorties: Map<string, SortieFile> } {
    if (this.repos && this.reposStable()) {
      const i = this.repos.i;
      if (this.evts.some((e) => e.i <= i)) this.evts = this.evts.filter((e) => e.i > i);
    }
    const r = rejouerFile(this.evts, this.envoisPanneau);
    if (this.reprises.size) {
      for (const e of r.file) if (this.reprises.has(e.id)) r.sorties.set(e.id, 'popAll');
      r.file = r.file.filter((e) => !this.reprises.has(e.id));
    }
    return r;
  }

  // Au repos assez longtemps, ou sans rien en file chez Claude Code : la file du panneau peut avancer.
  private libre(): boolean {
    return this.reposActuel() && (this.reposStable() || this.claude().length === 0);
  }

  // État en direct pour le navigateur (sans le chemin du transcript).
  private liveView(): Json | null {
    const L = this.live ?? {};
    return L.etat ? Object.fromEntries(['etat', 'depuis', 'outil', 'outil_ts', 'message', 'evenement', 'ts'].map((k) => [k, L[k] ?? null])) : null;
  }

  // Ce que publie le sujet `etat` : tête du panneau (le fil part par le journal).
  etat(): Json {
    return {
      ...this.state,
      source: this.source,
      question: this.question(),
      invite: this.invite,
      live: this.liveView(),
      lo: this.turns[0]?.n ?? this.hi + 1,
      older: this.older,
      trop: this.tropGros,
      e: this.cle,
      now: Date.now() / 1000, // horloge du serveur, pour les durées du navigateur
      repos: this.reposActuel(),
      ...this.livraisons(),
      ...this.positions(),
      ...this.gestes(),
      ...(this.relanceCle ? { relance_permise: true, ...this.etatRelance(), ...this.etatPrevenu() } : {}), // #119 : clé éteinte, rien de la relance dans l'état
      // #121 : clé éteinte, ni `appel_permis` ni `vocal`, aucune détection ; #126 : `appel_distantes` seulement avec `distantes: true`, jamais `false` ; #135 : `appel_micro` (délai de fin de tour, entier) seulement avec `micro`, jamais `false` ni 0
      ...(this.voix ? { appel_permis: true, ...(this.voix.distantes ? { appel_distantes: true } : {}), ...(this.voix.micro ? { appel_micro: this.voix.micro } : {}) } : {}),
      file: {
        panneau: this.file.map(({ id, texte, ts, etat, erreur }) => ({ id, ...this.sansMarque(texte), ts, etat, erreur: erreur ?? null })),
        claude: this.claude().map(({ envoi: _envoi, texte, ...e }) => ({ ...e, ...this.sansMarque(texte) })), // `envoi` (texte d'origine) reste côté serveur
      },
    };
  }

  // L'état du maire que jugent les gestes (`refusGeste`), lu à l'instant.
  private etatGeste(): EtatGeste {
    return {
      tmux: this.state.tmux ?? null,
      sid: this.state.sid ?? null,
      attente: !!this.question() || !!this.state.pending || !!this.invite,
      repos: this.auRepos(),
      fileClaude: this.claude().length,
      occupe: this.envoisEnVol > 0 || this.reprise > 0,
      echapRecent: this.horlogeEchap() - this.dernierEchap < this.interruptionMs,
    };
  }

  // `gestes` : les noms des gestes possibles d'après la capture du guet (aucune capture de plus), omis quand la liste est vide (comme
  // `livraisons`). Une capture trop vieille (le guet ne tourne plus) ne dit rien. Ce n'est qu'une indication pour la page : chaque geste
  // est rejugé sur une capture juste avant de taper.
  private gestes(): Json {
    if (this.relanceBloque()) {
      this.gestesVus = '';
      return {}; // rien n'est tapé pendant une relance : la barre est inactive, cohérente avec le refus
    }
    const v = this.ecranVu;
    const l = v !== null && this.horloge() - v.t <= 3 * INVITE_MS ? gestesPossibles(v.texte, this.etatGeste()) : [];
    this.gestesVus = l.join(',');
    return l.length ? { gestes: l } : {};
  }

  // Conversation d'un sous-agent de la session suivie, en lecture seule : une tranche de son transcript, mise en tours.
  // `id` est un sous-agent du relevé ; son fichier passe par `sortieConfinee` (jamais un chemin de la page) ; ni `avant`
  // ni `apres` : la fin du fichier et la consigne ; `avant` : plus haut (un `debut` rendu) ; `apres` : la suite (un `fin`
  // rendu), le suivi d'un agent en cours. Le serveur ne garde rien : la page tient ses positions. Aucun chemin n'en sort.
  sousAgent(id: string, { avant, apres }: { avant?: number; apres?: number } = {}): { tours: Omit<Tour, 'n'>[]; debut: number; fin: number; plus: boolean; consigne?: string } {
    if (avant !== undefined && apres !== undefined) throw new ErreurMaire(400, 'avant et apres ne vont pas ensemble');
    const t = this.releve.taches.get(id);
    const transcript = this.tail.path;
    const session = transcript ? basename(transcript, '.jsonl') : '';
    const dir = this.dossierTasks?.session === session ? this.dossierTasks.dir : null;
    const chemin = t?.sorte === 'sous-agent' && t.sortieFichier && transcript && dir ? sortieConfinee(t.sortieFichier, dir, join(dirname(transcript), session, 'subagents'), id) : null;
    const r = chemin ? tranche(chemin, { avant, apres }) : null;
    if (!chemin || !r) throw new ErreurMaire(404, 'sous-agent introuvable');
    // La ligne 0 est la consigne : rendue à part, jamais dans les tours (pas de doublon quand on remonte jusqu'au début).
    const lignes: Json[] = [];
    r.lignes.forEach((l, i) => {
      try {
        const m = JSON.parse(l) as unknown;
        if (!m || typeof m !== 'object' || Array.isArray(m) || (i === 0 && r.debut === 0 && consigneDe(m) !== null)) return;
        lignes.push(m as Json);
      } catch {
        /* ligne illisible : sautée */
      }
    });
    const brute = avant === undefined && (apres === undefined || apres === 0) ? consigne(chemin) : null;
    return {
      tours: lignes.flatMap((m) => toursBruts(m, { laterale: true })),
      debut: r.debut,
      fin: r.fin,
      plus: r.debut > 0,
      ...(brute !== null ? { consigne: plafond(brute) } : {}),
    };
  }

  // « Charger plus » : la page avant `avant`, de la mémoire, puis du fichier de conversation (ou, fil venu du flux, du
  // segment précédent de Gas City).
  async precedents(avant: number): Promise<{ tours: Tour[]; plus: boolean; e: string }> {
    if (this.source === 'fichier' && this.hist) await this.remonter(avant);
    else if (this.older && this.firstUuid && (!this.turns.length || this.turns[0].n >= avant)) {
      try {
        this.older = this.prepend(await this.fetchOlder()) > 0;
      } catch (e) {
        this.state.error = `historique : ${message(e)}`.slice(0, 300);
        this.bump();
      }
    }
    const page = this.turns.filter((t) => t.n < avant).slice(-PAGE);
    const plus = page.length > 0 && (page[0].n > (this.turns[0]?.n ?? 0) || this.older);
    return { tours: page.map((t) => ({ ...this.publie(t), e: this.cle })), plus, e: this.cle };
  }

  // Tranches de 256 Kio avant ce qui est chargé, jusqu'à PAGE tours avant `avant` ou l'octet 0 : une tranche peut ne donner
  // aucun tour (lignes d'attachement, résultats filtrés), la remontée ne s'arrête pas pour autant. Bornée à 64 tranches par
  // appel, avec une pause entre elles ; `older` suit l'octet de début seul.
  private async remonter(avant: number): Promise<void> {
    const H = this.hist;
    const cle = this.cle;
    for (let i = 0; H && i < 64 && H.debut > 0 && this.turns.filter((t) => t.n < avant).length < PAGE; i++) {
      const r = tranche(H.chemin, { avant: H.debut, ligneMax: RETARD_MAX });
      if (r?.trop) this.tropGros = true;
      if (!r || r.debut >= H.debut) {
        this.state.error = 'historique : fichier de conversation illisible';
        this.bump();
        return;
      }
      this.prepend(analyser(r.lignes));
      H.debut = r.debut;
      this.older = H.debut > 0;
      if (i % 4 === 3) {
        await new Promise((ok) => setImmediate(ok));
        if (this.cle !== cle) return; // le fil a été rechargé pendant la pause
      }
    }
  }

  // ── Gas City ──────────────────────────────────────────────────────────────

  async lire(url: string, ms = 20_000): Promise<Json> {
    const r = await fetch(url, { method: 'GET', signal: AbortSignal.timeout(ms) });
    if (!r.ok) throw new Error(`HTTP ${r.status} sur ${url.replace(this.cfg.api, '')}`);
    return obj(await r.json());
  }

  // Superviseur injoignable (connexion refusée, délai) : la city lue la dernière fois sert au socket tmux.
  async nomCity(): Promise<string> {
    if (this.cfg.city) return this.cfg.city;
    try {
      const items = (await this.lire(`${this.cfg.api.replace(/\/$/, '')}/v0/cities`)).items;
      return (this.cityConnue = cityQuiTourne((Array.isArray(items) ? items : []).map(obj)));
    } catch (e) {
      if (this.cityConnue && injoignable(e)) return this.cityConnue;
      throw e;
    }
  }

  // Racine de la city : la config, sinon le `path` que Gas City donne à la city suivie ; '' si inconnue.
  async racine(): Promise<string> {
    if (this.cfg.racine) return tilde(this.cfg.racine);
    try {
      const nom = await this.nomCity();
      const items = (await this.lire(`${this.cfg.api.replace(/\/$/, '')}/v0/cities`)).items;
      const c = (Array.isArray(items) ? items : []).map(obj).find((x) => x.name === nom);
      return typeof c?.path === 'string' ? c.path : '';
    } catch {
      return '';
    }
  }

  // Commandes proposées après `/` (catalogue de file.ts, relu au plus une fois par minute).
  async commandes(): Promise<EntreeCommande[]> {
    return catalogue({ maison: homedir(), racine: await this.racine(), maintenant: Date.now() });
  }

  async base(): Promise<string> {
    return `${this.cfg.api.replace(/\/$/, '')}/v0/city/${encodeURIComponent(await this.nomCity())}`;
  }

  async fetchOlder(): Promise<unknown[]> {
    const u = `${await this.base()}/session/${encodeURIComponent(this.state.sid ?? '')}/transcript?format=raw&tail=1&before=${encodeURIComponent(this.firstUuid ?? '')}`;
    const m = (await this.lire(u, 30_000)).messages;
    return Array.isArray(m) ? m : [];
  }

  // Session du maire trouvée sans l'API : Gas City pose GC_TEMPLATE et GC_SESSION_ID dans l'environnement de la session tmux
  // qu'il crée. La session suivie est revérifiée d'un appel ; sinon on balaye `list-sessions`. On ne lit JAMAIS
  // `show-environment` sans nom de variable ni avec `-g` (l'environnement global du serveur tmux porte des identifiants de
  // base de données) et on ne journalise jamais la sortie. Noms et identifiants lus sont validés (RE_ID) avant de servir
  // d'argument tmux ou de nom de fichier ; la cible est le nom exact (`=`). Toute erreur de tmux (son stderr porte le chemin
  // du socket) ne rend qu'une raison fermée, sans texte. #113 : l'exploration rend aussi les noms vus par `list-sessions`
  // (le nom de session de l'API n'est une cible que s'il y figure) et pourquoi rien n'est reconnu.
  private async explorer(): Promise<{ trouvee: { sid: string; tmux: string } | null; noms: Set<string> | null; raison: RaisonTerminal | null }> {
    const variable = async (nom: string, v: string): Promise<string | null> => {
      try {
        const m = new RegExp(`^${v}=(.*)$`, 'm').exec(await this.tmux(['show-environment', '-t', `=${nom}`, v]));
        return m && RE_ID.test(m[1]) ? m[1] : null;
      } catch {
        return null;
      }
    };
    const { sid, tmux } = this.state;
    if (sid && tmux && RE_ID.test(tmux) && (await variable(tmux, 'GC_SESSION_ID')) === sid) return { trouvee: { sid, tmux }, noms: null, raison: null };
    let liste: string;
    try {
      liste = await this.tmux(['list-sessions', '-F', '#{session_name} #{session_created}']);
    } catch (e) {
      // Sans serveur (ou tmux illisible hors accès) : aucune session. Avec la commande d'accès, tout autre échec est l'accès lui-même.
      return { trouvee: null, noms: null, raison: this.acces.length > 0 && !(e instanceof ErreurTmux && e.sansServeur) ? 'acces-en-echec' : 'aucune-session' };
    }
    const noms = new Set<string>();
    const trouvees: { sid: string; tmux: string; cree: number; mtime: number }[] = [];
    for (const l of liste.split('\n').slice(0, 50)) {
      const [nom, cree] = l.split(' ');
      if (!nom || !RE_ID.test(nom)) continue;
      noms.add(nom);
      if ((await variable(nom, 'GC_TEMPLATE')) !== this.cfg.modele) continue;
      const id = await variable(nom, 'GC_SESSION_ID');
      if (!id) continue;
      let mtime = 0;
      try {
        mtime = statSync(join(tilde(this.cfg.crochets), `etat-${id}.json`)).mtimeMs;
      } catch {
        /* pas encore de crochet d'état pour cette session */
      }
      trouvees.push({ sid: id, tmux: nom, cree: Number(cree) || 0, mtime });
    }
    // Plusieurs sessions du gabarit : celle dont le crochet d'état est le plus récent, sinon la plus récemment créée.
    trouvees.sort((a, b) => b.mtime - a.mtime || b.cree - a.cree);
    if (trouvees[0]) return { trouvee: { sid: trouvees[0].sid, tmux: trouvees[0].tmux }, noms, raison: null };
    return { trouvee: null, noms, raison: noms.size === 0 ? 'aucune-session' : 'variables-absentes' };
  }

  async sessionTmux(): Promise<{ sid: string; tmux: string } | null> {
    return (await this.explorer()).trouvee;
  }

  // Le terminal du maire n'est pas reconnu (ou l'est de nouveau) : un mot fermé dans l'état, une ligne de journal par changement,
  // jamais par envoi ni par passage. Sans identifiant, « session du maire inconnue » et l'erreur du suivi le disent déjà.
  private poserTerminal(r: RaisonTerminal | null): void {
    if (!this.state.sid || r === (this.state.terminal ?? null)) return;
    if (r) {
      this.state.terminal = r;
      this.sortie.journal(`session tmux du maire introuvable : ${RAISONS_TERMINAL[r]}`);
    } else {
      delete this.state.terminal;
      this.sortie.journal('session tmux du maire retrouvée');
    }
    this.bump();
  }

  // Même session (même identifiant), autre nom ou plus de nom : la cible change, rien d'autre (ni fil, ni époque, ni file du
  // panneau, ni saisie : pas de `reset`). Une capture d'avant n'est plus celle de cette cible.
  private corrigerCible(t: string | null): void {
    this.cibleDouteuse = false;
    if (t === this.state.tmux) return;
    this.liaison?.fermer('cible changée'); // d'abord, de façon synchrone : rien de lu pour l'ancienne cible n'est servi
    this.state.tmux = t;
    this.epoqueEcran++;
    this.ecranGuet = null;
    this.ecranVu = null;
    this.fermerVue();
    this.bump();
  }

  // Réévaluation de la cible, en veille (`majInvite`), sans Gas City : au plus une exploration par `reevaluationMs`, une seule à la fois.
  private reevaluer(): Promise<void> {
    if (this.reevaluation) return this.reevaluation;
    if (Date.now() - this.explorationLe < this.reevaluationMs) return Promise.resolve();
    this.reevaluation = (async () => {
      try {
        this.explorationLe = Date.now();
        const sid = this.state.sid;
        const ex = await this.explorer();
        if (this.state.sid !== sid) return; // le suivi a changé de session pendant l'exploration
        if (ex.trouvee) {
          if (ex.trouvee.sid !== sid) return; // une autre session : `follow` fait le changement, au passage suivant
          this.corrigerCible(ex.trouvee.tmux);
          this.poserTerminal(null);
          return;
        }
        if (this.state.tmux && !ex.noms?.has(this.state.tmux)) this.corrigerCible(null); // disparue, ou serveur ou accès en panne
        this.cibleDouteuse = false;
        this.poserTerminal(ex.raison);
      } finally {
        this.reevaluation = null;
      }
    })();
    return this.reevaluation;
  }

  // Session du maire : la session suivie relue seule (`/session/<id>`, rapide), sinon la liste `/sessions`
  // filtrée par modèle, seulement si elle a disparu, ne tourne plus ou a changé de modèle. Sans filtre, Gas City
  // sonde chaque session avant de répondre : quand des sessions en pods sont lentes à sonder, la liste ne répond plus.
  async sessionMaire(b: string): Promise<Json | undefined> {
    const ok = (x: Json) => x.template === this.cfg.modele && x.running === true;
    const sid = this.state.sid;
    if (sid) {
      try {
        const s = await this.lire(`${b}/session/${encodeURIComponent(sid)}`);
        if (ok(s)) return { ...s, id: sid };
      } catch {
        // disparue (404) ou illisible : la liste tranche
      }
    }
    const items = (await this.lire(`${b}/sessions?template=${encodeURIComponent(this.cfg.modele)}`)).items;
    return (Array.isArray(items) ? items : []).map(obj).find(ok);
  }

  async follow(signal: AbortSignal): Promise<void> {
    this.explorationLe = Date.now();
    const ex = await this.explorer();
    let s: { sid: string; tmux: string | null } | null = ex.trouvee;
    let b = '';
    let injoignableAvant: unknown = null; // l'API n'a pas répondu : la session de tmux et le fichier de conversation suffisent au fil
    try {
      b = await this.base();
      if (!s) {
        const a = await this.sessionMaire(b);
        // L'API donne la session (`sid`), pas une cible : son nom n'est retenu que si tmux le liste (un nom que tmux ne connaît pas
        // viserait « la session courante » du serveur, donc peut-être une autre).
        const nom = a?.session_name;
        if (a) s = { sid: String(a.id), tmux: typeof nom === 'string' && RE_ID.test(nom) && ex.noms?.has(nom) ? nom : null };
      }
    } catch (e) {
      injoignableAvant = e;
    }
    if (!s) {
      if (!injoignableAvant) throw new SansSession(`aucune session ${this.cfg.modele} (tmux ni Gas City)`, null);
      throw injoignable(injoignableAvant) ? new SansSession(`superviseur injoignable et aucune session ${this.cfg.modele} dans tmux`, 'injoignable') : injoignableAvant;
    }
    if (s.sid !== this.state.sid) this.reset(s.sid, s.tmux);
    else this.corrigerCible(s.tmux);
    this.poserTerminal(ex.trouvee ? null : ex.raison);
    this.pollFiles(); // la source du fil est fixée (fichier ou flux) avant l'instantané du flux
    if (injoignableAvant) throw injoignableAvant;
    const p = await this.lire(`${b}/session/${encodeURIComponent(s.sid)}/pending`);
    Object.assign(this.state, { pending: (p.pending as Json) ?? null, error: null, api: null, ts: Math.floor(Date.now() / 1000) });
    if (this.panne !== null) {
      this.panne = null;
      this.sortie.journal('Gas City de nouveau joignable');
    }
    this.notifierSession();
    if (!this.actif()) return; // plus personne ne regarde et rien ne retient ce maire : pas de flux (`run` met le suivi en pause)
    const t0 = Date.now();
    const arret = new AbortController();
    this.arretFlux = arret;
    this.raccroche = false;
    const fin = () => arret.abort();
    signal.addEventListener('abort', fin);
    let silence = setTimeout(fin, this.fluxMs);
    try {
      const r = await fetch(`${b}/session/${encodeURIComponent(s.sid)}/stream?format=raw`, { method: 'GET', signal: arret.signal });
      if (!r.ok || !r.body) throw new Error(`HTTP ${r.status} sur le flux`);
      const lecteur = new LecteurSse();
      const dec = new TextDecoder();
      let n = 0;
      for await (const morceau of r.body) {
        clearTimeout(silence);
        silence = setTimeout(fin, this.fluxMs);
        for (const ev of lecteur.pousser(dec.decode(morceau, { stream: true }))) {
          try {
            this.apply(ev);
          } catch (e) {
            this.sortie.journal(`événement ignoré (${message(e)})`.slice(0, 300)); // un événement illisible ne coupe pas le flux
          }
          this.state.ts = Math.floor(Date.now() / 1000);
          if (!n++) {
            this.sortie.journal(`flux de ${s.sid} ouvert, instantané en ${((Date.now() - t0) / 1000).toFixed(1)} s`);
            if (this.state.rafraichit) {
              delete this.state.rafraichit; // le premier événement du flux : le fil est relu
              this.bump();
            }
          }
        }
      }
    } catch (e) {
      if (arret.signal.aborted && !signal.aborted) {
        if (this.coupePause) {
          this.coupePause = false; // coupé pour la pause : ni erreur ni « reconnexion »
          this.raccroche = false;
          return;
        }
        if (this.raccroche) {
          this.raccroche = false; // coupé exprès (fichier perdu) : le suivant rejoue le segment
          return;
        }
        throw new Error(`flux muet depuis ${this.fluxMs / 1000} s`);
      }
      throw e;
    } finally {
      this.arretFlux = null;
      clearTimeout(silence);
      signal.removeEventListener('abort', fin);
    }
    throw new Error(`flux fermé par Gas City après ${Math.round((Date.now() - t0) / 1000)} s`);
  }

  // ── Pause du suivi (#111) ────────────────────────────────────────────────

  // Ce qui retient le suivi même quand personne ne regarde : un élément de la file du panneau qui peut avancer (tête sans erreur ; en
  // erreur elle attend le user, sinon une erreur oubliée garderait le suivi pour toujours), un envoi en vol, un vidage, une annulation
  // ou une modification en cours, une commande en vol.
  private retenu(): boolean {
    if (this.envoisEnVol > 0 || this.vidage !== null || this.reprise > 0 || this.enCommande > 0) return true;
    const t = tete(this.file);
    return t !== undefined && !t.erreur;
  }

  // Le suivi de Gas City tourne-t-il ? Quelqu'un regarde, ou quelque chose retient ce maire.
  actif(): boolean {
    return this.regarde() || this.retenu();
  }

  // Une condition a changé (regard revenu, commande, élément en file) : `run` repart sans attendre, ou le flux est coupé si le
  // suivi n'a plus de raison de tourner.
  reveiller(): void {
    const r = this.reveil;
    this.reveil = null;
    r?.();
    this.rejuger();
    this.jugerLiaison(); // #108 : regard revenu, commande ou élément en file
  }

  // Coupe le flux ouvert, sans erreur, si plus rien ne justifie le suivi. Rejugée aussi par `majInvite`, toutes les 2 s : les conditions
  // qui tombent (file vidée, envoi fini, commande finie) n'ont pas à être instrumentées une à une.
  rejuger(): void {
    if (this.actif() || !this.arretFlux) return;
    this.coupePause = true;
    this.arretFlux.abort();
  }

  // Une commande qui vise ce maire : tant qu'elle court, le suivi est retenu et se réveille.
  async tenir<T>(f: () => Promise<T>): Promise<T> {
    this.enCommande++;
    this.reveiller();
    try {
      return await f();
    } finally {
      this.enCommande--;
    }
  }

  // Commande qui arrive pendant la pause alors que la session n'est pas connue : elle attend la première relecture (réussie ou non),
  // dans une borne ; ses gardes jugent ensuite comme avant (503 si la session reste inconnue). Quelqu'un regarde : le suivi tourne, pas d'attente.
  async attendreSession(): Promise<void> {
    if (this.state.sid || this.regarde()) return;
    await new Promise<void>((ok) => {
      const fin = () => {
        clearTimeout(t);
        this.sessionAttendue.delete(fin);
        ok();
      };
      const t = setTimeout(fin, this.sessionMs);
      this.sessionAttendue.add(fin);
    });
  }

  private notifierSession(): void {
    for (const f of [...this.sessionAttendue]) f();
  }

  // Attend `ms` (ou sans borne si null), ou `reveiller()`, ou l'arrêt du module.
  private attendre(ms: number | null, signal: AbortSignal): Promise<void> {
    return new Promise<void>((ok) => {
      const fin = () => {
        clearTimeout(t);
        signal.removeEventListener('abort', fin);
        if (this.reveil === fin) this.reveil = null;
        ok();
      };
      const t = ms === null ? undefined : setTimeout(fin, ms);
      signal.addEventListener('abort', fin, { once: true });
      this.reveil = fin;
    });
  }

  // Boucle de suivi. Une panne de l'API ne vaut erreur du panneau que si le fil ne se lit pas ailleurs : tant que le fichier de
  // conversation le porte (`source`), elle ne va qu'à `state.api` (repère discret), et l'activité et l'autorisation du flux,
  // qu'on ne connaît plus, sont oubliées (le crochet fait foi). Le journal ne garde qu'une ligne par raison : superviseur
  // arrêté des heures, pas une ligne par seconde.
  // #111 : quand plus personne ne regarde et que rien ne retient ce maire (`actif`), le suivi se met en pause : aucune lecture de
  // Gas City, pas de flux, ni erreur ni « reconnexion ». Les données qu'il avait ne valent plus : l'approbation lue est oubliée
  // (jamais offerte périmée à la reprise) et le panneau dit « fil en rafraîchissement » jusqu'au premier événement du flux.
  async run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      if (!this.actif()) {
        this.sortie.journal('suivi en pause (personne ne regarde)');
        if (this.state.ts > 0) {
          // des données ont été lues : elles vieillissent. Au démarrage (rien lu, `ts` à 0) il n'y a rien de périmé à dire : « pas encore lu » suffit.
          this.state.rafraichit = true;
          this.state.pending = null;
        }
        this.bump();
        while (!this.actif() && !signal.aborted) await this.attendre(null, signal);
        if (signal.aborted) return;
        this.sortie.journal('suivi repris');
      }
      try {
        await this.follow(signal);
      } catch (e) {
        if (signal.aborted) return;
        const raison = message(e).slice(0, 300);
        const cle = raison.replace(/\d+/g, 'N');
        if (cle !== this.panne) {
          this.panne = cle;
          this.sortie.journal(`reconnexion (${raison})`);
        }
        const sans = e instanceof SansSession;
        this.state.api = sans ? e.api : injoignable(e) ? 'injoignable' : raison.slice(0, 120);
        if (this.source === 'fichier') Object.assign(this.state, { error: sans ? raison : null, activity: null, pending: null }); // sans session : le fil lu est celui d'un maire disparu, dit tel quel
        else {
          this.state.error = injoignable(e) && !raison.startsWith('superviseur injoignable') ? 'superviseur injoignable et fichier de conversation introuvable' : raison;
        }
        delete this.state.rafraichit; // l'erreur se dit à sa place
        this.bump();
        this.notifierSession(); // une commande qui attendait la session juge ses gardes (503 si elle reste inconnue)
      }
      if (!this.actif()) continue; // la pause : en haut de boucle
      await this.attendre(1000, signal); // la reprise ne paie jamais ce sommeil : `reveiller` l'interrompt
    }
  }

  // ── tmux et relais ────────────────────────────────────────────────────────

  // Commande tmux sur le terminal du maire (-t ajouté, sauf load-buffer, list-sessions et show-environment, qui portent
  // leur cible ou n'en ont pas).
  async tmux(args: string[], stdin?: string): Promise<string> {
    // `run-shell` exécute une commande dans le conteneur du maire : sa seule forme permise est `LIGNE_RETOUR` de la cible du moment (#110).
    if (args.includes(RUN_SHELL) && !(this.state.tmux && args.length === LIGNE_RETOUR(this.state.tmux).length && LIGNE_RETOUR(this.state.tmux).every((x, i) => x === args[i]))) {
      throw new ErreurMaire(500, 'commande tmux refusée (rien n’est lancé)');
    }
    if (!SANS_CIBLE.has(args[0]) && !this.state.tmux) throw new ErreurMaire(503, TERMINAL_INJOIGNABLE); // aucune commande à cible sans cible : aucun processus
    if (GESTES_ECRAN.has(args[0])) this.epoqueEcran++; // un geste qui peut changer l'écran : plus de capture réutilisable (#106)
    // Liaison (#108) : seulement tenue pour la cible du moment, sans entrée standard, et si la commande se range dans un gabarit fermé
    // (`ligneLiaison`) ; sinon la voie processus, inchangée. Aucun `await` entre ce jugement et l'écriture (BR-21).
    const compte = this.geste_.getStore();
    const cible = this.state.tmux;
    const l = this.liaison !== null && stdin === undefined && this.liaison.tenuePour(cible) ? ligneLiaison(args, cible) : null;
    if (this.liaison === null || l === null) {
      if (compte) compte.processus++;
      return this.execTmux(args, stdin);
    }
    if (compte) compte.liaison++;
    return this.liaison.envoyer(l).catch((e: unknown) => this.apresChute(e, args, cible));
  }

  // Ce que voit l'appelant quand la ligne n'a pas rendu sa réponse (plan §2.4). Une erreur de commande de tmux est une réponse : l'erreur
  // fermée de la voie processus, sans rejeu. Une chute de la liaison : une lecture est refaite par processus (si la cible n'a pas changé),
  // une écriture n'est JAMAIS rejouée (la touche a peut-être été tapée), sauf si la ligne n'a jamais été écrite.
  private async apresChute(e: unknown, args: string[], cible: string | null): Promise<string> {
    if (e instanceof ErreurCommandeLiaison) throw this.erreurLiaison(args[0]);
    if (e instanceof ChuteLiaison) {
      if (args[0] === 'send-keys' && e.raison !== 'non tenue') throw new ErreurTmux('tmux send-keys : liaison coupée pendant la frappe', false);
      if (this.state.tmux !== null && this.state.tmux === cible) {
        const compte = this.geste_.getStore();
        if (compte) compte.processus++;
        return this.execTmux(args);
      }
    }
    throw this.erreurLiaison(args[0]);
  }

  // Le texte fermé que la voie processus donnerait à ce maire pour une commande en échec : avec l'accès, `commande d’accès : code 1`
  // (tmux sort en 1 sur une erreur de commande) ; sans, même préfixe que `tmux <cmd> : <stderr>`, sans jamais recopier le texte de tmux.
  private erreurLiaison(commande: string): ErreurTmux {
    return new ErreurTmux(this.acces.length > 0 ? 'commande d’accès : code 1' : `tmux ${commande} : erreur`, false);
  }

  // Le socket tmux de ce maire, factorisé d'`execTmux` (même calcul, même ordre d'évaluation).
  private async socket(): Promise<string> {
    const sock = this.cfg.tmux ? tilde(this.cfg.tmux) : `/tmp/tmux-${process.getuid?.() ?? 0}/${await this.nomCity()}`;
    this.sockCache = sock;
    return sock;
  }

  // Le processus de la liaison : `tmux -S <socket> -C attach-session -t =<cible> -f ignore-size,no-output`, derrière l'accès de ce maire s'il
  // en a un, sans shell, sans pty, sans délai (processus au long cours). Jamais `-d`, `-x`, `-X`, `new-session`, ni `-C` sans commande.
  private lancerLiaison(cible: string): ChildProcessWithoutNullStreams {
    const sock = this.cfg.tmux ? tilde(this.cfg.tmux) : this.sockCache;
    if (!sock || !RE_ID.test(cible)) throw new Error('liaison : rien à lancer');
    const argv = ['-S', sock, '-C', 'attach-session', '-t', `=${cible}`, '-f', 'ignore-size,no-output'];
    return this.acces.length > 0 ? spawn(this.acces[0], [...this.acces.slice(1), 'tmux', ...argv]) : spawn('tmux', argv);
  }

  private diresLiaison(c: ChangementLiaison): void {
    this.sortie.journal(c.etat === 'ouverte' ? 'liaison tmux : ouverte' : `liaison tmux : ${c.etat} (${c.raison})`);
  }

  // Cycle de vie de la liaison (plan §2.7) : synchrone, au plus un essai d'ouverture. Appelée par la veille, par `reveiller`, par
  // `corrigerCible` et `reset`. Aucune minuterie de plus.
  jugerLiaison(): void {
    const l = this.liaison;
    if (l === null) return;
    const maintenant = this.horloge();
    if (this.actif()) this.inactifDepuis = null;
    else {
      this.inactifDepuis ??= maintenant;
      if (maintenant - this.inactifDepuis >= INVITE_MS) l.fermer('personne ne regarde');
      return; // aucune tentative en pause
    }
    const cible = this.state.tmux;
    if (cible === null) return void l.fermer('terminal injoignable');
    if (!this.cfg.tmux && this.sockCache === null) {
      void this.socket().then(() => this.jugerLiaison(), () => undefined); // le nom de la city n'est pas encore lu : voie processus d'ici là
      return;
    }
    l.ouvrir(cible); // une autre cible ferme d'abord, sans pénalité de recul ; recul non échu : rien
  }

  // Fermeture voulue, synchrone (arrêt du module, cible qui change).
  fermerLiaison(): void {
    this.liaison?.fermer('arrêt du module');
  }

  // Un geste (plan §2.5) : clé allumée, une ligne `geste : <nom> · liaison <n> · processus <m> · <N> ms` à sa fin. Le compte vient d'un
  // contexte posé autour du geste : les veilles et la vue, hors du geste, n'y entrent pas. Un geste dans un geste ne fait qu'une ligne.
  private async geste<T>(nom: 'envoi' | 'interrompre' | 'touches' | 'annuler' | 'modifier' | 'réponse' | 'fond' | 'retour', f: () => Promise<T>): Promise<T> {
    this.gardeRelance(); // #116 : première instruction, avant tout autre jugement
    if (this.liaison === null || this.geste_.getStore() !== undefined) return f();
    const c = { liaison: 0, processus: 0 };
    const t0 = this.horloge();
    try {
      return await this.geste_.run(c, f);
    } finally {
      this.sortie.journal(`geste : ${nom} · liaison ${c.liaison} · processus ${c.processus} · ${Math.max(0, Math.round(this.horloge() - t0))} ms`.slice(0, 300));
    }
  }

  // Le lancement lui-même (les essais le remplacent pour garder l'époque d'écran de `tmux`).
  protected async execTmux(args: string[], stdin?: string): Promise<string> {
    // La cible est lue avant tout `await` : une cible lue après aurait pu changer entre le jugement du geste et la frappe.
    const nommee = SANS_CIBLE.has(args[0]) ? null : this.state.tmux;
    if (!SANS_CIBLE.has(args[0]) && !nommee) throw new ErreurMaire(503, TERMINAL_INJOIGNABLE);
    const cible = nommee ? ['-t', nommee] : [];
    const sock = await this.socket();
    const argv = ['-S', sock, args[0], ...cible, ...args.slice(1)];
    // Avec la commande d'accès (#76) : `acces[0] acces[1..] tmux …`, toujours sans shell. Son échec ne rend qu'un texte fermé :
    // ni son stderr ni son chemin, qui peuvent nommer un espace, un pod ou un hôte.
    const acces = this.acces.length > 0;
    return new Promise((ok, ko) => {
      const p = acces ? spawn(this.acces[0], [...this.acces.slice(1), 'tmux', ...argv], { timeout: CAPTURE_MS }) : spawn('tmux', argv, { timeout: CAPTURE_MS });
      let out = '';
      let err = '';
      p.stdout.on('data', (d: Buffer) => (out += d));
      p.stderr.on('data', (d: Buffer) => (err += d));
      p.on('error', (e) => ko(acces ? new ErreurTmux('commande d’accès : lancement impossible', false) : e));
      p.stdin.on('error', () => undefined); // un tmux déjà sorti (pas de serveur) : EPIPE sur l'entrée ; `close` rend l'échec
      p.on('close', (code, signal) => {
        if (!code && !(acces && signal)) return ok(out);
        ko(new ErreurTmux(acces ? `commande d’accès : code ${code ?? signal}` : `tmux ${args[0]} : ${err.trim().slice(0, 200)}`, RE_SANS_SERVEUR.test(err)));
      });
      p.stdin.end(stdin ?? '');
    });
  }

  // Toute commande qui écrit dans le terminal du maire (`send-keys`, `paste-buffer`) : la cible est celle que le geste a jugée. Le contrôle
  // est synchrone avec la lecture de la cible par `execTmux` (aucun `await` entre les deux) : un geste jugé sur une cible ne tape jamais
  // sur une autre.
  private async frapper(args: string[], cible: string): Promise<string> {
    if (this.state.tmux !== cible) throw new ErreurMaire(409, CIBLE_CHANGEE);
    return this.tmux(args);
  }

  // Réponse à la question ouverte, tapée dans le terminal du maire : Gas City n'a pas de voie
  // pour ce dialogue (respond ne vise que les approbations). Seulement si le dialogue de CETTE
  // question est à l'écran ; chaque touche attend que l'écran ait bougé (le dialogue perd des
  // touches trop rapprochées), au plus `attente` ms ; puis fermeture vérifiée.
  repondre(id: string, reponses: unknown, attente = 1000): Promise<{ ok: true }> {
    return this.geste('réponse', () => this.repondreSous(id, reponses, attente));
  }

  private async repondreSous(id: string, reponses: unknown, attente: number): Promise<{ ok: true }> {
    const q = this.question();
    if (!q || id !== q.id) throw new ErreurMaire(409, 'question close ou changée : recharge le panneau');
    let touches: string[][];
    try {
      touches = touchesReponse(q.questions, reponses);
    } catch (e) {
      throw new ErreurMaire(400, message(e));
    }
    const cible = this.state.tmux; // jugée ici : chaque frappe de la réponse vise cette session ou rien
    if (!cible) throw new ErreurMaire(503, TERMINAL_INJOIGNABLE + RIEN_TAPE);
    const cap = () => this.tmux(['capture-pane', '-p', '-J']);
    let ecran = await cap();
    if (!dialogueOuvert(ecran, q.questions[0].question)) {
      // Début de la question visible mais pas de pied : refus tout de suite, sans lecture de plus.
      if (ecraser(ecran).includes(debutQuestion(q.questions[0].question))) throw new ErreurMaire(409, DIALOGUE_INTROUVABLE);
      // Début sorti de l'écran (dialogue plus haut que le terminal) : une lecture de plus, avec l'historique proche (#115).
      const lu = decouperCapture(await this.tmux(argsCaptureLarge(cible)));
      const q2 = this.question();
      if (!q2 || q2.id !== id) throw new ErreurMaire(409, 'question close ou changée : recharge le panneau');
      if (this.state.tmux !== cible) throw new ErreurMaire(409, CIBLE_CHANGEE);
      const verdict = lu === null ? 'introuvable' : reconnaitreDialogue(lu.visible, historiqueDe(lu), q.questions);
      if (verdict === 'autre volet') throw new ErreurMaire(409, DIALOGUE_AUTRE_VOLET);
      if (verdict !== 'reconnu') throw new ErreurMaire(409, DIALOGUE_INTROUVABLE);
    }
    const poser = async (avant: string) => {
      const t = Date.now() + attente;
      for (;;) {
        const maintenant = await cap();
        if (maintenant !== avant || Date.now() > t) return maintenant;
        await dormir(10);
      }
    };
    for (const k of touches) {
      await this.frapper(['send-keys', ...k], cible);
      ecran = await poser(ecran);
    }
    const t = Date.now() + 2 * attente;
    let revue = false;
    for (;;) {
      // écran de revue final (« Submit answers » = 1), puis fermeture
      if (ecran.includes('Ready to submit your answers?') && !revue) {
        await this.frapper(['send-keys', '-l', '1'], cible);
        revue = true;
      } else if (!ecran.includes('Enter to select') && !ecran.includes('Ready to submit your answers?')) {
        this.closed.add(q.id);
        this.bump();
        return { ok: true };
      }
      if (Date.now() > t) throw new ErreurMaire(502, 'dialogue toujours ouvert : vérifie dans le terminal');
      await dormir(10);
      ecran = await cap();
    }
  }

  // Tape le message dans le terminal du maire comme Gas City (collage, vérification, Entrée), sans son étape d'enquête. Inactif, le
  // maire le reçoit tout de suite ; occupé, Claude Code le met en file jusqu'au prochain point d'arrêt du tour. Réussi quand la saisie
  // ne le porte plus.
  // #78 (#109) : Entrée n'est tapée qu'après avoir VU le collage à l'écran (`verifierCollage`), sinon refus 502/409 par un texte fermé, sans
  // Entrée ; et le tampon nommé est supprimé quand le collage n'a pas eu lieu (`delete-buffer`, jamais laissé sur le serveur tmux).
  // ponytail: hors du verrou d'envoi de Gas City, un envoi simultané d'un autre émetteur peut s'entrelacer ; seul le cas de l'enquête
  // et du superviseur arrêté passe ici. Pour un texte hors forme (long, multiligne : le programme peut le replier en étiquette), la
  // vérification est plus faible : une zone non vide et différente de celle d'avant le collage. Elle valide aussi un autre texte apparu
  // pendant le collage : risque résiduel écrit (wiki), jamais un collage vide.
  // `jugee` : la cible dont l'écran a été jugé avant l'appel (si elle a changé depuis, le collage refuse sans rien taper).
  taper(msg: string, attente = 3000, jugee?: string | null): Promise<Json> {
    const suite = this.frappe.then(async () => {
      const tete = ecraser(msg).slice(0, 30);
      const cible = this.state.tmux; // la cible du collage : le tampon et la frappe visent la même session ou rien
      if (!cible) throw new ErreurMaire(503, TERMINAL_INJOIGNABLE + RIEN_TAPE);
      if (jugee !== undefined && jugee !== cible) throw new ErreurMaire(409, CIBLE_CHANGEE);
      const tampon = `cockpit-${process.pid}-${this.etiquette}-${++this.nb}`; // nommé par identité : deux maires sur un même serveur tmux ne partagent jamais un tampon
      let colle = false;
      try {
        let avant: string | null = null; // la zone d'avant le collage, pour un texte hors forme seulement
        if (!formeAdmise(msg)) {
          try {
            avant = zoneNormee(zoneSaisie(await this.tmux(['capture-pane', '-p'])) ?? '');
          } catch {
            avant = null; // illisible : toute zone non vide sera jugée « différente »
          }
        }
        await this.tmux(['load-buffer', '-b', tampon, '-'], msg);
        await this.frapper(['paste-buffer', '-p', '-d', '-b', tampon], cible);
        colle = true; // `-d` a supprimé le tampon
        const verdict = await this.verifierCollage(msg, formeAdmise(msg) ? undefined : (avant ?? ''));
        if (verdict !== 'vu') throw refusCollage(verdict);
        await this.frapper(['send-keys', 'Enter'], cible);
        const t = Date.now() + attente;
        let relance = true;
        while (saisie(await this.tmux(['capture-pane', '-p'])).includes(tete)) {
          if (relance && Date.now() > t - attente / 2) {
            // Entrée perdue : une relance, jugée AVANT l'échéance (une pause qui saute mi-délai et échéance dans le même tour relance quand même)
            // et suivie d'au moins une capture, 50 ms plus tard (#127) : si le programme met plus longtemps à vider la saisie, une relance prise finit encore en 502.
            await this.frapper(['send-keys', 'Enter'], cible);
            relance = false;
          } else if (Date.now() > t) throw new ErreurMaire(502, RESTE_SAISIE);
          await dormir(50);
        }
        return { status: 'accepted', via: 'tmux' };
      } finally {
        if (!colle) await this.supprimerTampon(tampon);
      }
    });
    this.frappe = suite.catch(() => {});
    return suite;
  }

  // Le tampon nommé ne reste jamais sur le serveur tmux (F-3 de #113) : supprimé quand le collage n'a pas eu lieu. Un échec est ignoré
  // (tmux peut l'avoir déjà supprimé : `paste-buffer -d`), et ne change jamais le refus rendu.
  private async supprimerTampon(tampon: string): Promise<void> {
    try {
      await this.tmux(['delete-buffer', '-b', tampon]);
    } catch {
      /* tampon déjà parti, ou tmux muet : rien à faire de plus */
    }
  }

  // Des captures se succèdent jusqu'à un verdict final, dans la limite de `VERIF_MS` (10 ms entre deux). `texte` collé : verdict de
  // `reconnaitreCollage`. Sans lecture possible, ou `en cours` à l'échéance : `absent` (collage non vu). `avant` (texte hors forme,
  // voie de secours seulement) : `vu` dès qu'une zone non vide et différente de celle d'avant le collage est à l'écran.
  private async verifierCollage(texte: string, avant?: string): Promise<'vu' | 'absent' | 'autre' | 'forme inconnue'> {
    const fin = Date.now() + VERIF_MS;
    for (;;) {
      let ecran: string | null = null;
      try {
        ecran = await this.tmux(['capture-pane', '-p']);
      } catch {
        /* capture illisible : on recommence jusqu'à l'échéance */
      }
      if (ecran !== null) {
        if (avant === undefined) {
          const v = reconnaitreCollage(texte, ecran);
          if (v === 'vu' || v === 'autre' || v === 'forme inconnue') return v;
        } else {
          const zone = zoneSaisie(ecran);
          if (zone === null || dialogueEcran(ecran)) return 'forme inconnue';
          const z = zoneNormee(zone);
          if (z !== '' && !INDICATION_FILE.test(zone.replace(/^[\s│]*❯\s*/u, '').trim()) && z !== avant) return 'vu';
        }
      }
      if (Date.now() >= fin) return 'absent';
      await dormir(10);
    }
  }

  private async poster(op: 'submit' | 'respond', corps: Json, mesure?: Mesure): Promise<Json> {
    const sid = this.state.sid ?? '';
    if (mesure) mesure.voie = 'gc';
    mesure?.accuse?.(); // la livraison est lancée : « remis » (une page qui a donné un `suivi`)
    this.epoqueEcran++; // Gas City colle peut-être dans le terminal : une capture prise pendant ce temps n'est jamais réutilisée
    try {
      let r: Response;
      try {
        r = await fetch(`${await this.base()}/session/${encodeURIComponent(sid)}/${op}`, {
          method: 'POST',
          body: JSON.stringify(corps),
          headers: { 'Content-Type': 'application/json', 'X-GC-Request': 'cockpit' },
          signal: AbortSignal.timeout(SUBMIT_MS),
        });
      } catch (e) {
        // Superviseur arrêté (connexion refusée : rien n'est parti) : le message se colle dans tmux, comme pour l'enquête.
        if (refusee(e)) {
          if (op === 'submit' && typeof corps.message === 'string') return await this.taperSansSuperviseur(corps.message, mesure);
          if (op === 'respond') throw new ErreurMaire(502, 'superviseur injoignable : réponds dans le terminal du maire');
        }
        if (mesure) mesure.issue = 'échec : injoignable';
        throw new ErreurMaire(502, `Gas City injoignable : ${message(e)}`);
      }
      const texte = await r.text();
      if (!r.ok) {
        if (op === 'submit' && texte.includes('session has a pending interaction')) {
          if (mesure) mesure.issue = 'refusé : autorisation en attente';
          throw await this.refusAutorisation();
        }
        if (op === 'submit' && texte.includes('composer drained but busy state was never observed')) {
          // Gas City rend une erreur alors que le message est livré (il le dit lui-même) : ni échec affiché, ni renvoi en double.
          this.sortie.journal('submit : livré, activité du maire non observée par Gas City');
          if (mesure) mesure.voie = 'nudge';
          return { status: 'accepted', via: 'nudge' };
        }
        throw new ErreurMaire(r.status, texte.slice(0, 300));
      }
      try {
        return obj(JSON.parse(texte));
      } catch {
        return { reponse: texte.slice(0, 300) };
      }
    } finally {
      this.epoqueEcran++; // réglé : l'écran du maire a changé, ou changera avec ce que Gas City vient de coller
    }
  }

  // Sans superviseur, `pending` n'est plus connu : l'écran est relu ici, même si un `pending` périmé est resté, et rien n'est
  // tapé devant une invite d'autorisation (Entrée y choisirait « Yes »).
  private async taperSansSuperviseur(msg: string, mesure?: Mesure): Promise<Json> {
    if (mesure) mesure.voie = 'tmux';
    const jugee = this.state.tmux; // la cible dont l'écran est jugé ici : `taper` refuse si elle a changé entre-temps
    let ecran = '';
    try {
      ecran = await this.tmux(['capture-pane', '-p', '-S', '-120']);
    } catch {
      /* écran illisible : taper échouera de lui-même si tmux est muet */
    }
    const invite = inviteTerminal(ecran);
    if (invite) {
      if (mesure) mesure.issue = 'refusé : invite';
      throw refusInvite(invite);
    }
    return this.taper(msg, undefined, jugee);
  }

  // Gas City a refusé le message pour une autorisation : on relit `pending` (le flux ne l'a peut-être pas signalée), le panneau
  // affiche ses boutons. Un message libre ne vaut jamais réponse : l'autorisation se donne par son bouton ou dans le terminal.
  private async refusAutorisation(): Promise<ErreurMaire> {
    await this.relirePending();
    const o = this.state.pending?.options;
    const ou = Array.isArray(o) && o.length ? 'avec les boutons au-dessus de la saisie' : 'dans le terminal du maire';
    return new ErreurMaire(409, `une autorisation attend ta réponse : réponds ${ou}, puis renvoie ton message (il n’est pas parti)`);
  }

  private async relirePending(): Promise<void> {
    try {
      const p = await this.lire(`${await this.base()}/session/${encodeURIComponent(this.state.sid ?? '')}/pending`);
      this.state.pending = (p.pending as Json) ?? null;
      this.bump();
    } catch (e) {
      // Superviseur injoignable : une approbation figée bloquerait la file et afficherait des boutons morts. L'invite de
      // l'écran (`majInvite`) garde la protection de l'envoi. Une autre erreur (HTTP) laisse l'état connu.
      if (injoignable(e) && this.state.pending) {
        this.state.pending = null;
        this.bump();
      }
    }
  }

  // Toutes les INVITE_MS. L'écran du maire porte-t-il une invite d'autorisation ? Le panneau l'annonce (`invite`). Une
  // approbation ouverte est relue : si le flux n'en annonce pas la fin, ses boutons et la file du panneau resteraient bloqués.
  async majInvite(): Promise<void> {
    if (this.purgerIssues()) this.bump();
    this.suivreRelance(); // #116 : avant le retour sans cible tmux (le terminal disparaît pendant le remplacement)
    this.rejuger(); // #111 : le flux d'un maire que plus rien ne retient est coupé (au plus INVITE_MS après)
    this.jugerLiaison(); // #108 : la liaison suit le regard et la cible (au plus INVITE_MS de retard)
    if (this.state.pending && this.actif()) await this.relirePending();
    // #113 : état « terminal » posé (sans cible, `follow` et `reevaluer` le posent toujours) ou nom douteux : la session est cherchée de
    // nouveau (sans Gas City, au plus une fois par `reevaluationMs`, jamais en pause : personne ne regarde et rien ne retient).
    if (this.state.sid && this.actif() && (this.state.terminal !== undefined || this.cibleDouteuse)) await this.reevaluer();
    if (!this.state.tmux) return;
    let v: string | null = null;
    let ecran: string | null = null;
    let large: string | null = null;
    const t = this.horloge(); // avant la capture : l'âge d'une capture réutilisée n'est jamais sous-estimé
    const epoque = this.epoqueEcran;
    const { sid, tmux } = this.state;
    try {
      ({ visible: ecran, large } = await this.captureGuet());
      v = inviteTerminal(ecran);
    } catch {
      this.cibleDouteuse = true; // écran illisible : la session a pu être renommée ou fermée, la veille la cherche
    }
    if (ecran !== null) this.traiterEcran(ecran); // la même capture sert la vue de l'écran interactif : aucune capture de plus au repos
    this.ecranVu = ecran === null ? null : { texte: ecran, t: this.horloge() }; // les `gestes` publiés se jugent sur elle (#110)
    const avant = this.gestesVus;
    this.gestes();
    if (this.gestesVus !== avant) this.bump();
    // La forme large (historique compris) est ce que lit un envoi (#106) ; gardée ici seulement, jamais publiée ni journalisée.
    this.ecranGuet = large === null ? null : { texte: large, t, epoque, sid: sid ?? null, tmux: tmux ?? null };
    if (v === this.invite) return;
    this.invite = v;
    this.bump();
  }

  // Une seule invocation tmux (#106) : `display-message -p '#{pane_height}' ; capture-pane -p -S -120`. Elle rend la hauteur de
  // l'écran, puis la capture que lit un envoi (jusqu'à 120 lignes d'historique, puis tout l'écran visible). Les `H` dernières
  // lignes de celle-ci sont exactement `capture-pane -p`, que lisent l'invite du panneau et la vue de l'écran. Hauteur illisible
  // ou capture trop courte : `capture-pane -p` comme avant, et rien de réutilisable (`large` à null).
  private async captureGuet(): Promise<{ visible: string; large: string | null }> {
    const cible = this.state.tmux;
    if (!cible) throw new ErreurMaire(503, TERMINAL_INJOIGNABLE);
    const sortie = await this.tmux(argsCaptureLarge(cible));
    const c = decouperCapture(sortie);
    return c ?? { visible: await this.tmux(['capture-pane', '-p']), large: null };
  }

  // ── Écran interactif (#74) ────────────────────────────────────────────────────────────────────────

  // Une vue peut s'ouvrir : la session est suivie et rien d'autre n'attend ici (question, approbation). Une invite d'autorisation à
  // l'écran, l'enquête, un tour qui se redessine et la saisie normale ne sont jamais un écran de commande (`ecranCommande`). L'écran
  // de retour arrière (« Rewind », sans filets) porte un pied « Esc to cancel » : la vue s'y ouvre aussi ; `dialogueEcran` y reste
  // vrai, donc annuler, modifier et interrompre (#72) y restent refusés.
  private vuePossible(): boolean {
    return !!this.state.tmux && !this.question() && !this.state.pending;
  }

  // La forme de l'écran à afficher, ou null (vue impossible ou saisie normale).
  private formeDe(ecran: string): FormeEcran | null {
    return this.vuePossible() ? ecranCommande(ecran) : null;
  }

  // Un écran capturé : vue ouverte → rafraîchie ou refermée ; fermée → ouverte seulement après une seconde capture d'accord
  // (et, pour une forme inconnue, après `stableMs` de captures qui restent des écrans de commande).
  private traiterEcran(ecran: string): void {
    const forme = this.formeDe(ecran);
    if (!forme) {
      this.rupture++;
      return this.fermerVue();
    }
    if (this.vue.ouvert) return this.publierVue(vueDe(ecran, forme));
    this.confirmation ??= this.confirmer(forme).finally(() => (this.confirmation = null));
  }

  // Une forme reconnue s'ouvre à la seconde capture d'accord ; une forme inconnue (de l'une ou l'autre capture) doit tenir `stableMs`
  // depuis la première : toutes les captures, une par `confirmeMs`, la jugent encore un écran de commande. Une seule qui ne l'est
  // plus (ici ou vue par la veille, `rupture`) abandonne l'ouverture.
  private async confirmer(premiere: FormeEcran): Promise<void> {
    const debut = Date.now();
    const rupture = this.rupture;
    let toutReconnu = premiere === 'reconnue';
    let ecran = '';
    let forme: FormeEcran | null = null;
    do {
      await dormir(this.confirmeMs);
      try {
        ecran = await this.tmux(['capture-pane', '-p', '-J']);
      } catch {
        return;
      }
      forme = this.formeDe(ecran);
      if (!forme || rupture !== this.rupture) return;
      if (forme === 'inconnue') toutReconnu = false;
    } while (!toutReconnu && Date.now() - debut < this.stableMs);
    this.publierVue(vueDe(ecran, forme));
    this.minuteurEcran ??= setInterval(() => void this.capturerVue(), this.ecranMs);
    this.minuteurEcran.unref();
  }

  // Vue ouverte : une capture par ecranMs, publiée si elle a changé ; la saisie revenue (ou autre chose) la referme.
  private async capturerVue(): Promise<void> {
    if (!this.vue.ouvert) return this.fermerVue();
    if (this.captureEcran) return;
    this.captureEcran = true;
    try {
      this.traiterEcran(await this.tmux(['capture-pane', '-p', '-J']));
    } catch {
      /* écran illisible : la vue garde sa dernière image, la capture suivante réessaie */
    } finally {
      this.captureEcran = false;
    }
  }

  fermerVue(): void {
    if (this.minuteurEcran) clearInterval(this.minuteurEcran);
    this.minuteurEcran = null;
    this.publierVue(VUE_FERMEE);
  }

  // Publie la vue si elle diffère de la dernière publiée. Fermée : `{ouvert: false, lignes: [], largeur: 0}`, pour qu'un écran de
  // connexion (lien, code) ne reste pas dans le dernier état rejoué à un navigateur qui se connecte.
  private publierVue(v: VueEcran): void {
    const k = JSON.stringify(v);
    if (k === this.vuePubliee) return;
    this.vuePubliee = k;
    this.epoqueEcran++; // la vue change : l'écran a bougé
    this.vue = v;
    this.sortie.ecran?.(v);
  }

  // Après une commande `/…` envoyée par le panneau : quelques captures rapprochées pour réagir vite, sans attendre la veille de 2 s.
  private async guetterEcran(): Promise<void> {
    for (let k = 0; k < 4 && !this.vue.ouvert; k++) {
      await dormir(this.confirmeMs);
      try {
        this.traiterEcran(await this.tmux(['capture-pane', '-p', '-J']));
      } catch {
        return;
      }
    }
  }

  // Une touche d'une liste fermée, ou un texte littéral borné sans caractère de contrôle, tapé dans le terminal du maire. Seulement
  // quand la vue est ouverte ET qu'une capture faite juste avant de taper juge encore l'écran un écran de commande (#110 : de forme
  // reconnue ou inconnue pour une touche ; reconnue seulement pour un texte) ; sinon 409 et rien n'est tapé. Un Échap n'est jamais
  // envoyé dans `interruptionMs` d'un autre Échap (« interrompre » ou `touches`) : deux Échap de suite ouvrent le sélecteur de retour. Ce qui est tapé n'est écrit dans aucun fichier du cockpit : le journal ne note que « touche <nom> » ou « texte (N
  // caractères) », l'écran capturé n'est pas journalisé.
  touchesEcran(a: { touche?: string; texte?: string }): Promise<{ ok: true }> {
    const touche = a.touche;
    const texte = a.texte;
    const refus =
      (touche === undefined) === (texte === undefined)
        ? 'une touche ou un texte, pas les deux'
        : touche !== undefined && !(TOUCHES as readonly string[]).includes(touche)
          ? 'touche hors de la liste'
          : texte !== undefined && (typeof texte !== 'string' || !texte || [...texte].length > MAX_TEXTE_TOUCHES || !RE_TEXTE_TOUCHES.test(texte))
            ? `texte de 1 à ${MAX_TEXTE_TOUCHES} caractères, sans caractère de contrôle`
            : null;
    if (refus) return Promise.reject(new ErreurMaire(400, refus)); // jamais la valeur refusée dans le message
    return this.geste('touches', () => this.touchesSous(touche, texte));
  }

  private touchesSous(touche: string | undefined, texte: string | undefined): Promise<{ ok: true }> {
    const suite = this.frappe.then(async () => {
      const { sid, tmux: cible } = this.state;
      if (!sid) throw new ErreurMaire(503, 'session du maire inconnue');
      if (!cible) throw new ErreurMaire(503, TERMINAL_INJOIGNABLE + RIEN_TAPE);
      if (this.envoisEnVol || this.reprise) throw new ErreurMaire(409, ENVOI_EN_COURS);
      if (touche === 'Escape' && this.horlogeEchap() - this.dernierEchap < this.interruptionMs) throw new ErreurMaire(409, 'un Échap vient d’être envoyé : attends un instant (rien n’est tapé)'); // #110 : jamais deux Échap rapprochés, de quelque origine
      if (!this.vue.ouvert) throw new ErreurMaire(409, 'aucun écran interactif n’est ouvert dans le terminal du maire (rien n’est tapé)');
      await this.verifierSession(sid, cible);
      let ecran: string;
      try {
        ecran = await this.tmux(['capture-pane', '-p', '-J']);
      } catch {
        throw new ErreurMaire(502, 'écran du maire illisible : rien n’est tapé, vérifie le terminal');
      }
      const forme = this.formeDe(ecran);
      if (!forme) {
        this.traiterEcran(ecran);
        throw new ErreurMaire(409, 'l’écran interactif n’est plus à l’écran du maire (rien n’est tapé)');
      }
      // Un texte ne se tape que sur un écran à pied d'aide reconnu (la condition d'avant #110) : une forme inconnue peut être une
      // invite de forme nouvelle ou un shell.
      if (texte !== undefined && forme !== 'reconnue') throw new ErreurMaire(409, 'le texte ne se tape que sur un écran de commande reconnu (rien n’est tapé)');
      if (touche === 'Escape') this.dernierEchap = this.horlogeEchap(); // marqué avant l'appel : un échec de l'appel ne libère pas la garde
      if (touche !== undefined) await this.frapper(['send-keys', touche], cible);
      else await this.frapper(['send-keys', '-l', '--', texteTmux(texte as string)], cible);
      this.sortie.journal(touche !== undefined ? `touches : touche ${touche}` : `touches : texte (${[...(texte as string)].length} caractères)`);
      await dormir(this.toucheEcranMs);
      await this.capturerVue();
      return { ok: true as const };
    });
    this.frappe = suite.catch(() => {});
    return suite;
  }

  // Message au maire. Question ouverte : son terminal est dans le dialogue, un message libre y
  // serait tapé et deviendrait la réponse (409). Commande `!` ou `/` pendant un tour, ou derrière d'autres :
  // gardée dans la file du panneau (`en_file`), envoyée à la fin du tour ; un message normal part toujours
  // tout de suite. Ligne d'enquête à l'écran : collé dans tmux.
  //
  // Pièces jointes (#54) : `ids` sont des pièces reçues en entier (pieces.ts). Le serveur ajoute lui-même, après le texte,
  // une ligne par pièce ; le chemin ne vient jamais de la page. Les pièces sont réservées avant l'envoi, marquées envoyées
  // quand le maire a reçu le message, libérées si l'envoi échoue : le user qui réessaie retrouve texte et pièces.
  // La borne de 20 000 caractères et le test de commande portent sur le texte seul.
  //
  // `suivi` (#106, 8 caractères hexadécimaux tirés par la page) : la réponse vient dès que les gardes sont passées et que la
  // livraison est lancée (`{status: 'remis', id}`), la livraison continue ici et son issue est publiée dans `livraisons`. Un refus de
  // garde reste une erreur avant « remis ». Sans `suivi`, la réponse est celle de Gas City, comme avant.
  async envoyer(msg: string, ids: string[] = [], suivi?: string, vocal = false): Promise<Json> {
    this.garderAppel(msg, ids, vocal); // #121 : défense en profondeur pour un appel direct ; ne journalise qu'au refus
    if (ids.length) this.garderPieces(); // #114 : un maire ailleurs sans dossier partagé ne cite aucune pièce, avant toute lecture de la ville
    if (!this.state.sid) throw new ErreurMaire(503, 'session du maire inconnue');
    if (this.question()) throw new ErreurMaire(409, 'question ouverte : réponds-y d’abord (ou « autre réponse »)');
    if ((!msg.trim() && !ids.length) || msg.length > 20000) throw new ErreurMaire(400, 'message vide ou trop long');
    refuser(msg);
    // #121 : une commande `!` ou `/` envoyée avec `vocal` part comme aujourd'hui, sans marque. Le reste part marqué, sur la même ligne.
    const appel = vocal && this.voix !== null && !estCommande(msg);
    const texte = appel && this.voix ? marquer(msg, this.voix.gabarit) : msg;
    if (appel && texte.length > 20000) throw new ErreurMaire(400, 'message vide ou trop long'); // la borne porte sur ce qui part
    if (ids.length) {
      if (estCommande(msg)) throw new ErreurMaire(400, 'une commande ! ou / ne porte pas de pièce jointe');
      return suivi === undefined ? this.envoyerAvecPieces(msg, ids) : this.envoyerSuivi(msg, ids, suivi);
    }
    if (estCommande(msg) && (this.file.length || !this.libre())) {
      const id = randomUUID().slice(0, 8);
      this.file = ajouter(this.file, id, msg.trim(), Date.now());
      this.garder();
      this.bump();
      this.reveiller(); // un élément en file retient le suivi : il a besoin de voir l'exécution
      return { status: 'en_file', id };
    }
    if (suivi !== undefined) return this.envoyerSuivi(texte, ids, suivi, appel);
    const r = await this.expedier(texte, 'envoi', { vocal: appel });
    this.noter(texte);
    return r;
  }

  // Envoi avec `suivi` : promesse réglée à l'accusé (`expedier` appelle `accuse` quand la livraison est lancée, ou dès la mise en
  // file derrière un autre envoi). La fin de la livraison écrit l'issue, puis `noter` et `marquer`, ou `liberer`, comme avant mais en fond.
  private envoyerSuivi(msg: string, ids: string[], suivi: string, vocal = false): Promise<Json> {
    if (this.suivis.has(suivi) || this.issues.has(suivi) || this.inconnus.has(suivi)) return Promise.reject(new ErreurMaire(409, 'cet envoi est déjà parti (rien n’est renvoyé)'));
    let texte = msg;
    if (ids.length) {
      if (!this.pieces) return Promise.reject(new ErreurMaire(503, 'pièces jointes indisponibles'));
      texte = composer(msg, this.pieces.prendre(ids, this.identite));
    }
    this.suivis.add(suivi);
    return new Promise<Json>((resolve, reject) => {
      let remis = false;
      const accuse = () => {
        if (remis) return;
        remis = true;
        resolve({ status: 'remis', id: suivi });
      };
      const colle = () => this.poserPosition(suivi, texte, 'collé');
      this.expedier(texte, ids.length ? 'pieces' : 'envoi', { accuse, colle, vocal }).then(
        (r) => {
          if (ids.length) this.pieces?.marquer(ids);
          this.noter(texte);
          this.suivis.delete(suivi);
          if (r.status === 'inconnue') {
            this.poserPosition(suivi, texte, 'inconnue');
            // Issue inconnue (#109) : ni `livre` ni `echec` dans `livraisons` (le message est peut-être parti : jamais rendu au brouillon, jamais
            // renvoyé) ; `noter` a eu lieu. Le `suivi` reste refusé (409) pour la durée de garde d'une issue.
            this.inconnus.set(suivi, this.horloge());
            while (this.inconnus.size > MAX_ISSUES) this.inconnus.delete(this.inconnus.keys().next().value as string);
            return;
          }
          if (remis) {
            if (this.position.has(suivi)) this.poserPosition(suivi, texte, 'livré'); // seule la voie tmux a posé « collé » : Gas City ne dit rien d'où est le message
            this.publierIssue(suivi, 'livre');
          } else resolve(r);
        },
        (e: unknown) => {
          if (ids.length) this.pieces?.liberer(ids);
          this.suivis.delete(suivi);
          if (this.position.delete(suivi)) this.bump(); // un échec rend le texte au brouillon : le message n'est nulle part
          if (remis) this.publierIssue(suivi, 'echec', message(e).slice(0, 300));
          else reject(e as Error);
        },
      );
    });
  }

  // L'issue d'une livraison suivie : gardée `GARDE_ISSUE_MS`, 20 au plus (les plus vieilles partent), publiée par `livraisons`.
  private publierIssue(id: string, etat: 'livre' | 'echec', erreur?: string): void {
    this.issues.set(id, { etat, ...(erreur === undefined ? {} : { erreur }), t: this.horloge() });
    while (this.issues.size > MAX_ISSUES) this.issues.delete(this.issues.keys().next().value as string);
    this.bump();
  }

  // Retire les issues trop vieilles ; vrai si l'une est partie (l'état publié change).
  private purgerIssues(): boolean {
    const now = this.horloge();
    let a = false;
    for (const [id, i] of this.issues) {
      if (now - i.t >= GARDE_ISSUE_MS) {
        this.issues.delete(id);
        a = true;
      }
    }
    for (const [id, t] of this.inconnus) if (now - t >= GARDE_ISSUE_MS) this.inconnus.delete(id);
    return a;
  }

  // `livraisons` : omis quand il est vide (rien n'est publié tant qu'aucune page n'a donné de `suivi`). Ni texte, ni écran, ni chemin :
  // l'identifiant de la page, l'état et le message d'erreur que la page reçoit déjà d'une commande qui échoue.
  private livraisons(): Json {
    this.purgerIssues();
    if (!this.issues.size) return {};
    return { livraisons: [...this.issues].map(([id, i]) => ({ id, etat: i.etat, ...(i.erreur === undefined ? {} : { erreur: this.masquer(i.erreur) }) })) };
  }

  // Pose ou avance la position d'un envoi suivi (voie tmux). `rang` est celui du collage : il ne change plus ensuite.
  private poserPosition(suivi: string, texte: string, ou: Position['ou']): void {
    const avant = this.position.get(suivi);
    this.position.set(suivi, { ou, norme: ecraser(texte), rang: avant?.rang ?? this.nEvt, t: this.horloge() });
    while (this.position.size > MAX_ISSUES) this.position.delete(this.position.keys().next().value as string);
    this.bump();
  }

  // `positions` : omis quand rien n'est publiable. Un mot par envoi dont le serveur sait où il est, jamais plus avancé que ce qu'il a établi.
  // `collé` et `issue inconnue` sont recopiés. Pour `livré`, d'après la file de Claude Code rejouée : UN seul candidat (élément d'origine
  // `panneau`, de même texte normé, enqueue après le collage) et aucune autre position de même texte → `en file` avec son `element` ; sorti
  // (dequeue, remove, texte) ou reçu au repos (texte sans enqueue) → `pris`, gardé ; sorti par `popAll` (repris) → plus de position ;
  // plusieurs candidats ou deux envois de même texte → rien (le texte et l'ordre seuls ne les distinguent pas : aucun bouton). Ni texte, ni
  // écran, ni chemin : `element` est un identifiant que `file.claude` publie déjà.
  private positions(): Json {
    const now = this.horloge();
    for (const [id, p] of this.position) if (now - p.t >= GARDE_ISSUE_MS) this.position.delete(id);
    if (!this.position.size) return {};
    const { file, sorties } = this.rejeu();
    const rang = (id: string) => Number(/^c(\d+)-/.exec(id)?.[1] ?? NaN);
    const sortie = (e: EvtFile) => sorties.get(idClaude(e.i, e.texte));
    const publiees: { id: string; ou: MotPosition; element?: string }[] = [];
    for (const [id, p] of [...this.position]) {
      if (p.ou === 'collé') publiees.push({ id, ou: 'collé' });
      else if (p.ou === 'inconnue') publiees.push({ id, ou: 'issue inconnue' });
      else if (p.ou === 'pris') publiees.push({ id, ou: 'pris' });
      else {
        // `livré`
        const memeTexte = [...this.position.values()].filter((x) => x.norme === p.norme).length;
        const candidats = file.filter((e) => e.origine === 'panneau' && !e.shell && ecraser(e.texte) === p.norme && rang(e.id) > p.rang);
        if (memeTexte > 1) continue;
        if (candidats.length === 1) {
          publiees.push({ id, ou: 'en file', element: candidats[0].id });
          continue;
        }
        if (candidats.length > 1) continue;
        const suivants = this.evts.filter((e) => e.i > p.rang && ecraser(e.texte) === p.norme);
        const entrees = suivants.filter((e) => e.op === 'enqueue');
        if (entrees.length > 1) continue;
        if (entrees.length === 1) {
          const cause = sortie(entrees[0]);
          if (cause === 'popAll') this.position.delete(id); // repris dans la saisie : le message n'est plus parti
          else if (cause !== undefined) {
            p.ou = 'pris';
            publiees.push({ id, ou: 'pris' });
          }
        } else if (suivants.some((e) => e.op === 'texte')) {
          p.ou = 'pris'; // reçu directement au repos : jamais passé par la file
          publiees.push({ id, ou: 'pris' });
        }
      }
    }
    return publiees.length ? { positions: publiees } : {};
  }

  // Où sont rangées les pièces de ce maire (#114) : `partage` (clé `pieces`), `refus` (un maire ailleurs, `acces` non vide, sans dossier
  // partagé : il ne les lirait pas), `local` (le dossier d'état du cockpit, comme avant).
  modePieces(): 'local' | 'partage' | 'refus' {
    if (this.piecesPartagees) return 'partage';
    return this.acces.length > 0 ? 'refus' : 'local';
  }

  // Refus fermé, avant tout appel à la ville ou à tmux : ni maire, ni clé, ni chemin dans le texte.
  garderPieces(): void {
    if (this.modePieces() === 'refus') throw new ErreurMaire(503, PIECES_SANS_PARTAGE);
  }

  private async envoyerAvecPieces(msg: string, ids: string[]): Promise<Json> {
    if (!this.pieces) throw new ErreurMaire(503, 'pièces jointes indisponibles');
    const texte = composer(msg, this.pieces.prendre(ids, this.identite));
    let r: Json;
    try {
      r = await this.expedier(texte, 'pieces');
    } catch (e) {
      this.pieces.liberer(ids);
      throw e;
    }
    this.pieces.marquer(ids);
    this.noter(texte);
    return r;
  }

  private noter(texte: string): void {
    const ts = Date.now();
    this.envoisPanneau.push({ texte, ts });
    if (this.envoisPanneau.length > 200) this.envoisPanneau.splice(0, this.envoisPanneau.length - 200);
    this.journaliser(ts, texte.trim());
  }

  // Un envoi repris de la file de Claude Code n'est plus « parti » : retiré de la mémoire et marqué annulé au journal
  // (`lireEnvois` retire alors le dernier envoi de même texte). Son envoi suivant, s'il y en a un, passe par `noter`.
  private oublierEnvoi(texte: string): void {
    const t = texte.trim();
    const k = this.envoisPanneau.findLastIndex((x) => x.texte.trim() === t);
    if (k >= 0) this.envoisPanneau.splice(k, 1);
    this.journaliser(Date.now(), t, true);
  }

  // Journal des envois du panneau, en mode 600 dans le dossier d'état. Au-delà de MAX_JOURNAL lignes, réécrit atomiquement
  // avec la moitié la plus récente. Un échec est journalisé sans le texte ; l'envoi, lui, a réussi.
  private journaliser(ts: number, texte: string, annule = false): void {
    if (!this.fichierEnvois) return;
    try {
      mkdirSync(dirname(this.fichierEnvois), { recursive: true, mode: 0o700 });
      appendFileSync(this.fichierEnvois, JSON.stringify(annule ? { ts, texte, annule: true } : { ts, texte }) + '\n', { mode: 0o600 });
      if (++this.nEnvois <= MAX_JOURNAL) return;
      const gardes = lireFin(this.fichierEnvois).slice(-MAX_JOURNAL / 2);
      writeFileSync(this.fichierEnvois + '.tmp', gardes.join('\n') + '\n', { mode: 0o600 });
      renameSync(this.fichierEnvois + '.tmp', this.fichierEnvois);
      this.nEnvois = gardes.length;
    } catch (e) {
      this.sortie.journal(`journal des envois non écrit (${message(e)})`.slice(0, 300));
    }
  }

  // Messages à rappeler avec ↑, du plus récent au plus ancien. Lu à chaque appel, filtré par projet avant tout retour
  // (voir `historique`, file.ts), jamais gardé ni journalisé ; le chemin ne vient que de la config. Racine inconnue : le
  // terminal est sauté.
  async historique(): Promise<string[]> {
    const racine = await this.racine();
    return historique({
      envois: lireEnvois(this.fichierEnvois ? lireFin(this.fichierEnvois) : []),
      lignesClaude: racine ? lireFin(tilde(this.cfg.historique || '~/.claude/history.jsonl')) : [],
      racine,
      ...(this.voix ? { sansMarque: (t: string) => this.sansMarque(t).texte } : {}), // #121 : le rappel ↑ rend le texte tapé
    });
  }

  // Tout texte envoyé au maire passe par ici (envoi, envoi avec pièces, file du panneau). Chaque envoi laisse une ligne de
  // mesure au journal (`mesurer`), jamais le texte ni l'écran. La capture d'avant envoi est celle du guet quand elle est assez
  // fraîche et que rien n'a touché l'écran depuis (`captureReutilisable`), sinon une capture neuve comme avant #106.
  private expedier(msg: string, origine: Origine = 'envoi', o: { accuse?: () => void; colle?: () => void; issue?: (classe: string) => void; vocal?: boolean } = {}): Promise<Json> {
    return this.geste('envoi', () => this.expedierSous(msg, origine, o));
  }

  private async expedierSous(msg: string, origine: Origine, o: { accuse?: () => void; colle?: () => void; issue?: (classe: string) => void; vocal?: boolean }): Promise<Json> {
    // `o.vocal` ne sert qu'à la ligne de mesure : aucune garde, aucun ordre, aucune voie ne le lit (#121, REQ-012).
    const mesure: Mesure = { origine, t0: this.horloge(), accuse: o.accuse, colle: o.colle, ...(o.vocal ? { vocal: true } : {}) };
    try {
      // La saisie porte des messages repris de la file de Claude Code (annuler, modifier) : un collage suivi d'Entrée les soumettrait.
      if (this.reprise) {
        mesure.issue = 'refusé : annulation en cours';
        throw new ErreurMaire(409, 'annulation en cours dans le terminal du maire : renvoie dans un instant (le message n’est pas parti)');
      }
      // Celui qui part, plus `MAX_EN_ATTENTE` qui attendent : un envoi de plus est refusé avant « remis », rien n'est parti (borne le temps d'attente d'un envoi).
      if (this.envoisEnVol >= MAX_EN_ATTENTE + 1) {
        mesure.issue = 'refusé : file pleine';
        throw new ErreurMaire(409, TROP_EN_ATTENTE);
      }
      // Sans `suivi` (planches, questions, chaînes : la commande attend la fin, bornée à 30 s par le cœur) un envoi n'attend jamais en
      // file derrière un autre : l'attente s'ajouterait aux 30 s, la commande serait abandonnée alors que le message part ensuite, et
      // le renvoi ferait un double envoi. Refus tout de suite, rien n'est parti. La file du panneau tourne dans le guet, hors commande : elle attend. R-3, #106.
      if (o.accuse === undefined && origine !== 'file' && this.envoisEnVol > 0) {
        mesure.issue = 'refusé : envoi en cours';
        throw new ErreurMaire(409, 'un envoi est en cours : rien n’est parti, renvoie dans un instant');
      }
      // Les envois d'un maire partent l'un après l'autre, dans l'ordre des clics : le second n'entre pas dans la capture, les gardes et
      // la livraison avant que le premier soit livré ou refusé. Le maillon est libéré dans tous les cas : un échec ne bloque pas le suivant.
      const precedent = this.chaineEnvoi;
      const attend = this.envoisEnVol > 0;
      const generation = this.generation;
      let liberer!: () => void;
      this.chaineEnvoi = new Promise<void>((ok) => (liberer = ok));
      // Exclusion mutuelle avec `reprendre` et `interrompre` : chaque côté incrémente son compteur puis lit celui de l'autre. Le compteur
      // est monté dès la mise en file et ne redescend qu'à la fin de la livraison (BR-14), donc pas de reprise entre deux envois d'une file.
      this.envoisEnVol++;
      try {
        if (attend) {
          o.accuse?.(); // en file : « remis » tout de suite, ses gardes d'écran seront jugées à son tour, sur une capture neuve
          const ta = this.horloge();
          await precedent;
          mesure.attente = this.horloge() - ta;
          if (generation !== this.generation) {
            mesure.issue = 'refusé : session changée';
            throw new ErreurMaire(409, 'session changée : rien n’est parti');
          }
        }
        // #116 : au tour de l'envoi, un envoi accepté avant la relance et qui attendait sa place est refusé, jamais renvoyé au retour.
        this.gardeRelance();
        const reutilisee = this.captureReutilisable();
        this.epoqueEcran++; // tout envoi change l'écran : le suivant ne réutilise jamais une capture d'avant celui-ci
        let ecran = '';
        if (reutilisee !== null) {
          ecran = reutilisee.texte;
          mesure.capture = { genre: 'reutilisee', ms: reutilisee.age };
        } else if (this.state.tmux === null) {
          mesure.capture = { genre: 'sans-terminal', ms: 0 }; // aucun terminal connu : aucune capture, aucun processus ; Gas City livre et fait la sienne
        } else {
          const t = this.horloge();
          try {
            ecran = await this.tmux(['capture-pane', '-p', '-S', '-120']); // la capture que fait Gas City
            mesure.capture = { genre: 'neuve', ms: this.horloge() - t };
          } catch {
            /* écran illisible : voie Gas City */
            mesure.capture = { genre: 'illisible', ms: this.horloge() - t };
          }
        }
        const invite = this.state.pending ? null : inviteTerminal(ecran);
        if (invite) {
          mesure.issue = 'refusé : invite';
          throw refusInvite(invite);
        }
        // Au tour de l'envoi, pas seulement à la mise en file (`envoyer`) : pendant l'attente derrière un autre envoi, le maire a pu
        // perdre sa session ou poser une question, et le message partirait dans le dialogue (Entrée y choisirait une réponse). R-1, #106.
        if (!this.state.sid) throw new ErreurMaire(503, 'session du maire inconnue'); // issue : `échec : 503` (classeEchec)
        if (this.question()) {
          mesure.issue = 'refusé : question ouverte';
          throw new ErreurMaire(409, 'question ouverte : réponds-y d’abord (ou « autre réponse »)');
        }
        mesure.tLivraison = this.horloge();
        let r: Json;
        if (ligneEnquete(ecran)) {
          mesure.voie = 'tmux';
          o.accuse?.();
          r = await this.taper(msg);
        } else if (o.accuse !== undefined && this.voieTmux(msg, origine)) {
          const l = await this.livrerTmux(msg, mesure, o.accuse);
          if ('repli' in l) {
            // Rien n'a été tapé : Gas City livre, avec la raison fermée dans la ligne de mesure.
            mesure.repli = l.repli;
            mesure.voie = undefined;
            mesure.tLivraison = this.horloge();
            r = await this.poster('submit', { message: msg }, mesure);
          } else r = l.r;
        } else r = await this.poster('submit', { message: msg }, mesure);
        mesure.issue ??= 'livré';
        if (msg.trimStart().startsWith('/')) void this.guetterEcran(); // une commande peut ouvrir un écran interactif : réagir vite
        return r;
      } finally {
        this.envoisEnVol--;
        liberer();
      }
    } catch (e) {
      mesure.issue ??= classeEchec(e);
      throw e;
    } finally {
      this.mesurer(mesure);
      o.issue?.(mesure.issue ?? 'échec : inconnu'); // #120 : la classe fermée déjà calculée, jamais le message du serveur ; seul le message d'office la demande
    }
  }

  // Un message du champ de saisie avec `suivi` (ni pièce, ni file, ni planche, question ou chaîne), ni `!` ni `/`, part par tmux d'abord, sauf
  // si la clé `envoi` du maire vaut `gascity`. Tout le reste garde la voie d'aujourd'hui, à l'octet.
  private voieTmux(msg: string, origine: Origine): boolean {
    return this.envoi === 'tmux' && origine === 'envoi' && !estCommande(msg);
  }

  // Frontière « avant / après frappe », pour les essais seulement.
  regionEnvoiPourEssai(): 'avant frappe' | 'après frappe' | null {
    return this.regionEnvoi;
  }

  // La voie tmux d'abord (#109) : gardes jugées, texte entré par `load-buffer` (entrée standard d'un processus, jamais une ligne de la
  // liaison), collé dans la cible jugée, VÉRIFIÉ à l'écran, puis Entrée. Sous le verrou des frappes. Deux régions :
  //   - avant frappe (rien n'a été tapé dans le terminal) : un repli sur Gas City est permis, la raison est fermée ;
  //   - après frappe (dès que `paste-buffer` est lancé) : plus aucun repli, le message est livré, ou le refus dit où il est.
  // Jamais de retrait du texte collé par des touches : la saisie peut porter le texte d'un autre émetteur. Aucun texte, aucune longueur et
  // aucun écran dans le journal.
  private livrerTmux(msg: string, mesure: Mesure, accuse: () => void): Promise<{ repli: RaisonRepli } | { r: Json }> {
    const suite = this.frappe.then(() => this.sequenceTmux(msg, mesure, accuse));
    this.frappe = suite.catch(() => {});
    return suite;
  }

  private async sequenceTmux(msg: string, mesure: Mesure, accuse: () => void): Promise<{ repli: RaisonRepli } | { r: Json }> {
    this.regionEnvoi = 'avant frappe';
    // 1. Gardes de l'écran visé : un refus, jamais un repli (Gas City ne livrerait pas devant ces écrans non plus).
    if (this.state.pending) {
      mesure.issue = 'refusé : autorisation en attente';
      throw await this.refusAutorisation();
    }
    // Les gardes d'écran se jugent sur une capture VISIBLE neuve, prise ici, sous le verrou des frappes (REQ-003, REQ-010) : jamais sur la
    // capture large d'`expedierSous` (120 lignes d'historique : un marqueur de dialogue cité plus haut refuserait à tort) ni sur une capture
    // d'avant l'attente du verrou (un geste qui tenait le verrou a pu ouvrir un dialogue entre-temps). Une capture de plus au compte (REQ-012).
    const cible = this.state.tmux;
    let ecran: string | null = null;
    if (cible !== null) {
      try {
        ecran = await this.tmux(['capture-pane', '-p']);
      } catch {
        ecran = null; // illisible : repli « écran inconnu » plus bas, rien n'est tapé
      }
    }
    if (ecran !== null) {
      const invite = this.state.pending ? null : inviteTerminal(ecran);
      if (invite) {
        mesure.issue = 'refusé : invite';
        throw refusInvite(invite);
      }
    }
    if ((ecran !== null && (dialogueEcran(ecran) || ecranCommande(ecran) === 'reconnue')) || this.vue.ouvert) {
      mesure.issue = 'refusé : dialogue';
      throw new ErreurMaire(409, TEXTE_REFUS_GESTE.dialogue);
    }
    // 2. Repli avant frappe : rien n'est lancé vers le terminal.
    if (!formeAdmise(msg)) return { repli: 'forme hors liste' };
    if (cible === null) return { repli: 'terminal injoignable' };
    if (ecran === null || zoneSaisie(ecran) === null || ecranCommande(ecran) === 'inconnue') return { repli: 'écran inconnu' };
    if (!saisieVide(ecran)) return { repli: 'saisie occupée' };
    try {
      await this.verifierSession(this.state.sid ?? '', cible);
    } catch (e) {
      return { repli: e instanceof Error && e.message.startsWith('409 ') ? 'session autre' : 'terminal injoignable' };
    }
    // 3. Le texte entre dans un tampon nommé par identité ; `load-buffer` ne touche pas le terminal.
    const tampon = `cockpit-${process.pid}-${this.etiquette}-${++this.nb}`;
    const t0 = this.horloge();
    let colle = false;
    mesure.voie = 'tmux';
    try {
      try {
        await this.tmux(['load-buffer', '-b', tampon, '-'], msg);
      } catch {
        mesure.voie = undefined;
        return { repli: 'terminal injoignable' };
      }
      // 4. Frontière. Aucun `await` entre le contrôle de la cible, le passage en « après frappe » et le lancement.
      if (this.state.tmux !== cible) {
        mesure.issue = 'refusé : cible changée';
        throw new ErreurMaire(409, CIBLE_CHANGEE);
      }
      this.regionEnvoi = 'après frappe';
      try {
        await this.tmux(['paste-buffer', '-p', '-d', '-b', tampon]);
      } catch {
        mesure.issue = 'échec : collage incertain';
        throw new ErreurMaire(502, COLLAGE_INCERTAIN);
      }
      colle = true; // `-d` a supprimé le tampon
      // 5. Vérification : Entrée seulement sur `vu`.
      const verdict = await this.verifierCollage(msg);
      mesure.collage = { ms: this.horloge() - t0, verdict: verdict === 'absent' ? 'non vu' : verdict };
      if (verdict !== 'vu') {
        mesure.issue = verdict === 'absent' ? 'refusé : collage non vu' : verdict === 'autre' ? 'refusé : collage autre' : 'refusé : forme inconnue';
        throw refusCollage(verdict);
      }
      // 6. Collé : « remis » (et la position `collé`), puis Entrée si la session est toujours celle jugée.
      mesure.colle?.();
      accuse();
      if (this.state.tmux !== cible) {
        mesure.issue = 'refusé : cible changée';
        throw new ErreurMaire(409, COLLE_NON_VALIDE);
      }
      await this.tmux(['send-keys', 'Enter']).catch(() => undefined); // une erreur ici n'est pas définitive : l'issue se lit à l'écran
      // 7. Issue.
      return { r: await this.lireIssue(msg, cible, mesure) };
    } finally {
      this.regionEnvoi = null;
      if (!colle) await this.supprimerTampon(tampon);
    }
  }

  // Des captures après Entrée, dans la limite de `ISSUE_MS` : saisie vidée (ou portant l'indication de file) = livré ; la saisie porte encore exactement
  // le texte à mi-délai = UNE relance d'Entrée (jamais un nouveau collage), toujours suivie d'une capture avant l'échéance, même si une pause a sauté mi-délai
  // et échéance (#131) ; autre chose dans la saisie = livré (un autre émetteur y écrit). À l'échéance : texte encore là = 502 ; aucune lecture = issue inconnue.
  private async lireIssue(msg: string, cible: string, mesure: Mesure): Promise<Json> {
    const debut = Date.now();
    const t = sansBlancs(msg);
    let relance = true;
    let reste = false;
    for (;;) {
      let ecran: string | null = null, reprise = false; // `reprise` : Entrée relancée dans ce tour
      try {
        ecran = await this.tmux(['capture-pane', '-p']);
      } catch {
        /* capture illisible : on recommence jusqu'à l'échéance */
      }
      const zone = ecran === null ? null : zoneSaisie(ecran);
      if (zone === null) reste = false; // écran remplacé, ou illisible : la dernière lecture n'est plus la saisie
      else {
        const z = zoneNormee(zone);
        if (z === '' || INDICATION_FILE.test(zone.replace(/^[\s│]*❯\s*/u, '').trim()) || z !== t) {
          mesure.issue ??= 'livré';
          return { status: 'accepted', via: 'tmux' };
        }
        reste = true; // le texte est encore là, exactement
        if (relance && Date.now() - debut > ISSUE_MS / 2 && this.state.tmux === cible) {
          relance = false; reprise = true;
          await this.tmux(['send-keys', 'Enter']).catch(() => undefined);
        }
      }
      if (!reprise && Date.now() - debut >= ISSUE_MS) break;
      await dormir(20);
    }
    if (reste) {
      mesure.issue = 'échec : resté dans la saisie';
      throw new ErreurMaire(502, RESTE_SAISIE);
    }
    mesure.issue = 'issue inconnue';
    return { status: 'inconnue', via: 'tmux' };
  }

  // La capture du guet, si elle peut tenir lieu de capture d'envoi : le maire est derrière une commande d'accès (R-4 : en local une
  // capture neuve ne coûte presque rien, et la réutiliser n'élargirait que la fenêtre d'une invite spontanée que l'époque d'écran ne
  // voit pas), elle existe, elle a au plus `AGE_CAPTURE_MS`, rien n'a touché l'écran depuis (même époque), c'est la même session et
  // le même terminal, et aucune vue interactive n'est ouverte.
  private captureReutilisable(): { texte: string; age: number } | null {
    if (this.acces.length === 0 || this.liaison?.etat === 'tenue') return null; // liaison tenue (#108) : la capture d'avant envoi est toujours neuve, et ne coûte plus un lancement
    const g = this.ecranGuet;
    if (!g || !this.state.tmux) return null;
    const age = this.horloge() - g.t;
    if (age > AGE_CAPTURE_MS || g.epoque !== this.epoqueEcran) return null;
    if (g.sid !== (this.state.sid ?? null) || g.tmux !== this.state.tmux || this.vue.ouvert) return null;
    return { texte: g.texte, age: Math.max(0, age) };
  }

  // Une ligne par envoi, au journal du module (préfixé de l'identité par le serveur) : origine, capture, voie, total, issue. Une
  // étape non atteinte est omise. Rien d'autre n'y entre : ni texte, ni longueur, ni écran, ni nom de pièce, ni session, ni socket.
  private mesurer(m: Mesure): void {
    const fin = this.horloge();
    const ms = (n: number) => `${Math.max(0, Math.round(n))} ms`;
    const parts = [`envoi : ${m.origine}`, ...(m.vocal ? ['vocal'] : [])];
    if (m.capture) parts.push(m.capture.genre === 'sans-terminal' ? 'sans terminal' : m.capture.genre === 'reutilisee' ? `capture réutilisée (âge ${ms(m.capture.ms)})` : m.capture.genre === 'illisible' ? `capture illisible ${ms(m.capture.ms)}` : `capture ${ms(m.capture.ms)}`);
    if (m.attente !== undefined) parts.push(`attente ${ms(m.attente)}`); // le temps passé derrière l'envoi d'avant (seulement quand il y en avait un)
    if (m.repli) parts.push(`repli gc (${m.repli})`);
    if (m.voie && m.tLivraison !== undefined) parts.push(`${m.voie} ${ms(fin - m.tLivraison)}`);
    if (m.collage) parts.push(`collage ${ms(m.collage.ms)}`, m.collage.verdict);
    parts.push(`total ${ms(fin - m.t0)}`, m.issue ?? 'échec : inconnu');
    this.sortie.journal(parts.join(' · ').slice(0, 300));
  }

  // Modifier ou retirer un élément de la file du panneau, tant que son envoi n'a pas commencé.
  async modifier(id: string, message: string): Promise<{ ok: true }> {
    refuser(message);
    // #121 : clé allumée, un texte qui imite la marque est refusé ; si l'élément visé porte la marque entière de ce maire, le nouveau texte est remarqué (une fois).
    if (this.voix) {
      if (imiteMarque(message)) {
        this.sortie.journal(MOTS_APPEL[2]);
        throw new ErreurMaire(400, MARQUE_IMITEE);
      }
      const cible = this.file.find((e) => e.id === id);
      if (cible && demarquer(cible.texte, this.voix.gabarit).vocal && !estCommande(message)) message = marquer(message, this.voix.gabarit);
    }
    this.file = modifier(this.file, id, message);
    this.garder();
    this.bump();
    void this.vider();
    return { ok: true };
  }

  async retirer(id: string): Promise<{ ok: true }> {
    this.file = retirer(this.file, id);
    this.vuA.delete(id);
    this.garder();
    this.bump();
    void this.vider();
    return { ok: true };
  }

  // L'élément a-t-il été exécuté depuis son envoi ? Un tour `cmd` (shell, commande) ou une bulle du user de même texte.
  private executee(e: ElementFile): boolean {
    const x = ecraser(e.texte);
    const shell = x.startsWith('!') ? ecraser(x.slice(1)) : null;
    for (let k = this.turns.length - 1; k >= 0 && this.turns[k].n > (e.apres ?? 0); k--) {
      const t = this.turns[k];
      const c = t.cmd;
      if (t.role !== 'user' || t.tool || c?.genre === 'sortie') continue;
      if (c?.genre === 'shell') {
        if (shell !== null && ecraser(c.ligne ?? '') === shell) return true;
      } else if (c) {
        if (ecraser([c.ligne, c.args].filter(Boolean).join(' ')) === x) return true;
      } else if (ecraser(t.text) === x) return true;
    }
    return false;
  }

  // Vide la file du panneau : un élément à la fois, dans l'ordre. Appelé à chaque changement et à chaque veille.
  // La tête part quand le maire est libre (voir `libre`) ; elle sort quand son exécution est vue ET que le maire est de
  // nouveau libre. Un envoi qui échoue, ou qui n'est pas vu exécuté en `delaiMs`, remet l'élément en attente avec son
  // erreur : le vidage s'arrête là, jusqu'à ce que le user le modifie ou le retire.
  vider(): Promise<void> {
    if (!this.file.length) return Promise.resolve();
    if (this.vidage) {
      this.relance = true;
      return this.vidage;
    }
    this.vidage = (async () => {
      try {
        do {
          this.relance = false;
          while (await this.pas());
        } while (this.relance);
      } catch (e) {
        this.sortie.journal(`vidage de la file (${message(e)})`.slice(0, 300));
      } finally {
        this.vidage = null;
      }
    })();
    return this.vidage;
  }

  // Un pas du vidage ; vrai si la file a avancé (l'élément suivant peut partir tout de suite).
  private async pas(): Promise<boolean> {
    const t = tete(this.file);
    if (!t || t.erreur) return false;
    const change = (r: Partial<ElementFile>) => {
      this.file = this.file.map((x) => (x.id === t.id ? { ...x, ...r } : x));
      this.garder();
      this.bump();
    };
    if (t.etat === 'envoi') {
      if (this.executee(t)) {
        const vu = this.vuA.get(t.id) ?? Date.now();
        this.vuA.set(t.id, vu);
        if (Date.now() - vu < this.calmeMs || !this.libre()) return false;
        this.vuA.delete(t.id);
        this.file = this.file.slice(1);
        this.garder();
        this.bump();
        return true;
      }
      if (Date.now() - (t.depuis ?? 0) > this.delaiMs) {
        change({ etat: 'attente', erreur: `pas vu exécuté après ${Math.round(this.delaiMs / 1000)} s : vérifie le terminal du maire, puis modifie ou retire l’élément`, apres: undefined, depuis: undefined });
      }
      return false;
    }
    if (!this.state.sid || this.question() || this.reprise || this.relanceBloque() || !this.libre()) return false; // #116 : la file attend le retour, sans erreur
    change({ etat: 'envoi', apres: this.hi, depuis: Date.now() });
    try {
      await this.expedier(t.texte, 'file');
      this.noter(t.texte);
    } catch (e) {
      change({ etat: 'attente', erreur: message(e).slice(0, 300), apres: undefined, depuis: undefined });
    }
    return false;
  }

  // ── Annuler, modifier, interrompre (#72) ──────────────────────────────────────────────────────────

  // Contrôles communs aux trois gestes, avant toute touche : la session tmux est celle du maire, rien n'attend de réponse
  // (question, approbation, invite, dialogue : Échap ou Entrée y vaudrait une réponse) et la saisie est vide. Rend la cible jugée :
  // les frappes qui suivent la visent, ou rien (`frapper`).
  private async avantTouche(): Promise<string> {
    const { sid, tmux: cible } = this.state;
    if (!sid) throw new ErreurMaire(503, 'session du maire inconnue');
    if (!cible) throw new ErreurMaire(503, TERMINAL_INJOIGNABLE + RIEN_TAPE);
    await this.verifierSession(sid, cible);
    if (this.question() || this.state.pending || this.invite) throw new ErreurMaire(409, 'une question, une autorisation ou une invite attend ta réponse : réponds-y d’abord (rien n’est tapé)');
    let ecran: string;
    try {
      ecran = await this.tmux(['capture-pane', '-p']);
    } catch {
      throw new ErreurMaire(502, 'écran du maire illisible : rien n’est tapé, vérifie le terminal');
    }
    if (dialogueEcran(ecran)) throw new ErreurMaire(409, 'un dialogue est ouvert à l’écran du maire : réponds-y dans le terminal d’abord (rien n’est tapé)');
    if (!saisieVide(ecran)) throw new ErreurMaire(409, 'la saisie du terminal du maire n’est pas vide : quelqu’un y tape, ou l’écran est inconnu (rien n’est tapé)');
    return cible;
  }

  // La session que tmux reconnaît est celle que suit le panneau, sous le nom que le geste a jugé. Un autre nom pour le même identifiant :
  // le geste refuse et demande une réévaluation (il n'adopte jamais une cible lui-même).
  private async verifierSession(sid: string, cible: string): Promise<void> {
    const s = await this.sessionTmux();
    // Rien de reconnu dans tmux : 503 « terminal du maire injoignable » (BR-10), la veille cherche de nouveau.
    // Le même identifiant sous un autre nom : 409, la veille corrige la cible. Un autre identifiant : 409.
    // Dans tous les cas le geste refuse sans rien taper et n'adopte jamais une cible lui-même.
    if (!s) {
      this.cibleDouteuse = true;
      throw new ErreurMaire(503, TERMINAL_INJOIGNABLE + RIEN_TAPE);
    }
    if (s.sid === sid && s.tmux !== cible) this.cibleDouteuse = true;
    if (s.sid !== sid || s.tmux !== cible) throw new ErreurMaire(409, SESSION_AUTRE);
  }

  // Vide la saisie par `C-u` (la ligne du curseur) et `BSpace` (rejoint la ligne précédente) en alternance, chaque touche
  // attendant un changement de l'écran ; au plus 2 × lignes + 2 touches ; vérifiée vide, sinon 502. Formes lues sur 2.1.322.
  private async effacerSaisie(cible: string): Promise<void> {
    const cap = () => this.tmux(['capture-pane', '-p']);
    let ecran = await cap();
    const max = 2 * (zoneSaisie(ecran)?.split('\n').length ?? 1) + 2;
    for (let k = 0; !saisieVide(ecran); k++) {
      if (k >= max) throw new ErreurMaire(502, 'saisie du maire non vidée : vérifie dans le terminal');
      await this.frapper(['send-keys', k % 2 === 0 ? 'C-u' : 'BSpace'], cible);
      const avant = ecran;
      const t = Date.now() + this.toucheMs;
      do {
        ecran = await cap();
        if (ecran !== avant) break;
        await dormir(10);
      } while (Date.now() < t);
    }
  }

  // Annuler un message du panneau mis en file chez Claude Code : ce que la CLI fait avec ↑ (reprendre la file dans la saisie),
  // puis la saisie est effacée. Le texte d'origine est rendu à `modifier`, qui le met dans le brouillon de la page.
  annulerClaude(id: string): Promise<{ ok: true }> {
    return this.geste('annuler', () => this.reprendre(id)).then(() => ({ ok: true as const }));
  }

  modifierClaude(id: string): Promise<{ ok: true; texte: string }> {
    return this.geste('modifier', () => this.reprendre(id)).then((texte) => ({ ok: true as const, texte: this.sansMarque(texte).texte })); // #121 : le brouillon ne reçoit jamais la marque
  }

  private reprendre(id: string): Promise<string> {
    const suite = this.frappe.then(async () => {
      this.reprise++;
      try {
        if (this.envoisEnVol) throw new ErreurMaire(409, ENVOI_EN_COURS);
        return await this.reprendreSous(id);
      } finally {
        this.reprise--;
        this.bump();
      }
    });
    this.frappe = suite.catch(() => {});
    return suite;
  }

  // Sous le verrou des frappes. Contrôles sans touche, `Up`, preuve par le transcript (le `popAll` de l'élément visé ;
  // `dequeue`, `remove` ou le texte vus = déjà remis au maire), délai de grâce pour les `popAll` des autres, effacement de la
  // saisie, puis les autres éléments reviennent EN TÊTE de la file du panneau (ils repartent à la fin du tour, une seule fois).
  // Effacer avant de remettre : si le module tombe entre les deux, un message est perdu mais jamais envoyé deux fois.
  private async reprendreSous(id: string): Promise<string> {
    const { file, sorties } = this.rejeu();
    const cible = file.find((e) => e.id === id);
    if (!cible) {
      if (sorties.has(id)) throw new ErreurMaire(409, 'déjà remis au maire : le message est dans le fil (rien n’est tapé)');
      throw new ErreurMaire(404, 'élément de la file introuvable : recharge le panneau (rien n’est tapé)');
    }
    if (cible.origine !== 'panneau') throw new ErreurMaire(409, 'ce message a été tapé dans le terminal du maire : ↑ là-bas pour le modifier (rien n’est tapé)');
    if (cible.shell) throw new ErreurMaire(409, 'une commande ! en file chez Claude Code ne se reprend pas : elle partira au prochain outil (rien n’est tapé)');
    if (file.some((e) => e.origine !== 'panneau')) {
      throw new ErreurMaire(409, 'un message d’une autre source (tapé dans le terminal, ou relance de la city) est en file : ↑ le reprendrait aussi ; attends son absorption (rien n’est tapé)');
    }
    const cibleGeste = await this.avantTouche();
    const enFile = file.filter((e) => !e.shell).map((e) => e.id); // ↑ laisse les commandes `!` en file : pas de `popAll` à attendre pour elles
    await this.frapper(['send-keys', 'Up'], cibleGeste);
    const fin = Date.now() + this.preuveMs;
    let vu: SortieFile | undefined;
    let grace = 0;
    for (;;) {
      this.pollFiles();
      const s = this.rejeu().sorties;
      vu = s.get(cible.id);
      if (vu === 'popAll') {
        grace ||= Date.now() + this.graceMs;
        if (enFile.every((x) => s.has(x)) || Date.now() >= grace) break;
      } else if (vu || Date.now() >= fin) break;
      await dormir(VEILLE_MS);
    }
    const apres = this.rejeu();
    // La saisie était vide au départ : ce qu'elle porte maintenant vient de ↑ (messages repris, ou rappel de l'historique).
    // Elle est effacée quoi qu'il arrive : un message resté dedans serait soumis par le prochain collage de Gas City.
    const remplie = !saisieVide(await this.tmux(['capture-pane', '-p']));
    await this.effacerSaisie(cibleGeste);
    // Repris par ↑ : un `popAll`, ou encore en file sans `popAll` quand la saisie a été remplie (`unlogged`, vu sur 2.1.322).
    // Absorbés entre-temps (`dequeue`, `remove`, texte vu) : déjà chez le maire, jamais remis.
    const pris = vu === 'popAll' || remplie;
    const repris = (e: ElementClaude) => {
      const s = apres.sorties.get(e.id);
      return !e.shell && (s === 'popAll' || (s === undefined && pris));
    };
    const autres = file.filter((e) => e.id !== cible.id && repris(e));
    const perdus = [...(repris(cible) ? [cible] : []), ...autres];
    for (const e of perdus) this.reprises.add(e.id);
    if (autres.length) {
      this.file = remettre(this.file, autres.map((e) => ({ id: randomUUID().slice(0, 8), texte: e.envoi })), Date.now());
      this.garder();
    }
    for (const e of perdus) this.oublierEnvoi(e.envoi);
    if (vu === 'popAll') return cible.envoi;
    if (vu) throw new ErreurMaire(409, 'déjà remis au maire : le message est dans le fil');
    throw new ErreurMaire(502, `état inconnu : le transcript n’a pas montré la reprise du message${remplie ? ' ; la saisie a été vidée et les autres messages sont revenus dans la file du panneau' : ''}, vérifie le fil et le terminal du maire (rien n’est retapé)`);
  }

  // Interrompre le tour : Échap seul, jamais un texte venu de la page. Refusé au repos, devant une question, une approbation,
  // une invite ou un dialogue (Échap y vaudrait une réponse) et si la saisie n'est pas vide. Deux Échap de suite ouvriraient
  // le sélecteur de retour de Claude Code et bloqueraient les collages de Gas City : un second `interrompre` est refusé
  // pendant `interruptionMs`. Avec une file chez Claude Code, la CLI l'envoie aussitôt (forme lue sur 2.1.322).
  interrompre(): Promise<{ ok: true }> {
    return this.geste('interrompre', () => this.interrompreSous());
  }

  private interrompreSous(): Promise<{ ok: true }> {
    const suite = this.frappe.then(async () => {
      if (this.auRepos()) throw new ErreurMaire(409, 'le maire n’est pas en plein tour : rien à interrompre');
      if (this.horlogeEchap() - this.dernierEchap < this.interruptionMs) throw new ErreurMaire(409, 'interruption déjà envoyée : attends un instant');
      if (this.envoisEnVol) throw new ErreurMaire(409, ENVOI_EN_COURS);
      const cible = await this.avantTouche();
      this.dernierEchap = this.horlogeEchap();
      await this.frapper(['send-keys', 'Escape'], cible);
      return { ok: true as const };
    });
    this.frappe = suite.catch(() => {});
    return suite;
  }

  // Un geste nommé de la barre (#110) : `fond` (C-b) ou `retour` (deux Échap en une invocation constante). Jugé sur une capture de contrôle
  // juste avant de taper (`refusGeste`, les mêmes règles que `gestes` publié) ; sinon 409 par un texte fermé et rien n'est tapé. Jamais
  // Entrée. « interrompre » garde sa commande.
  gesteNomme(nom: unknown): Promise<{ ok: true }> {
    if (nom !== 'fond' && nom !== 'retour') return Promise.reject(new ErreurMaire(400, 'geste hors de la liste'));
    return this.geste(nom, () => this.gesteSous(nom));
  }

  private gesteSous(nom: 'fond' | 'retour'): Promise<{ ok: true }> {
    const suite = this.frappe.then(async () => {
      const { sid, tmux: cible } = this.state;
      if (!sid) throw new ErreurMaire(503, 'session du maire inconnue');
      if (!cible) throw new ErreurMaire(503, TERMINAL_INJOIGNABLE + RIEN_TAPE);
      await this.verifierSession(sid, cible);
      let ecran: string;
      try {
        ecran = await this.tmux(['capture-pane', '-p']);
      } catch {
        throw new ErreurMaire(502, 'écran du maire illisible : rien n’est tapé, vérifie le terminal');
      }
      const refus = refusGeste(nom, ecran, this.etatGeste());
      if (refus) throw new ErreurMaire(409, TEXTE_REFUS_GESTE[refus] ?? TEXTE_REFUS_GESTE[`etat-${nom}`]);
      if (nom === 'retour') this.dernierEchap = this.horlogeEchap(); // marqué avant l'appel : un échec de l'appel ne libère pas la garde
      await this.frapper(nom === 'fond' ? ['send-keys', 'C-b'] : [...LIGNE_RETOUR(cible)], cible);
      this.sortie.journal(`geste : ${nom}`);
      this.bump();
      void this.guetterEcran(); // le sélecteur de retour, ou l'écran sans la commande, se publie vite
      return { ok: true as const };
    });
    this.frappe = suite.catch(() => {});
    return suite;
  }

  // ── Relance d'une session (#116) ─────────────────────────────────────────

  // Une relance est-elle en cours (la requête part, ou la session n'est pas encore revenue) ? Un seul jugement, quatre points d'appel :
  // `geste()`, `approuver`, l'envoi à son tour (`expedierSous`) et `pas()` (la file du panneau, sans erreur).
  private relanceBloque(): boolean {
    const e = this.relanceSession?.etat;
    return e === 'en vol' || e === 'demandée' || e === 'incertaine';
  }

  private gardeRelance(): void {
    if (this.relanceBloque()) throw new ErreurMaire(409, RELANCE_EN_COURS_ECRITURE);
  }

  // Le champ publié `relance` de `etat()` : omis quand rien n'est à dire ET que le délai minimal est écoulé. `en vol` se publie `demandée`.
  private etatRelance(): Json {
    const r = this.relanceSession;
    const d = this.relanceDerniere;
    const attente = d !== null && this.horloge() - d.t < RELANCE_MIN_MS;
    if (r === null && !attente) return {};
    const etat = r === null ? 'attente' : r.etat === 'en vol' ? 'demandée' : r.etat;
    return { relance: { etat, depuis: r?.depuis ?? d?.depuis ?? 0, ...(attente ? { offert_a: d.offertA } : {}) } };
  }

  // La seule route : `POST <base>/session/<sid>/kill`, sans requête ni corps. `sid` vient de l'état que le module suit (jamais de la page) ;
  // l'adresse construite est revérifiée par `URL` (ni requête, ni fragment, ni autre chemin, ni autre origine) avant tout appel.
  private adresseKill(base: string, sid: string): string {
    if (!RE_ID.test(sid)) throw new ErreurMaire(503, SESSION_MAIRE_INCONNUE);
    const u = `${base}/session/${encodeURIComponent(sid)}/kill`;
    try {
      const url = new URL(u);
      const racine = new URL(base);
      if (url.search !== '' || url.hash !== '' || url.origin !== new URL(this.cfg.api).origin || url.pathname !== `${racine.pathname}/session/${encodeURIComponent(sid)}/kill`) {
        throw new ErreurMaire(503, SESSION_MAIRE_INCONNUE);
      }
    } catch {
      throw new ErreurMaire(503, SESSION_MAIRE_INCONNUE);
    }
    return u;
  }

  // #121 : le texte publié d'un message vocal, sans la marque que le cockpit a posée. Les structures du serveur gardent la ligne marquée (comparaisons
  // de texte de #106, #109 et de la file du panneau) : le retrait n'a lieu qu'aux sorties. Clé éteinte : le texte tel quel, rien de plus.
  private sansMarque(texte: string): { texte: string; vocal?: true } {
    if (!this.voix) return { texte };
    const d = demarquer(texte, this.voix.gabarit);
    return d.vocal ? { texte: d.texte, vocal: true } : { texte };
  }

  private publie(t: Tour): Tour {
    if (!this.voix || t.role !== 'user' || t.tool || t.cmd) return t;
    const d = demarquer(t.text, this.voix.gabarit);
    return d.vocal ? { ...t, text: d.texte, vocal: true } : t;
  }

  // Défense : un texte d'erreur de la ville qui recopierait le message ne publie pas le chemin du gabarit.
  private masquer(e: string): string {
    return this.voix ? e.split(this.voix.gabarit).join('…') : e;
  }

  // #121 : garde synchrone du mode appel, passée par `avecMaire` AVANT `tenir` et `attendreSession` (zéro lecture de la ville, zéro tmux) et rejouée en
  // tête d'`envoyer`. Clé absente et message non vocal : retour immédiat, rien d'écrit (le code d'avant, à l'octet).
  garderAppel(message: string, pieces: string[] | undefined, vocal: boolean): void {
    if (!this.voix) {
      if (!vocal) return;
      this.sortie.journal(MOTS_APPEL[0]);
      throw new ErreurMaire(403, APPEL_ETEINT);
    }
    if (vocal && pieces?.length) {
      this.sortie.journal(MOTS_APPEL[1]);
      throw new ErreurMaire(400, APPEL_SANS_PIECE);
    }
    if (imiteMarque(message)) {
      this.sortie.journal(MOTS_APPEL[2]);
      throw new ErreurMaire(400, MARQUE_IMITEE);
    }
  }

  // #119 : la clé `relance` de ce maire est-elle allumée ? Éteinte : refus 403 fermé, une ligne de journal, rien de posé (ni `bump`, ni état, ni fichier).
  // Synchrone : l'appelant (`avecMaire`) la passe AVANT `tenir()` (qui réveille le suivi, donc peut lire la ville) et avant `attendreSession()`.
  gardeCleRelance(): void {
    if (this.relanceCle) return;
    this.sortie.journal('relance : refusée (non offerte)');
    throw new ErreurMaire(403, RELANCE_NON_OFFERTE);
  }

  // Relance la session du maire, sans rien effacer : la conversation est gardée par le superviseur (reprise de la session, non établie sur
  // toutes les villes). Aucun argument : l'identifiant vient de `state.sid`. Une relance à la fois, un délai minimal entre deux, jamais
  // une seconde route, jamais un renvoi : tout ce qui précède le premier `await` est synchrone.
  async relancer(): Promise<{ ok: true }> {
    this.gardeCleRelance(); // #119 : défense en profondeur pour un appel direct ; clé allumée elle ne fait rien
    const refuse = (statut: number, texte: string, mot: string): never => {
      if (this.relanceSession?.etat === 'en vol') this.relanceSession = null;
      this.sortie.journal(mot);
      this.bump();
      throw new ErreurMaire(statut, texte);
    };
    if (this.relanceBloque()) {
      this.sortie.journal('relance : refusée (en cours)');
      throw new ErreurMaire(409, RELANCE_EN_COURS);
    }
    if (this.relanceDerniere !== null && this.horloge() - this.relanceDerniere.t < RELANCE_MIN_MS) {
      this.sortie.journal('relance : refusée (trop proche)');
      throw new ErreurMaire(409, RELANCE_TROP_PROCHE);
    }
    const sid = this.state.sid;
    if (!sid || !RE_ID.test(sid)) {
      this.sortie.journal('relance : refusée (session inconnue)');
      throw new ErreurMaire(503, SESSION_MAIRE_INCONNUE);
    }
    const t0 = this.horloge();
    const r: Relance = { etat: 'en vol', t0, depuis: Math.floor(Date.now() / 1000), sid, parti: false, lu: t0, lecture: false };
    this.relanceSession = r; // la garde « une à la fois » : posée avant le premier `await`
    this.bump();

    const budget = AbortSignal.timeout(this.budgetRelanceMs);
    let base: string;
    try {
      base = await Promise.race([
        this.base(),
        new Promise<never>((_ok, ko) => budget.addEventListener('abort', () => ko(new Error('base : délai')), { once: true })),
      ]);
    } catch {
      return refuse(502, RELANCE_INJOIGNABLE, 'relance : échec (injoignable)');
    }
    let url: string;
    try {
      url = this.adresseKill(base, sid);
    } catch {
      return refuse(503, SESSION_MAIRE_INCONNUE, 'relance : refusée (session inconnue)');
    }

    // Lecture d'avant : on ne tue jamais une session qui n'est pas celle du maire, ni une session que le superviseur crée ou suspend. Une
    // lecture en échec ne refuse pas (la session peut être indisponible justement parce qu'elle est bloquée) ; une connexion refusée, si.
    let lue: Json | null = null;
    try {
      const rl = await fetch(`${base}/session/${encodeURIComponent(sid)}`, { method: 'GET', signal: AbortSignal.any([budget, AbortSignal.timeout(this.lectureAvantMs)]) });
      if (rl.ok) lue = obj(await rl.json());
      else void rl.body?.cancel().catch(() => undefined);
    } catch (e) {
      if (refusee(e)) return refuse(502, RELANCE_INJOIGNABLE, 'relance : échec (injoignable)');
    }
    if (this.state.sid !== sid) return refuse(503, SESSION_MAIRE_INCONNUE, 'relance : refusée (session inconnue)'); // le module suit une autre session
    if (lue !== null) {
      if (typeof lue.template === 'string' && lue.template !== this.cfg.modele) return refuse(503, SESSION_MAIRE_INCONNUE, 'relance : refusée (session inconnue)');
      if (lue.state === 'suspended' || lue.state === 'creating') return refuse(409, RELANCE_ETAT, 'relance : refusée (état de la session)');
    }

    // L'appel. Une clé par tentative acceptée, jamais publiée, journalisée ni réutilisée : le serveur ne réémet jamais de `kill`.
    this.epoqueEcran++;
    let rep: Response;
    try {
      rep = await fetch(url, {
        method: 'POST',
        headers: { 'X-GC-Request': 'cockpit', 'Idempotency-Key': randomUUID() },
        redirect: 'error',
        signal: AbortSignal.any([budget, AbortSignal.timeout(this.killMs)]),
      });
    } catch (e) {
      this.epoqueEcran++;
      if (refusee(e)) return refuse(502, RELANCE_INJOIGNABLE, 'relance : échec (injoignable)');
      this.accepter(r, 'incertaine'); // la requête a pu arriver : le délai minimal part, rien n'est renvoyé
      this.sortie.journal('relance : incertaine');
      throw new ErreurMaire(504, RELANCE_INCERTAINE);
    }
    this.epoqueEcran++;
    void rep.body?.cancel().catch(() => undefined); // le corps n'est jamais lu, ni gardé
    const code = rep.status;
    if (code >= 200 && code < 300) {
      this.accepter(r, 'demandée');
      this.sortie.journal('relance : demandée');
      return { ok: true };
    }
    if (code >= 500) {
      this.accepter(r, 'incertaine');
      this.sortie.journal('relance : incertaine (5xx)');
      throw new ErreurMaire(502, RELANCE_5XX);
    }
    const mot = code === 404 || code === 403 || code === 409 || code === 422 ? String(code) : '4xx';
    return refuse(502, code === 404 ? RELANCE_404 : code === 409 ? RELANCE_409 : RELANCE_REFUSEE, `relance : refusée par le superviseur (${mot})`);
  }

  // Le `kill` a pu partir : le délai minimal commence, la vue et les captures d'avant ne valent plus rien (le terminal est remplacé). Ni
  // `reset`, ni vidage du fil, ni `corrigerCible` direct : l'identifiant de session est inchangé (relevé), `follow` et la réévaluation
  // retrouvent la cible, et la liaison se referme puis se rouvre par le suivi existant.
  private accepter(r: Relance, etat: 'demandée' | 'incertaine'): void {
    const t = this.horloge();
    r.etat = etat;
    r.t0 = t;
    r.lu = t;
    r.depuis = Math.floor(Date.now() / 1000);
    this.relanceDerniere = { t, depuis: r.depuis, offertA: Math.floor(Date.now() / 1000) + Math.ceil(RELANCE_MIN_MS / 1000) };
    this.fermerVue();
    this.epoqueEcran++;
    this.ecranGuet = null;
    this.ecranVu = null;
    this.cibleDouteuse = true;
    this.armerPrevenir(r, etat);
    this.bump();
  }

  // Les bascules de temps de la relance, toutes locales, et la publication quand le champ change (dont la fin du délai minimal).
  private suivreRelance(): void {
    const r = this.relanceSession;
    const t = this.horloge();
    if (r !== null) {
      if (r.etat === 'demandée' || r.etat === 'incertaine') {
        if (t - r.t0 >= RETOUR_MS) {
          // Aucune relance d'office : la borne ne fait que le dire.
          const parti = r.parti;
          r.etat = parti ? 'pas revenue' : 'pas partie';
          r.fin = t + FIN_MESSAGE_MS;
          this.sortie.journal(parti ? 'relance : pas revenue dans le délai' : 'relance : pas vue repartir dans le délai');
        } else if (!r.lecture && t - r.lu >= LECTURE_RETOUR_MS && this.state.sid === r.sid && this.actif()) {
          void this.lireRetour(r);
        }
      } else if (r.etat !== 'en vol' && t >= (r.fin ?? 0)) {
        this.relanceSession = null;
      }
    }
    this.suivrePrevenir();
    const pub = JSON.stringify({ ...this.etatRelance(), ...this.etatPrevenu() });
    if (pub !== this.relancePubliee) {
      this.relancePubliee = pub;
      this.bump();
    }
  }

  // ── Le message d'office (#120) ───────────────────────────────────────────

  // Armé par `accepter`, pour `demandée` seulement : `incertaine` (le `kill` a pu ne pas partir) ne prévient jamais, dans le doute rien n'est envoyé.
  // Un redémarrage du module remet `prevenir` à `null` : rien n'est envoyé et rien n'est publié.
  private armerPrevenir(r: Relance, etat: 'demandée' | 'incertaine'): void {
    const ancien = this.prevenir;
    if (ancien !== null && (ancien.etat === 'en attente' || ancien.etat === 'prêt')) this.sortie.journal('relance : maire non prévenu (nouvelle relance)');
    const p: Prevenir = { relance: r, sid: r.sid, depuis: r.depuis, etat: 'en attente', tentatives: 0 };
    if (etat === 'incertaine') {
      p.etat = 'non prévenu';
      p.motif = 'relance incertaine';
      this.sortie.journal('relance : maire non prévenu (relance incertaine)');
    }
    this.prevenir = p;
  }

  private finirPrevenir(p: Prevenir, etat: 'prévenu' | 'non prévenu', motif?: Motif): void {
    p.etat = etat;
    p.motif = motif;
    p.fin = this.horloge() + FIN_MESSAGE_MS;
    this.sortie.journal(etat === 'prévenu' ? 'relance : maire prévenu' : `relance : maire non prévenu (${motif === 'échec d’envoi, vérifie le terminal' ? 'échec d’envoi' : motif})`);
    this.bump();
  }

  // Le champ publié `prevenu` : omis quand rien n'est à dire. `prêt` se publie `en attente` ; le motif n'est dit qu'à l'abandon.
  private etatPrevenu(): Json {
    const p = this.prevenir;
    if (p === null) return {};
    const etat = p.etat === 'prêt' ? 'en attente' : p.etat;
    return { prevenu: { etat, ...(p.etat === 'non prévenu' && p.motif !== undefined ? { motif: p.motif } : {}) } };
  }

  // Appelé par `suivreRelance` à chaque `INVITE_MS`, même quand la relance est retombée à `null`. Ne fait rien clé éteinte (défense en profondeur).
  private suivrePrevenir(): void {
    const p = this.prevenir;
    if (p === null) return;
    if (!this.relanceCle) {
      this.prevenir = null;
      return;
    }
    const t = this.horloge();
    if (p.fin !== undefined) {
      if (t >= p.fin) this.prevenir = null;
      return;
    }
    const vivante = this.relanceSession === p.relance && (p.relance.etat === 'demandée' || p.relance.etat === 'incertaine');
    if (p.etat === 'non prévenu') {
      // `incertaine` : visible tant que la relance attend son retour, puis encore FIN_MESSAGE_MS.
      if (!vivante) p.fin = t + FIN_MESSAGE_MS;
      return;
    }
    if (p.etat === 'en attente') {
      if (!vivante && p.relance.etat !== 'revenue') this.finirPrevenir(p, 'non prévenu', 'retour non vu');
      return;
    }
    if (p.etat !== 'prêt') return;
    // `prêt` : le retour est vu. Dans l'ordre : session, fenêtre, attentes (aucun appel, aucune tentative consommée), puis l'envoi.
    if (this.state.sid !== p.sid) return this.finirPrevenir(p, 'non prévenu', 'session changée');
    if (t - (p.retour ?? t) >= PREVENIR_FENETRE_MS) return this.finirPrevenir(p, 'non prévenu', p.attente ?? 'délai dépassé');
    const ecran = this.ecranVu !== null && t - this.ecranVu.t < 3 * INVITE_MS ? this.ecranVu.texte : null;
    if (this.envoisEnVol > 0 || this.file.length > 0 || this.vidage !== null || this.reprise > 0) p.attente = 'message du user d’abord';
    else if (this.relanceBloque()) p.attente = 'nouvelle relance';
    else if (this.question() || this.state.pending || this.invite || (ecran !== null && dialogueEcran(ecran))) p.attente = 'attente d’une réponse';
    else if (!this.actif() || !this.libre()) p.attente = 'délai dépassé';
    else {
      this.prevenirEnvoyer(p);
      return;
    }
  }

  // Un seul départ par relance : `prêt` → `envoi en cours` est synchrone, avant le premier `await`. Une issue qui a pu livrer n'est jamais rejouée.
  private prevenirEnvoyer(p: Prevenir): void {
    const texte = messageRelance(p.depuis);
    if (texte === null) return this.finirPrevenir(p, 'non prévenu', 'échec d’envoi, vérifie le terminal');
    p.etat = 'envoi en cours';
    this.bump();
    let classe: string | undefined;
    const fini = (livre: boolean): void => {
      if (this.prevenir !== p || p.etat !== 'envoi en cours') return; // une nouvelle relance a remplacé celle-ci : la ligne de mesure garde la trace
      if (livre) return this.finirPrevenir(p, 'prévenu');
      if (classe !== undefined && REPRISES_PREVENIR.has(classe)) {
        p.tentatives++;
        this.sortie.journal('relance : prévenir reporté');
        if (p.tentatives >= PREVENIR_ESSAIS) return this.finirPrevenir(p, 'non prévenu', REPRISES_PREVENIR.get(classe));
        p.etat = 'prêt'; // rien n'est parti : prochaine tentative au tick suivant au plus tôt
        this.bump();
        return;
      }
      if (classe === undefined || classe === 'refusé : session changée' || classe === 'échec : 503') return this.finirPrevenir(p, 'non prévenu', 'session changée');
      this.finirPrevenir(p, 'non prévenu', 'échec d’envoi, vérifie le terminal');
    };
    this.expedier(texte, 'relance', { issue: (c) => (classe = c) }).then(
      () => fini(true),
      () => fini(false),
    );
  }

  // Une lecture de `GET <base>/session/<sid>` : le départ vu (pas `active` ou pas `running`), puis le retour (`active` et `running`).
  // `last_output` n'est jamais lu. Une lecture en échec ne juge rien.
  private async lireRetour(r: Relance): Promise<void> {
    r.lecture = true;
    try {
      const s = await this.lire(`${await this.base()}/session/${encodeURIComponent(r.sid)}`, 10_000);
      if (this.relanceSession !== r || (r.etat !== 'demandée' && r.etat !== 'incertaine')) return;
      if (s.running !== true || s.state !== 'active') r.parti = true;
      else if (r.parti) {
        r.etat = 'revenue';
        r.fin = this.horloge() + REVENUE_MS;
        this.sortie.journal('relance : revenue');
        if (this.prevenir?.relance === r && this.prevenir.etat === 'en attente') Object.assign(this.prevenir, { etat: 'prêt', retour: this.horloge() }); // #120 : le seul point qui rend le message d'office envoyable
        this.bump();
      }
    } catch {
      /* lecture en échec : rien n'est jugé, la borne tranche */
    } finally {
      r.lecture = false;
      r.lu = this.horloge();
    }
  }

  // Réponse à une approbation que Gas City détecte. La page envoie le libellé du bouton : il est traduit en action ici.
  async approuver(a: { action: string; request_id?: string; text?: string }): Promise<Json> {
    this.gardeRelance(); // #116
    if (!this.state.sid) throw new ErreurMaire(503, 'session du maire inconnue');
    if (!a.action) throw new ErreurMaire(400, 'action manquante');
    const action = actionApprobation(a.action);
    if (!action) throw new ErreurMaire(400, 'réponse non reconnue : réponds dans le terminal du maire (rien n’est parti)');
    return this.poster('respond', { ...a, action });
  }
}

// `pending.options` de Gas City porte les libellés du menu de Claude Code (« Yes », « No, … ») ; `respond` attend une action,
// puis choisit l'option par son libellé. Même correspondance que son `approvalOptionKey` (internal/runtime/tmux/interaction.go) ;
// l'option des éditions d'abord, son libellé commence comme celui de « toujours ». Libellé inconnu : null, rien n'est deviné.
const ACTIONS_GC = ['approve', 'approve_always', 'approve_accept_edits', 'deny'];
export function actionApprobation(libelle: string): string | null {
  if (ACTIONS_GC.includes(libelle)) return libelle;
  const l = libelle.replaceAll('’', "'").trim().split(/\s+/).join(' ').toLowerCase();
  if (l === 'yes') return 'approve';
  if (l.startsWith('yes') && (l.includes('accept edits') || l.includes("don't ask again for edits"))) return 'approve_accept_edits';
  if (l.startsWith("yes, and don't ask again") || l.startsWith('yes, and always allow')) return 'approve_always';
  if (l === 'no' || l.startsWith('no,') || l.startsWith('no ')) return 'deny';
  return null;
}

type Origine = 'envoi' | 'pieces' | 'file' | 'relance';
// Où est un message suivi (#109) : `collé` (vu à l'écran, issue pas lue), `livré` (Entrée tapée, issue lue : en file ou pris, d'après la file de
// Claude Code), `pris` (sorti de la file ou reçu au repos, gardé : l'élagage des événements ne le défait pas), `inconnue` (issue illisible).
interface Position {
  ou: 'collé' | 'livré' | 'pris' | 'inconnue';
  norme: string;
  rang: number;
  t: number;
}
export type MotPosition = 'collé' | 'en file' | 'pris' | 'issue inconnue'; // les quatre mots publiés
// Ce que `expedier` relève d'un envoi pour sa ligne de mesure (#106). `issue` est une classe fermée, jamais le message du serveur.
interface Mesure {
  origine: Origine;
  t0: number;
  capture?: { genre: 'neuve' | 'reutilisee' | 'illisible' | 'sans-terminal'; ms: number };
  tLivraison?: number;
  attente?: number; // ms passées derrière l'envoi précédent ; absent s'il n'y en avait pas
  accuse?: () => void; // « la livraison est lancée » : appelé par `poster` avant le `fetch`, ou avant la frappe tmux (jamais journalisé)
  colle?: () => void; // #109 : le collage est vu à l'écran (voie tmux seulement), juste avant `accuse` : pose la position `collé`
  voie?: 'gc' | 'nudge' | 'tmux';
  repli?: RaisonRepli; // #109 : l'envoi devait partir par tmux d'abord, et Gas City livre parce que rien n'a été tapé
  collage?: { ms: number; verdict: 'vu' | 'non vu' | 'autre' | 'forme inconnue' }; // #109 : du lancement de `load-buffer` au verdict final
  vocal?: true; // #121 : le message part en mode appel : un seul mot fermé de plus dans la ligne, jamais la longueur ni le chemin
  issue?: string;
}
type RaisonRepli = 'forme hors liste' | 'terminal injoignable' | 'écran inconnu' | 'saisie occupée' | 'session autre';
// Classe d'issue d'une erreur qui n'a pas été classée à l'endroit où elle est née : le code HTTP d'une `ErreurMaire`, sinon tmux.
const classeEchec = (e: unknown): string => {
  const code = /^(\d{3}) /.exec(e instanceof Error ? e.message : '')?.[1];
  return code ? `échec : ${code}` : 'échec : tmux';
};
// Le refus d'un collage non validé (aucune Entrée tapée), par un texte fermé qui dit où est le message.
const refusCollage = (v: 'absent' | 'autre' | 'forme inconnue' | 'vu'): ErreurMaire =>
  v === 'autre' ? new ErreurMaire(409, COLLAGE_AUTRE) : v === 'forme inconnue' ? new ErreurMaire(409, COLLAGE_FORME) : new ErreurMaire(502, COLLAGE_NON_VU);
const refusInvite = (invite: string) => new ErreurMaire(409, `le terminal du maire attend une réponse (« ${invite} ») : réponds-y dans le terminal, puis renvoie ton message (il n’est pas parti)`);

// `document` du module pour `images/<clé>` : le type et les octets d'une image gardée, sinon null (clé hors motif, inconnue).
export function documentImage(m: Maire | undefined, chemin: string): { type: string; corps: Buffer } | null {
  const r = /^images\/([^/]+)$/.exec(chemin);
  return r ? (m?.image(r[1]) ?? null) : null;
}

export function message(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const cause = (e as { cause?: unknown }).cause;
  return cause instanceof Error ? `${e.message} (${cause.message})` : e.message;
}
