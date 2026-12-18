// Le cœur installé est-il à jour ? Relevé de la branche suivie sur GitLab (GET seulement, jamais d'écriture),
// gardé en mémoire et rafraîchi par minuterie : une page ou une connexion de plus ne déclenche aucun appel.
// Le jeton est lu dans son fichier à chaque relevé ; il ne part que dans l'en-tête PRIVATE-TOKEN vers l'origine
// de `mise_a_jour.url`, sans redirection suivie, et ne figure ni dans la vue, ni dans une erreur, ni dans le
// journal : la raison d'un échec vient d'une liste fermée de textes (RAISONS). Page wiki : Conception, « Version du cœur ».
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { ajv } from './modules.ts';
import type { MiseAJour, VersionCockpit } from './protocole.ts';

export interface ConfigMiseAJour {
  url: string; // base https de la forge, préfixe de chemin admis
  projet: string | number; // chemin ou id
  jeton: string; // fichier du jeton (read_api suffit)
  branche?: string; // main
  intervalle_min?: number; // 60, plancher 10
}

export const RAISONS = {
  injoignable: 'forge injoignable',
  delai: 'délai dépassé',
  acces: 'accès refusé par la forge',
  introuvable: 'projet ou branche introuvable',
  commit: 'commit installé introuvable sur la forge',
  inattendue: 'réponse inattendue de la forge',
  redirection: 'redirection refusée',
  jeton: 'jeton illisible ou vide',
  version: 'version installée inconnue',
  config: 'config mise_a_jour invalide',
  attente: 'premier relevé en attente',
} as const;

export const INTERVALLE_DEFAUT_MIN = 60;
export const INTERVALLE_PLANCHER_MIN = 10;
export const MRS_MAX = 20;
export const TITRE_MAX = 200;
const PAGES_COMMITS = 10; // de 100 : au-delà, « plus de 1000 »
const PAGES_MRS = 3;
const DELAI_REQUETE_MS = 10_000;
const DELAI_RELEVE_MS = 60_000; // le relevé entier : jusqu'à ~16 requêtes

class ErreurReleve extends Error {}
const refus = (raison: string) => new ErreurReleve(raison);

const validerConfig = ajv.compile<ConfigMiseAJour>({
  type: 'object',
  required: ['url', 'projet', 'jeton'],
  additionalProperties: false,
  properties: {
    url: { type: 'string', minLength: 1, maxLength: 300 },
    projet: { anyOf: [{ type: 'string', minLength: 1, maxLength: 200 }, { type: 'integer', minimum: 1 }] },
    jeton: { type: 'string', minLength: 1, maxLength: 300 },
    branche: { type: 'string', pattern: '^[\\w./+@#-]+$', maxLength: 100 },
    intervalle_min: { type: 'integer', minimum: INTERVALLE_PLANCHER_MIN, maximum: 1440 },
  },
});

// Config valide, ou le nom du champ fautif (jamais sa valeur).
export function validerConfigMiseAJour(c: unknown): { config: ConfigMiseAJour } | { champ: string } {
  if (!validerConfig(c)) {
    const e = validerConfig.errors?.[0];
    const p = e?.params as { missingProperty?: string; additionalProperty?: string } | undefined;
    const champ = e?.instancePath.slice(1) || p?.missingProperty || p?.additionalProperty || '';
    return { champ: /^\w{1,32}$/.test(champ) ? champ : 'mise_a_jour' };
  }
  try {
    const u = new URL(c.url);
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash) return { champ: 'url' };
  } catch {
    return { champ: 'url' };
  }
  return { config: c };
}

const SHA = { type: 'string', pattern: '^[0-9a-f]{40,64}$' };
const COMMIT = { type: 'object', required: ['id'], properties: { id: SHA } };
const valCommit = ajv.compile<{ id: string }>(COMMIT);
const valCommits = ajv.compile<{ id: string }[]>({ type: 'array', maxItems: 100, items: COMMIT });
const valBranche = ajv.compile<{ commit: { id: string } }>({ type: 'object', required: ['commit'], properties: { commit: COMMIT } });
const texte = { type: 'string', nullable: true };
interface Mr {
  iid: number;
  title: string;
  web_url: string;
  merged_at?: string | null;
  merge_commit_sha?: string | null;
  squash_commit_sha?: string | null;
  sha?: string | null;
}
const valMrs = ajv.compile<Mr[]>({
  type: 'array',
  maxItems: 100,
  items: {
    type: 'object',
    required: ['iid', 'title', 'web_url'],
    properties: { iid: { type: 'integer' }, title: { type: 'string' }, web_url: { type: 'string' }, merged_at: texte, merge_commit_sha: texte, squash_commit_sha: texte, sha: texte },
  },
});

