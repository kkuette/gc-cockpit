// Orders de Gas City : calcul pur (ni réseau, ni fichier). Classement city / pack, rôle des orders du pack,
// reconnaissance des prises (beads créés par un order), attribution d'une prise à un passage, et vue publiée.
// La vue est bâtie par liste blanche : `exec`, `gate`, `timeout_ms` et `capture_output` ne la quittent jamais.
import { nomRig, tableRigs, type TableRigs } from './projets.ts';

type Json = Record<string, unknown>;

export type Famille = 'city' | 'pack';
export type Role = 'sante' | 'menage' | 'base' | 'evenement' | 'autres';

// Ordre d'affichage des groupes de la ligne d'entretien.
export const ROLES: readonly { id: Role; libelle: string }[] = [
  { id: 'sante', libelle: 'Santé' },
  { id: 'menage', libelle: 'Ménage' },
  { id: 'base', libelle: 'Base et sauvegardes' },
  { id: 'evenement', libelle: 'Sur événement' },
  { id: 'autres', libelle: 'Autres' },
];

// Noms des 21 orders du pack relevés par GET /orders (lecture seule) : jamais un `exec`. Un order du pack ajouté
// plus tard tombe dans « Autres » tant que la table ou `orders_roles` ne le range pas.
export const TABLE_ROLES: Record<string, Role> = {
  'dolt-health': 'sante',
  'beads-health': 'sante',
  'mol-dog-doctor': 'sante',
  'spawn-storm-detect': 'sante',
  'mol-dog-backup': 'base',
  'mol-dog-compactor': 'base',
  'mol-dog-phantom-db': 'base',
  'dolt-remotes-patrol': 'base',
  'jsonl-export': 'base',
  'wisp-compact': 'base',
  'gate-sweep': 'menage',
  'orphan-sweep': 'menage',
  'order-tracking-sweep': 'menage',
  'cross-rig-deps': 'menage',
  'nudge-mail-sweep': 'menage',
  'renudge-stale-human-gates': 'menage',
  'prune-branches': 'menage',
  reaper: 'menage',
  'cascade-nudge-on-blocker-close': 'evenement',
  'notify-on-human-gate-creation': 'evenement',
  'nudge-on-route': 'evenement',
};

const estRole = (v: unknown): v is Role => ROLES.some((r) => r.id === v);
const lit = (t: Record<string, Role>, k: unknown): Role | undefined => (typeof k === 'string' && Object.hasOwn(t, k) ? t[k] : undefined);
const texte = (v: unknown, max: number): string | null => (typeof v === 'string' ? v.slice(0, max) : null);

// Table des rôles : celle du code, complétée et corrigée par `orders_roles` (valeurs hors ROLES ignorées).
export function tableRoles(extra: unknown): Record<string, Role> {
  const table = { ...TABLE_ROLES };
  if (extra && typeof extra === 'object' && !Array.isArray(extra)) for (const [nom, r] of Object.entries(extra)) if (estRole(r)) table[nom] = r;
  return table;
}

// `orders_city` (noms) range un order parmi ceux de la city quel que soit son `exec` ; sinon un `exec` en
// `$PACK_DIR…` ou en commande `gc …` désigne un order du pack.
export function famille(o: Json, ordersCity: readonly string[] = []): Famille {
  if (ordersCity.includes(String(o.name)) || ordersCity.includes(String(o.scoped_name))) return 'city';
  const exec = typeof o.exec === 'string' ? o.exec.trimStart() : '';
  return exec.startsWith('$PACK_DIR') || exec.startsWith('${PACK_DIR}') || /^gc(\s|$)/.test(exec) ? 'pack' : 'city';
}

export function role(o: Json, table: Record<string, Role>): Role {
  if (o.trigger === 'event') return 'evenement';
  return lit(table, o.name) ?? lit(table, o.scoped_name) ?? 'autres';
}

export const PRISE_DEFAUT = String.raw`^(\S+#\d+) : (.+) — prise en charge automatique$`;
const MAX_TITRE = 300;

// Compilée une fois. Le message ne cite jamais l'expression.
export function compilerPrise(src: unknown = PRISE_DEFAUT): RegExp {
  const echec = () => new Error('city.prise : expression invalide');
  if (typeof src !== 'string') throw echec();
  try {
    if ((new RegExp(src + '|').exec('')?.length ?? 0) - 1 < 2) throw echec();
    return new RegExp(src);
  } catch {
    throw echec();
  }
}

export interface Prise {
  bead: string;
  ref: string;
  titre: string;
  a: number; // création du bead (ms)
  statut: 'open' | 'in_progress' | 'closed';
  ferme_a: number | null;
  order?: string; // scoped_name de l'order, une fois la prise attribuée : survit à la fenêtre de l'historique
}

const ms = (v: unknown) => {
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return Number.isFinite(t) ? t : null;
};

