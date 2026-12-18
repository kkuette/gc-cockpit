// Identité d'un maire (#93) : `<projet>/<maire>`, les noms de sujets, les dossiers d'état, l'étiquette de tampon tmux et la forme
// figée du sujet commun `maire.maires`. Pur : ni `node:`, ni horloge, ni environnement, ni fichier.
//
// Un module n'importe du cœur que des types : la grammaire du cœur (`serveur/src/projets.ts`, `serveur/src/protocole.ts`) est
// donc COPIÉE ici, et `test/identite.test.ts` vérifie que chaque copie est égale à l'original (même mécanisme que `PALETTES`).
// Page wiki : Conception, « Plusieurs projets et plusieurs maires » ; module maire.

// ── Copies de la grammaire du cœur (gardées égales par test/identite.test.ts) ───────────────────────
export const RE_ID = /^[a-z][a-z0-9-]{0,23}$/; // id de projet ou de maire : ni `_`, ni `.`, ni `/` (séparateurs de l'identité)
export const RESERVES_ADRESSE: readonly string[] = ['citer', 'taches']; // premiers segments fixes des adresses `#maire/…`
export const PROJET_IMPLICITE = 'principal';
export const MAIRE_IMPLICITE = 'maire';
export const RE_SUJET = '^[a-z][a-z0-9_]{0,31}\\.[a-z][a-z0-9_.-]{0,63}$';

// ── Identité ────────────────────────────────────────────────────────────────────────────────────
export const HISTORIQUE = `${PROJET_IMPLICITE}/${MAIRE_IMPLICITE}`; // l'identité d'avant #93 : noms nus, dossier d'origine
export const RE_IDENTITE = /^[a-z][a-z0-9-]{0,23}\/[a-z][a-z0-9-]{0,23}$/; // 49 caractères au plus
// Schéma (champ `maire` des commandes) : fermé, borné, jamais un chemin ni un séparateur de sujet.
export const S_MAIRE = { type: 'string', maxLength: 49, pattern: RE_IDENTITE.source } as const;
// Sujets propres à chaque maire (BR-006) ; `indicateur` et `maires` sont communs.
export const SUJETS_MAIRE = ['etat', 'fil', 'taches', 'ecran'] as const;
export type SujetMaire = (typeof SUJETS_MAIRE)[number];
export const SUJET_INDICATEUR = 'maire.indicateur';
export const SUJET_MAIRES = 'maire.maires';

export interface Decoupe {
  projet: string;
  maire: string;
}

// `<projet>/<maire>` ; lève si un id sort de la grammaire (aucune identité à moitié bonne n'est construite).
export function identiteDe(projet: string, maire: string): string {
  const identite = `${projet}/${maire}`;
  if (!RE_ID.test(projet) || !RE_ID.test(maire) || RESERVES_ADRESSE.includes(projet)) throw new Error(`identité de maire invalide : ${identite.slice(0, 60)}`);
  return identite;
}

// Sépare une identité ; `null` si ce n'est pas une identité (grammaire, id de projet réservé, non-chaîne).
export function decouper(identite: unknown): Decoupe | null {
  if (typeof identite !== 'string' || !RE_IDENTITE.test(identite)) return null;
  const [projet, maire] = identite.split('/') as [string, string];
  return RESERVES_ADRESSE.includes(projet) ? null : { projet, maire };
}

export const estHistorique = (identite: string): boolean => identite === HISTORIQUE;

// Nom de sujet d'un maire : `base` est le nom complet du sujet historique (`maire.etat`). Nu pour l'identité historique,
// sinon `<base>.<projet>.<maire>`. Revérifié contre RE_SUJET en entier : un nom hors grammaire lève.
export function sujetDe(base: string, identite: string): string {
  const d = decouper(identite);
  if (!d) throw new Error(`identité de maire invalide : ${String(identite).slice(0, 60)}`);
  const nom = estHistorique(identite) ? base : `${base}.${d.projet}.${d.maire}`;
  if (!new RegExp(RE_SUJET).test(nom)) throw new Error(`nom de sujet invalide : ${nom.slice(0, 80)}`);
  return nom;
}

