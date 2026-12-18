// Logique du fil du maire, sans React ni DOM : passée sous node par les tests du module.
// Séries d'appels d'outils (repli, rangées, familles, durées), envoi au clavier, brouillon de
// la saisie, planches citées dans un message (vignettes), titre de la ligne repliée, citation, ligne d'état.
import { difference } from './difference.ts';
import { plurielTaches } from './lignes.ts';

// Champs ajoutés par maire.ts à l'appel et au résultat d'un outil (copie à la main : cette partie est compilée
// sans les types de Node ; maire.test.ts et desktop.test.ts vérifient que les tours du serveur leur sont assignables).
export interface QuestionFil {
  question: string;
  header: string;
  multiSelect: boolean;
  options: { label: string; description: string }[];
}
export interface Outil {
  id: string;
  nom: string;
  desc?: string;
  ancien?: string;
  nouveau?: string;
  tous?: boolean;
  contenu?: string;
  questions?: QuestionFil[];
  tronque?: boolean;
  arg?: string; // argument principal de l'en-tête façon CLI
}
export interface ImageRes {
  cle?: string; // clé de l'image en mémoire du serveur ; absente = non servie
  type: string;
  octets: number;
}
export interface Hunk {
  a: number; // 1re ligne de l'ancien
  b: number; // 1re ligne du nouveau
  lignes: string[]; // préfixées par ` `, `+` ou `-`
}
export interface Resultat {
  id: string;
  err: boolean;
  patch?: Hunk[];
  cree?: boolean;
  reponses?: { question: string; reponse: string }[];
  tronque?: boolean;
  issue?: 'refus' | 'interrompu';
  outils?: string[]; // outils chargés par ToolSearch
  images?: ImageRes[];
}

export interface Tour {
  n: number;
  role: 'user' | 'assistant';
  text: string;
  ts?: string;
  tool: boolean;
  sys?: string | null;
  e?: string;
  outil?: Outil; // appel d'outil (maire.ts)
  res?: Resultat; // résultat d'un appel
  cmd?: Cmd; // entrée `!` ou `/` (maire.ts)
  vocal?: true; // #121 : message envoyé en mode appel (la marque du cockpit est déjà retirée du texte) ; champ absent sinon
}
export interface Cmd {
  genre: 'shell' | 'commande' | 'sortie';
  ligne?: string;
  args?: string;
  sortie?: string;
  erreur?: string;
}
// Carte d'une commande `!` ou `/` avec sa sortie : `sortie` et `erreur` vides si elle n'en a pas.
export interface Carte {
  carte: true;
  n: number;
  genre: 'shell' | 'commande';
  ligne: string;
  args: string;
  sortie: string;
  erreur: string;
  ts?: string;
  recue: boolean; // une sortie l'a rejointe (une seule par commande)
}
// Question posée par le maire (AskUserQuestion) : sortie de la suite d'outils pour devenir une carte du fil. Son
// résultat, qui arrive plus loin (par `res.id`), la rejoint : `reponses` si elle a été répondue, sinon `texte` (le
// résultat tel que le transcript le donne : refus, interruption). `recue` : le résultat est arrivé.
export interface CarteAsk {
  ask: true;
  n: number;
  id: string;
  ts?: string;
  questions: QuestionFil[];
  reponses?: { question: string; reponse: string }[];
  texte?: string;
  recue: boolean;
}
export type Groupe = Tour | Carte | CarteAsk | { tool: true; n: number; items: Tour[] };

// Tours consécutifs d'outils (appel + résultat) → un seul repli. Une commande `!` ou `/` devient
// une carte ; sa sortie, qui arrive à part, la rejoint si la dernière carte n'en a pas encore, et
// sinon (page coupée) est tue. Un AskUserQuestion devient une carte de question (et coupe la suite) ;
// son résultat la rejoint où qu'il arrive, et n'entre pas dans la suite d'outils.
export function grouper(tours: Tour[]): Groupe[] {
  const g: Groupe[] = [];
  const asks = new Map<string, CarteAsk>();
  for (const t of tours) {
    const c = t.cmd;
    if (c?.genre === 'sortie') {
      const carte = g.findLast((x): x is Carte => 'carte' in x);
      if (carte && !carte.recue) Object.assign(carte, { sortie: c.sortie ?? '', erreur: c.erreur ?? '', recue: true });
      continue;
    }
    if (c) {
      g.push({ carte: true, n: t.n, genre: c.genre, ligne: c.ligne ?? '', args: c.args ?? '', sortie: c.sortie ?? '', erreur: c.erreur ?? '', ts: t.ts, recue: !!(c.sortie || c.erreur) });
      continue;
    }
    if (t.outil?.nom === 'AskUserQuestion' && t.outil.questions?.length) {
      const carte: CarteAsk = { ask: true, n: t.n, id: t.outil.id, ts: t.ts, questions: t.outil.questions, recue: false };
      asks.set(carte.id, carte);
      g.push(carte);
      continue;
    }
    const carte = t.res?.id ? asks.get(t.res.id) : undefined;
    if (carte) {
      Object.assign(carte, { reponses: t.res?.reponses, texte: t.text.replace(/^\[result\] ?/, ''), recue: true });
      continue;
    }
    const dernier = g[g.length - 1];
    if (t.tool && dernier && 'items' in dernier) dernier.items.push(t);
    else g.push(t.tool ? { tool: true, n: t.n, items: [t] } : t);
  }
  return g;
}

export type Famille = 'bash' | 'commande' | 'lecture' | 'edition' | 'recherche' | 'agent' | 'autres';
export const LIBELLES: Record<Famille, string> = {
  bash: 'Bash',
  commande: 'commande',
  lecture: 'lecture',
  edition: 'édition',
  recherche: 'recherche',
  agent: 'agent',
  autres: 'autres',
};
const PAR_NOM: Record<string, Famille> = {
  Bash: 'bash',
  BashOutput: 'bash',
  KillShell: 'bash',
  Monitor: 'bash',
  Read: 'lecture',
  NotebookRead: 'lecture',
  WebFetch: 'lecture',
  Edit: 'edition',
  MultiEdit: 'edition',
  Write: 'edition',
  NotebookEdit: 'edition',
  Grep: 'recherche',
  Glob: 'recherche',
  LSP: 'recherche',
  WebSearch: 'recherche',
  ToolSearch: 'recherche',
  Agent: 'agent',
  Task: 'agent',
  SendMessage: 'agent',
  Workflow: 'agent',
};
export const famille = (nom: string): Famille => PAR_NOM[nom] ?? 'autres';

// État d'une rangée : `ok`, `erreur` (ordinaire), `refuse` (par le user ou par un contrôle), `interrompu`, `en_cours` (pas de résultat
// et le maire travaille), `non_charge` (le fil a sauté une ligne trop grosse : jamais présenté comme une interruption), `attente`
// (pas de résultat, contexte inconnu : la conversation d'un sous-agent).
export type EtatRangee = 'ok' | 'erreur' | 'refuse' | 'interrompu' | 'en_cours' | 'non_charge' | 'attente';
export interface Rangee {
  cle: string;
  nom: string;
  nomCourt: string; // `mcp__serveur__outil` → « serveur · outil »
  famille: Famille;
  desc: string; // description courte : celle de l'appel, sinon la 1re ligne de la commande
  arg: string; // argument principal de l'en-tête « Nom(arg) » ; vide = aucun
  cmd: string; // commande ou argument complet
  duree: number | null; // s, de l'appel à son résultat
  etat: EtatRangee;
  resultat: string | null; // sans le préfixe [result]
  resume: string; // une ligne sous l'en-tête : 1re ligne du résultat, un compte, ou l'état
  outil?: Outil; // l'appel, avec ses champs d'Edit, de Write ou de question
  res?: Resultat; // son résultat, avec la différence structurée
}

