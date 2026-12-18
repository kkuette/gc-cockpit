// Module tickets : revue de cap sur une ou plusieurs sources de tickets (GitLab, GitHub), avec
// les règles de regles.ts. Lecture seule : rien n'écrit chez un fournisseur. La vue part poussée
// par la WebSocket ; le corps des tickets et les jetons, jamais.
//
// Chaque source est relevée et gardée à part : cadence et plancher à elle, un état dans le cœur
// (`tickets.<nom>`), un cache dans le dossier d'état de l'instance. Le cœur interroge la source
// toutes les 10 s, le module ne sollicite la forge qu'une fois par max(cadence, plancher) et
// jamais avant la reprise d'une limite de débit : le plancher tient à travers un redémarrage ou
// une réinstallation du module.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Contexte, ModuleServeur, Projet, Source } from '../../serveur/src/contrat.ts';
import { LimiteDebit, lireGithub, type ConfigGithub } from './github.ts';
import { lireGitlab, type ConfigGitlab, type Releve } from './gitlab.ts';
import { REGLES, vue, type Regles } from './regles.ts';

// Un fournisseur rend les éléments ouverts et l'activité des 24 h d'une source.
export type Fournisseur = (config: never, maintenant: number, signal: AbortSignal) => Promise<Releve>;
export const FOURNISSEURS: Record<string, Fournisseur> = { gitlab: lireGitlab, github: lireGithub };

const DEFAUTS_GITHUB: ConfigGithub = { url: '', jeton: '~/.config/github/token', organisations: [], utilisateurs: [], depots: [] };

export const DEFAUTS = {
  fournisseur: 'gitlab', // ancienne forme : `fournisseur` + section `gitlab`, une source unique
  gitlab: { url: '', jeton: '~/.config/gitlab/token', groupes: [], projets: [] } as ConfigGitlab,
  sources: [] as Record<string, unknown>[], // { nom, type, libelle?, cadence?, plancher?, …champs du type }
  cadence: 120, // s entre deux relevés d'une source tant que la page est regardée
  plancher: 60, // s au moins entre deux sollicitations d'une forge, quoi que dise la cadence
  regles: REGLES,
};

// Une source configurée : cadence et plancher résolus, champs du type sur les défauts du type.
export interface SourceConfig {
  nom: string;
  type: string;
  libelle: string;
  cadence: number;
  plancher: number;
  projet: string; // id du projet de la source (#95) : posé par le module, jamais par l'entrée de config
  [champ: string]: unknown;
}
export interface Reglages {
  sources: SourceConfig[];
  regles: Regles;
  ancienneIgnoree: boolean; // `fournisseur` ou `gitlab` posés à côté de `projets` explicites : ignorés, le journal le dit une fois
}

// Ligne de journal (sans valeur de config) quand l'ancienne forme est ignorée sous `projets`.
export const ANCIENNE_IGNOREE = 'tickets : ancienne forme ignorée, les sources viennent de `projets`';
const PROJET_IMPLICITE = 'principal';
// Projets explicites : tout sauf le projet implicite (config sans `projets`) ou l'absence de projets (cœur d'avant #96).
const explicites = (projets?: readonly Projet[]): readonly Projet[] | undefined => (projets?.length && !projets[0].implicite ? projets : undefined);

const SECTIONS: Record<string, object> = { gitlab: DEFAUTS.gitlab, github: DEFAUTS_GITHUB };
// recopiée du cœur (un module n'importe que des types), sans le « . » : le nom sert de fichier de cache
const RE_NOM = /^[a-z][a-z0-9_-]{0,63}$/;
const RESERVES = ['vue', 'donnees']; // sources et sujets du module lui-même

