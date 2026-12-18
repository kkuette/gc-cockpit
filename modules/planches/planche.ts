// Planches : visuels HTML publiés par le maire, commentés par le user. Bibliothèque du module
// et CLI du maire, mêmes commandes, arguments, sorties et dossier d'état que le planche.py du
// cockpit d'origine (les consignes du maire s'en servent ; ses planches et leurs fils se lisent
// tels quels).
//
// Une planche = <racine>/<id>/ : planche.html (fichier autonome : SVG, tableaux, styles et
// scripts en ligne ; le cockpit le sert sous CSP sandbox, sans aucune ressource externe),
// meta.json (id, titre, création, publication, révision, en secondes epoch) et fil.jsonl (une
// ligne par message : auteur user|maire, texte, ancres, ts, rev = la révision commentée ; les lignes
// d'avant la sélection multiple portent une seule « ancre », relue comme une liste). Un commentaire du
// user ouvre un fil (`fil` : 8 chiffres hexadécimaux) ; une réponse du maire y est rattachée par le
// même `fil` ; sans `fil`, un message est du fil « général » (toute ligne d'avant les fils). Résoudre
// ou rouvrir un fil ajoute une ligne d'événement `{e:"resolu", fil, resolu, par, ts}` au même
// fichier : sans `auteur`, un ancien code l'ignore. Le dossier reste au user (700, fichiers 600),
// hors de tout dépôt, et ne sort jamais de la machine.
//
// Historique : republier archive la révision qui s'en va dans versions/<rev>.html, et
// versions/meta.json en liste les entrées ({rev, ts, titre}), les plus récentes d'abord ; au plus
// MAX_VERSIONS, la plus ancienne part au-delà. planche.html et meta.json restent la révision
// courante, comme avant : une planche sans versions/ (publiée avant) se lit sans rien changer.
//
// Le coin du maire : les notes rapides du maire vivent dans <racine>/<planche épinglée>/notes.jsonl,
// une ligne par événement (ajout ou retrait), écrite en une seule fois ; la planche épinglée est
// `planches.aujourdhui` de la config de l'instance (défaut « aujourdhui »).
//
// Usage :
//   planche.ts publier FICHIER.html --titre "…" [--id ID | --coin] [--maire PROJET/MAIRE] [--description "…"] [--icone MOT] [--style propre|cockpit]
//                                                           sans --id : AAAAMMJJ-HHMMSS-xxxxxx, jamais une planche existante ; republier un id remplace le visuel, garde le fil, les révisions,
//                                                           la description, l'icône, le style et l'épinglage ; `--style propre`
//                                                           ne donne à la planche ni les jetons ni la base du cockpit (voir serveur.ts)
//   planche.ts versions ID                                  les révisions, la courante d'abord
//   planche.ts restaurer ID REV                             republie l'ancienne révision REV comme nouvelle révision
//   planche.ts epingler ID                                  en tête de la galerie ; desepingler ID la remet à sa place
//   planche.ts repondre ID [--fil FIL] TEXTE                réponse du maire (dans le fil FIL, sinon générale ; TEXTE « - » = stdin)
//   planche.ts resoudre ID FIL                              marque le fil résolu (replié dans le cockpit)
//   planche.ts rouvrir ID FIL                               rouvre un fil résolu
//   planche.ts lister
//   planche.ts fil ID                                       les messages, regroupés par fil
//   planche.ts note TEXTE [--maire PROJET/MAIRE]            note du maire au coin (TEXTE « - » = stdin)
//   planche.ts note --lister [--maire PROJET/MAIRE]         les notes vivantes, la plus récente en tête
//   planche.ts note --retirer ID [--maire PROJET/MAIRE]
//   planche.ts etat ID                                      l'état de la planche (cases, choix, champs), en JSON
//   planche.ts etat ID --vider                              efface cet état
//
// Plusieurs maires (#94) : quand la config de l'instance en liste au moins deux (clé `projets`), `publier` et `note` prennent
// le maire de la session (`$GC_AGENT`, puis `$GC_TEMPLATE`, rapprochés du `modele` des maires : maires.ts) ou `--maire
// <projet>/<maire>` ; `publier` écrit `maire` dans meta.json, `note` agit sur le coin de ce maire (planche `coin-<n>-<projet>-<maire>`
// pour tout maire autre que le premier, qui garde `planches.aujourdhui`) ; `publier --coin` publie sur ce coin. Rien ne désigne un
// maire, ou plusieurs : code 1, rien d'écrit, la liste des identités est donnée. Avec un seul maire, rien ne change (aucune clé).
import { randomBytes } from 'node:crypto';
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { iconeValide, NOMS_ICONES } from './icones.ts';
import { cheminsInstance, type Disque } from './lieu.ts';
import { connue, decouper, deSession, identites, plusieurs, premier, projetsDeConfig, RE_IDENTITE } from './maires.ts';
import { ancrePropre, type Commentaire, libelle, MAX_ANCRE, MAX_LOT, MAX_MESSAGE, MAX_POINTS, MAX_TEXTE, pointsPropres, RE_FIL } from './commentaire.ts';
import { grouper, pastilles } from './fils.ts';
import { cleValide, controleEtat, type Etat, etatPropre, etatVide, valeurValide, type Valeur } from './etat.ts';

// Définis dans commentaire.ts (partagé avec le navigateur) ; réexportés pour les importeurs d'ici.
export { ancrePropre, libelle, MAX_ANCRE, MAX_LOT, MAX_MESSAGE, MAX_POINTS, MAX_TEXTE, pointsPropres, RE_FIL };

export const RE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
export const MAX_HTML = 8 << 20;
export const MAX_VERSIONS = 50; // révisions gardées par planche, hors la courante
export const MAX_FIL = 200; // messages par planche rendus au cockpit
export const MAX_DESCRIPTION = 200; // caractères de la description d'une carte de la galerie
export const MAX_NOTE = 2000; // caractères d'une note du coin
export const MAX_NOTES_VUE = 50; // notes rendues au cockpit ; les autres sont comptées
export const RE_NOTE = /^[0-9a-f]{8}$/;
const RE_CTRL = /[\x00-\x1f\x7f]+/g;
const RE_CTRL_NOTE = /[\x00-\x09\x0b-\x1f\x7f]/g; // tous les contrôles sauf le retour à la ligne