export function reconnaitre(bead: Json, re: RegExp): Prise | null {
  const titre = bead.title;
  if (typeof titre !== 'string' || titre.length > MAX_TITRE || typeof bead.id !== 'string' || !bead.id) return null;
  const m = re.exec(titre);
  const a = ms(bead.created_at);
  if (!m || a === null) return null;
  const statut = bead.status === 'closed' ? 'closed' : bead.status === 'in_progress' ? 'in_progress' : 'open';
  return { bead: bead.id, ref: m[1], titre: m[2], a, statut, ferme_a: statut === 'closed' ? ms(bead.closed_at) : null };
}

export const FENETRE_PASSAGE = 120_000;
const DUREE_GARDE = 24 * 3_600_000;

// Passage de l'order le plus proche, commencé au plus 120 s avant la création du bead ; égalité = nom le plus petit.
export function attribuer(prise: Prise, passages: ReadonlyMap<string, readonly number[]>): string | null {
  let meilleur: string | null = null;
  let ecart = Infinity;
  for (const [nom, temps] of passages) {
    for (const t of temps) {
      const d = prise.a - t;
      if (d < 0 || d > FENETRE_PASSAGE) continue;
      if (d < ecart || (d === ecart && meilleur !== null && nom < meilleur)) {
        meilleur = nom;
        ecart = d;
      }
    }
  }
  return meilleur;
}

// Une prise de moins de 120 s sans passage visible n'est peut-être qu'en avance sur son historique : à ne pas écarter.
export const enAttente = (prise: Prise, maintenant: number) => maintenant - prise.a <= FENETRE_PASSAGE;

// Fusion par bead (la lecture récente remplace l'ancienne, l'order déjà attribué est gardé), 24 h, récent d'abord.
export function fusionner(gardees: readonly Prise[], vues: readonly Prise[], maintenant: number): Prise[] {
  const par = new Map<string, Prise>();
  for (const p of gardees) par.set(p.bead, p);
  for (const p of vues) {
    const order = p.order ?? par.get(p.bead)?.order;
    par.set(p.bead, order === undefined ? p : { ...p, order });
  }
  return [...par.values()]
    .filter((p) => p.a >= maintenant - DUREE_GARDE)
    .sort((x, y) => y.a - x.a || (x.bead < y.bead ? -1 : 1));
}

export const MAX_PRISES = 20;
export const MAX_ORDERS = 100;

export interface Options {
  ordersCity?: readonly string[];
  roles?: Record<string, Role>;
  // Début des passages par order de la city (scoped_name) ; `null` = historique illisible ; absent = jamais lu (pack).
  historiques?: ReadonlyMap<string, readonly number[] | null>;
  controle?: boolean;
  table?: TableRigs; // #95 : rig → projet
}

export function vueOrders(orders: readonly Json[], check: readonly Json[], prises: readonly Prise[], opts: Options = {}) {
  const { ordersCity = [], roles = TABLE_ROLES, historiques = new Map(), controle = true, table = tableRigs() } = opts;
  const verifs = new Map(check.map((c) => [String(c.scoped_name ?? c.name), c]));
  const passages = new Map([...historiques].filter((e): e is [string, readonly number[]] => Array.isArray(e[1])));
  const parOrder = new Map<string, Prise[]>();
  for (const p of [...prises].sort((x, y) => y.a - x.a)) {
    const nom = p.order ?? attribuer(p, passages);
    if (nom !== null) parOrder.set(nom, [...(parOrder.get(nom) ?? []), p]);
  }
  const lignes = orders.map((o) => {
    const scoped = texte(o.scoped_name, 200) ?? texte(o.name, 200) ?? '';
    const fam = famille(o, ordersCity);
    const v = verifs.get(String(o.scoped_name ?? o.name));
    const liste = fam === 'city' ? (parOrder.get(String(o.scoped_name ?? o.name)) ?? []) : [];
    const h = historiques.get(String(o.scoped_name ?? o.name));
    return {
      nom: texte(o.name, 200) ?? scoped,
      scoped,
      description: texte(o.description, 500) ?? '',
      famille: fam,
      ...(fam === 'pack' && { role: role(o, roles) }),
      trigger: texte(o.trigger, 50) ?? '',
      ...(texte(o.interval, 50) !== null && { interval: texte(o.interval, 50) }),
      ...(texte(o.on, 100) !== null && { on: texte(o.on, 100) }),
      projet: table(nomRig(o.rig)), // #95 : champ `rig` de l'API s'il existe (texte valide), sinon null
      enabled: o.enabled !== false,
      ...(typeof v?.due === 'boolean' && { due: v.due }),
      ...(texte(v?.last_run, 40) !== null && { last_run: texte(v?.last_run, 40) }),
      ...(texte(v?.last_run_outcome, 100) && { outcome: texte(v?.last_run_outcome, 100) }),
      historique: fam === 'pack' ? null : Array.isArray(h) ? ('ok' as const) : ('indisponible' as const),
      prises: liste.slice(0, MAX_PRISES),
      n_prises: liste.length,
    };
  });
  // City d'abord, puis le pack, chacun par nom.
  lignes.sort((x, y) => (x.famille === y.famille ? 0 : x.famille === 'city' ? -1 : 1) || (x.nom < y.nom ? -1 : x.nom > y.nom ? 1 : 0));
  return { orders: lignes.slice(0, MAX_ORDERS), controle };
}