// Config de l'instance sur les défauts. Projets explicites (#95) : les sources viennent de `projets[].sources`, chacune
// étiquetée de son projet, l'ancienne forme est ignorée et une liste vide donne zéro source. Sinon `sources` non vide fait
// foi, puis l'ancienne forme donne une source `gitlab` ; toutes appartiennent au projet implicite. Lève avec un message sans
// jeton : seuls les noms, les rangs et les champs en cause y figurent, jamais une valeur.
export function reglages(config: Record<string, unknown>, projets?: readonly Projet[]): Reglages {
  const c = { ...DEFAUTS, ...config } as typeof DEFAUTS & Record<string, unknown>;
  const regles = { ...REGLES, ...(config.regles as Partial<Regles>) };
  // `x|` accepte la chaîne vide : la longueur du résultat compte les groupes (lève si invalide)
  if (new RegExp(`${regles.defaut}|`).exec('')!.length < 2) throw new Error('tickets.regles.defaut : la date doit être dans un groupe');
  const table = regles.statut_etiquettes as unknown;
  if (!table || typeof table !== 'object' || Array.isArray(table) || Object.values(table).some((v) => typeof v !== 'string' || !v))
    throw new Error('tickets.regles.statut_etiquettes : objet { label: statut } attendu, statuts non vides');
  // une entrée à étiqueter : `pre` nomme sa liste dans les messages (`tickets.sources` ou `projets.<id>.sources`)
  interface Brute { b: unknown; i: number; pre: string; projet: string }
  const explicite = explicites(projets);
  let brutes: Brute[];
  let ancienneIgnoree = false;
  if (explicite) {
    brutes = explicite.flatMap((p) => p.sources.map((b, i) => ({ b, i, pre: `projets.${p.id}.sources`, projet: p.id })));
    // `config` porte toujours les défauts (`fournisseur`, `gitlab`) : seule une valeur qui s'en écarte est une ancienne forme posée
    ancienneIgnoree = c.fournisseur !== DEFAUTS.fournisseur || JSON.stringify(c.gitlab) !== JSON.stringify(DEFAUTS.gitlab);
  } else {
    const projet = projets?.[0]?.id ?? PROJET_IMPLICITE;
    const liste: unknown[] = Array.isArray(c.sources) && c.sources.length ? c.sources : [];
    if (!liste.length) {
      if (c.fournisseur !== 'gitlab') throw new Error(`fournisseur inconnu : ${String(c.fournisseur)}`);
      liste.push({ nom: 'gitlab', type: 'gitlab', libelle: 'GitLab', ...DEFAUTS.gitlab, ...(config.gitlab as Partial<ConfigGitlab>) });
    }
    brutes = liste.map((b, i) => ({ b, i, pre: 'tickets.sources', projet }));
  }
  const vus = new Set<string>();
  const sources = brutes.map(({ b: brute, i, pre, projet }): SourceConfig => {
    if (!brute || typeof brute !== 'object' || Array.isArray(brute)) throw new Error(`${pre}[${i}] : objet attendu`);
    const b = brute as Record<string, unknown>;
    const { nom, type } = b;
    if (typeof nom !== 'string' || !RE_NOM.test(nom)) throw new Error(`${pre}[${i}].nom : minuscules, chiffres, _ et - (64 au plus)`);
    if (RESERVES.includes(nom)) throw new Error(`${pre}[${i}].nom : « ${nom} » est réservé`);
    if (vus.has(nom)) throw new Error(`${explicite ? 'projets' : 'tickets'}.sources : nom en double : ${nom}`);
    vus.add(nom);
    if (typeof type !== 'string' || !FOURNISSEURS[type]) throw new Error(`${pre}.${nom}.type : gitlab ou github`);
    // `projet` vient après l'étalement de l'entrée : une entrée ne peut pas se donner un autre projet
    const s = { ...SECTIONS[type], ...b, libelle: typeof b.libelle === 'string' && b.libelle ? b.libelle : nom, cadence: b.cadence ?? c.cadence, plancher: b.plancher ?? c.plancher, projet } as SourceConfig;
    for (const k of ['cadence', 'plancher'])
      if (typeof s[k] !== 'number' || !(s[k] >= 0)) throw new Error(`${pre}.${nom}.${k} : nombre de secondes attendu`);
    return s;
  });
  return { sources, regles, ancienneIgnoree };
}

const jourLocal = (d = new Date()) => d.toLocaleDateString('sv'); // AAAA-MM-JJ, heure locale

export interface Memo {
  a: number; // ms : dernière sollicitation de la forge (-Infinity : jamais)
  releve?: Releve & { a: number }; // dernier relevé bon
  erreur?: string; // échec de la dernière sollicitation
  suspendu?: number; // ms : limite de débit, la forge n'est pas sollicitée avant
  vol?: Promise<void>; // relevé en cours, partagé par les appels concurrents
}
const memos = new Map<string, Memo>();
// L'ancienne forme ignorée sous `projets` se dit une fois par chargement du module (son processus repart à chaque rechargement).
let ancienneSignalee = false;
function signaler(ctx: Contexte, r: Reglages) {
  if (!r.ancienneIgnoree || ancienneSignalee) return;
  ancienneSignalee = true;
  ctx.journal(ANCIENNE_IGNOREE);
}