export interface Meta {
  id: string;
  titre: string;
  cree: number;
  maj: number;
  rev: number;
  description?: string; // une ligne, MAX_DESCRIPTION au plus
  icone?: string; // un mot de ICONES (icones.ts)
  style?: 'propre'; // sans les jetons ni la base du cockpit ; la clé est absente pour le style `cockpit` (défaut)
  epinglee?: true; // en tête de la galerie ; la planche de `planches.aujourdhui` l'est toujours (lister)
  maire?: string; // identité `<projet>/<maire>` du maire de la planche ; écrite seulement quand l'instance a plusieurs maires (#94)
}
export interface Message {
  auteur: 'user' | 'maire';
  texte: string;
  ts: number;
  rev?: number; // révision de la planche commentée (absente des messages d'avant l'historique)
  ancres?: string[];
  lot?: { rang: number; taille: number }; // entrée d'un envoi groupé : rang (1…taille) dans le lot
  fil?: string; // le fil de ce message ; absent = fil « général »
}
export interface Version {
  rev: number;
  ts: number; // publication de cette révision, en secondes epoch
  titre: string;
}
export interface Planche extends Meta {
  fil: Message[];
  resolus?: string[]; // ids des fils résolus (absent quand aucun)
}
export interface Note {
  id: string;
  texte: string;
  ts: number;
}
export interface Coin {
  id: string;
  planche: Meta | null;
  reponse?: Message;
  pastilles: [string, string, string][]; // fils ouverts de la planche, pour les pastilles du cadre (fils.ts)
  notes: Note[];
  autres: number;
}

function dossier(racine: string, id: unknown): string {
  if (typeof id !== 'string' || !RE_ID.test(id)) throw new Error(`id invalide (attendu ${RE_ID.source}) : ${JSON.stringify(id)}`);
  return join(racine, id);
}

// Dossier d'état, racine et dossier de la planche : au user seul.
function dossierAuUser(racine: string, d: string): void {
  for (const x of [dirname(racine), racine, d]) {
    mkdirSync(x, { recursive: true, mode: 0o700 });
    chmodSync(x, 0o700);
  }
}

// Dossier d'état et racine des planches, sans dossier de planche : au user seul.
function racineAuUser(racine: string): void {
  for (const x of [dirname(racine), racine]) {
    mkdirSync(x, { recursive: true, mode: 0o700 });
    chmodSync(x, 0o700);
  }
}

// Des lignes JSON ajoutées en une seule écriture : jamais entrelacées entre le cockpit et la CLI,
// et jamais la moitié d'un lot.
function ajouterLigne(chemin: string, ...valeurs: unknown[]): void {
  const fd = openSync(chemin, 'a', 0o600);
  try {
    writeSync(fd, valeurs.map((v) => JSON.stringify(v) + '\n').join(''));
  } finally {
    closeSync(fd);
  }
}