// Contexte d'une série pour dire où en est un appel sans résultat : `enCours` = le maire travaille (crochet d'état, le critère
// du badge « au travail »), `apres` = un message du maire ou du user suit la série dans le fil, `trop` = le serveur a sauté une
// ligne trop grosse. Sans contexte (`enCours` absent), l'appel reste « en attente » comme avant.
export interface ContexteRangees {
  enCours?: boolean;
  apres?: boolean;
  trop?: boolean;
}

const RE_APPEL = /^\[([^\]]+)\] ?([\s\S]*)$/;
const RESULTAT = '[result]';
const secondes = (a?: string, b?: string) => {
  const x = Date.parse(a ?? '');
  const y = Date.parse(b ?? '');
  return Number.isNaN(x) || Number.isNaN(y) ? null : Math.max(0, (y - x) / 1000);
};

// `mcp__serveur__outil` → « serveur · outil » ; tout autre nom tel quel.
export const nomCourt = (nom: string): string => {
  const m = /^mcp__(.+?)__(.+)$/.exec(nom);
  return m ? `${m[1]} · ${m[2]}` : nom;
};

const MAX_RESUME = 120;
const nombreDe = (n: number, un: string, plusieurs: string) => `${n} ${n > 1 ? plusieurs : un}`;
// Ligne de résumé d'un résultat, façon CLI : `issue` d'abord, puis les outils chargés, les images seules, un compte de lignes
// pour Read, sinon la 1re ligne non vide (+ le nombre de lignes de plus). Un résultat vide le dit.
export function resumeResultat(nom: string, resultat: string, res?: Resultat): string {
  if (res?.issue === 'refus') return 'refusé';
  if (res?.issue === 'interrompu') return 'interrompu';
  if (res?.outils?.length) return `${nombreDe(res.outils.length, 'outil chargé', 'outils chargés')} : ${res.outils.slice(0, 5).join(', ')}${res.outils.length > 5 ? '…' : ''}`;
  const lignes = resultat.split('\n').map((l) => l.trim()).filter(Boolean);
  if (!lignes.length) return '(vide)';
  if (res?.images?.length && lignes.every((l) => l.startsWith('[image '))) return nombreDe(res.images.length, 'image', 'images');
  if (nom === 'Read' && lignes.length > 1) return `${lignes.length} lignes`;
  const [premiere] = lignes;
  const t = Array.from(premiere).length > MAX_RESUME ? Array.from(premiere).slice(0, MAX_RESUME - 1).join('') + '…' : premiere;
  return lignes.length > 1 ? `${t} (+${lignes.length - 1} ligne${lignes.length > 2 ? 's' : ''})` : t;
}

// Ce que dit un appel qui n'a pas de résultat dans le fil (voir ContexteRangees).
function sansResultat(ctx: ContexteRangees): { etat: EtatRangee; resume: string } {
  if (ctx.trop) return { etat: 'non_charge', resume: 'résultat trop gros, non chargé' };
  if (ctx.enCours === undefined) return { etat: 'attente', resume: 'sans résultat dans le fil' };
  if (ctx.apres || !ctx.enCours) return { etat: 'interrompu', resume: 'interrompu : pas de résultat' };
  return { etat: 'en_cours', resume: 'en cours' };
}

// Une rangée par appel ; un résultat rejoint son appel par l'id, sinon le premier appel
// encore sans résultat (tours d'avant les ids). Un résultat sans appel (coupé par la page) est tu.
export function rangees(items: Tour[], ctx: ContexteRangees = {}): Rangee[] {
  const r: Rangee[] = [];
  const appels: Tour[] = []; // appels[i] = l'appel de r[i]
  for (const t of items) {
    if (!t.text.startsWith(RESULTAT)) {
      const m = RE_APPEL.exec(t.text);
      const nom = t.outil?.nom ?? m?.[1] ?? '?';
      const cmd = m?.[2] ?? t.text;
      const premiere = (cmd.split('\n').find((l) => l.trim()) ?? '').trim();
      const desc = t.outil?.desc || premiere;
      // Tours d'avant `arg` : la 1re ligne de la commande tient lieu d'argument.
      r.push({ cle: `${t.n}`, nom, nomCourt: nomCourt(nom), famille: famille(nom), desc, arg: t.outil?.arg ?? premiere, cmd, duree: null, etat: 'attente', resultat: null, resume: '', outil: t.outil });
      appels.push(t);
      continue;
    }
    let i = t.res?.id ? r.findIndex((x, k) => appels[k].outil?.id === t.res?.id && x.resultat === null) : -1;
    if (i < 0) i = r.findIndex((x) => x.resultat === null);
    if (i < 0) continue;
    const a = r[i];
    a.resultat = t.text.slice(RESULTAT.length).replace(/^ /, '');
    a.etat = t.res?.issue === 'refus' ? 'refuse' : t.res?.issue === 'interrompu' ? 'interrompu' : t.res?.err || a.resultat.startsWith('<tool_use_error>') ? 'erreur' : 'ok';
    a.duree = secondes(appels[i].ts, t.ts);
    a.res = t.res;
    a.resume = resumeResultat(a.nom, a.resultat, t.res);
  }
  for (const x of r) if (x.resultat === null) Object.assign(x, sansResultat(ctx));
  return r;
}

// ── Ligne repliée ──────────────────────────────────────────────────────────────────────────────────────────────
const TITRE_MAX = 120;
const coupe = (t: string, max = TITRE_MAX) => (Array.from(t).length > max ? Array.from(t).slice(0, max - 1).join('') + '…' : t);
const basename = (chemin: string) => chemin.split('/').filter(Boolean).pop() ?? chemin;
const NOMS: Partial<Record<Famille, [string, string]>> = {
  lecture: ['lecture', 'lectures'],
  edition: ['édition', 'éditions'],
  recherche: ['recherche', 'recherches'],
  agent: ['agent', 'agents'],
  autres: ['autre outil', 'autres outils'],
};

function phraseFichiers(f: Map<string, { cree: boolean; modif: boolean }>): string {
  const groupes: { noms: Set<string>; n: number; sing: string; plur: string }[] = [
    { noms: new Set(), n: 0, sing: 'créé', plur: 'créés' },
    { noms: new Set(), n: 0, sing: 'créé et modifié', plur: 'créés et modifiés' },
    { noms: new Set(), n: 0, sing: 'modifié', plur: 'modifiés' },
  ];
  for (const [chemin, x] of f) {
    const g = groupes[x.cree ? (x.modif ? 1 : 0) : 2];
    g.noms.add(basename(chemin));
    g.n++;
  }
  const phrases = groupes
    .filter((g) => g.n)
    .map((g) => (f.size <= 2 ? `${g.sing} ${[...g.noms].join(' et ')}` : `${g.n} fichier${g.n > 1 ? 's' : ''} ${g.n > 1 ? g.plur : g.sing}`));
  const t = phrases.join(', ');
  return t.charAt(0).toUpperCase() + t.slice(1);
}