// Dossier d'état durable d'un maire (`file.json`, `envois.jsonl`) : `<état>/maire` pour l'historique, sinon
// `<état>/maire/<projet>/<maire>` ; `''` hors instance (pas de dossier d'état). Deux identités distinctes, deux dossiers.
export function dossierDe(etat: string, identite: string): string {
  const d = decouper(identite);
  if (!d) throw new Error(`identité de maire invalide : ${String(identite).slice(0, 60)}`);
  if (etat === '') return '';
  const base = `${etat.replace(/\/+$/, '')}/maire`; // « / » seul donne « /maire »
  return estHistorique(identite) ? base : `${base}/${d.projet}/${d.maire}`;
}

// Étiquette d'un maire dans un nom de tampon tmux (`cockpit-<pid>-<étiquette>-<n>`) : `<projet>.<maire>`. Le point n'est dans
// aucun id : deux identités distinctes ne donnent jamais la même étiquette.
export function etiquetteDe(identite: string): string {
  const d = decouper(identite);
  if (!d) throw new Error(`identité de maire invalide : ${String(identite).slice(0, 60)}`);
  return `${d.projet}.${d.maire}`;
}

// ── Sujets d'une instance ───────────────────────────────────────────────────────────────────────
// Ce que `identite.ts` lit d'un projet du cœur (`Projet` de contrat.ts) : un sous-ensemble structurel.
export interface ProjetLu {
  readonly id: string;
  readonly nom?: string;
  readonly maires: readonly { readonly id: string }[];
  readonly implicite?: true;
}

export type SujetsDuMaire = Readonly<Record<SujetMaire, string>>;

export interface CarteSujets {
  parMaire: Readonly<Record<string, SujetsDuMaire>>; // clé : identité, dans l'ordre de la config
  indicateur: string; // `maire.indicateur`, commun
  maires: string | null; // `maire.maires` ; `null` sans projets explicites (D-1 : la config d'avant ne le publie pas)
  tous: readonly string[]; // tous les sujets à déclarer, sans doublon : ceux des maires, puis l'indicateur, puis `maire.maires`
}

// Vrai pour le seul projet implicite (config sans `projets`) : aucun sujet nouveau, aucun sélecteur.
export const estImplicite = (projets: readonly ProjetLu[]): boolean => projets.length === 1 && projets[0]?.implicite === true;

export const identitesDe = (projets: readonly ProjetLu[]): string[] => projets.flatMap((p) => p.maires.map((m) => identiteDe(p.id, m.id)));

// La carte des sujets d'une instance : chaque nom est revérifié (RE_SUJET) ; deux identités ne partagent jamais un sujet.
export function sujetsDe(projets: readonly ProjetLu[]): CarteSujets {
  const parMaire: Record<string, SujetsDuMaire> = {};
  const tous: string[] = [];
  for (const identite of identitesDe(projets)) {
    if (Object.hasOwn(parMaire, identite)) throw new Error(`maire en double : ${identite}`);
    const s = Object.fromEntries(SUJETS_MAIRE.map((k) => [k, sujetDe(`maire.${k}`, identite)])) as Record<SujetMaire, string>;
    parMaire[identite] = s;
    tous.push(...SUJETS_MAIRE.map((k) => s[k]));
  }
  tous.push(SUJET_INDICATEUR);
  const maires = estImplicite(projets) ? null : SUJET_MAIRES;
  if (maires !== null) tous.push(maires);
  if (new Set(tous).size !== tous.length) throw new Error('deux maires partagent un sujet');
  return { parMaire, indicateur: SUJET_INDICATEUR, maires, tous };
}