// Écriture atomique, mode 600.
function ecrire(chemin: string, data: string | Uint8Array): void {
  const tmp = `${chemin}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, chemin);
}

function lireMeta(d: string): Meta | null {
  try {
    const m: unknown = JSON.parse(readFileSync(join(d, 'meta.json'), 'utf8'));
    return m && typeof m === 'object' && !Array.isArray(m) ? (m as Meta) : null;
  } catch {
    return null;
  }
}

// meta.json d'une planche, ou null (id invalide ou planche absente).
export function meta(racine: string, id: string): Meta | null {
  try {
    return lireMeta(dossier(racine, id));
  } catch {
    return null;
  }
}

const descriptionPropre = (v: unknown): string => (typeof v === 'string' ? v.replace(RE_CTRL, ' ').trim().slice(0, MAX_DESCRIPTION) : '');

// Les champs facultatifs d'un meta.json, revalidés : un fichier édité à la main n'entre pas tel quel.
function facultatifs(m: Partial<Meta> | null): Pick<Meta, 'description' | 'icone' | 'epinglee'> {
  const description = descriptionPropre(m?.description);
  const icone = iconeValide(m?.icone);
  return { ...(description ? { description } : {}), ...(icone ? { icone } : {}), ...(m?.epinglee === true ? { epinglee: true as const } : {}) };
}

// Le maire d'une méta : son identité si elle a la forme d'une identité, sinon rien (une valeur éditée à la main se lit comme absente).
export const maireDeMeta = (m: Partial<Meta> | null | undefined): string | undefined => (typeof m?.maire === 'string' && RE_IDENTITE.test(m.maire) ? m.maire : undefined);

// Le coin d'un maire (D-5) : `epinglee` pour le premier maire (ou quand l'instance n'en a qu'un), sinon `coin-<n>-<projet>-<maire>`,
// où <n> est la longueur de l'id du projet : la dérivation est injective (on sait où finit le projet), conforme à RE_ID et de
// 57 caractères au plus.
export function idCoin(epinglee: string, identite: string, toutes: readonly string[]): string {
  if (toutes.length < 2 || identite === toutes[0]) return epinglee;
  const d = decouper(identite);
  if (!d) throw new Error('identité de maire invalide');
  return `coin-${d.projet.length}-${d.projet}-${d.maire}`;
}

// Styles d'une planche : `cockpit` (défaut, clé absente de meta.json) ou `propre`. Une valeur inconnue d'un
// meta.json édité à la main se lit comme `cockpit`.
export const STYLES = ['cockpit', 'propre'] as const;
export const styleDe = (m: Partial<Meta> | null | undefined): 'propre' | undefined => (m?.style === 'propre' ? 'propre' : undefined);

const deux = (n: number) => String(n).padStart(2, '0');
const horodatage = (d = new Date()) =>
  `${d.getFullYear()}${deux(d.getMonth() + 1)}${deux(d.getDate())}-${deux(d.getHours())}${deux(d.getMinutes())}${deux(d.getSeconds())}`;

// Identifiant généré (publication sans --id) : AAAAMMJJ-HHMMSS-xxxxxx, la date et l'heure lisibles en tête puis six
// hexadécimaux tirés au hasard. Deux publications de la même seconde (deux maires, deux sessions) ne partagent donc plus
// d'identifiant ; les identifiants d'avant (AAAAMMJJ-HHMMSS, ou donnés par --id) restent valides (RE_ID).
export const TIRAGES_MAX = 5;
export const RE_ID_GENERE = /^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$/;

// Réserve un identifiant libre sous `racine` en créant son dossier de façon exclusive (mkdir sans `recursive` : EEXIST si
// le dossier existe déjà, atomique y compris entre deux processus). Un tirage qui tombe sur un dossier existant, ou hors de
// la forme RE_ID, est perdu et on tire de nouveau, TIRAGES_MAX fois au plus ; ensuite la publication est refusée plutôt que
// de devenir la révision d'une planche existante. `tirer` ne sert qu'aux essais. Un dossier réservé dont la publication
// tombe en panne avant meta.json reste vide : `lister` l'ignore (pas de meta.json, pas de planche).
export function reserverId(racine: string, quand: Date = new Date(), tirer: () => string = () => randomBytes(3).toString('hex')): string {
  racineAuUser(racine);
  for (let i = 0; i < TIRAGES_MAX; i++) {
    const pid = `${horodatage(quand)}-${tirer()}`;
    if (!RE_ID.test(pid)) continue;
    try {
      mkdirSync(join(racine, pid), { mode: 0o700 });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw e;
    }
    chmodSync(join(racine, pid), 0o700);
    return pid;
  }
  throw new Error(`publication refusée : aucun identifiant libre après ${TIRAGES_MAX} tirages (donner --id)`);
}

const quand = (s: number, secondes = false) => {
  const d = new Date(s * 1000);
  const h = `${d.getFullYear()}-${deux(d.getMonth() + 1)}-${deux(d.getDate())} ${deux(d.getHours())}:${deux(d.getMinutes())}`;
  return secondes ? `${h}:${deux(d.getSeconds())}` : h;
};

// Les révisions archivées de la planche d, la plus récente d'abord. Lecture défensive : un fichier
// absent ou illisible, une entrée de forme inconnue ou en double → ignoré (une planche d'avant
// l'historique n'a pas de versions/).
function lireVersions(d: string): Version[] {
  let brut: unknown;
  try {
    brut = JSON.parse(readFileSync(join(d, 'versions', 'meta.json'), 'utf8'));
  } catch {
    return [];
  }
  const vus = new Set<number>();
  const sortie: Version[] = [];
  for (const v of Array.isArray(brut) ? brut : []) {
    const { rev, ts, titre } = (v ?? {}) as Record<string, unknown>;
    if (!Number.isInteger(rev) || (rev as number) < 1 || vus.has(rev as number) || typeof ts !== 'number' || typeof titre !== 'string') continue;
    vus.add(rev as number);
    sortie.push({ rev: rev as number, ts, titre });
  }
  return sortie.sort((a, b) => b.rev - a.rev);
}

export const RE_REV = /^[1-9][0-9]{0,8}$/;

// Les révisions archivées de la planche `id` ([] si l'id est invalide ou la planche sans historique).
export function versions(racine: string, id: string): Version[] {
  try {
    return lireVersions(dossier(racine, id));
  } catch {
    return [];
  }
}

// Publie (ou republie) une planche → meta. La révision qui s'en va est d'abord archivée, puis le
// HTML, puis meta.json : quand la veille du cockpit voit meta bouger, le visuel est là.
// Description, icône et épinglage non donnés sont gardés tels quels ; une description vide ou une
// icône vide les retire ; un mot d'icône inconnu est ignoré (l'icône d'avant reste). Le style non donné est
// gardé ; `cockpit` retire la clé ; toute autre valeur est refusée (rien n'est publié). Le maire (identité) non donné est
// gardé ; donné, il remplace celui d'avant ; une valeur hors forme est refusée.
export function publier(
  racine: string,
  html: Uint8Array,
  titre: string | undefined,
  id?: string,
  options: { description?: string; icone?: string; style?: string; maire?: string; sansMaire?: boolean; tirer?: () => string } = {}, // `tirer` : essais seulement, la CLI ne le passe jamais
): Meta {
  const t = (titre ?? '').replace(RE_CTRL, ' ').trim().slice(0, 200);
  if (!t) throw new Error('titre vide');
  if (options.style !== undefined && !(STYLES as readonly string[]).includes(options.style)) throw new Error(`style inconnu « ${options.style} » ; styles : ${STYLES.join(' ')}`);
  if (options.maire !== undefined && !RE_IDENTITE.test(options.maire)) throw new Error('maire invalide (attendu <projet>/<maire>)');
  if (html.length > MAX_HTML) throw new Error(`planche trop lourde (${html.length} o > ${MAX_HTML})`);
  // Avec `id` : republier cet id (révision suivante). Sans : un identifiant neuf et réservé, jamais une planche existante.
  // Toutes les vérifications ci-dessus passent avant la réservation : un refus ne crée aucun dossier.
  let pid: string;
  let d: string;
  if (id) {
    pid = id;
    d = dossier(racine, pid);
    dossierAuUser(racine, d);
  } else {
    pid = reserverId(racine, new Date(), options.tirer);
    d = join(racine, pid);
  }
  const maintenant = Date.now() / 1000;
  const ancien = lireMeta(d);
  const gardes = facultatifs(ancien);
  const { description, icone, epinglee } = gardes;
  const nouvelle = options.description === undefined ? description : descriptionPropre(options.description) || undefined;
  const mot = options.icone === undefined ? icone : options.icone.trim() === '' ? undefined : (iconeValide(options.icone) ?? icone);
  const style = options.style === undefined ? styleDe(ancien) : styleDe({ style: options.style as Meta['style'] });
  // non donné : la clé d'avant est gardée (restaurer aussi) ; `sansMaire` (CLI à un seul maire) : jamais recopiée (F-8)
  const maire = options.sansMaire ? undefined : (options.maire ?? maireDeMeta(ancien));
  const m: Meta = {
    id: pid,
    titre: t,
    cree: ancien?.cree ?? maintenant,
    maj: maintenant,
    rev: Number(ancien?.rev ?? 0) + 1,
    ...(nouvelle ? { description: nouvelle } : {}),
    ...(mot ? { icone: mot } : {}),
    ...(style ? { style } : {}),
    ...(epinglee ? { epinglee } : {}),
    ...(maire ? { maire } : {}),
  };
  archiver(d, ancien);
  ecrire(join(d, 'planche.html'), html);
  ecrire(join(d, 'meta.json'), JSON.stringify(m));
  return m;
}

// Range la révision courante `ancien` dans versions/ avant qu'une nouvelle la remplace. Sans
// planche.html lisible ou sans numéro de révision valable, il n'y a rien à garder. Une panne ici
// n'empêche pas la publication : l'archive est un confort, jamais une condition.
function archiver(d: string, ancien: Meta | null): void {
  const rev = Number(ancien?.rev);
  if (!ancien || !Number.isInteger(rev) || rev < 1) return;
  try {
    const html = readFileSync(join(d, 'planche.html'));
    const dv = join(d, 'versions');
    mkdirSync(dv, { recursive: true, mode: 0o700 });
    chmodSync(dv, 0o700);
    ecrire(join(dv, `${rev}.html`), html);
    const gardees = [{ rev, ts: Number(ancien.maj) || 0, titre: String(ancien.titre ?? '') }, ...lireVersions(d).filter((v) => v.rev !== rev)].sort((a, b) => b.rev - a.rev);
    ecrire(join(dv, 'meta.json'), JSON.stringify(gardees.slice(0, MAX_VERSIONS)));
    for (const v of gardees.slice(MAX_VERSIONS)) rmSync(join(dv, `${v.rev}.html`), { force: true });
  } catch {
    /* pas d'archive cette fois */
  }
}

// Republie l'ancienne révision `rev` (titre compris) comme nouvelle révision : rien ne s'efface, la
// révision courante part elle-même dans l'historique.
export function restaurer(racine: string, id: string, rev: number): Meta {
  const d = dossier(racine, id);
  const m = lireMeta(d);
  if (!m) throw new Error(`planche inconnue : ${id}`);
  if (rev === m.rev) throw new Error(`la révision ${rev} est déjà la courante`);
  const v = lireVersions(d).find((x) => x.rev === rev);
  if (!v) throw new Error(`révision inconnue : ${rev}`);
  let html: Buffer;
  try {
    html = readFileSync(join(d, 'versions', `${rev}.html`));
  } catch {
    throw new Error(`révision ${rev} illisible`);
  }
  return publier(racine, html, v.titre, id);
}

// Révision courante de la planche d (undefined si meta.json n'en donne pas de valable) ; planche
// inconnue → erreur. Chaque message du fil porte celle qu'il commente.
function revCourante(d: string, id: string): number | undefined {
  const m = lireMeta(d);
  if (!m) throw new Error(`planche inconnue : ${id}`);
  return Number.isInteger(m.rev) && m.rev >= 1 ? m.rev : undefined;
}

// Épingle (ou désépingle) une planche : la clé `epinglee` de son meta.json, sans toucher ni à la
// révision ni à la date de publication. Rien n'est réécrit si l'état voulu est déjà là.
export function epingler(racine: string, id: string, oui: boolean): Meta {
  const d = dossier(racine, id);
  const m = lireMeta(d);
  if (!m) throw new Error(`planche inconnue : ${id}`);
  if ((m.epinglee === true) === oui) return m;
  const n: Meta = { ...m, epinglee: true };
  if (!oui) delete n.epinglee;
  ecrire(join(d, 'meta.json'), JSON.stringify(n));
  return n;
}

// Un message au fil : une ligne ajoutée en une seule écriture, jamais entrelacée entre le
// cockpit et la CLI.
// `f` rattache le message à un fil : connu, c'est une réponse ; inconnu, il l'ouvre (le user seul, avec la
// révision commentée) ; sans lui, le message est du fil « général ».
export function ajouter(racine: string, id: string, auteur: string, texte: unknown, ancres: string[] = [], f?: string): Message {
  const d = dossier(racine, id);
  const rev = revCourante(d, id);
  if (auteur !== 'user' && auteur !== 'maire') throw new Error('auteur : user ou maire');
  if (typeof texte !== 'string' || !texte.trim() || texte.length > MAX_TEXTE) throw new Error('texte vide ou trop long');
  if (f !== undefined) {
    if (!RE_FIL.test(f)) throw new Error(`fil invalide : ${String(f).slice(0, 64)}`);
    if (auteur !== 'user' && !fil(racine, id).some((x) => x.fil === f)) throw new Error(`fil inconnu : ${f}`);
  }
  const m: Message = { auteur, texte: texte.trim(), ts: Date.now() / 1000, ...(rev ? { rev } : {}), ...(ancres.length ? { ancres } : {}), ...(f ? { fil: f } : {}) };
  ajouterLigne(join(d, 'fil.jsonl'), m);
  return m;
}

// Les commentaires d'un lot au fil : une entrée par commentaire, dans l'ordre, avec son rang et la
// taille du lot, en UNE écriture (le fil ne montre jamais la moitié d'un lot). Mêmes contrôles
// qu'`ajouter` pour chaque entrée, faits avant d'écrire.
export function ajouterLot(racine: string, id: string, auteur: string, cs: Commentaire[]): Message[] {
  const d = dossier(racine, id);
  const rev = revCourante(d, id);
  if (auteur !== 'user' && auteur !== 'maire') throw new Error('auteur : user ou maire');
  if (!cs.length || cs.length > MAX_LOT) throw new Error(`lot : de 1 à ${MAX_LOT} commentaires`);
  const ts = Date.now() / 1000;
  const pris = new Set(fil(racine, id).flatMap((m) => (m.fil ? [m.fil] : [])));
  const ms = cs.map((c, i): Message => {
    if (typeof c.texte !== 'string' || !c.texte.trim() || c.texte.length > MAX_TEXTE) throw new Error('texte vide ou trop long');
    const ancres = pointsPropres(c.ancres);
    if (c.fil !== undefined && (!RE_FIL.test(c.fil) || pris.has(c.fil))) throw new Error('fil invalide ou déjà ouvert');
    if (c.fil) pris.add(c.fil);
    return {
      auteur,
      texte: c.texte.trim(),
      ts,
      ...(rev ? { rev } : {}),
      ...(ancres.length ? { ancres } : {}),
      lot: { rang: i + 1, taille: cs.length },
      ...(c.fil ? { fil: c.fil } : {}),
    };
  });
  ajouterLigne(join(d, 'fil.jsonl'), ...ms);
  return ms;
}

// L'état d'une planche (cases, choix, champs) : <id>/etat.json, au user seul. Republier n'y touche pas.
// Relecture tolérante : fichier absent, illisible ou entrée invalide → ce qui reste valide ({} au pire).
export function lireEtat(racine: string, id: string): Etat {
  try {
    return etatPropre(JSON.parse(readFileSync(join(dossier(racine, id), 'etat.json'), 'utf8')));
  } catch {
    return etatVide();
  }
}

// Une clé de plus (ou remplacée) : l'état entier est contrôlé, puis écrit en UNE fois (atomique).
// Une écriture refusée laisse le fichier tel quel. → l'état accepté.
export function ecrireEtat(racine: string, id: string, cle: unknown, valeur: unknown): Etat {
  const d = dossier(racine, id);
  if (!lireMeta(d)) throw new Error(`404 planche inconnue : ${id}`);
  if (!cleValide(cle) || !valeurValide(valeur)) {
    throw new Error(`400 ${controleEtat({ [String(cle)]: valeur }) ?? 'clé ou valeur invalide'}`);
  }
  const etat = Object.assign(etatVide(), lireEtat(racine, id));
  etat[cle] = valeur as Valeur;
  const raison = controleEtat(etat);
  if (raison) throw new Error(`400 ${raison}`);
  ecrire(join(d, 'etat.json'), JSON.stringify(etat));
  return etat;
}

// Efface l'état (le fichier). Une planche sans état reste sans état.
export function viderEtat(racine: string, id: string): void {
  const d = dossier(racine, id);
  if (!lireMeta(d)) throw new Error(`planche inconnue : ${id}`);
  rmSync(join(d, 'etat.json'), { force: true });
}

const rangValide = (l: unknown): l is { rang: number; taille: number } => {
  const { rang, taille } = (l ?? {}) as Record<string, unknown>;
  return Number.isInteger(rang) && Number.isInteger(taille) && (rang as number) >= 1 && (rang as number) <= (taille as number) && (taille as number) <= MAX_LOT;
};

// Le fil.jsonl lu de bout en bout : les messages, et les ids des fils résolus (le dernier événement
// d'un fil fait foi ; un événement sur un fil que personne n'a ouvert est ignoré).
function lireFil(racine: string, id: string): { messages: Message[]; resolus: string[] } {
  let lignes: string[];
  try {
    lignes = readFileSync(join(dossier(racine, id), 'fil.jsonl'), 'utf8').split('\n');
  } catch {
    return { messages: [], resolus: [] };
  }
  const messages: Message[] = [];
  const etat = new Map<string, boolean>();
  for (const l of lignes) {
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(l) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!m || typeof m !== 'object') continue;
    if (m.e === 'resolu' && typeof m.fil === 'string' && RE_FIL.test(m.fil) && typeof m.resolu === 'boolean') {
      etat.set(m.fil, m.resolu);
      continue;
    }
    if ((m.auteur !== 'user' && m.auteur !== 'maire') || typeof m.texte !== 'string') continue;
    const brut = Array.isArray(m.ancres) ? m.ancres : [m.ancre];
    const a = brut.map(ancrePropre).filter(Boolean).slice(0, MAX_POINTS);
    const f = typeof m.fil === 'string' && RE_FIL.test(m.fil) ? m.fil : undefined;
    messages.push({
      auteur: m.auteur,
      texte: m.texte,
      ...(m.ts != null ? { ts: m.ts as number } : {}),
      ...(Number.isInteger(m.rev) && (m.rev as number) >= 1 ? { rev: m.rev as number } : {}),
      ...(a.length ? { ancres: a } : {}),
      ...(rangValide(m.lot) ? { lot: { rang: m.lot.rang, taille: m.lot.taille } } : {}),
      ...(f ? { fil: f } : {}),
    } as Message);
  }
  const connus = new Set(messages.flatMap((m) => (m.fil ? [m.fil] : [])));
  return { messages, resolus: [...etat].filter(([f, r]) => r && connus.has(f)).map(([f]) => f) };
}

export const fil = (racine: string, id: string): Message[] => lireFil(racine, id).messages;
export const resolus = (racine: string, id: string): string[] => lireFil(racine, id).resolus;

// Des ids de fil neufs (n, distincts entre eux et de ceux de la planche), pour les commentaires qui vont les ouvrir.
export function nouveauxFils(racine: string, id: string, n: number): string[] {
  const pris = new Set(fil(racine, id).flatMap((m) => (m.fil ? [m.fil] : [])));
  const neufs: string[] = [];
  while (neufs.length < n) {
    const f = randomBytes(4).toString('hex');
    if (!pris.has(f)) {
      pris.add(f);
      neufs.push(f);
    }
  }
  return neufs;
}

// Résout (resolu vrai) ou rouvre un fil : une ligne d'événement. Vrai si l'état a changé, faux s'il était
// déjà tel. Planche ou fil inconnus : erreur.
export function resoudre(racine: string, id: string, f: string, resolu: boolean, par: 'user' | 'maire'): boolean {
  const d = dossier(racine, id);
  if (!lireMeta(d)) throw new Error(`planche inconnue : ${id}`);
  const { messages, resolus: deja } = lireFil(racine, id);
  if (typeof f !== 'string' || !RE_FIL.test(f) || !messages.some((m) => m.fil === f)) throw new Error(`fil inconnu : ${String(f).slice(0, 64)}`);
  if (deja.includes(f) === resolu) return false;
  ajouterLigne(join(d, 'fil.jsonl'), { e: 'resolu', fil: f, resolu, par, ts: Date.now() / 1000 });
  return true;
}

// Notes vivantes du coin, la plus récente en tête : on rejoue notes.jsonl dans l'ordre, une
// ligne illisible ou de forme inconnue est ignorée (un événement futur ne casse pas l'ancien code).
export function notes(racine: string, id: string): Note[] {
  let lignes: string[];
  try {
    lignes = readFileSync(join(dossier(racine, id), 'notes.jsonl'), 'utf8').split('\n');
  } catch {
    return [];
  }
  const vivantes = new Map<string, Note>();
  for (const l of lignes) {
    let e: Record<string, unknown>;
    try {
      e = JSON.parse(l) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (!e || typeof e !== 'object' || typeof e.id !== 'string') continue;
    if (e.e === 'retrait') vivantes.delete(e.id);
    else if (e.e === 'ajout' && RE_NOTE.test(e.id) && typeof e.texte === 'string' && e.texte && typeof e.ts === 'number') {
      vivantes.set(e.id, { id: e.id, texte: e.texte, ts: e.ts });
    }
  }
  return [...vivantes.values()].reverse();
}

// Ajoute une note au coin de la planche `id` (qui n'a pas besoin d'exister encore).
export function noter(racine: string, id: string, texte: unknown): Note {
  const t = typeof texte === 'string' ? texte.replace(/\r\n?/g, '\n').replace(RE_CTRL_NOTE, ' ').trim() : '';
  if (!t || t.length > MAX_NOTE) throw new Error('note vide ou trop longue');
  const d = dossier(racine, id);
  dossierAuUser(racine, d);
  const vivantes = new Set(notes(racine, id).map((n) => n.id));
  let nid: string;
  do nid = randomBytes(4).toString('hex');
  while (vivantes.has(nid));
  const n: Note = { id: nid, texte: t, ts: Date.now() / 1000 };
  ajouterLigne(join(d, 'notes.jsonl'), { e: 'ajout', ...n });
  return n;
}

export function retirer(racine: string, id: string, noteId: string): void {
  const d = dossier(racine, id);
  if (!RE_NOTE.test(noteId) || !notes(racine, id).some((n) => n.id === noteId)) throw new Error(`note inconnue : ${noteId}`);
  ajouterLigne(join(d, 'notes.jsonl'), { e: 'retrait', id: noteId, ts: Date.now() / 1000 });
}

// Ce que montre le coin : la planche épinglée (si elle existe), la dernière réponse du maire, les
// MAX_NOTES_VUE notes les plus récentes et le nombre des autres.
export function coin(racine: string, id: string): Coin {
  const toutes = notes(racine, id);
  const { messages, resolus: res } = lireFil(racine, id);
  const reponse = messages.findLast((m) => m.auteur === 'maire');
  const marques = pastilles(grouper(messages.slice(-MAX_FIL), res).fils);
  return { id, planche: meta(racine, id), ...(reponse ? { reponse } : {}), pastilles: marques, notes: toutes.slice(0, MAX_NOTES_VUE), autres: Math.max(0, toutes.length - MAX_NOTES_VUE) };
}

// Les n planches les plus récentes (publication), fil compris. Avec `galerie`, l'ordre de la galerie :
// les épinglées d'abord (celle de `aujourdhui` l'est toujours), chaque groupe de la plus récente à la
// plus ancienne, et la coupe à n se fait après ce tri : une épinglée ancienne ne tombe pas.
export function lister(racine: string, n = 50, galerie?: { aujourdhui: string }): Planche[] {
  let noms: string[];
  try {
    noms = readdirSync(racine);
  } catch {
    return [];
  }
  const sortie: Planche[] = [];
  for (const pid of noms) {
    const m = RE_ID.test(pid) ? lireMeta(join(racine, pid)) : null;
    if (m && m.id === pid) {
      const f = facultatifs(m);
      const epinglee = f.epinglee ?? (galerie?.aujourdhui === pid ? (true as const) : undefined);
      const { messages, resolus } = lireFil(racine, pid);
      sortie.push({ id: m.id, titre: m.titre, cree: m.cree, maj: m.maj, rev: m.rev, ...f, ...(epinglee ? { epinglee } : {}), fil: messages.slice(-MAX_FIL), ...(resolus.length ? { resolus } : {}) });
    }
  }
  const tete = (p: Planche) => (galerie && p.epinglee ? 1 : 0);
  return sortie.sort((a, b) => tete(b) - tete(a) || (b.maj || 0) - (a.maj || 0)).slice(0, n);
}

// Empreinte du dossier (inode, mtime et taille de meta, du fil et des notes) : la veille ne relit les planches
// que quand elle change. L'inode compte : meta.json est réécrit par renommage, et deux révisions de même
// taille dans le même pas de l'horloge du noyau (4 ms) gardent le même mtime.
export function signature(racine: string): string {
  let noms: string[];
  try {
    noms = readdirSync(racine).sort();
  } catch {
    return '';
  }
  const sig: string[] = [];
  for (const pid of noms) {
    for (const f of ['meta.json', 'fil.jsonl', 'notes.jsonl']) {
      try {
        const st = statSync(join(racine, pid, f), { bigint: true });
        sig.push(`${pid}/${f}:${st.ino}:${st.mtimeNs}:${st.size}`);
      } catch {
        /* absent */
      }
    }
  }
  return sig.join('|');
}

// Dossier et lien de l'instance qui porte ce fichier installé (<partage>/modules/planches/) :
// `planches.dossier` de sa config, sinon <état de l'instance>/planches ; port de sa config ;
// planche épinglée au coin (`planches.aujourdhui`, défaut « aujourdhui »).
export interface Lieu {
  racine: string;
  lien: string;
  epinglee?: string;
  config?: Record<string, unknown>; // config brute de l'instance (lue au chemin retrouvé) ; sert à lire `projets` et `maire`, jamais affichée
}
const DISQUE: Disque = {
  lire: (f) => {
    try {
      return readFileSync(f, 'utf8');
    } catch {
      return undefined;
    }
  },
  existe: (c) => existsSync(c),
};
// Config et dossier d'état : ceux que l'installeur a consignés dans instance.json (#94), même si $XDG_CONFIG_HOME ou
// $XDG_STATE_HOME pointent ailleurs dans la session de l'agent ; sans instance.json, $XDG_* puis ~ comme avant (lieu.ts).
export function lieuInstance(fichier = import.meta.filename, env: Record<string, string | undefined> = process.env, home = homedir(), avertir: (s: string) => void = (s) => void process.stderr.write(s + '\n')): Lieu {
  const c = cheminsInstance(fichier, env, home, DISQUE);
  let config: { port?: number; ecoute?: unknown; noms?: unknown; planches?: { dossier?: string; aujourdhui?: string } } = {};
  try {
    config = JSON.parse(readFileSync(join(c.config, 'config.json'), 'utf8'));
  } catch {
    /* défauts */
  }
  // Une seule ligne, sans chemin : une copie installée dont la config n'est nulle part n'est pas un cas muet.
  if (c.installee && !c.configTrouvee) avertir(`planche : aucune config trouvée pour l'instance ${c.instance} (réglages par défaut)`);
  const voulu = config.planches?.dossier;
  // Aucune validation : c'est le travail du cœur (il refuse la config au démarrage). Le module n'importe rien du cœur.
  const e = typeof config.ecoute === 'string' && config.ecoute ? config.ecoute : '';
  const hote = !e ? 'localhost' : e.includes(':') ? `[${e}]` : e;
  const nom = Array.isArray(config.noms) && typeof config.noms[0] === 'string' && config.noms[0] ? config.noms[0] : '';
  return {
    racine: voulu ? voulu.replace(/^~(?=\/|$)/, home) : join(c.etat, 'planches'),
    lien: nom ? `https://${nom}/#planches/{id}` : `http://${hote}:${config.port ?? 8790}/#planches/{id}`,
    epinglee: typeof config.planches?.aujourdhui === 'string' && config.planches.aujourdhui ? config.planches.aujourdhui : 'aujourdhui',
    config: config as Record<string, unknown>,
  };
}

