// Logique pure du bloc « Orders » (sans React, testée sous node) : déclencheur, prochain passage, issue, en-tête,
// groupes de la ligne d'entretien, voie et résultat d'une prise, journal, puce d'une chaîne. Elle ne lit que les
// sujets publiés (`city.orders`, `city.chaines`, `tickets.donnees`) : jamais `exec`, jamais un chemin, jamais le champ
// libre `reason` d'un contrôle.
import type { Chaine } from '../chaines.ts';
import { duree, heure, memeRef, type Tickets } from './chaines.ts';

// ---------------------------------------------------------------------------------------------- formes lues

export type Role = 'sante' | 'menage' | 'base' | 'evenement' | 'autres';

// Ordre d'affichage des groupes de l'entretien (recopié du serveur, comme `VueChaines` l'est pour les chaînes).
export const ROLES: readonly { id: Role; libelle: string }[] = [
  { id: 'sante', libelle: 'Santé' },
  { id: 'menage', libelle: 'Ménage' },
  { id: 'base', libelle: 'Base et sauvegardes' },
  { id: 'evenement', libelle: 'Sur événement' },
  { id: 'autres', libelle: 'Autres' },
];

export interface PriseVue {
  bead: string;
  ref: string;
  titre: string;
  a: number; // création du bead (ms)
  statut: 'open' | 'in_progress' | 'closed';
  ferme_a: number | null;
  order?: string;
}
export interface OrderVue {
  nom: string;
  scoped: string;
  description: string;
  famille: 'city' | 'pack';
  role?: Role;
  projet?: string | null; // #95 : le projet du rig de l'order (champ `rig` de l'API) ; null : sans rig ou rig sans projet
  trigger: string;
  interval?: string;
  on?: string;
  enabled: boolean;
  due?: boolean;
  last_run?: string; // ISO
  outcome?: string; // `last_run_outcome` brut : `success`, ou la raison d'un échec
  historique: 'ok' | 'indisponible' | null;
  prises: PriseVue[]; // 20 au plus, la plus récente d'abord
  n_prises: number;
}
export interface VueOrders {
  orders: OrderVue[];
  controle: boolean; // faux : le contrôle des passages n'a pas répondu
  lacunes?: string[];
}

// Le module tickets publie aussi `activite` (tickets et MR changés dans les 24 h) : `Tickets` de la section Chaînes
// n'en lit pas. `state` vaut `merged` pour une MR GitLab fusionnée ; GitHub rend `closed` (fusion inconnue, aucune voie devinée).
export interface ActiviteVue {
  ref: string;
  title: string;
  state: string;
  updated: string;
  kind: string;
}
export type TicketsOrders = Tickets & { activite?: ActiviteVue[] };

export type ChaineOrders = Pick<Chaine, 'ticket' | 'debut' | 'ouverte' | 'issue' | 'enCours'>;

const FENETRE = 120_000; // un passage précède sa prise de 120 s au plus ; une chaîne suit sa prise à 120 s près
const HEURE = 3_600_000;

// ---------------------------------------------------------------------------------------------- déclencheur

const RE_DUREE = /^(\d+)(s|m|h)$/;
const UNITE = { s: [1000, 's'], m: [60_000, 'min'], h: [HEURE, 'h'] } as const;

// `30s` → « 30 s », `5m` → « 5 min », `2h` → « 2 h » ; une valeur illisible est rendue telle quelle.
export function intervalle(v: string): string {
  const m = RE_DUREE.exec(v);
  return m ? `${m[1]} ${UNITE[m[2] as 's' | 'm' | 'h'][1]}` : v;
}
const intervalleMs = (v: string | undefined): number | null => {
  const m = v ? RE_DUREE.exec(v) : null;
  return m ? Number(m[1]) * UNITE[m[2] as 's' | 'm' | 'h'][0] : null;
};

export function declencheur(o: Pick<OrderVue, 'trigger' | 'interval' | 'on'>): string {
  if (o.trigger === 'cooldown' && o.interval) return `toutes les ${intervalle(o.interval)}`;
  if (o.trigger === 'event') return o.on ? `sur ${o.on}` : 'sur événement';
  if (o.trigger === 'cron' || o.trigger === 'schedule') return 'selon un calendrier (cron)';
  return o.trigger || '—';
}

const instant = (iso: string | undefined): number | null => {
  const t = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(t) ? t : null;
};

// Dernier passage : « il y a 3 min », « jamais » ; une date illisible ne s'invente pas.
export function dernierPassage(o: Pick<OrderVue, 'last_run'>, maintenant: number): string {
  if (!o.last_run) return 'jamais';
  const t = instant(o.last_run);
  if (t === null) return '—';
  return maintenant - t < 60_000 ? "à l'instant" : `il y a ${duree(maintenant - t)}`;
}