const tilde = (p: string) => p.replace(/^~(?=\/|$)/, homedir());

function lireJeton(chemin: string): string {
  try {
    const t = readFileSync(tilde(chemin), 'utf8').trim();
    if (t) return t;
  } catch {
    /* illisible : même raison que vide */
  }
  throw refus(RAISONS.jeton);
}

type Valideur<T> = ((x: unknown) => x is T) & { errors?: unknown };

// Un relevé : 2 GET quand le cœur est à la tête, 5 au plus sinon (hors pages). Rend le résultat sans heure : le releveur la pose.
export async function releverGitlab(
  c: ConfigMiseAJour,
  version: VersionCockpit,
  signal: AbortSignal,
  delaiRequeteMs = DELAI_REQUETE_MS,
): Promise<MiseAJour> {
  const projet = `${c.url.replace(/\/+$/, '')}/api/v4/projects/${/^\d+$/.test(String(c.projet)) ? c.projet : encodeURIComponent(c.projet)}`;
  const origine = new URL(c.url).origin;
  const branche = c.branche ?? 'main';
  const jeton = lireJeton(c.jeton);

  // `introuvable` : la raison d'une 404, ou null pour la rendre telle quelle (rien).
  const get = async <T>(chemin: string, q: URLSearchParams, valider: Valideur<T>, introuvable: string | null): Promise<{ corps: T; suite: boolean } | null> => {
    let r: Response;
    try {
      r = await fetch(`${projet}${chemin}?${q}`, {
        method: 'GET',
        headers: { 'PRIVATE-TOKEN': jeton, accept: 'application/json' },
        redirect: 'error', // le jeton n'irait pas ailleurs que vers l'URL configurée
        signal: AbortSignal.any([AbortSignal.timeout(delaiRequeteMs), signal]),
      });
    } catch (e) {
      const err = e as Error;
      if (err.name === 'AbortError') throw err; // arrêt demandé : le releveur n'écrit rien
      if (err.name === 'TimeoutError') throw refus(RAISONS.delai);
      throw refus((err.cause as Error | undefined)?.message === 'unexpected redirect' ? RAISONS.redirection : RAISONS.injoignable);
    }
    if (!r.ok) {
      void r.body?.cancel();
      if (r.status === 401 || r.status === 403) throw refus(RAISONS.acces);
      if (r.status === 404) {
        if (introuvable === null) return null;
        throw refus(introuvable);
      }
      throw refus(`${RAISONS.inattendue} (HTTP ${r.status})`);
    }
    let corps: unknown;
    try {
      corps = await r.json();
    } catch (e) {
      if ((e as Error).name === 'AbortError') throw e;
      throw refus(RAISONS.inattendue);
    }
    if (!valider(corps)) throw refus(RAISONS.inattendue);
    return { corps, suite: !!r.headers.get('x-next-page') };
  };
  const un = async <T>(chemin: string, q: URLSearchParams, valider: Valideur<T>, introuvable: string) => (await get(chemin, q, valider, introuvable))!.corps;
  const liste = async <T>(chemin: string, o: Record<string, string>, valider: Valideur<T[]>, max: number) => {
    const out: T[] = [];
    for (let page = 1; ; page++) {
      const r = (await get(chemin, new URLSearchParams({ ...o, per_page: '100', page: String(page) }), valider, RAISONS.introuvable))!;
      out.push(...r.corps);
      if (!r.suite) return { out, plus: false };
      if (page >= max) return { out, plus: true };
    }
  };

  const tete = (await un('/repository/branches/' + encodeURIComponent(branche), new URLSearchParams(), valBranche, RAISONS.introuvable)).commit.id;
  const mien = (await un('/repository/commits/' + version.commit, new URLSearchParams(), valCommit, RAISONS.commit)).id;
  if (mien === tete) return { etat: 'a_jour', branche };

  // Le commit installé n'est pas un ancêtre de la branche suivie (en avance, divergé, historiques sans lien) :
  // on le dit, sans compter de faux retard.
  const q = new URLSearchParams();
  q.append('refs[]', mien);
  q.append('refs[]', branche);
  if ((await get('/repository/merge_base', q, valCommit, null))?.corps.id !== mien) return { etat: 'diverge', branche };

  const commits = await liste('/repository/commits', { ref_name: `${mien}..${branche}` }, valCommits, PAGES_COMMITS);
  const retard = new Set(commits.out.map((x) => x.id));
  // `updated_after` avec un jour de marge (le décalage d'une date `+01:00` casserait la requête, d'où l'UTC) :
  // l'appartenance au retard fait le tri, la marge ne coûte rien.
  // ponytail: 3 pages de 100 MR au plus ; au-delà, la liste est partielle, sans le dire.
  const depuis = new Date(Date.parse(version.date) - 86_400_000).toISOString();
  const fusionnees = await liste('/merge_requests', { state: 'merged', target_branch: branche, updated_after: depuis }, valMrs, PAGES_MRS);
  const retenues = fusionnees.out
    .filter((m) => [m.merge_commit_sha, m.squash_commit_sha, m.sha].some((s) => s && retard.has(s)))
    .sort((a, b) => Date.parse(b.merged_at ?? '') - Date.parse(a.merged_at ?? '') || b.iid - a.iid);
  const lien = (w: string) => {
    try {
      const u = new URL(w);
      return /^https?:$/.test(u.protocol) && u.origin === origine && !u.username && !u.password ? u.href : undefined;
    } catch {
      return undefined;
    }
  };
  return {
    etat: 'retard',
    branche,
    retard: retard.size,
    ...(commits.plus ? { retard_plus: true } : {}),
    mrs: retenues.slice(0, MRS_MAX).map((m) => ({ iid: m.iid, titre: m.title.slice(0, TITRE_MAX), ...(lien(m.web_url) ? { lien: lien(m.web_url) } : {}) })),
    ...(retenues.length > MRS_MAX ? { autres: retenues.length - MRS_MAX } : {}),
  };
}