// Titre de la ligne repliée d'une suite d'outils : « Créé a.ts, modifié b.ts, 2 commandes +215 −4 ». Un seul Bash
// qui a une description = cette description. Seuls les Edit et Write réussis comptent comme fichiers et dans
// `+n −m` ; un refusé ou sans résultat n'a rien changé (l'erreur se signale par `erreurs`). Noms de fichiers
// = basenames. Borné à 120 caractères.
export function titre(items: Tour[], rs = rangees(items)): { texte: string; erreurs: number } {
  const erreurs = rs.filter((x) => x.etat === 'erreur').length;
  if (rs.length === 1 && rs[0].nom === 'Bash' && rs[0].outil?.desc) return { texte: coupe(rs[0].outil.desc), erreurs };
  const fichiers = new Map<string, { cree: boolean; modif: boolean }>();
  let plus = 0;
  let moins = 0;
  let commandes = 0;
  const autres = new Map<Famille, number>();
  for (const r of rs) {
    if ((r.nom === 'Edit' || r.nom === 'Write') && r.etat === 'ok') {
      const f = fichiers.get(r.cmd) ?? { cree: false, modif: false };
      if (r.nom === 'Write' && r.res?.cree) f.cree = true;
      else f.modif = true;
      fichiers.set(r.cmd, f);
      const d = difference(r);
      plus += d?.plus ?? 0;
      moins += d?.moins ?? 0;
    } else if (r.famille === 'bash') commandes++;
    else autres.set(r.famille, (autres.get(r.famille) ?? 0) + 1);
  }
  const morceaux: string[] = [];
  if (fichiers.size) morceaux.push(phraseFichiers(fichiers));
  if (commandes) morceaux.push(`${commandes} commande${commandes > 1 ? 's' : ''}`);
  for (const [f, n] of autres) {
    const [un, plusieurs] = NOMS[f] ?? ['outil', 'outils'];
    morceaux.push(`${n} ${n > 1 ? plusieurs : un}`);
  }
  const compte = fichiers.size && (plus || moins) ? ` +${plus} −${moins}` : '';
  return { texte: coupe((morceaux.join(', ') || 'Actions') + compte), erreurs };
}

// Ligne repliée : nombre d'appels, compte par famille (ordre de LIBELLES), durée de la
// série (du premier tour au dernier), erreurs.
export function resume(items: Tour[], rs = rangees(items)) {
  const par = new Map<Famille, number>();
  for (const x of rs) par.set(x.famille, (par.get(x.famille) ?? 0) + 1);
  const familles = (Object.keys(LIBELLES) as Famille[]).filter((f) => par.has(f)).map((f) => [f, par.get(f) ?? 0] as const);
  return {
    n: rs.length,
    familles,
    duree: items.length ? secondes(items[0].ts, items[items.length - 1].ts) : null,
    erreurs: rs.filter((x) => x.etat === 'erreur').length,
  };
}

export const duree = (s: number | null): string => {
  if (s == null) return '';
  if (s < 10) return `${s.toFixed(1).replace('.', ',')} s`;
  if (s < 90) return `${Math.round(s)} s`;
  if (s < 5400) return `${Math.round(s / 60)} min`;
  return `${Math.floor(s / 3600)} h${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}`;
};

// Les premières lignes d'un résultat, et s'il en reste.
export function extrait(texte: string, lignes = 12): { texte: string; coupe: boolean } {
  const l = texte.split('\n');
  return { texte: l.slice(0, lignes).join('\n'), coupe: l.length > lignes };
}

// Entrée envoie, Maj+Entrée passe à la ligne ; jamais pendant une composition (accents, IME).
export const envoieAuClavier = (e: { key: string; shiftKey: boolean; isComposing?: boolean }) =>
  e.key === 'Enter' && !e.shiftKey && !e.isComposing;

// Brouillon de la saisie : le stockage du navigateur est propre à l'origine, donc à l'instance
// (son port). Il peut manquer ou refuser (navigation privée) : le brouillon est alors perdu, rien de plus.
export const CLE_BROUILLON = 'gc-cockpit.maire.brouillon';
type Stockage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
// `cle` : la clé de stockage du maire (roster.ts, `cleBrouillon`) ; sans elle, celle d'origine (le maire historique).
export function lireBrouillon(s: Stockage | undefined, cle: string = CLE_BROUILLON): string {
  try {
    return s?.getItem(cle) ?? '';
  } catch {
    return '';
  }
}
export function ecrireBrouillon(s: Stockage | undefined, texte: string, cle: string = CLE_BROUILLON): void {
  try {
    if (texte) s?.setItem(cle, texte);
    else s?.removeItem(cle);
  } catch {
    /* stockage refusé : brouillon non gardé */
  }
}