// Relève une source si sa cadence, son plancher et sa reprise le permettent ; rend son mémo, dont
// `releve` garde les dernières données bonnes même quand `erreur` est posée.
export async function relever(ctx: Contexte, s: SourceConfig, maintenant: number): Promise<Memo> {
  const cache = ctx.instance.etat ? join(ctx.instance.etat, 'tickets', 'sources', `${s.nom}.json`) : '';
  let m = memos.get(s.nom);
  if (!m) {
    m = { a: -Infinity };
    try {
      const releve = JSON.parse(readFileSync(cache, 'utf8')) as Memo['releve'] & {};
      m = { a: releve.a, releve, suspendu: releve.reprise };
    } catch {
      /* pas encore de relevé */
    }
    memos.set(s.nom, m);
  }
  if (m.vol) await m.vol;
  else if (maintenant >= Math.max(m.a + Math.max(s.cadence, s.plancher) * 1000, m.suspendu ?? 0)) {
    const memo = m;
    memo.a = maintenant;
    memo.erreur = undefined;
    memo.vol = (async () => {
      try {
        memo.releve = { ...(await FOURNISSEURS[s.type](s as never, maintenant, ctx.signal)), a: maintenant };
        memo.suspendu = memo.releve.reprise;
        if (cache) {
          mkdirSync(join(cache, '..'), { recursive: true, mode: 0o700 });
          writeFileSync(cache + '.tmp', JSON.stringify(memo.releve), { mode: 0o600 });
          renameSync(cache + '.tmp', cache);
        }
      } catch (e) {
        if (e instanceof LimiteDebit) memo.suspendu = e.reprise; // pas une panne : la source garde son relevé
        else memo.erreur = (e as Error).message;
      } finally {
        memo.vol = undefined;
      }
    })();
    await memo.vol;
  }
  return m;
}

// `lire` d'une source du cœur (`tickets.<nom>`) : le résumé de son relevé, sans corps ni jeton.
// Elle lève sur un échec ou sans aucun relevé : le cœur garde alors les dernières données (état
// « erreur »), ou « jamais ».
export async function lireSource(ctx: Contexte, nom: string, maintenant = Date.now()) {
  const s = reglages(ctx.config, ctx.projets).sources.find((x) => x.nom === nom);
  if (!s) throw new Error(`source ${nom} absente de la config`);
  const m = await relever(ctx, s, maintenant);
  if (m.erreur) throw new Error(m.erreur);
  if (!m.releve) throw new Error(`limite de débit atteinte, reprise à ${new Date(m.suspendu ?? maintenant).toISOString()}`);
  const { tickets, tronque, a } = m.releve;
  const mr = tickets.filter((t) => t.nature !== 'ticket').length;
  return { type: s.type, libelle: s.libelle, releve: a, n_tickets: tickets.length - mr, n_mr: mr, tronque: !!tronque, ...(m.suspendu && m.suspendu > maintenant ? { limite: m.suspendu } : {}) };
}

// Le cœur laisse 10 s à `vue.lire`, chaque requête à une forge en prend 30 : une forge lente, sans
// être en panne, ne doit pas faire expirer la vue des autres (R-A).
const DELAI_SOURCE_MS = 6_000;

// Relève une source, sans attendre plus de `delai`. Passé ce délai, la source est « lente » : son
// relevé reste en vol, et le prochain appel le partage au lieu d'en lancer un autre.
async function releverBorne(ctx: Contexte, s: SourceConfig, maintenant: number, delai: number) {
  const p = relever(ctx, s, maintenant); // pose le mémo avant son premier await
  let t: ReturnType<typeof setTimeout> | undefined;
  const lent = await Promise.race([p.then(() => false), new Promise<boolean>((ok) => (t = setTimeout(ok, delai, true)))]);
  clearTimeout(t);
  return { m: memos.get(s.nom)!, lent };
}

