// Fournisseur GitLab : tickets et MR ouverts des groupes et des projets configurés, et l'activité
// des 24 h (tickets et MR). GET seulement, jamais d'écriture. Le jeton est lu dans un fichier à
// chaque relevé ; il ne part que dans l'en-tête PRIVATE-TOKEN vers l'URL configurée, jamais
// dans un message d'erreur, un journal ou la vue.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import type { Activite, Nature, Ticket } from './regles.ts';

export interface ConfigGitlab {
  url: string; // https://forge.exemple
  jeton: string; // fichier du jeton (scope read_api suffit)
  groupes: string[];
  projets: string[]; // projets hors des groupes
}

export const PAGES_MAX = 20; // pages de 100 par liste : au-delà, le relevé est tronqué plutôt que sans fin

export interface Releve {
  tickets: Ticket[]; // tickets et MR ouvertes (`nature`), source '' : le module l'étiquette
  tronque?: boolean; // une liste a dépassé PAGES_MAX pages : le relevé est partiel
  reprise?: number; // ms epoch : quota épuisé, la source ne redemande rien avant (GitHub)
  activite: Activite[];
  web: string; // base des liens
  // liste filtrée d'une case de la carte de chaleur : {repo}, un {label} par label, {u} pour un assigné
  liste: { base: string; label: string; assigne?: string };
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const tilde = (p: string) => p.replace(/^~(?=\/|$)/, homedir());
const enc = (ref: string) => (/^\d+$/.test(ref) ? ref : encodeURIComponent(ref));

// Jeton d'un fournisseur : le chemin du fichier figure dans l'erreur, jamais son contenu.
export function lireJeton(chemin: string, forge: string): string {
  let t: string;
  try {
    t = readFileSync(tilde(chemin), 'utf8').trim();
  } catch {
    throw new Error(`jeton ${forge} illisible : ${chemin}`);
  }
  if (!t) throw new Error(`jeton ${forge} vide : ${chemin}`);
  return t;
}

export async function lireGitlab(c: ConfigGitlab, maintenant = Date.now(), signal?: AbortSignal): Promise<Releve> {
  const web = c.url.replace(/\/+$/, '');
  if (!/^https?:\/\//.test(web)) throw new Error('tickets.gitlab.url manquante ou invalide');
  const portees = [...c.groupes.map((g) => `/groups/${enc(g)}`), ...c.projets.map((p) => `/projects/${enc(p)}`)];
  if (!portees.length) throw new Error('aucun groupe ni projet dans tickets.gitlab');
  const jeton = lireJeton(c.jeton, 'GitLab');

  // Les pages d'une liste (X-Next-Page), PAGES_MAX au plus. Pas de redirection suivie : le jeton
  // n'irait pas ailleurs que vers l'URL configurée.
  let tronque = false;
  const tout = async (chemin: string, params: Record<string, string>): Promise<Json[]> => {
    const out: Json[] = [];
    for (let page = '1', n = 1; page; n++) {
      const q = new URLSearchParams({ ...params, per_page: '100', page });
      const r = await fetch(`${web}/api/v4${chemin}?${q}`, {
        method: 'GET',
        headers: { 'PRIVATE-TOKEN': jeton, accept: 'application/json' },
        redirect: 'error',
        signal: AbortSignal.any([AbortSignal.timeout(30_000), ...(signal ? [signal] : [])]),
      }).catch((e: Error) => {
        throw new Error(`GitLab injoignable sur ${chemin} : ${(e.cause as Error | undefined)?.message ?? e.message}`);
      });
      if (!r.ok) throw new Error(`HTTP ${r.status} sur ${chemin}`);
      out.push(...((await r.json()) as Json[]));
      page = r.headers.get('x-next-page') ?? '';
      if (page && n >= PAGES_MAX) {
        tronque = true;
        break;
      }
    }
    return out;
  };

  const since = new Date(maintenant - 86_400_000).toISOString();
  const lots = await Promise.all(
    portees.map((p) =>
      Promise.all([
        tout(`${p}/issues`, { state: 'opened' }),
        tout(`${p}/issues`, { state: 'all', updated_after: since }),
        tout(`${p}/merge_requests`, { state: 'all', updated_after: since }),
        tout(`${p}/merge_requests`, { state: 'opened' }),
      ]),
    ),
  );
  // un projet listé aussi par son groupe ne compte qu'une fois
  const uniques = (xs: Json[]) => [...new Map(xs.map((x) => [x.references.full as string, x])).values()];
  const ouverts = uniques(lots.flatMap((l) => l[0]));
  const act = (x: Json, kind: Activite['kind']): Activite => ({ source: '', ref: x.references.full, title: x.title, url: x.web_url, state: x.state, updated: x.updated_at, kind });
  // ticket (`g/p#12`) ou MR (`g/p!3`) : le dépôt est ce qui précède le marqueur
  const element = (i: Json, nature: Nature): Ticket => {
    const ref = i.references.full as string;
    return {
      nature, source: '', ref, title: i.title, url: i.web_url, repo: ref.split(nature === 'MR' ? '!' : '#')[0], labels: i.labels ?? [], assignes: (i.assignees ?? []).map((a: Json) => a.username),
      jalon: i.milestone?.title || '', due: i.milestone?.due_date || '', description: i.description ?? '', updated: i.updated_at ?? null,
    };
  };
  return {
    web,
    tronque,
    liste: { base: `${web}/{repo}/-/issues?state=opened`, label: '&label_name[]={label}', assigne: '&assignee_username={u}' },
    tickets: [...ouverts.map((i) => element(i, 'ticket')), ...uniques(lots.flatMap((l) => l[3])).map((i) => element(i, 'MR'))],
    activite: [...uniques(lots.flatMap((l) => l[1])).map((x) => act(x, 'ticket')), ...uniques(lots.flatMap((l) => l[2])).map((x) => act(x, 'MR'))],
  };
}