const USAGE = [
  `planche.ts publier FICHIER.html --titre "…" [--id ID | --coin] [--maire PROJET/MAIRE] [--description "…"] [--icone MOT] [--style propre|cockpit]   sans --id : AAAAMMJJ-HHMMSS-xxxxxx, jamais une planche existante ; republier un id remplace le visuel, garde le fil, les révisions, la description, l'icône, le style, l'épinglage et le maire ; propre = ni jetons ni base du cockpit ; --coin = l'id du coin du maire ; plusieurs maires : le maire de la session ($GC_AGENT, $GC_TEMPLATE) ou --maire`,
  'planche.ts versions ID                                  les révisions, la courante d\'abord',
  'planche.ts restaurer ID REV                             republie l\'ancienne révision REV comme nouvelle révision',
  'planche.ts epingler ID                                  en tête de la galerie',
  'planche.ts desepingler ID                               la remet à sa place',
  'planche.ts repondre ID [--fil FIL] TEXTE                réponse du maire (dans le fil FIL, sinon générale ; TEXTE « - » = stdin)',
  'planche.ts resoudre ID FIL                              marque le fil résolu (replié dans le cockpit)',
  'planche.ts rouvrir ID FIL                               rouvre un fil résolu',
  'planche.ts lister                                       une ligne par planche : id, date, révision, messages, maire, titre',
  'planche.ts fil ID                                       les messages, regroupés par fil',
  'planche.ts note TEXTE [--maire PROJET/MAIRE]            note du maire au coin (TEXTE « - » = stdin) ; plusieurs maires : le coin du maire de la session ($GC_AGENT, $GC_TEMPLATE) ou de --maire',
  'planche.ts note --lister [--maire PROJET/MAIRE]         les notes vivantes, la plus récente en tête',
  'planche.ts note --retirer ID [--maire PROJET/MAIRE]',
  'planche.ts etat ID                                      l\'état de la planche (cases, choix, champs), en JSON',
  'planche.ts etat ID --vider                              efface cet état',
].join('\n');