export interface OptionsReleveur {
  config: unknown; // la section `mise_a_jour` de la config, telle quelle
  version: VersionCockpit | null;
  journal: (m: string) => void;
  changement: () => void; // un relevé s'est terminé : la vue a changé
  delaiInitialMs: number;
  // injectables pour les tests : la minuterie (rend son annulation) et le relevé
  planifier?: (f: () => void, ms: number) => () => void;
  relever?: typeof releverGitlab;
}

const minuterie = (f: () => void, ms: number) => {
  const t = setTimeout(f, ms);
  return () => clearTimeout(t);
};

// Garde le dernier résultat ; le relevé suivant est planifié quand le précédent finit (pas de chevauchement).
// Un relevé interrompu par arreter() n'écrit rien, ne journalise rien et ne replanifie rien.
export class Releveur {
  private etat: MiseAJour;
  private bon?: MiseAJour;
  private annuler?: () => void;
  private readonly arret = new AbortController();
  private readonly config?: ConfigMiseAJour;

  private readonly o: OptionsReleveur;

  constructor(o: OptionsReleveur) {
    this.o = o;
    const v = validerConfigMiseAJour(o.config);
    if ('config' in v) this.config = v.config;
    else o.journal(`mise à jour : ${RAISONS.config} (champ ${v.champ})`);
    const raison = !this.config ? RAISONS.config : !o.version ? RAISONS.version : RAISONS.attente;
    this.etat = { etat: 'inconnu', ...(this.config ? { branche: this.config.branche ?? 'main' } : {}), raison };
  }

  vue(): MiseAJour {
    return this.etat;
  }

  demarrer(): void {
    if (this.config && this.o.version) this.planifier(this.o.delaiInitialMs);
  }

  arreter(): void {
    this.arret.abort();
    this.annuler?.();
    this.annuler = undefined;
  }

  private planifier(ms: number): void {
    this.annuler = (this.o.planifier ?? minuterie)(() => void this.cycle(), ms);
  }

  private async cycle(): Promise<void> {
    const { config } = this;
    const version = this.o.version;
    if (!config || !version) return;
    const branche = config.branche ?? 'main';
    const signal = AbortSignal.any([this.arret.signal, AbortSignal.timeout(DELAI_RELEVE_MS)]);
    try {
      const r = await (this.o.relever ?? releverGitlab)(config, version, signal);
      if (this.arret.signal.aborted) return;
      this.bon = { ...r, a: new Date().toISOString() };
      this.etat = this.bon;
    } catch (e) {
      if (this.arret.signal.aborted) return;
      const raison =
        e instanceof ErreurReleve ? e.message : (e as Error).name === 'TimeoutError' ? RAISONS.delai : RAISONS.inattendue;
      this.o.journal(`mise à jour : relevé en échec : ${raison}`);
      this.etat = { ...(this.bon ?? { etat: 'inconnu', branche }), raison, essai: new Date().toISOString() };
    }
    this.o.changement();
    this.planifier((config.intervalle_min ?? INTERVALLE_DEFAUT_MIN) * 60_000);
  }
}