// Prochain passage. Le texte libre `reason` du contrôle n'est jamais lu.
export function prochain(o: Pick<OrderVue, 'enabled' | 'trigger' | 'interval' | 'due' | 'last_run'>, maintenant: number, controle: boolean): string {
  if (!o.enabled) return 'désactivé';
  if (!controle) return 'passages inconnus';
  if (o.trigger === 'event') return 'au prochain événement';
  if (!o.last_run) return 'jamais passé';
  const dernier = instant(o.last_run);
  const pas = intervalleMs(o.interval);
  const echeance = dernier !== null && pas !== null ? dernier + pas : null;
  if (o.due === true || (echeance !== null && echeance <= maintenant)) return 'dû maintenant';
  return echeance === null ? '—' : `dans ${duree(echeance - maintenant)}`;
}

// ---------------------------------------------------------------------------------------------- issue

export interface Issue {
  signe: '✓' | '✗' | '—';
  etat: 'ok' | 'echec' | 'aucune' | 'off';
  mot: string;
  bulle?: string; // valeur brute d'un échec
}

// Le signe accompagne toujours la couleur. L'échec dure tant que le dernier passage connu en est un.
export function issue(o: Pick<OrderVue, 'enabled' | 'outcome'>): Issue {
  if (!o.enabled) return { signe: '—', etat: 'off', mot: 'désactivé' };
  if (!o.outcome) return { signe: '—', etat: 'aucune', mot: 'aucune' };
  if (o.outcome === 'success') return { signe: '✓', etat: 'ok', mot: 'ok' };
  return { signe: '✗', etat: 'echec', mot: 'échec', bulle: o.outcome };
}
const enEchec = (o: OrderVue) => issue(o).etat === 'echec';

// ---------------------------------------------------------------------------------------------- en-tête, entretien

const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;
const echecs = (n: number) => (n > 0 ? `${n} en échec` : 'tous OK');

export interface Entete {
  n: number;
  city: number;
  pack: number;
  echecs: number;
  texte: string;
}

// Un order désactivé compte dans N, jamais dans les échecs ; les deux familles comptent dans les échecs.
export function entete(orders: readonly OrderVue[]): Entete {
  const n = orders.length;
  const pack = orders.filter((o) => o.famille === 'pack').length;
  const k = orders.filter(enEchec).length;
  const texte = n === 0 ? 'aucun order dans cette city' : `${pluriel(n, 'order')} (${n - pack} de la city, ${pack} d'entretien) · ${echecs(k)}`;
  return { n, city: n - pack, pack, echecs: k, texte };
}

export interface GroupeEntretien {
  role: Role;
  libelle: string;
  orders: OrderVue[]; // les échecs en tête, puis par nom
}
export interface Entretien {
  n: number;
  echecs: string[]; // noms
  libelle: string; // la ligne repliée
  rouge: boolean;
  groupes: GroupeEntretien[];
}

const parNom = (a: OrderVue, b: OrderVue) => (a.nom < b.nom ? -1 : a.nom > b.nom ? 1 : 0);
const roleDe = (o: OrderVue): Role => (ROLES.some((r) => r.id === o.role) ? o.role! : o.trigger === 'event' ? 'evenement' : 'autres');

// Les orders du pack, `null` s'il n'y en a aucun. Les groupes vides sont omis, dont « Autres ».
export function entretien(orders: readonly OrderVue[]): Entretien | null {
  const pack = orders.filter((o) => o.famille === 'pack');
  if (!pack.length) return null;
  const ko = pack.filter(enEchec).sort(parNom).map((o) => o.nom);
  const noms = ko.length > 3 ? `${ko.slice(0, 3).join(', ')}…` : ko.join(', ');
  const groupes = ROLES.map(({ id, libelle }) => ({
    role: id,
    libelle,
    orders: pack.filter((o) => roleDe(o) === id).sort((a, b) => Number(enEchec(b)) - Number(enEchec(a)) || parNom(a, b)),
  })).filter((g) => g.orders.length);
  return {
    n: pack.length,
    echecs: ko,
    libelle: `Entretien de Gas City : ${pluriel(pack.length, 'order')}, ${ko.length ? `${ko.length} en échec : ${noms}` : 'tous OK'}`,
    rouge: ko.length > 0,
    groupes,
  };
}

// ---------------------------------------------------------------------------------------------- voie d'une prise

export interface Voie {
  voie: 'A' | 'B' | 'C' | null; // null : pas encore connue, rien n'est deviné
  nom: string; // « correctif », « chaîne », « décision », « — »
  resultat: string;
}