// Le maire de la session d'une CLI (BR-1, BR-5, BR-6, D-3). Un seul maire configuré : aucun maire exigé (`identite` est ce maire, mais
// `plusieurs` est faux : aucune clé ne s'écrit). Plusieurs : `--maire` (identité bien formée et configurée) sinon `$GC_AGENT` puis
// `$GC_TEMPLATE` ; rien ou plusieurs → `refus`, un texte qui ne porte que des identités (jamais une valeur de config ni la valeur reçue).
type Session = { projets: ReturnType<typeof projetsDeConfig>; plusieurs: boolean; identites: string[]; identite: string; explicite: boolean };
function maireDeSession(lieu: Lieu, env: Record<string, string | undefined>, voulu: string | undefined): Session | { refus: string } {
  const projets = projetsDeConfig(lieu.config);
  const toutes = identites(projets);
  const parmi = `choisir avec --maire parmi : ${toutes.join(', ')}`;
  const multi = plusieurs(projets);
  if (voulu !== undefined && !connue(voulu, projets)) return { refus: `--maire : identité mal formée ou inconnue de cette instance ; ${parmi}` };
  if (!multi) return { projets, plusieurs: false, identites: toutes, identite: voulu ?? (toutes[0] as string), explicite: voulu !== undefined };
  if (voulu !== undefined) return { projets, plusieurs: true, identites: toutes, identite: voulu, explicite: true };
  const r = deSession(env, projets);
  if (r === 'inconnu' || r === 'ambigu') return { refus: `aucun maire de la session n'est reconnu${r === 'ambigu' ? ' (plusieurs maires correspondent)' : ''} ; ${parmi}` };
  return { projets, plusieurs: true, identites: toutes, identite: r.identite, explicite: false };
}