// ── Attente d'un maire et forme de `maire.maires` (D-2, figée) ──────────────────────────────────
// Ce que le maire fait « en ce moment » (#101, D-1) : texte d'une ligne, nettoyé et borné ; `''` admis pour `travail` seulement.
export interface Activite {
  genre: 'travail' | 'question' | 'approbation';
  texte: string;
}
export interface MaireVue {
  id: string; // identité `<projet>/<maire>`
  maire: string;
  attend: boolean;
  travaille: boolean;
  taches: number;
  // Champs facultatifs (#101, D-1) : omis (jamais `null`) quand le serveur ne les connaît pas ; absents sans `details`.
  activite?: Activite;
  dernier?: number; // instant du dernier message du maire, en secondes entières
  messages?: { n: number; e: string }; // compteur des messages du maire dans l'époque `e` du fil
}
export interface ProjetListe {
  id: string;
  nom: string;
  maires: MaireVue[];
}
export interface ListeMaires {
  projets: ProjetListe[];
}

const objet = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// Ce que le maire publie sur `etat` (`Maire.etat()`) dit-il qu'il attend une réponse, ou qu'il travaille ? `attend` : question
// ouverte (`question`), approbation (`pending`), invite d'autorisation vue à l'écran (`invite`) ou notification en direct
// (`live.etat === 'notification'`, ce que la page libelle « attend une réponse »). `travaille` : tour en cours, d'après
// l'état en direct s'il existe, sinon `activity` (même règle que la page). Une valeur inconnue ou mal formée : ni l'un ni l'autre.
export function attenteDe(etat: unknown): { attend: boolean; travaille: boolean } {
  if (!objet(etat)) return { attend: false, travaille: false };
  const live = objet(etat.live) ? etat.live : null;
  const attend = objet(etat.question) || objet(etat.pending) || (typeof etat.invite === 'string' && etat.invite !== '') || live?.etat === 'notification';
  const travaille = live ? live.etat === 'travail' : etat.activity === 'in-turn';
  return { attend, travaille };
}

// ── Texte « en ce moment » (#101, D-2, D-3) ─────────────────────────────────────────────────────
export const MAX_ACTIVITE = 120;
const CONTROLES = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/gu;
// Fragments qui ressemblent à un chemin ou à une adresse : tout mot qui contient « / » suivi d'un nom (`/x`, `~/x`, `./x`,
// `../x`, `file://x`, `a/b`), une lettre de lecteur suivie de « \ », ou un mot qui finit par `.sock`.
const RE_CHEMIN = /\S*\/[\w.~-]\S*|[A-Za-z]:\\\S*|\S*\.sock(?![\w-])\S*/gu;

// ── Éléments de l'`acces` d'un maire (#103, D-3, D-4) ───────────────────────────────────────────
// Un nom d'hôte, de contexte ou d'espace que la commande d'accès d'un maire nomme ne doit pas sortir dans son texte « en ce
// moment ». On ne retire que des MOTS ENTIERS, choisis par `motsAcces` : un mot court, une option, un mot de commande banal,
// un chemin ou un nombre mutilerait des textes ordinaires sans rien protéger.
export const MIN_MOT_ACCES = 4; // en code points
export const MOTS_BANALS_ACCES: ReadonlySet<string> = new Set([
  'exec', 'run', 'sudo', 'doas', 'kubectl', 'oc', 'docker', 'podman', 'nerdctl', 'crictl', 'ctr', 'lxc', 'incus', 'nsenter', 'chroot',
  'machinectl', 'systemd-run', 'toolbox', 'distrobox', 'enter', 'attach', 'shell', 'tmux', 'pod', 'pods', 'node', 'host', 'container',
  'namespace', 'context', 'default', 'root', 'local', 'localhost', 'stdin', 'interactive',
]);