// Le ticket cité par un titre de MR : `gc-cockpit#22`, `groupe/gc-cockpit#22` en entier, ou `#22` seul, qui ne vaut
// que pour le dépôt de la MR elle-même (H-2).
const RE_CITE = /(?<![\w/.-])((?:[\w.-]+\/)*[\w.-]+)?#(\d+)(?!\d)/g;
function cite(titre: string, mr: string, ref: string): boolean {
  const depotMr = mr.split(/[!#]/)[0];
  for (const m of titre.matchAll(RE_CITE)) if (memeRef(`${m[1] ?? depotMr}#${m[2]}`, ref)) return true;
  return false;
}
const numeroMr = (e: { ref: string; kind?: string; nature?: string }) => {
  const n = e.ref.split(/[!#]/).pop();
  return (e.kind ?? e.nature) === 'PR' ? `PR #${n}` : `MR !${n}`;
};

function etatChaine(c: ChaineOrders): string {
  if (c.ouverte) return c.enCours ? 'en cours' : 'en attente de prise';
  return c.issue === 'fail' ? 'fermée en échec' : 'fermée';
}

// Première règle qui vaut (BR-012). Sans `tickets`, les règles 2 et 3 sont sautées.
export function voie(prise: PriseVue, chaines: readonly ChaineOrders[], tickets?: TicketsOrders): Voie {
  const lancee = chaines
    .filter((c) => c.ticket && memeRef(c.ticket, prise.ref) && (c.debut ?? Infinity) >= prise.a - FENETRE)
    .sort((x, y) => (x.debut ?? Infinity) - (y.debut ?? Infinity))[0];
  if (lancee) return { voie: 'B', nom: 'chaîne', resultat: `chaîne lancée · ${etatChaine(lancee)}` };

  const elements = tickets?.elements ?? [];
  const decision = tickets?.regles?.decision;
  if (decision && elements.some((e) => e.nature === 'ticket' && memeRef(e.ref, prise.ref) && e.statut === decision)) {
    return { voie: 'C', nom: 'décision', resultat: 'décision demandée au user' };
  }

  const fusionnee = (tickets?.activite ?? [])
    .filter((a) => a.state === 'merged' && a.kind !== 'ticket' && cite(a.title, a.ref, prise.ref))
    .sort((x, y) => (instant(y.updated) ?? 0) - (instant(x.updated) ?? 0))[0];
  if (fusionnee) {
    const t = instant(fusionnee.updated);
    return { voie: 'A', nom: 'correctif', resultat: `${numeroMr(fusionnee)}, fusionnée${t === null ? '' : ` à ${heure(t)}`}` };
  }
  const ouverte = elements.find((e) => e.nature !== 'ticket' && cite(e.title, e.ref, prise.ref));
  if (ouverte) return { voie: 'A', nom: 'correctif', resultat: `${numeroMr(ouverte)} ouverte` };

  if (prise.statut !== 'closed') return { voie: null, nom: '—', resultat: 'en cours' };
  return { voie: 'A', nom: 'correctif', resultat: `corrigé, bead fermé${prise.ferme_a === null ? '' : ` à ${heure(prise.ferme_a)}`}` };
}

// ---------------------------------------------------------------------------------------------- journal

export interface LigneJournal {
  bead: string;
  heure: string;
  ref: string;
  titre: string;
  voie: Voie;
  nouveau: boolean; // prise de moins d'une heure
}
export interface Journal {
  lignes: LigneJournal[];
  reste: number; // « + N autres »
  vide: string | null; // le texte à montrer quand il n'y a aucune ligne
}

export function journal(o: OrderVue, chaines: readonly ChaineOrders[], tickets: TicketsOrders | undefined, maintenant: number): Journal {
  const lignes = [...o.prises]
    .sort((x, y) => y.a - x.a)
    .map((p) => ({ bead: p.bead, heure: heure(p.a), ref: p.ref, titre: p.titre, voie: voie(p, chaines, tickets), nouveau: maintenant - p.a < HEURE }));
  return {
    lignes,
    reste: Math.max(0, o.n_prises - o.prises.length),
    vide: lignes.length ? null : o.historique === 'indisponible' ? 'journal indisponible' : 'aucune prise ces 24 h',
  };
}

// ---------------------------------------------------------------------------------------------- puce d'une chaîne

// La prise attribuée la plus récente du ticket de la chaîne, antérieure à son lancement (à 120 s près).
export function puce(chaine: Pick<ChaineOrders, 'ticket' | 'debut'>, orders: readonly OrderVue[]): string | null {
  const t = chaine.ticket;
  if (!t) return null;
  const limite = (chaine.debut ?? Infinity) + FENETRE;
  let prise: PriseVue | null = null;
  for (const o of orders) for (const p of o.prises) if (memeRef(p.ref, t) && p.a <= limite && (!prise || p.a > prise.a)) prise = p;
  return prise ? `⚙ order · pris à ${heure(prise.a)}` : null;
}