// Planches citées par un lien #planches/<id> (id des planches : RE_ID de planche.ts), dans
// l'ordre, sans doublon, 3 au plus.
export function planchesCitees(texte: string): string[] {
  const ids = [...texte.matchAll(/#planches\/([a-z0-9][a-z0-9-]{0,63})(?![\w-])/g)].map((m) => m[1]);
  return [...new Set(ids)].slice(0, 3);
}

// Chemins que le texte d'un message ou d'une action SEMBLE citer : absolus, `~/…`, `./…`, `../…`, ou relatifs avec un `/`
// ou une extension connue, avec un suffixe `:ligne[:colonne]` facultatif (gardé dans la chaîne). Dans le texte comme
// dans un `codespan` (le texte brut contient les accents graves). Ce n'est qu'une liste de candidats : c'est le serveur
// du module `documents` qui décide de ce qui est ouvrable ; ce qu'il refuse reste du texte. Un début de chemin ne
// colle jamais à un caractère de chemin, ni à `:` (une URL `https://…` n'est pas prise). Dédoublonnés, 20 au plus,
// 1 024 caractères au plus chacun.
const EXTENSIONS_CITEES = new Set(['md', 'markdown', 'txt', 'log', 'json', 'yaml', 'yml', 'csv', 'tsv', 'toml', 'ini', 'xml', 'html', 'htm', 'css', 'js', 'mjs', 'ts', 'tsx', 'jsx', 'py', 'rs', 'go', 'sh', 'sql', 'diff', 'patch', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'pdf', 'docx', 'xlsx', 'xlsm', 'pptx']);
const SEG = '[A-Za-z0-9_@+~-][A-Za-z0-9._@+~-]*';
const RE_CHEMIN = new RegExp(`(?<![A-Za-z0-9._@+~/:-])((?:~/|\\./|\\.\\./|/)?(?:${SEG}/)*${SEG})(:\\d{1,7}(?::\\d{1,7})?)?`, 'g');
export const MAX_CANDIDATS = 20;
export function cheminsCandidats(texte: string): string[] {
  const vus = new Set<string>();
  for (const m of texte.matchAll(RE_CHEMIN)) {
    const chemin = (m[1] as string).replace(/\.+$/, '');
    const suffixe = chemin === m[1] ? (m[2] ?? '') : '';
    const ext = /\.([A-Za-z0-9]+)$/.exec(chemin)?.[1]?.toLowerCase();
    // un nom nu sans extension connue (`cd`, `et/ou` sans point…) n'est pas un chemin ; avec un `/`, il faut au moins un point ou une racine
    const nu = !chemin.includes('/');
    if (nu ? !(ext && EXTENSIONS_CITEES.has(ext)) : !(chemin.startsWith('/') || chemin.startsWith('~/') || chemin.startsWith('./') || chemin.startsWith('../') || chemin.split('/').some((s) => s.includes('.') && s.length > 1))) continue;
    const c = chemin + suffixe;
    if (c.length > 1024 || vus.has(c)) continue;
    vus.add(c);
    if (vus.size >= MAX_CANDIDATS) break;
  }
  return [...vus];
}

// Citation déposée dans la saisie par un lien `#maire/citer/<texte encodé>` (« Répondre » d'une
// autre section) : le texte décodé, coupé à 1 000 caractères, en citation markdown (`> ` devant
// chaque ligne, puis une ligne vide). Toute autre forme, un texte vide ou un `%` invalide → null.
const CITATION_MAX = 1000;
export function citationDepuis(hash: string): string | null {
  const m = /^#maire\/citer\/(.+)$/s.exec(hash);
  if (!m) return null;
  let t: string;
  try {
    t = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  t = Array.from(t).slice(0, CITATION_MAX).join('').trimEnd();
  if (!t.trim()) return null;
  return t.split('\n').map((l) => (l.trim() ? `> ${l}` : '>')).join('\n') + '\n\n';
}

// Le lien que fabrique la barre sous une réponse : même forme que « Répondre » d'une note du coin
// (modules/planches/web/cadre.ts), coupé à CITATION_MAX caractères avant l'encodage.
export const lienCiter = (texte: string): string => `#maire/citer/${encodeURIComponent(Array.from(texte).slice(0, CITATION_MAX).join(''))}`;

// La citation s'ajoute au brouillon, séparée par une ligne vide ; jamais envoyée d'ici.
export const ajouterCitation = (brouillon: string, citation: string): string => (brouillon ? brouillon + '\n\n' + citation : citation);

// Saisie : le mode que le texte annonce (`!` = shell du maire, `/` = commande) et, en mode shell, le
// mot `sudo` (pas de terminal interactif : il échouera). Sert aussi aux éléments en file (WI-4).
export function apercuSaisie(texte: string): { mode: 'shell' | 'commande' | null; sudo: boolean } {
  const t = texte.trimStart();
  const mode = t.startsWith('!') ? 'shell' : t.startsWith('/') ? 'commande' : null;
  return { mode, sudo: mode === 'shell' && /(^|[\s;&|(])sudo\b/.test(t.slice(1)) };
}

// `/cost` ouvre une boîte de dialogue qu'on ne ferme pas d'ici : le serveur la refuse (même motif que `REFUSEE`, copie voulue).
export const ouvreDialogue = (texte: string): boolean => /^\s*\/cost(\s|$)/.test(texte);

// Le serveur garde-t-il cet envoi dans la file du panneau ? Même règle que `Maire.envoyer` : une commande `!` ou `/`
// pendant un tour du maire, ou derrière d'autres. Sert à ne pas dessiner de bulle pour ce qui part plus tard.
export const partiraEnFile = (texte: string, repos: boolean, enFile: number): boolean => apercuSaisie(texte).mode !== null && (!repos || enFile > 0);

// Élément de la file du panneau (modifiable) et de celle de Claude Code (lecture seule), tels que `maire.etat` les publie.
export interface ElementPanneau {
  id: string;
  texte: string;
  ts: number;
  etat: 'attente' | 'envoi';
  erreur: string | null;
}
export interface ElementClaude {
  id: string; // c<rang>-<empreinte du texte> : la commande refuse un id qui vise désormais un autre message
  texte: string;
  origine: 'terminal' | 'panneau';
  ts: number;
  shell: boolean; // commande `!` : la CLI ne la reprend pas, elle part au prochain outil
}

// « modifier » ramène le texte dans le brouillon : tel quel si le brouillon est vide, sinon à la suite, après une ligne
// vide (rien ne se perd).
export const versBrouillon = (brouillon: string, texte: string): string => (brouillon.trim() ? `${brouillon.replace(/\s+$/, '')}\n\n${texte}` : texte);

// Nom accessible d'un bouton de la file : cite l'élément visé, tronqué.
export const libelleElement = (verbe: string, texte: string): string => {
  const t = texte.replace(/\s+/g, ' ').trim();
  return `${verbe} « ${t.length > 60 ? `${t.slice(0, 57)}…` : t} »`;
};

// ── Barre de gestes (#110) ─────────────────────────────────────────────────────────────────────────────────────
// Trois boutons, dans cet ordre, et eux seuls. Copie page de `GESTES` (maire.ts) : un essai garde les libellés égaux. Le serveur dit
// lesquels sont possibles (`gestes` de `maire.etat`) ; la page n'envoie jamais qu'un nom.
export type NomGeste = 'interrompre' | 'fond' | 'retour';
export const NOMS_GESTES: readonly NomGeste[] = ['interrompre', 'fond', 'retour'];
export const LIBELLES_GESTES: Record<NomGeste, string> = {
  interrompre: 'Interrompre',
  fond: 'Passer en tâche de fond',
  retour: 'Revenir en arrière',
};
// La commande d'un geste : « interrompre » garde la sienne, les deux autres passent par `maire.geste` avec leur seul nom.
export const commandeGeste = (nom: NomGeste): { commande: string; args: Record<string, string> } =>
  nom === 'interrompre' ? { commande: 'maire.interrompre', args: {} } : { commande: 'maire.geste', args: { nom } };
// Un geste est offert quand le serveur le publie ; un serveur d'avant (champ absent) n'en offre aucun.
export const gestePossible = (gestes: unknown, nom: NomGeste): boolean => Array.isArray(gestes) && gestes.includes(nom);

// Confirmation d'« interrompre » : Échap envoie aussitôt ce que Claude Code a en file (forme lue sur 2.1.322).
export const texteInterrompre = (enFile: number): string =>
  enFile ? `Interrompre le tour ? ${enFile === 1 ? 'Le message en file partira' : `Les ${enFile} messages en file partiront`} aussitôt.` : 'Interrompre le tour ?';

// ── Relance (#116) ─────────────────────────────────────────────────────────────────────────────────────────────
// « Relancer » : la session du maire repart par la seule route `kill` du superviseur ; le module garde la conversation si la ville la
// retrouve (non établi sur toutes les villes : le texte ne promet rien de plus). Le serveur dit l'état dans `maire.etat.relance` (champ
// omis au repos) ; la page n'invente rien : elle ne dit « revenue » que si le serveur le publie. Fonctions pures, jugées sous node.
export const LIBELLE_RELANCE = 'Relancer';
export const NOM_RELANCE = 'relancer la session de ce maire';
export type EtatRelance = 'demandée' | 'incertaine' | 'revenue' | 'pas revenue' | 'pas partie' | 'attente';
// `depuis` et `offert_a` : secondes de l'horloge du serveur (`Date.now() / 1000`).
export interface RelancePubliee {
  etat: EtatRelance;
  depuis: number;
  offert_a?: number;
}
const ETATS_RELANCE: readonly string[] = ['demandée', 'incertaine', 'revenue', 'pas revenue', 'pas partie', 'attente'];
// Ce qui vient du serveur est relu : un champ d'une autre forme n'est pas une relance.
export const relancePubliee = (r: unknown): RelancePubliee | null => {
  if (typeof r !== 'object' || r === null) return null;
  const { etat, depuis, offert_a } = r as { etat?: unknown; depuis?: unknown; offert_a?: unknown };
  if (typeof etat !== 'string' || !ETATS_RELANCE.includes(etat) || typeof depuis !== 'number') return null;
  return { etat: etat as EtatRelance, depuis, ...(typeof offert_a === 'number' ? { offert_a } : {}) };
};
const dans = (offertA: number | undefined, maintenant: number): number => (offertA === undefined ? 0 : Math.max(0, Math.ceil(offertA - maintenant)));
// Les mots de l'état (REQ-013), ou null quand il n'y a rien à dire (`attente` : seul le délai court encore). `maintenant` : l'horloge du serveur.
export const texteEtatRelance = (relance: RelancePubliee | null | undefined, maintenant: number): string | null => {
  if (!relance) return null;
  const n = dans(relance.offert_a, maintenant);
  const delai = n > 0 ? ` : le bouton sera de nouveau offert dans ${n} s ; vérifie le terminal` : ' : vérifie le terminal';
  switch (relance.etat) {
    case 'demandée':
      return 'relance demandée : en attente du retour';
    case 'incertaine':
      return 'réponse non reçue : la relance est peut-être partie ; vérifie le terminal';
    case 'revenue':
      return 'la session est revenue';
    case 'pas revenue':
      return `la session n’est pas revenue dans le délai${delai}`;
    case 'pas partie':
      return `la session n’a pas été vue repartir dans le délai${delai}`;
    default:
      return null;
  }
};
// #119 : la clé `relance` de ce maire est allumée seulement si le serveur publie `relance_permise: true`. Le champ absent veut dire « non permise »
// (jamais « offerte », contrairement à `relance`) ; `relanceOfferte` ne se juge qu'une fois la relance permise.
export const relancePermise = (m: { relance_permise?: unknown }): boolean => m.relance_permise === true;
// Le bouton est-il offert ? Jamais caché : s'il ne l'est pas, `pourquoi` le dit en mots (REQ-011).
export const relanceOfferte = (m: { sid: string | null; relance?: unknown }, maintenant: number): { offerte: boolean; pourquoi?: string } => {
  if (!m.sid) return { offerte: false, pourquoi: 'session du maire inconnue' };
  const r = relancePubliee(m.relance);
  if (r && (r.etat === 'demandée' || r.etat === 'incertaine')) return { offerte: false, pourquoi: texteEtatRelance(r, maintenant) ?? undefined };
  if (r && r.offert_a !== undefined && r.offert_a > maintenant) return { offerte: false, pourquoi: `de nouveau possible dans ${dans(r.offert_a, maintenant)} s` };
  return { offerte: true };
};
// Ce que la relance interrompt ou laisse en suspens, d'après l'état publié (REQ-012) : la confirmation prévient, elle ne bloque rien.
export const avertissementsRelance = (
  m: { question?: unknown; pending?: unknown; invite?: unknown; file?: { claude?: readonly unknown[] } | null },
  ctx: { travail: boolean; envois: number },
): string[] => {
  const a: string[] = [];
  if (ctx.travail) a.push('un tour est en cours, il sera coupé');
  if (ctx.envois > 0) a.push('un message est en cours d’envoi');
  if (m.question) a.push('une question attend ta réponse');
  if (m.pending || m.invite) a.push('une approbation attend ta réponse');
  const n = m.file?.claude?.length ?? 0;
  if (n > 0) a.push(`${n} message${n > 1 ? 's' : ''} en file chez le maire`);
  return a;
};
// La confirmation dit ce que la relance coûte et ne promet que l'établi (#120). Perdu : tout ce qui tourne chez le maire (tâches de fond,
// guets de workflow, commandes en arrière-plan). Établi : la reprise de la conversation (relevé sur une ville en service et sur une ville
// d'essai). Non établi : un message encore en file chez le maire au moment de la relance peut être perdu. Ni « garanti », ni « toujours ».
export const TEXTE_CONFIRMER_RELANCE =
  'Relancer la session de ce maire ? Le tour en cours est coupé, et tout ce qui tourne chez le maire est perdu : tâches de fond, guets de workflow, commandes en arrière-plan. La session repart et reprend sa conversation (relevé sur une ville en service et sur une ville d’essai) ; un message encore en file chez le maire au moment de la relance peut être perdu. Une fois la session revenue, le cockpit envoie au maire un message automatique qui le lui dit.';
const FIN_PERTE = 'commandes en arrière-plan';
// Le même texte, avec le nombre de tâches de fond que la page connaît déjà pour ce maire (`MaireVue.taches`, même source que `plurielTaches`) quand
// il est un entier ≥ 1. Compte nul, absent, non fini, négatif ou d'un autre type : aucun nombre n'est écrit (jamais « 0 tâche » dit comme établi).
export const texteConfirmerRelance = (compte?: unknown): string => {
  if (typeof compte !== 'number' || !Number.isSafeInteger(compte) || compte < 1) return TEXTE_CONFIRMER_RELANCE;
  const n = plurielTaches(compte);
  const connues = compte > 1 ? 'connues' : 'connue';
  return TEXTE_CONFIRMER_RELANCE.replace(FIN_PERTE, `${FIN_PERTE} (dont ${n} ${connues} du cockpit)`);
};

// ── Le maire a-t-il été prévenu ? (#120) ──────────────────────────────────────────────────────────────────────
// Le serveur publie `maire.etat.prevenu` (clé `relance` allumée et un message d'office armé seulement) : `{ etat, motif? }`, en mots fermés.
// La page le relit strictement (`=== `, listes copiées ici) : tout le reste n'affiche rien. Jamais le texte du message, l'heure ni un identifiant.
export type EtatPrevenu = 'en attente' | 'envoi en cours' | 'prévenu' | 'non prévenu';
export interface PrevenuPublie {
  etat: EtatPrevenu;
  motif?: string;
}
const ETATS_PREVENU: readonly string[] = ['en attente', 'envoi en cours', 'prévenu', 'non prévenu'];
// Copie de `MOTIFS_PREVENIR` de maire.ts (gardée égale par test/relance-page.test.ts).
export const MOTIFS_PREVENU: readonly string[] = [
  'attente d’une réponse',
  'message du user d’abord',
  'session changée',
  'délai dépassé',
  'échec d’envoi, vérifie le terminal',
  'relance incertaine',
  'retour non vu',
  'nouvelle relance',
];
export const prevenuPublie = (v: unknown): PrevenuPublie | null => {
  if (typeof v !== 'object' || v === null) return null;
  const { etat, motif } = v as { etat?: unknown; motif?: unknown };
  if (typeof etat !== 'string' || !ETATS_PREVENU.includes(etat)) return null;
  if (etat !== 'non prévenu') return { etat: etat as EtatPrevenu };
  if (typeof motif !== 'string' || !MOTIFS_PREVENU.includes(motif)) return null; // « non prévenu » sans motif connu : on ne devine pas
  return { etat: 'non prévenu', motif };
};
export const texteEtatPrevenu = (p: PrevenuPublie | null | undefined): string | null => {
  if (!p) return null;
  switch (p.etat) {
    case 'en attente':
      return 'le maire sera prévenu à son retour';
    case 'envoi en cours':
      return 'le maire est en train d’être prévenu';
    case 'prévenu':
      return 'le maire a été prévenu de la relance';
    case 'non prévenu':
      return `le maire n’a pas été prévenu (${p.motif ?? ''}) : écris-lui que sa session a été relancée`;
  }
};

// Complétion après `/` : les commandes dont le nom commence par le premier mot tapé, sans tenir
// compte de la casse, dans l'ordre du catalogue. Rien dès qu'un blanc suit le nom (arguments).
export interface EntreeCommande {
  nom: string;
  desc: string;
}
export function completer(liste: EntreeCommande[], texte: string, max = 8): EntreeCommande[] {
  const t = texte.trimStart();
  if (!t.startsWith('/') || /\s/.test(t)) return [];
  const debut = t.slice(1).toLowerCase();
  return liste.filter((c) => c.nom.toLowerCase().startsWith(debut)).slice(0, max);
}

// Touche pressée dans la saisie pendant que la liste est ouverte (`nb` entrées, `choix` = -1 tant
// que rien n'est choisi). `null` = la touche n'est pas pour la liste (Entrée sans choix envoie le
// texte). ↑ ↓ tournent ; Tab complète le choix, ou la première entrée ; Entrée lance le choix.
export type ActionListe = { choix: number } | { action: 'completer' | 'lancer'; choix: number } | { action: 'fermer'; choix: number };
export function toucheListe(e: { nb: number; choix: number }, touche: string): ActionListe | null {
  if (!e.nb) return null;
  switch (touche) {
    case 'ArrowDown':
      return { choix: (e.choix + 1) % e.nb };
    case 'ArrowUp':
      return { choix: e.choix <= 0 ? e.nb - 1 : e.choix - 1 };
    case 'Tab':
      return { action: 'completer', choix: Math.max(e.choix, 0) };
    case 'Enter':
      return e.choix < 0 ? null : { action: 'lancer', choix: e.choix };
    case 'Escape':
      return { action: 'fermer', choix: -1 };
    default:
      return null;
  }
}

// Rappel de l'historique (↑ ↓) : `rappel` est null hors rappel ; sinon `pos` est le rang dans la liste (0 = le plus récent)
// et `brouillon` le texte tapé avant la première ↑, rendu par le ↓ qui sort de la liste. La liste, du plus récent au plus
// ancien, vient de `maire.historique`.
export interface Rappel {
  pos: number;
  brouillon: string;
}
export interface NavigationHistorique {
  rappel: Rappel | null;
  texte: string;
  curseur: 'debut' | 'fin'; // où poser le curseur : au début après ↑ (la ↑ suivante reste sur la première ligne), à la fin après ↓
}

// Le curseur est-il sur la première, sur la dernière ligne ? Une sélection compte comme « ailleurs ».
export function lignesCurseur(texte: string, debut: number, fin: number): { premiere: boolean; derniere: boolean } {
  if (debut !== fin) return { premiere: false, derniere: false };
  return { premiere: !texte.slice(0, debut).includes('\n'), derniere: !texte.slice(debut).includes('\n') };
}

// ↑ recule seulement sur la première ligne et liste de complétion fermée ; ↓ avance, puis rend le brouillon, et ne sert
// qu'en rappel et sur la dernière ligne. `null` = la touche n'est pas pour l'historique (le navigateur la traite). Au plus
// ancien message, ↑ ne bouge plus mais reste prise : le curseur ne saute pas.
export function naviguer(
  e: { rappel: Rappel | null; texte: string; liste: string[] },
  touche: string,
  c: { premiereLigne: boolean; derniereLigne?: boolean; listeOuverte: boolean },
): NavigationHistorique | null {
  if (touche === 'ArrowUp') {
    if (c.listeOuverte || !c.premiereLigne || !e.liste.length) return null;
    const pos = e.rappel ? Math.min(e.rappel.pos + 1, e.liste.length - 1) : 0;
    return { rappel: { pos, brouillon: e.rappel ? e.rappel.brouillon : e.texte }, texte: e.liste[pos], curseur: 'debut' };
  }
  if (touche === 'ArrowDown') {
    if (!e.rappel || c.listeOuverte || c.derniereLigne === false) return null;
    if (e.rappel.pos === 0) return { rappel: null, texte: e.rappel.brouillon, curseur: 'fin' };
    const pos = e.rappel.pos - 1;
    return { rappel: { pos, brouillon: e.rappel.brouillon }, texte: e.liste[pos], curseur: 'fin' };
  }
  return null;
}

// ── Tâches de fond ────────────────────────────────────────────────────────────────────────────────────────────
// Textes du bloc « Tâches de fond » (taches.tsx). Les types reprennent `TacheVue` de ../taches.ts à la main : la partie web
// est compilée sans les types de Node, que cette lecture importe ; maire.test.ts vérifie que la vue du serveur leur est assignable.
export type Sorte = 'commande' | 'surveillance' | 'sous-agent' | 'workflow';
export type EtatTache = 'en_cours' | 'finie' | 'echouee' | 'arretee' | 'expiree' | 'perdue';
export interface TacheVue {
  id: string;
  sorte: Sorte;
  description: string;
  etat: EtatTache;
  debut: number; // ms
  fin?: number;
  code?: number;
  armements?: number;
  evenements?: number;
  dernier?: { texte: string; a: number };
  sortie?: string[];
  action?: { nom: string; desc: string } | null;
  agent?: string; // sous-agent : type d'agent
  modele?: string; // sous-agent : modèle
  actions?: number; // sous-agent : outils appelés, compte du serveur
  parent?: string; // sous-agent lancé par un sous-agent : l'identifiant du parent
}

export const LIBELLE_SORTE: Record<Sorte, string> = { commande: 'commande', surveillance: 'surveillance', 'sous-agent': 'sous-agent', workflow: 'workflow' };
export const SERIE_SORTE: Record<Sorte, string> = { commande: 's1', surveillance: 's2', 'sous-agent': 's3', workflow: 's4' };
export const SIGNE_ETAT: Record<EtatTache, string> = { en_cours: '●', finie: '✓', echouee: '✗', arretee: '■', expiree: '⏱', perdue: '?' };
export const MOT_ETAT: Record<EtatTache, string> = {
  en_cours: 'en cours',
  finie: 'finie',
  echouee: 'échouée',
  arretee: 'arrêtée',
  expiree: 'expirée',
  perdue: 'perdue',
};

// « 14 h 53 », heure locale du navigateur, deux chiffres.
export const heure = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')} h ${String(d.getMinutes()).padStart(2, '0')}`;
};

const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const enDuree = (t: TacheVue) => (t.fin != null ? ` en ${duree(Math.max(0, (t.fin - t.debut) / 1000))}` : '');

// Le mot d'état, avec son signe : la couleur ne porte jamais seule l'état (BR-003).
export function texteEtat(t: TacheVue): string {
  switch (t.etat) {
    case 'en_cours':
      return `${SIGNE_ETAT.en_cours} depuis ${heure(t.debut)}`;
    case 'finie':
      return `${SIGNE_ETAT.finie} ${t.code != null ? `code ${t.code}` : 'finie'}${enDuree(t)}`;
    case 'echouee':
      return t.code != null ? `${SIGNE_ETAT.echouee} code ${t.code}${enDuree(t)}` : `${SIGNE_ETAT.echouee} ${MOT_ETAT.echouee}`;
    case 'arretee':
    case 'expiree':
      return `${SIGNE_ETAT[t.etat]} ${MOT_ETAT[t.etat]}${t.fin != null ? ` à ${heure(t.fin)}` : ''}`;
    case 'perdue':
      return `${SIGNE_ETAT.perdue} ${MOT_ETAT.perdue}`;
    default:
      return ''; // forme inconnue d'un serveur plus récent : rien d'inventé
  }
}

// Âge d'une tâche en cours, pour le tic d'une seconde ; vide pour les autres.
export const ageTache = (t: TacheVue, maintenant: number): string => (t.etat === 'en_cours' ? duree(Math.max(0, (maintenant - t.debut) / 1000)) : '');

// Ce qu'une sorte ajoute sous la ligne : le suivi d'une surveillance, la dernière action d'un sous-agent.
// `desc` d'un sous-agent peut faire 2 000 caractères (ligneOutil) : coupé ici, à l'affichage.
export function texteDetail(t: TacheVue): string {
  if (t.sorte === 'surveillance' && t.armements != null && t.evenements != null) {
    const dernier = t.dernier ? ` · dernier à ${heure(t.dernier.a)} : ${t.dernier.texte}` : '';
    return `${pluriel(t.armements, 'armement')} · ${pluriel(t.evenements, 'événement')}${dernier}`;
  }
  if (t.sorte === 'sous-agent' && t.action) return `dernière action : ${t.action.nom} ${t.action.desc.slice(0, 200)}`.trim();
  return '';
}

// ── Conversation d'un sous-agent (gc-cockpit#66) ───────────────────────────────────────────────────────────────

// « type · modèle · N actions · durée » : les valeurs absentes sont omises, jamais inventées. La durée n'est ajoutée que
// là où le mot d'état n'en porte pas (en cours : âge de la ligne ; finie ou échouée avec code : « en X »).
export function ligneAgent(t: TacheVue): string {
  const sansDuree = t.etat === 'arretee' || t.etat === 'expiree' || t.etat === 'perdue' || (t.etat === 'echouee' && t.code == null);
  return [
    t.agent,
    t.modele,
    t.actions != null ? pluriel(t.actions, 'action') : '',
    sansDuree && t.fin != null ? duree(Math.max(0, (t.fin - t.debut) / 1000)) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

// Les sous-agents lancés par un sous-agent paraissent sous leur parent, quand il est dans la même liste ; sinon la ligne
// reste à la racine. L'ordre de la liste est gardé. Un lien de parenté qui boucle ne fait disparaître personne.
export interface NoeudTache {
  t: TacheVue;
  enfants: NoeudTache[];
}
export function arbre(liste: TacheVue[]): NoeudTache[] {
  const noeuds = new Map(liste.map((t) => [t.id, { t, enfants: [] as NoeudTache[] }]));
  const racines: NoeudTache[] = [];
  const rattaches = new Set<string>();
  // un enfant se rattache à son parent s'il est dans la liste et que cela ne referme pas une boucle
  const remonte = (id: string): boolean => {
    for (let x = noeuds.get(id)?.t.parent, n = 0; x !== undefined && n <= liste.length; x = noeuds.get(x)?.t.parent, n++) if (x === id) return true;
    return false;
  };
  for (const { t } of noeuds.values()) {
    const p = t.parent !== undefined && t.parent !== t.id ? noeuds.get(t.parent) : undefined;
    if (p && !remonte(t.id)) {
      p.enfants.push(noeuds.get(t.id)!);
      rattaches.add(t.id);
    }
  }
  for (const n of noeuds.values()) if (!rattaches.has(n.t.id)) racines.push(n);
  return racines;
}

// Adresse de la conversation d'un sous-agent : `#maire-agent/<id>`, rien d'autre ; l'identifiant a la forme que le serveur exige.
const RE_ID_AGENT = /^#maire-agent\/([A-Za-z0-9_-]{1,64})$/;
export const idSousAgent = (hash: string): string | null => RE_ID_AGENT.exec(hash)?.[1] ?? null;
export const lienSousAgent = (id: string): string => `#maire-agent/${id}`;

// Le titre du groupe replié des finis : leur total, et le fait que la liste est tronquée.
export const libelleFinis = (n: number, montres: number): string => `sous-agents finis de la session (${n})${n > montres ? ` (les ${montres} derniers)` : ''}`;

// Ce que la commande `maire.sous_agent` rend : une tranche déjà mise en tours (sans numéro : la page numérote).
export interface TrancheAgent {
  tours: Omit<Tour, 'n'>[];
  debut: number;
  fin: number;
  plus: boolean;
  consigne?: string;
}
export const MAX_TOURS_AGENT = 4000; // tours gardés par la page : au-delà, le suivi s'arrête (le serveur ne garde rien, la page seule retient)

// Ajoute une tranche aux tours déjà là. Les numéros n'ont qu'à ordonner : en queue, à la suite du dernier ; en tête
// (« voir plus haut »), avant le premier. `plein` : la page a atteint sa borne, le suivi n'ajoute plus.
export function fusionner(tours: Tour[], recu: Omit<Tour, 'n'>[], sens: 'avant' | 'apres'): { tours: Tour[]; plein: boolean } {
  if (sens === 'avant') {
    const base = (tours[0]?.n ?? 1) - recu.length;
    return { tours: [...recu.map((t, i) => ({ ...t, n: base + i })), ...tours], plein: false };
  }
  if (tours.length >= MAX_TOURS_AGENT) return { tours, plein: true };
  const base = (tours.at(-1)?.n ?? 0) + 1;
  const ajoutes = recu.slice(0, MAX_TOURS_AGENT - tours.length).map((t, i) => ({ ...t, n: base + i }));
  return { tours: [...tours, ...ajoutes], plein: tours.length + recu.length > MAX_TOURS_AGENT };
}

// Le suivi d'un agent en cours : tirer la suite à chaque tic tant qu'il tourne, plus une dernière fois après qu'il a
// fini (la fin arrive par `maire.taches`, parfois avant les dernières lignes). `etaitEnCours` : l'état au tic précédent,
// null au premier. Un agent déjà fini à l'ouverture ne demande aucun tirage (l'ouverture a tout lu).
export const tirerSuite = (etaitEnCours: boolean | null, enCours: boolean): boolean => enCours || etaitEnCours === true;

// Le dernier tour s'il est un message de l'agent en texte : « le résultat rendu au maire », mis en avant une fois fini.
export const resultatAgent = (tours: Tour[], enCours: boolean): Tour | undefined => {
  const t = tours.at(-1);
  return !enCours && t && t.role === 'assistant' && !t.tool && !t.sys && !t.cmd && t.text.trim() ? t : undefined;
};

// Le message que « Demander l'arrêt » envoie au maire : le cockpit ne tue rien.
export const messageArret = (t: Pick<TacheVue, 'description' | 'id'>): string => `Arrête la tâche de fond « ${t.description} » (${t.id}).`;

// Tâches en cours, pour le titre du bloc.
export const enCours = (ts: TacheVue[]): number => ts.filter((t) => t.etat === 'en_cours').length;

// ── Saisie : ligne d'état, menu « + », Ctrl+U ──────────────────────────────────────────────────────────────────
// Ligne sous la saisie : « travaille depuis 3 min · modèle · effort » ou « au repos · … ». `age` en secondes (horloge
// du serveur déjà ramenée à celle du navigateur) ; modèle et effort absents, vides ou illisibles sont omis, sans
// séparateur orphelin. Le remplissage du contexte n'y est pas : le transcript ne donne pas la taille de la fenêtre.
export function ligneEtat(travail: boolean, age: number | null, modele?: unknown, effort?: unknown): string {
  const base = travail ? (age != null ? `travaille depuis ${duree(Math.max(0, age))}` : 'travaille') : 'au repos';
  const mot = (x: unknown) => (typeof x === 'string' ? x.trim() : '');
  return [base, mot(modele), mot(effort)].filter(Boolean).join(' · ');
}

// Repère discret de la ligne d'état quand le superviseur de Gas City ne répond plus alors que le fil se lit dans le fichier de
// conversation : `source` et `api` sont publiés par le serveur (`api` : `injoignable` = pas de réponse, null = joignable, autre texte = panne où il répond).
export function reperSansSuperviseur(source: unknown, api: unknown): { texte: string; titre: string } | null {
  if (source !== 'fichier' || api !== 'injoignable') return null; // « flux muet », « HTTP 500 » : le superviseur répond, pas de repère
  return { texte: 'sans superviseur', titre: 'Le fil est lu dans le fichier de conversation du maire ; les boutons d’autorisation sont indisponibles : réponds dans le terminal du maire.' };
}

// Repère de la ligne d'état quand le suivi de Gas City reprend après une pause (#111) : `rafraichit` n'est publié que vrai, jamais à
// faux. Le mot est dans le texte du `role="status"` de la page, pas dans la seule couleur.
export function reperRafraichit(rafraichit: unknown): { texte: string; titre: string } | null {
  if (rafraichit !== true) return null;
  return { texte: 'fil en rafraîchissement', titre: 'Le suivi de Gas City reprend : le fil montré peut être en retard, il se met à jour dans un instant.' };
}

// Repère de la ligne d'état quand le module ne reconnaît pas la session tmux du maire (#113) : `terminal` est un des trois mots fermés
// du module, jamais un nom de session ni un texte d'erreur. Un mot inconnu (module en avance sur la page) ou un champ absent : rien.
const RAISONS_TERMINAL: Record<string, string> = {
  'variables-absentes': 'variables absentes de la session',
  'aucune-session': 'aucune session',
  'acces-en-echec': 'commande d’accès en échec',
};
export function reperTerminal(terminal: unknown): { texte: string; titre: string } | null {
  if (typeof terminal !== 'string' || !Object.hasOwn(RAISONS_TERMINAL, terminal)) return null;
  return {
    texte: 'terminal du maire injoignable',
    titre: `Le module ne reconnaît pas la session tmux du maire (${RAISONS_TERMINAL[terminal]}) : les gestes qui passent par le terminal sont refusés, les envois passent par Gas City. Il la reprend seul dès qu’elle porte ses variables.`,
  };
}

// Le menu « + » : « commandes / » pose `/` seulement dans une saisie vide (la palette s'ouvre sur ce `/`) ;
// « commandes ! » pose `!` au début d'une saisie sans préfixe, sans doubler un `!` ou un `/` déjà là ; « joindre » ne
// touche pas au texte (le navigateur ouvre le sélecteur de fichiers).
export function ouvrirMenu(action: 'joindre' | 'slash' | 'bang', saisie: string): { texte: string; joindre: boolean } {
  const t = saisie.trimStart();
  if (action === 'joindre') return { texte: saisie, joindre: true };
  if (action === 'slash') return { texte: saisie.trim() === '' ? '/' : saisie, joindre: false };
  return { texte: t.startsWith('!') || t.startsWith('/') ? saisie : '!' + saisie, joindre: false };
}

// Ctrl+U (joindre) : Ctrl seul avec la lettre ; Maj, Alt ou Méta en plus = un autre raccourci.
export const ctrlU = (e: { key: string; ctrlKey: boolean; shiftKey: boolean; altKey: boolean; metaKey: boolean }): boolean =>
  e.ctrlKey && !e.shiftKey && !e.altKey && !e.metaKey && e.key.toLowerCase() === 'u';

// ── Écran interactif du terminal du maire (#74) ─────────────────────────────────────────────────────────────────
// Ce que le sujet `ecran` publie (maire.ts, `vueDe`) : copie à la main.
export interface EcranVue {
  ouvert: boolean;
  lignes: string[];
  largeur: number;
  forme?: 'reconnue' | 'inconnue'; // #110 : seulement dans une vue ouverte ; « inconnue » = aucun texte ne se tape (touches nommées seulement)
}
export type SegmentEcran = { texte: string; lien?: string };

const RE_URL_ECRAN = /https?:\/\/[^\s]+/g;
const RE_FIN_URL = /[.,;:!?)\]}>'"]+$/;
const longueur = (x: string) => Array.from(x).length;
const lienValide = (u: string): boolean => {
  try {
    return ['http:', 'https:'].includes(new URL(u).protocol);
  } catch {
    return false;
  }
};

// Les liens http(s) d'un écran capturé, ligne par ligne. La CLI coupe elle-même un lien long en vrais sauts de ligne (relevé sur
// 2.1.322 : chaque morceau sauf le dernier fait EXACTEMENT la largeur du terminal, le suivant commence en colonne 0 sans espace) :
// un jeton d'URL qui va jusqu'au bout d'une ligne de la largeur exacte se rejoint au début de la ligne suivante, tant qu'elle commence
// sans espace. Une ligne plus courte que la largeur, ou un texte après l'URL, n'est jamais collé. Chaque morceau devient un lien vers
// l'adresse entière. Seuls http et https (adresse relue par `URL`) sont cliquables.
// ponytail: une ligne pleine largeur qui finit par une URL, suivie d'une ligne sans espace en tête qui n'est pas sa suite, serait
// collée à tort ; la largeur exacte est le seul indice que donne l'écran.
export function liensEcran(lignes: string[], largeur: number): SegmentEcran[][] {
  const marques: { debut: number; fin: number; lien: string }[][] = lignes.map(() => []);
  const pris: { debut: number; fin: number }[][] = lignes.map(() => []); // suites déjà rattachées à un lien de la ligne d'avant
  lignes.forEach((ligne, i) => {
    for (const m of ligne.matchAll(RE_URL_ECRAN)) {
      const debut = m.index;
      if (pris[i].some((p) => debut >= p.debut && debut < p.fin)) continue;
      let url = m[0];
      const morceaux = [{ i, debut, fin: debut + url.length }];
      let j = i;
      while (morceaux[morceaux.length - 1].fin === lignes[j].length && longueur(lignes[j]) === largeur && j + 1 < lignes.length && /^\S/.test(lignes[j + 1])) {
        const suite = /^\S+/.exec(lignes[j + 1])?.[0] ?? '';
        url += suite;
        j++;
        morceaux.push({ i: j, debut: 0, fin: suite.length });
        pris[j].push({ debut: 0, fin: suite.length });
      }
      const rogne = RE_FIN_URL.exec(url)?.[0].length ?? 0;
      if (rogne) {
        url = url.slice(0, -rogne);
        morceaux[morceaux.length - 1].fin -= rogne;
      }
      if (!lienValide(url)) continue;
      for (const p of morceaux) if (p.fin > p.debut) marques[p.i].push({ debut: p.debut, fin: p.fin, lien: url });
    }
  });
  return lignes.map((ligne, i) => {
    const segments: SegmentEcran[] = [];
    let reste = 0;
    for (const m of marques[i].sort((a, b) => a.debut - b.debut)) {
      if (m.debut > reste) segments.push({ texte: ligne.slice(reste, m.debut) });
      segments.push({ texte: ligne.slice(m.debut, m.fin), lien: m.lien });
      reste = m.fin;
    }
    if (reste < ligne.length || !segments.length) segments.push({ texte: ligne.slice(reste) });
    return segments;
  });
}

// Touche du navigateur → nom de touche de tmux (la liste fermée du serveur), ou null. Aucune combinaison avec Ctrl, Alt ou Méta.
export function toucheClavier(e: { key: string; shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean }): string | null {
  if (e.ctrlKey || e.altKey || e.metaKey) return null;
  const t: Record<string, string> = { ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Enter: 'Enter', Escape: 'Escape', Backspace: 'BSpace', ' ': 'Space' };
  if (e.key === 'Tab') return e.shiftKey ? 'BTab' : 'Tab';
  return t[e.key] ?? null;
}

// Ce que la page fait d'une touche pressée sur le `<pre>` de la vue (#110, BR-26) : rien si ce n'est pas le `<pre>` lui-même qui a le
// focus, rien pour une combinaison (Ctrl+C copie), Tab et Maj+Tab laissent le focus quitter la vue ; une touche tenue (`repeat`) est
// avalée sans rien envoyer (pas de rafale d'Échap ni de flèches). Rend le nom de la touche envoyée, ou null.
export function toucheEnvoyee(e: {
  key: string;
  shiftKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
  repeat?: boolean;
  target: unknown;
  currentTarget: unknown;
  preventDefault: () => void;
}): string | null {
  if (e.target !== e.currentTarget) return null; // un lien ou un bouton garde sa touche
  const t = toucheClavier(e);
  if (!t || t === 'Tab' || t === 'BTab') return null;
  e.preventDefault();
  return e.repeat ? null : t;
}

// Texte à taper : sans caractère de contrôle (le serveur les refuse ; un collage multiligne devient une ligne), borné à 4 096.
export const texteATaper = (t: string): string => Array.from(t.replace(/[\x00-\x1f\x7f-\x9f]+/g, ' ')).slice(0, 4096).join('');

// Signature d'un écran (sa première et sa dernière ligne non vides : titre et pied) : « fermer la vue » ne la rouvre pas à chaque
// capture, seulement quand c'est un autre écran.
export function signatureEcran(lignes: string[]): string {
  const l = lignes.map((x) => x.trim()).filter(Boolean);
  return `${l[0] ?? ''}\n${l[l.length - 1] ?? ''}`;
}
