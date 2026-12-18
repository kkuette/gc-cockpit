// Règles de revue de cap sur des tickets ouverts, quel que soit le fournisseur : un ticket sans
// jalon daté est au parking ; le défaut d'une décision se lit dans une ligne du corps ; la file
// du user est une valeur owner (le label owner, sinon les assignés) ; les engageantes et les réversibles sont des labels.
// Noms des labels, valeur owner, forme de la ligne Défaut et horizon viennent de la config.

// Un élément ouvert est un ticket, une MR (GitLab) ou une PR (GitHub).
export type Nature = 'ticket' | 'MR' | 'PR';

// Élément ouvert, tel qu'un fournisseur le rend (le type garde son nom : l'essentiel sont des tickets).
export interface Ticket {
  nature: Nature;
  source: string; // nom de la source ; '' côté fournisseur, posé par le module à la fusion
  type?: string; // type de la source (gitlab, github), posé à la fusion avec `source` : GitHub n'a pas de label de statut par défaut
  ref: string; // « groupe/projet#12 », « groupe/projet!3 » pour une MR
  title: string;
  url: string;
  repo: string; // « groupe/projet »
  labels: string[];
  assignes?: string[]; // identifiants des assignés ; absent des relevés gardés sur disque avant 0.5.0
  jalon: string; // titre du jalon, vide sans jalon
  due: string; // échéance du jalon AAAA-MM-JJ, vide sans date
  description: string; // corps : ne sert qu'à lire le défaut, ne part jamais vers la page
  updated: string | null;
}

// Ticket, MR ou PR mis à jour dans les 24 h.
export interface Activite {
  source: string; // comme Ticket.source
  ref: string;
  title: string;
  url: string;
  state: string;
  updated: string;
  kind: Nature;
}

export interface Regles {
  statut: string; // préfixe du label de statut
  owner: string; // préfixe du label owner
  user: string; // valeur owner de la file du user
  engageante: string; // label d'une décision sans défaut
  reversible: string; // label d'une décision appliquée par défaut
  defaut: string; // regex JS de la ligne Défaut, la date AAAA-MM-JJ dans le premier groupe
  horizon: number; // jours : défauts qui tombent d'ici là
  en_vol: string; // valeur de statut du travail en cours
  decision: string; // valeur de statut d'une décision : ses éléments portent `cites`
  statuts: string[]; // ordre des colonnes de la carte de chaleur
  statut_etiquettes: Record<string, string>; // label entier -> valeur de statut, pour une forge sans label à préfixe
}

export const REGLES: Regles = {
  statut: 'statut::',
  owner: 'owner::',
  user: 'user',
  engageante: 'décision::engageante',
  reversible: 'décision::réversible',
  defaut: '\\*\\*Défaut\\*\\*[^\\n]*?(\\d{4}-\\d{2}-\\d{2})',
  horizon: 14,
  en_vol: 'en vol',
  decision: 'décision',
  statuts: ['décision', 'attente', 'à faire', 'prêt', 'en vol'],
  statut_etiquettes: {},
};

// Comparaison de clés composées, à la Python (chaînes par point de code).
type Cle = (string | number | boolean)[];
const cmp = (a: Cle, b: Cle): number => {
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i] ? -1 : 1;
  return 0;
};
const trier = <T>(xs: T[], cle: (x: T) => Cle, inverse = false) => xs.sort((a, b) => (inverse ? -1 : 1) * cmp(cle(a), cle(b)));
export const ecartJours = (a: string, b: string) => Math.round((Date.parse(a) - Date.parse(b)) / 86_400_000);