// Éléments d'`acces` à retirer comme mots entiers : pure, ne lève jamais, ne journalise rien. Rend un NOUVEAU tableau, sans
// doublon, du plus long au plus court. Une option (`-…`) n'est jamais retenue ; `--opt=valeur` ne compte que par sa valeur.
export function motsAcces(acces: unknown): string[] {
  if (!Array.isArray(acces)) return [];
  const retenus = new Set<string>();
  for (const x of acces as unknown[]) {
    if (typeof x !== 'string') continue;
    let candidat = x;
    if (x.startsWith('-')) {
      const eg = x.indexOf('=');
      if (eg < 0) continue;
      candidat = x.slice(eg + 1);
    }
    if (Array.from(candidat).length < MIN_MOT_ACCES) continue;
    if (candidat.startsWith('-')) continue;
    if (MOTS_BANALS_ACCES.has(candidat.toLowerCase())) continue;
    if (candidat.includes('/')) continue;
    if (!/\p{L}/u.test(candidat)) continue;
    retenus.add(candidat);
  }
  return [...retenus].sort((a, b) => b.length - a.length);
}

const echapper = (m: string): string => m.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
// Un mot entier : ni précédé ni suivi d'une lettre, d'un chiffre, de `_` ou de `-` (le point n'en est pas un), sans casse.
const motEntier = (m: string): RegExp => new RegExp(`(?<![\\p{L}\\p{N}_-])${echapper(m)}(?![\\p{L}\\p{N}_-])`, 'giu');

// Texte libre → une ligne sûre : contrôles et retours → espace, `mots` retirés comme mots entiers (sans casse), chaînes
// `interdits` retirées telles quelles, fragments de chemin remplacés par « … », espaces réduits, coupé à `MAX_ACTIVITE` code
// points (la coupure comprise, « … » en dernier). Sans `mots`, la sortie est celle d'avant #103.
export function nettoyerTexte(texte: string, interdits: readonly string[], mots: readonly string[] = []): string {
  let t = String(texte).replace(CONTROLES, ' ');
  const entiers = mots.filter((x) => typeof x === 'string' && x.trim() !== '').sort((a, b) => b.length - a.length);
  for (const m of entiers) t = t.replace(motEntier(m), '…');
  const aRetirer = interdits.filter((x) => typeof x === 'string' && x.trim() !== '').sort((a, b) => b.length - a.length);
  for (const x of aRetirer) t = t.split(x).join('…');
  t = t.replace(RE_CHEMIN, '…').replace(/\s+/gu, ' ').trim();
  const points = Array.from(t);
  return points.length > MAX_ACTIVITE ? `${points.slice(0, MAX_ACTIVITE - 1).join('').trimEnd()}…` : t;
}

const RE_OUTIL = /^\[([A-Za-z][A-Za-z0-9_.:-]{0,63})\]/;

// Ce que le maire fait, d'après l'état publié sur `etat` (D-2). Ordre : question ouverte, approbation (`pending`), invite,
// puis le travail. Une notification en direct, ou une attente sans texte exploitable : aucune activité (`null`), le texte
// d'une notification étant libre. Le travail ne porte que le NOM de l'outil (jamais son argument), `''` sans outil.
export function activiteDe(etat: unknown, interdits: readonly string[], mots: readonly string[] = []): Activite | null {
  if (!objet(etat)) return null;
  const texte = (v: unknown): Activite['texte'] | null => {
    const t = typeof v === 'string' ? nettoyerTexte(v, interdits, mots) : '';
    return t === '' ? null : t;
  };
  const live = objet(etat.live) ? etat.live : null;
  if (objet(etat.question)) {
    const qs = Array.isArray(etat.question.questions) ? etat.question.questions : [];
    const t = texte(objet(qs[0]) ? qs[0].question : undefined);
    return t === null ? null : { genre: 'question', texte: t };
  }
  if (objet(etat.pending)) {
    const t = texte(typeof etat.pending.prompt === 'string' && etat.pending.prompt.trim() !== '' ? etat.pending.prompt : etat.pending.kind);
    return t === null ? null : { genre: 'approbation', texte: t };
  }
  if (typeof etat.invite === 'string' && etat.invite !== '') {
    const t = texte(etat.invite);
    return t === null ? null : { genre: 'approbation', texte: t };
  }
  if (live?.etat === 'notification') return null;
  if (!attenteDe(etat).travaille) return null;
  const outil = typeof live?.outil === 'string' ? RE_OUTIL.exec(live.outil)?.[1] : undefined;
  return { genre: 'travail', texte: outil ?? '' };
}