export function principal(
  argv: string[],
  lieu: Lieu = lieuInstance(),
  ecrireSortie: (s: string) => void = (s) => void process.stdout.write(s + '\n'),
  env: Record<string, string | undefined> = process.env,
): number {
  const erreur = (s: string) => process.stderr.write(s + '\n');
  if (!argv.length || argv[0] === '-h' || argv[0] === '--help') {
    ecrireSortie(USAGE);
    return argv.length ? 0 : 2;
  }
  const [cmd, ...args] = argv;
  const { racine } = lieu;
  const epinglee = lieu.epinglee ?? 'aujourdhui';
  try {
    // `--maire VALEUR` de `note` s'ôte des arguments avant de les compter ; celui de `publier` se lit comme les autres options.
    let voulu: string | undefined;
    if (cmd === 'note' || cmd === 'publier') {
      const i = args.indexOf('--maire');
      if (i >= 0) {
        voulu = args[i + 1];
        if (voulu === undefined) {
          erreur('planche : --maire demande une identité <projet>/<maire>');
          return 2;
        }
        args.splice(i, 2);
      }
    }
    const session = (): Session | null => {
      const r = maireDeSession(lieu, env, voulu);
      if ('refus' in r) {
        erreur(`planche : ${r.refus}`);
        return null;
      }
      return r;
    };
    if (cmd === 'publier' && args.length) {
      const opt = (k: string) => (args.includes(k) && args.indexOf(k) + 1 < args.length ? args[args.indexOf(k) + 1] : undefined);
      const style = opt('--style');
      if (args.includes('--style') && !STYLES.includes(style as 'cockpit')) {
        erreur(`planche : style ${style === undefined ? 'manquant' : `inconnu « ${style} »`} ; styles : ${STYLES.join(' ')}`);
        return 2;
      }
      if (args.includes('--id') && opt('--id') === undefined) {
        erreur('planche : --id demande un identifiant');
        return 2;
      }
      // Le maire se résout avant tout le reste : un refus ne laisse rien d'écrit (D-3).
      const s = session();
      if (!s) return 1;
      let pid = opt('--id');
      if (args.includes('--coin')) {
        const coinId = idCoin(epinglee, s.identite, s.identites);
        if (pid !== undefined && pid !== coinId) {
          erreur('planche : --coin et --id désignent deux planches différentes');
          return 2;
        }
        pid = coinId;
      }
      if (s.plusieurs && pid !== undefined) {
        // F-3 (D-4) : l'id du coin d'un maire n'accepte que lui comme maire, que la planche existe ou non, même avec --maire.
        const duCoin = s.identites.find((i) => idCoin(epinglee, i, s.identites) === pid);
        if (duCoin !== undefined && duCoin !== s.identite) {
          erreur(`planche : l'id ${pid} est celui du coin d'un autre maire ; publier sur son propre coin avec --coin`);
          return 1;
        }
        const existante = meta(racine, pid);
        if (existante) {
          // D-4 : republier garde le maire de la planche (sans clé : le premier maire) ; un autre maire doit le dire avec --maire.
          const proprietaire = maireDeMeta(existante) ?? premier(s.projets);
          if (proprietaire !== s.identite && !s.explicite) {
            erreur(`planche : la planche ${pid} appartient à un autre maire que celui de la session ; pour la reprendre, ajouter --maire ${s.identite}`);
            return 1;
          }
        }
      }
      const icone = opt('--icone');
      if (icone?.trim() && !iconeValide(icone)) erreur(`planche : icône inconnue « ${icone} » (ignorée) ; icônes : ${NOMS_ICONES.join(' ')}`);
      const m = publier(racine, readFileSync(args[0]), opt('--titre'), pid, { description: opt('--description'), icone, style, ...(s.plusieurs ? { maire: s.identite } : { sansMaire: true }) });
      ecrireSortie(`planche ${m.id} (révision ${m.rev}) : ${lieu.lien.replace('{id}', m.id)}`);
    } else if ((cmd === 'epingler' || cmd === 'desepingler') && args.length === 1) {
      const m = epingler(racine, args[0], cmd === 'epingler');
      ecrireSortie(
        cmd === 'epingler'
          ? `planche ${m.id} épinglée`
          : `planche ${m.id} désépinglée${m.id === epinglee ? ` (planche de \`planches.aujourdhui\` : reste épinglée)` : ''}`,
      );
    } else if (cmd === 'repondre' && (args.length === 2 || (args.length === 4 && args[1] === '--fil'))) {
      const [pid, f, t] = args.length === 4 ? [args[0], args[2], args[3]] : [args[0], undefined, args[1]];
      ajouter(racine, pid, 'maire', t === '-' ? readFileSync(0, 'utf8') : t, [], f);
      ecrireSortie(`réponse ajoutée au fil ${f ?? 'général'} de ${pid}`);
    } else if ((cmd === 'resoudre' || cmd === 'rouvrir') && args.length === 2) {
      const change = resoudre(racine, args[0], args[1], cmd === 'resoudre', 'maire');
      ecrireSortie(`fil ${args[1]} ${change ? (cmd === 'resoudre' ? 'résolu' : 'rouvert') : cmd === 'resoudre' ? 'déjà résolu' : 'déjà ouvert'}`);
    } else if (cmd === 'lister' && !args.length) {
      for (const p of lister(racine)) ecrireSortie(`${p.id}\t${quand(p.maj)}\trév. ${p.rev}\t${p.fil.length} msg\t${maireDeMeta(lireMeta(join(racine, p.id))) ?? ''}\t${p.titre}`);
    } else if (cmd === 'fil' && args.length === 1) {
      if (!lireMeta(dossier(racine, args[0]))) throw new Error(`planche inconnue : ${args[0]}`);
      const ligne = (m: Message) => ecrireSortie(`[${quand(m.ts, true)}] ${m.auteur}${m.rev ? ` · rév. ${m.rev}` : ''}${m.lot ? ` · ${m.lot.rang}/${m.lot.taille}` : ''}${libelle(m.ancres)} : ${m.texte}`);
      const { messages, resolus: res } = lireFil(racine, args[0]);
      const { general, fils } = grouper(messages, res);
      if (!fils.length) general.forEach(ligne); // aucun fil ouvert : la sortie d'avant, sans titre
      else {
        if (general.length) {
          ecrireSortie('général');
          general.forEach(ligne);
        }
        for (const f of fils) {
          ecrireSortie(`fil ${f.id} · ${f.rev ? `révision ${f.rev} · ` : ''}${f.resolu ? 'résolu' : 'ouvert'}`);
          f.messages.forEach(ligne);
        }
      }
    } else if (cmd === 'versions' && args.length === 1) {
      const cur = lireMeta(dossier(racine, args[0]));
      if (!cur) throw new Error(`planche inconnue : ${args[0]}`);
      ecrireSortie(`${cur.rev}\t${quand(cur.maj)}\tcourante\t${cur.titre}`);
      for (const v of lireVersions(dossier(racine, args[0]))) ecrireSortie(`${v.rev}\t${quand(v.ts)}\t\t${v.titre}`);
    } else if (cmd === 'restaurer' && args.length === 2) {
      if (!RE_REV.test(args[1])) throw new Error(`révision invalide : ${args[1]}`);
      const m = restaurer(racine, args[0], Number(args[1]));
      ecrireSortie(`planche ${m.id} : révision ${args[1]} republiée comme révision ${m.rev} : ${lieu.lien.replace('{id}', m.id)}`);
    } else if (cmd === 'note' && args[0] === '--lister' && args.length === 1) {
      const s = session();
      if (!s) return 1;
      for (const n of notes(racine, idCoin(epinglee, s.identite, s.identites))) ecrireSortie(`${n.id}\t${quand(n.ts)}\t${n.texte.replace(/\n/g, '⏎')}`);
    } else if (cmd === 'note' && args[0] === '--retirer' && args.length === 2) {
      const s = session();
      if (!s) return 1;
      retirer(racine, idCoin(epinglee, s.identite, s.identites), args[1]);
      ecrireSortie(`note ${args[1]} retirée`);
    } else if (cmd === 'note' && args.length === 1 && args[0] !== '--lister' && args[0] !== '--retirer') {
      const s = session();
      if (!s) return 1;
      const coinId = idCoin(epinglee, s.identite, s.identites);
      const n = noter(racine, coinId, args[0] === '-' ? readFileSync(0, 'utf8') : args[0]);
      ecrireSortie(`note ${n.id} ajoutée au coin du maire${s.plusieurs ? ` ${s.identite}` : ''} (planche ${coinId})`);
    } else if (cmd === 'etat' && args.length === 1) {
      if (!lireMeta(dossier(racine, args[0]))) throw new Error(`planche inconnue : ${args[0]}`);
      ecrireSortie(JSON.stringify(lireEtat(racine, args[0]), null, 2));
    } else if (cmd === 'etat' && args.length === 2 && args[1] === '--vider') {
      viderEtat(racine, args[0]);
      ecrireSortie(`état de ${args[0]} vidé`);
    } else {
      erreur(USAGE);
      return 2;
    }
  } catch (e) {
    erreur(`planche : ${(e as Error).message}`);
    return 1;
  }
  return 0;
}

if (process.argv[1] === import.meta.filename) {
  // Sortie coupée (`| head`) : le lecteur est parti, la commande s'arrête sans trace, avec son code.
  process.stdout.on('error', (e: NodeJS.ErrnoException) => {
    if (e.code !== 'EPIPE') throw e;
    process.exit();
  });
  process.exitCode = principal(process.argv.slice(2));
}