// Références `<chemin>#<n>` d'un ticket (GitLab à plusieurs niveaux, GitHub, nom seul), même forme
// que celle du module city (un module n'importe pas un autre).
const RE_CITE = /[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*#\d+/g;
const CITES_MAX = 20;

// Références citées dans le titre et le corps, uniques, sans le ticket lui-même (sa référence
// complète ou son nom court). Seules ces références sortent : le corps ne part jamais.
export function citesDe(i: Pick<Ticket, 'ref' | 'title' | 'description'>): string[] {
  const vues = `${i.title}\n${i.description ?? ''}`.match(RE_CITE) ?? [];
  return [...new Set(vues)].filter((c) => c !== i.ref && !i.ref.endsWith('/' + c)).slice(0, CITES_MAX);
}

// Éléments ouverts et activité → ce que montrent les onglets Aujourd'hui et Tickets. La revue de
// cap ne porte que sur les tickets, de toutes les sources : les MR et PR ouvertes n'entrent que
// dans la carte de chaleur et la liste. Un élément se distingue par `source` + `ref`.
export function vue(rows: Ticket[], act: Activite[], today: string, r: Regles) {
  const reDefaut = new RegExp(r.defaut);
  const lab = (i: Ticket, pre: string) => i.labels.find((l) => l.startsWith(pre))?.slice(pre.length) ?? '';
  // le label à préfixe, puis les labels de la table : la valeur qui vient la première dans `statuts` l'emporte
  const statutDe = (i: Ticket) => {
    const vals = [lab(i, r.statut), ...i.labels.map((l) => (Object.hasOwn(r.statut_etiquettes, l) ? r.statut_etiquettes[l] : ''))].filter(Boolean);
    return r.statuts.find((s) => vals.includes(s)) ?? vals[0] ?? '';
  };
  const tous = rows.map((i) => {
    const d = reDefaut.exec(i.description ?? '');
    const owner = lab(i, r.owner);
    return {
      ref: i.ref, title: i.title, url: i.url, repo: i.repo, source: i.source, nature: i.nature,
      // owners : le label owner s'il y en a un, sinon les assignés de la forge
      statut: statutDe(i) || (i.type === 'github' ? 'ouvert' : '—'), owner, owners: owner ? [owner] : (i.assignes ?? []),
      engageante: i.labels.includes(r.engageante), reversible: i.labels.includes(r.reversible),
      jalon: i.jalon, due: i.due, defaut: d?.[1] ?? '', updated: i.updated,
    };
  });
  const t = tous.filter((i) => i.nature === 'ticket');
  const vivant = t.filter((i) => i.due);
  const jalons = new Map<string, { titre: string; due: string; n: number; user: number; j: number }>();
  for (const i of vivant) {
    const k = i.due + i.jalon;
    if (!jalons.has(k)) jalons.set(k, { titre: i.jalon, due: i.due, n: 0, user: 0, j: ecartJours(i.due, today) });
    const j = jalons.get(k)!;
    j.n += 1;
    j.user += i.owners.includes(r.user) ? 1 : 0;
  }
  const user = trier(t.filter((i) => i.owners.includes(r.user)), (i) => [i.due || '9999', !i.engageante, i.ref]);
  const lim = new Date(Date.parse(today) + r.horizon * 86_400_000).toISOString().slice(0, 10);
  const defauts = trier(vivant.filter((i) => i.reversible && i.defaut && i.defaut <= lim), (i) => [i.defaut, i.ref]);
  // `<source>:<dépôt>` → statut → n ; owner → (idem), filtre de la carte de chaleur. Tous les
  // éléments ouverts, MR et PR comprises ; `nom` ne contient pas de « : », la page coupe au premier.
  const grille: Record<string, Record<string, number>> = {};
  const parOwner: Record<string, Record<string, Record<string, number>>> = {};
  const grille_nature: Record<string, { tickets: number; mr: number }> = {};
  for (const i of tous) {
    const k = `${i.source}:${i.repo}`;
    const parO = (i.owners.length ? i.owners : ['—']).map((o) => ((parOwner[o] ??= {})[k] ??= {}));
    for (const g of [(grille[k] ??= {}), ...parO]) g[i.statut] = (g[i.statut] ?? 0) + 1;
    const n = (grille_nature[k] ??= { tickets: 0, mr: 0 });
    if (i.nature === 'ticket') n.tickets += 1;
    else n.mr += 1;
  }
  // colonnes : l'ordre de la config, puis les statuts qu'elle ne nomme pas, « — » en dernier
  const vus = new Set(tous.map((i) => i.statut));
  const statuts = [...r.statuts, ...[...vus].filter((s) => s !== '—' && !r.statuts.includes(s)).sort(), '—'];
  const en_vol = vivant.filter((i) => i.statut === r.en_vol);
  // À faire d'abord : les 5 plus urgents de la file du user et des défauts (échéance la plus
  // proche, engageante d'abord) ; le reste, avec le travail en vol, hors de ces cinq.
  const cle = (i: { source: string; ref: string }) => `${i.source}:${i.ref}`;
  const unique = <T extends { source: string; ref: string }>(xs: T[]) => [...new Map(xs.map((i) => [cle(i), i])).values()];
  const actions = unique([...user, ...defauts]).sort(
    (a, b) => urgence(a).localeCompare(urgence(b)) || Number(b.engageante) - Number(a.engageante) || cle(a).localeCompare(cle(b)),
  );
  const a_faire = actions.slice(0, 5), haut = new Set(a_faire.map(cle));
  return {
    today, n_open: t.length, parking: t.length - vivant.length, user,
    jalons: trier([...jalons.values()], (j) => [j.due]), defauts, horizon: r.horizon,
    en_vol, grille, grille_owner: parOwner, grille_nature, statuts,
    a_faire, reste: unique([...actions.slice(5), ...en_vol]).filter((i) => !haut.has(cle(i))),
    // la liste de l'onglet Tickets : tout ce qui est ouvert, sans le corps, le plus récent d'abord ;
    // une décision porte en plus `cites`, les références que son titre et son corps nomment
    elements: trier(
      tous.map(({ ref, title, url, repo, source, nature, statut, owner, owners, jalon, due, updated }, k) => ({
        ref, title, url, repo, source, nature, statut, owner, owners, jalon, due, updated,
        ...(statut === r.decision ? { cites: citesDe(rows[k]) } : {}),
      })),
      (i) => [i.updated ?? ''], true,
    ),
    activite: trier([...act], (a) => [a.updated], true),
  };
}

// Urgence d'un ticket : la plus proche de son échéance de jalon et de son défaut ; parking
// (« 9999 ») en dernier.
export const urgence = (i: { due: string; defaut: string }): string => [i.due, i.defaut].filter(Boolean).sort()[0] || '9999';
export type Vue = ReturnType<typeof vue>;