// Ce que le serveur sait d'un maire en plus de son état (D-1) : compteur et instant de son fil, textes à ne jamais publier.
export interface DetailsListe {
  fils: Readonly<Record<string, { n: number; e: string; dernier: number | null }>>;
  interdits: Readonly<Record<string, readonly string[]>>;
  // Éléments de l'`acces` de CE maire, retirés comme mots entiers (#103) ; absent : aucun.
  mots?: Readonly<Record<string, readonly string[]>>;
}

const entier = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

// `maire.maires` : projets et maires dans l'ordre de la config, jamais de chemin, de clé de config, de socket ni d'accès.
// `etats` : dernier état publié de chaque maire, par identité ; `comptes` : tâches de fond en cours de chaque maire.
// `details` (facultatif) : sans lui, la sortie est exactement celle d'avant #101 ; avec lui, `activite`, `dernier` et `messages`
// s'ajoutent pour les maires dont le serveur les connaît, et sont omis pour les autres.
export function listeDe(projets: readonly ProjetLu[], etats: Readonly<Record<string, unknown>>, comptes: Readonly<Record<string, number>>, details?: DetailsListe): ListeMaires {
  return {
    projets: projets.map((p) => ({
      id: p.id,
      nom: p.nom ?? p.id,
      maires: p.maires.map((m) => {
        const id = identiteDe(p.id, m.id);
        const n = Object.hasOwn(comptes, id) ? comptes[id] : 0;
        const etat = Object.hasOwn(etats, id) ? etats[id] : undefined;
        const vue: MaireVue = { id, maire: m.id, ...attenteDe(etat), taches: typeof n === 'number' && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0 };
        if (!details) return vue;
        const mots = details.mots && Object.hasOwn(details.mots, id) ? (details.mots[id] ?? []) : [];
        const activite = activiteDe(etat, Object.hasOwn(details.interdits, id) ? (details.interdits[id] ?? []) : [], mots);
        if (activite) vue.activite = activite;
        const fil = Object.hasOwn(details.fils, id) ? details.fils[id] : undefined;
        if (fil && entier(fil.n) && typeof fil.e === 'string' && fil.e !== '') vue.messages = { n: fil.n, e: fil.e };
        if (fil && typeof fil.dernier === 'number' && Number.isFinite(fil.dernier) && fil.dernier >= 0) vue.dernier = Math.floor(fil.dernier);
        return vue;
      }),
    })),
  };
}

// ── Indicateur additionné (D-6) ─────────────────────────────────────────────────────────────────
export interface IndicateurVue {
  compte: number;
  texte: string;
  titre: string;
  ton?: 'attention' | 'alerte';
}
const FORCE = { attention: 1, alerte: 2 } as const;

// Un seul maire : sa valeur, telle quelle (à l'octet près). Plusieurs : la somme des comptes, le texte et le titre refaits sur la
// somme (mêmes mots que ceux d'un maire seul), le ton le plus fort. Une valeur mal formée compte pour 0.
export function indicateurSomme(valeurs: readonly unknown[]): IndicateurVue {
  if (valeurs.length === 1 && objet(valeurs[0])) return valeurs[0] as unknown as IndicateurVue;
  let compte = 0;
  let ton: 'attention' | 'alerte' | undefined;
  for (const v of valeurs) {
    if (!objet(v)) continue;
    if (typeof v.compte === 'number' && Number.isFinite(v.compte) && v.compte > 0) compte += Math.floor(v.compte);
    if ((v.ton === 'attention' || v.ton === 'alerte') && (ton === undefined || FORCE[v.ton] > FORCE[ton])) ton = v.ton;
  }
  return { compte, texte: `⚙ ${compte} en fond`, titre: `${compte} tâche${compte > 1 ? 's' : ''} de fond en cours : ouvrir l’onglet Maire`, ...(ton ? { ton } : {}) };
}
