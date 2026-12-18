// Fournisseur GitHub : tickets et PR ouverts des dépôts, organisations et utilisateurs configurés,
// et l'activité des 24 h. GET seulement, jamais d'écriture. Le jeton est lu dans un fichier à
// chaque relevé ; il ne part que dans l'en-tête authorization vers l'URL configurée : ni
// redirection suivie, ni page suivante hors de l'origine de la source, et il ne figure ni dans un
// message d'erreur, ni dans un journal, ni dans la vue.
import { lireJeton, PAGES_MAX, type Releve } from './gitlab.ts';
import type { Activite, Nature, Ticket } from './regles.ts';

export interface ConfigGithub {
  url: string; // base de l'API : https://api.github.com, ou https://forge.exemple/api/v3
  jeton: string; // fichier du jeton (droits de lecture suffisent)
  organisations: string[];
  utilisateurs: string[];
  depots: string[]; // « org/depot », hors des organisations et des utilisateurs
}

// Quota épuisé : la source attend `reprise` (ms epoch) avant de redemander. Ni jeton ni corps de réponse.
export class LimiteDebit extends Error {
  reprise: number;
  constructor(reprise: number) {
    super(`limite de débit GitHub atteinte, reprise à ${new Date(reprise).toISOString()}`);
    this.name = 'LimiteDebit';
    this.reprise = reprise;
  }
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const enc = encodeURIComponent;
const LOT = 8; // dépôts relevés en même temps : GitHub déconseille les rafales
const NEXT = /<([^>]+)>\s*;\s*rel="?next"?/;

// Base web des liens : api.github.com donne github.com, un suffixe /api/v3 (Enterprise) est retiré,
// sinon l'URL elle-même sert (fausses forges).
export const baseWeb = (api: string): string => (new URL(api).hostname === 'api.github.com' ? 'https://github.com' : api.replace(/\/+$/, '').replace(/\/api\/v3$/, ''));

export async function lireGithub(c: ConfigGithub, maintenant = Date.now(), signal?: AbortSignal): Promise<Releve> {
  const base = c.url.replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]/.test(base)) throw new Error('tickets.github.url manquante ou invalide');
  if (!c.depots.length && !c.organisations.length && !c.utilisateurs.length) throw new Error('aucune organisation, aucun utilisateur ni dépôt dans tickets.github');
  const depotsDeclares = c.depots.map((d) => {
    if (!/^[^/\s]+\/[^/\s]+$/.test(d)) throw new Error(`dépôt invalide dans tickets.github.depots : ${d}`);
    return d;
  });
  const jeton = lireJeton(c.jeton, 'GitHub');
  const origine = new URL(base).origin;
  const racine = new URL(base).pathname.replace(/\/+$/, '');
  const web = baseWeb(base);

  // Un chemin d'erreur sans la chaîne de requête ni le préfixe de l'API.
  const nom = (u: URL) => (u.pathname.startsWith(racine) ? u.pathname.slice(racine.length) : u.pathname);
  let tronque = false;
  let reprise = 0; // quota épuisé par une réponse 2xx : le relevé finit, la source attend ensuite

  const requete = async (u: URL): Promise<Response> => {
    const r = await fetch(u, {
      method: 'GET',
      headers: { authorization: `Bearer ${jeton}`, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'gc-cockpit' },
      redirect: 'error',
      signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]),
    }).catch((e: Error) => {
      throw new Error(`GitHub injoignable sur ${nom(u)} : ${(e.cause as Error | undefined)?.message ?? e.message}`);
    });
    const reste = r.headers.get('x-ratelimit-remaining');
    const reset = Number(r.headers.get('x-ratelimit-reset'));
    const attente = Number(r.headers.get('retry-after'));
    if (r.status === 403 || r.status === 429) {
      if (reste === '0') throw new LimiteDebit(reset > 0 ? reset * 1000 : maintenant + 60_000);
      if (attente > 0) throw new LimiteDebit(maintenant + attente * 1000);
    }
    if (!r.ok) throw new Error(`HTTP ${r.status} sur ${nom(u)}`);
    if (reste === '0' && reset > 0) reprise = Math.max(reprise, reset * 1000);
    return r;
  };

  // Les pages d'une liste (Link: rel="next"), PAGES_MAX au plus. La page suivante n'est demandée
  // que si elle est de l'origine configurée : un Link piégé n'emporterait pas le jeton.
  const tout = async (chemin: string, params: Record<string, string>): Promise<Json[]> => {
    const out: Json[] = [];
    let u: URL | null = new URL(`${base}${chemin}?${new URLSearchParams({ ...params, per_page: '100' })}`);
    for (let n = 1; u; n++) {
      const r = await requete(u);
      const page = (await r.json()) as unknown;
      if (!Array.isArray(page)) throw new Error(`réponse inattendue sur ${nom(u)}`);
      out.push(...page);
      const suivant = NEXT.exec(r.headers.get('link') ?? '')?.[1];
      if (!suivant) break;
      u = new URL(suivant, u);
      if (u.origin !== origine) throw new Error('pagination hors de la source refusée');
      if (n >= PAGES_MAX) {
        tronque = true;
        break;
      }
    }
    return out;
  };

  // Dépôts à relever : déclarés, puis ceux des organisations et des utilisateurs (ni archivés, ni
  // sans tickets : leur liste d'éléments répond 410 et ferait échouer toute la source).
  const listes = await Promise.all([
    ...c.organisations.map((o) => tout(`/orgs/${enc(o)}/repos`, { type: 'all' })),
    ...c.utilisateurs.map((u) => tout(`/users/${enc(u)}/repos`, { type: 'owner' })),
  ]);
  const depots = new Map<string, string>();
  const ajouter = (nom: string) => depots.has(nom.toLowerCase()) || depots.set(nom.toLowerCase(), nom); // la casse varie, la première forme gagne
  depotsDeclares.forEach(ajouter);
  for (const x of listes.flat()) if (!x.archived && x.has_issues !== false) ajouter(x.full_name);

  const depuis = new Date(maintenant - 86_400_000).toISOString();
  const tickets: Ticket[] = [];
  const activite: Activite[] = [];
  const nature = (i: Json): Nature => ('pull_request' in i ? 'PR' : 'ticket');
  const noms = [...depots.values()];
  for (let k = 0; k < noms.length; k += LOT) {
    await Promise.all(
      noms.slice(k, k + LOT).map(async (repo) => {
        const [o, r] = repo.split('/');
        const chemin = `/repos/${enc(o)}/${enc(r)}/issues`;
        const [ouverts, recents] = await Promise.all([tout(chemin, { state: 'open' }), tout(chemin, { state: 'all', since: depuis })]);
        for (const i of ouverts) {
          tickets.push({
            nature: nature(i), source: '', ref: `${repo}#${i.number}`, title: i.title, url: i.html_url, repo,
            labels: (i.labels ?? []).map((l: string | Json) => (typeof l === 'string' ? l : l.name)),
            assignes: (i.assignees ?? []).map((a: Json) => a.login),
            jalon: i.milestone?.title || '', due: (i.milestone?.due_on || '').slice(0, 10), description: i.body ?? '', updated: i.updated_at ?? null,
          });
        }
        for (const i of recents) activite.push({ source: '', ref: `${repo}#${i.number}`, title: i.title, url: i.html_url, state: i.state, updated: i.updated_at, kind: nature(i) });
      }),
    );
  }
  return {
    web,
    tronque,
    ...(reprise ? { reprise } : {}),
    liste: { base: `${web}/{repo}/issues?q=is%3Aopen`, label: '+label%3A%22{label}%22', assigne: '+assignee%3A{u}' },
    tickets,
    activite,
  };
}