// `lire` de `vue` : les relevés de toutes les sources fusionnés, étiquetés par source, publiés sur
// `tickets.donnees` avant tout échec (US-005 : la panne d'une forge ne retient pas les autres).
// Il lève ensuite si une source est en échec : le cœur pose sur `tickets.vue` le pire état, ou
// « jamais » tant que rien n'a réussi. Une source suspendue (limite de débit) ou lente n'est pas
// un échec : ses éléments sont gardés, marqués `ancien`.
export async function lire(ctx: Contexte, maintenant = Date.now(), delai = DELAI_SOURCE_MS) {
  const r = reglages(ctx.config, ctx.projets);
  signaler(ctx, r);
  const rs = await Promise.all(r.sources.map((s) => releverBorne(ctx, s, maintenant, delai)));
  const bons = rs.flatMap(({ m }, i) => (m.releve ? [{ s: r.sources[i], ...m.releve }] : []));
  const tickets = bons.flatMap((b) => b.tickets.map((t) => ({ ...t, source: b.s.nom, type: b.s.type })));
  const activite = bons.flatMap((b) => b.activite.map((x) => ({ ...x, source: b.s.nom })));
  const releve = bons.length ? Math.max(...bons.map((b) => b.a)) : 0;
  const jour = jourLocal(new Date(maintenant));
  // Projets explicites : la revue de cap de chaque projet, sur ses seules sources (D-3). Sans `elements` ni `activite` (la page
  // les filtre par source ; les listes de tête — user, defauts, en_vol, a_faire, reste — sont dupliquées d'une revue à l'autre,
  // A-4) ; un projet sans source a une revue vide.
  const par_projet = explicites(ctx.projets)
    ? Object.fromEntries(
        ctx.projets!.map((p) => {
          const siennes = new Set(r.sources.filter((s) => s.projet === p.id).map((s) => s.nom));
          const complete = vue(tickets.filter((t) => siennes.has(t.source)), activite.filter((x) => siennes.has(x.source)), jour, r.regles);
          return [p.id, Object.fromEntries(Object.entries(complete).filter(([k]) => k !== 'elements' && k !== 'activite'))];
        }),
      )
    : undefined;
  ctx.publier('donnees', {
    ...vue(tickets, activite, jour, r.regles),
    ...(par_projet && { par_projet }),
    // web et liste de la première source : l'onglet n'en lit pas d'autres avant E6, qui lit ceux de `sources`
    web: bons[0]?.web ?? '', liste: bons[0]?.liste ?? { base: '', label: '' },
    releve, regles: { statut: r.regles.statut, owner: r.regles.owner, user: r.regles.user, decision: r.regles.decision, statut_etiquettes: r.regles.statut_etiquettes },
    sources: r.sources.map((s, i) => {
      const { m, lent } = rs[i];
      const suspendu = !!m.suspendu && m.suspendu > maintenant;
      return {
        nom: s.nom, libelle: s.libelle, type: s.type, projet: s.projet, web: m.releve?.web ?? '', liste: m.releve?.liste ?? { base: '', label: '' },
        releve: m.releve?.a ?? 0, ancien: !!m.erreur || suspendu || lent, tronque: !!m.releve?.tronque,
        ...(m.erreur ? { erreur: m.erreur } : {}), ...(suspendu ? { limite: m.suspendu } : {}),
      };
    }),
  });
  const pannes = r.sources.flatMap((s, i) => (rs[i].m.erreur ? [`${s.libelle} : ${rs[i].m.erreur}`] : []));
  if (pannes.length) throw new Error(pannes.join(' · '));
  if (!bons.length) throw new Error('aucun relevé : limite de débit atteinte ou forge lente');
  return { releve, n: r.sources.length };
}

// Sources du cœur : `vue`, puis une par source configurée. Ne lève jamais (le cœur la veut ainsi) :
// une config invalide ne laisse que `vue`, dont `lire` lève l'erreur de config.
export function sources(config: Record<string, unknown>, projets?: readonly Projet[]): Source[] {
  const base: Source = { nom: 'vue', libelle: 'Contrôle de source', cadence: 10, lire: (ctx) => lire(ctx) };
  try {
    return [base, ...reglages(config, projets).sources.map((s): Source => ({ nom: s.nom, libelle: s.libelle, cadence: 10, lire: (ctx) => lireSource(ctx, s.nom) }))];
  } catch {
    return [base];
  }
}

// Pour les tests : oublie les relevés gardés en mémoire.
export const oublier = () => {
  memos.clear();
  ancienneSignalee = false;
};

export default { nom: 'tickets', defauts: DEFAUTS, sujets: { donnees: { genre: 'etat' } }, sources } satisfies ModuleServeur;
