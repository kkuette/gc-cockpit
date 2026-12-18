// Logique pure de la section « Chaînes » (sans React, testée sous node) : résolution des tickets contre les
// éléments du module tickets, visibilité, regroupement, décisions du user qui retiennent la file, ordre des
// questions (titre, groupes, lignes, détail, contexte du relais), disposition du graphe de la file, textes de la barre
// des phases. La section ne
// lit que les sujets publiés (`city.chaines`, `tickets.donnees`) : aucun chemin ni aucune forge n'arrive ici.
import type { Chaine, LienFile, NoeudFile, Question, VuePhase } from '../chaines.ts';

// ---------------------------------------------------------------------------------------------- formes lues

// Élément ouvert du module tickets (sujet `tickets.donnees`) ; `cites` n'existe que sur une décision, et un module
// tickets plus ancien ne le publie pas du tout (BR-008 : aucune décision fantôme).
export interface Element {
  ref: string;
  title: string;
  url: string;
  repo: string;
  source: string;
  nature: string;
  statut: string;
  updated: string | null;
  cites?: string[];
}
export interface Tickets {
  elements: Element[];
  sources: { nom: string; type: string; web: string }[];
  regles?: { decision?: string };
}
export interface ChaineVue extends Chaine {
  lien: string | null; // page de la chaîne sur le tableau de bord de Gas City
}
export interface VueChaines {
  now: number;
  tickets: string | null; // nom du sujet des tickets, lu dans la vue et non dans le code
  fermees_heures?: number | null; // `chaines_fermees_heures` de la config (#38) ; null ou absent : sans limite
  chaines: ChaineVue[];
  file: { noeuds: NoeudFile[]; liens: LienFile[] };
  questions: Question[];
  lacunes?: string[];
}

// ---------------------------------------------------------------------------------------------- tickets

const RE_REF = /^(.+)#(\d+)$/;
const dernier = (s: string) => s.slice(s.lastIndexOf('/') + 1);
export const http = (u: string | null | undefined): u is string => !!u && /^https?:\/\//i.test(u);

// Même ticket, qu'il soit écrit en chemin complet ou en nom court (`gc-cockpit#7`).
export function memeRef(a: string, b: string): boolean {
  const x = RE_REF.exec(a);
  const y = RE_REF.exec(b);
  if (!x || !y || x[2] !== y[2]) return false;
  return x[1] === y[1] || ((!x[1].includes('/') || !y[1].includes('/')) && dernier(x[1]) === dernier(y[1]));
}

const tickets = (t: Tickets | undefined) => (t?.elements ?? []).filter((e) => e.nature === 'ticket');

// Lien vers un ticket qui n'est pas dans les éléments ouverts : construit depuis la source dont les éléments portent
// ce dépôt (GitLab `<web>/<dépôt>/-/issues/<n>`, GitHub `<web>/<dépôt>/issues/<n>`) ; sans élément de ce dépôt, rien.
export function urlTicket(ref: string, t: Tickets | undefined): string | null {
  const m = RE_REF.exec(ref);
  if (!m || !t) return null;
  const depots = new Set((t.elements ?? []).filter((e) => (m[1].includes('/') ? e.repo === m[1] : dernier(e.repo) === m[1])).map((e) => e.repo));
  if (depots.size !== 1) return null;
  const depot = [...depots][0];
  const sourceDe = (t.elements ?? []).find((e) => e.repo === depot)?.source;
  const s = (t.sources ?? []).find((x) => x.nom === sourceDe);
  if (!s || !http(s.web)) return null;
  return `${s.web.replace(/\/+$/, '')}/${depot}/${s.type === 'github' ? '' : '-/'}issues/${m[2]}`;
}

export interface Resolu {
  ref: string;
  url: string | null;
  ouvert: boolean | null; // null : les tickets ne sont pas connus
  titre?: string; // titre du ticket, quand un seul élément ouvert y répond
}

// Un chemin complet est gardé ; un nom court est résolu vers l'unique élément ouvert dont le dépôt finit par ce nom et
// dont le numéro est le même ; sinon la référence reste telle quelle (EX-003).
export function resoudre(ref: string, t: Tickets | undefined): Resolu {
  const trouve = tickets(t).filter((e) => memeRef(e.ref, ref));
  if (trouve.length === 1) return { ref: trouve[0].ref, url: http(trouve[0].url) ? trouve[0].url : urlTicket(trouve[0].ref, t), ouvert: true, titre: trouve[0].title };
  return { ref, url: urlTicket(ref, t), ouvert: t ? false : null };
}

// ---------------------------------------------------------------------------------------------- visibilité

// BR-009, EX-008 : une chaîne est visible tant que sa racine est ouverte, ou que son ticket est ouvert sur sa forge.
// Sans les tickets, une chaîne fermée ne l'est pas. Avec `heures` (#38), une chaîne fermée sort `heures` après sa fin
// même si son ticket est ouvert ; une fin inconnue (hors de la fenêtre des événements) la fait sortir aussi.
export const visibles = (chaines: ChaineVue[], t: Tickets | undefined, heures: number | null = null, now = Date.now()): ChaineVue[] =>
  chaines.filter(
    (c) => c.ouverte || (!!c.ticket && resoudre(c.ticket, t).ouvert === true && (heures == null || (c.fin != null && now - c.fin < heures * 3600_000))),
  );

export interface Ligne {
  cle: string;
  ticket: string | null;
  chaines: ChaineVue[]; // la plus récente en haut
}

// BR-001 : une ligne par ticket ; les chaînes sans ticket gardent chacune leur ligne.
export function parTicket(chaines: ChaineVue[]): Ligne[] {
  const lignes = new Map<string, Ligne>();
  for (const c of [...chaines].sort((a, b) => (b.debut ?? 0) - (a.debut ?? 0))) {
    const cle = c.ticket ? `ticket:${c.ticket}` : `chaine:${c.id}`;
    const l = lignes.get(cle) ?? { cle, ticket: c.ticket, chaines: [] };
    l.chaines.push(c);
    lignes.set(cle, l);
  }
  return [...lignes.values()];
}

// ---------------------------------------------------------------------------------------------- décisions

export interface NoeudGraphe {
  id: string;
  sorte: 'chaine' | 'file' | 'decision';
  libelle: string;
}
export interface LienGraphe {
  de: string;
  vers: string;
  etat: 'attente' | 'levee';
  motif: 'fusion' | 'meme-depot' | 'fin' | 'decision';
}
export interface Decisions {
  noeuds: NoeudGraphe[];
  liens: LienGraphe[];
  questions: Question[];
}

// BR-004, BR-005 : les tickets en décision (le user tranche) qui citent le ticket d'une chaîne visible, ou qui sont
// cités par un nœud de la file (ou le citent), retiennent ce nœud : un nœud « décision », un lien « ton choix » en
// attente, et une question bloquante par chaîne que ce nœud retient (la chaîne elle-même, ou celle qui le débloque).
export function decisions(t: Tickets | undefined, chaines: ChaineVue[], file: VueChaines['file']): Decisions {
  const vide: Decisions = { noeuds: [], liens: [], questions: [] };
  const mot = t?.regles?.decision;
  if (!t || !mot) return vide;
  const noeuds: NoeudGraphe[] = [];
  const liens: LienGraphe[] = [];
  const questions: Question[] = [];
  const ids = new Set(chaines.map((c) => c.id));
  for (const d of tickets(t)) {
    if (d.statut !== mot || !Array.isArray(d.cites)) continue;
    const vises = file.noeuds.filter((n) => {
      if (n.sorte === 'chaine') {
        const c = chaines.find((x) => x.id === n.id);
        return !!c?.ticket && d.cites!.some((r) => memeRef(r, c.ticket!));
      }
      return d.cites!.some((r) => memeRef(r, n.libelle)) || memeRef(d.ref, n.libelle);
    });
    if (!vises.length) continue;
    const id = `decision:${d.ref}`;
    noeuds.push({ id, sorte: 'decision', libelle: d.ref });
    for (const n of vises) liens.push({ de: id, vers: n.id, etat: 'attente', motif: 'decision' });
    // chaînes retenues : le nœud lui-même s'il en est une, sinon celles qui le débloquent (remontée dans la file)
    const retenues = new Set<string>();
    const pile = vises.map((n) => n.id);
    for (const vu = new Set<string>(); pile.length; ) {
      const n = pile.pop()!;
      if (vu.has(n)) continue;
      vu.add(n);
      if (ids.has(n)) retenues.add(n);
      for (const l of file.liens) if (l.vers === n) pile.push(l.de);
    }
    for (const cid of retenues) {
      const c = chaines.find((x) => x.id === cid)!;
      questions.push({
        cle: `decision:${d.ref}:${cid}`,
        sorte: 'bloquante',
        a: Date.parse(d.updated ?? '') || 0,
        chaine: cid,
        ticket: c.ticket,
        titre: d.title,
        question: d.title,
        auteur: null,
        bloque: vises.map((n) => n.libelle).join(', '),
        sansReponse: null,
        options: null,
        defaut: null,
        echeance: null,
        repondre: { genre: 'ticket', ref: d.ref },
        extrait: null,
      });
    }
  }
  return { noeuds, liens, questions };
}

// BR-005 : bloquantes, coincées, à confirmer ; dans chaque sorte la plus ancienne d'abord.
const RANG = { bloquante: 0, coincee: 1, confirmer: 2 } as const;
export const toutesQuestions = (serveur: Question[], d: Decisions): Question[] =>
  [...serveur, ...d.questions].sort((a, b) => RANG[a.sorte] - RANG[b.sorte] || a.a - b.a);

// BR-007 : bloquantes et coincées s'ouvrent d'elles-mêmes, celles à confirmer restent repliées.
export const ouvertParDefaut = (q: Question): boolean => q.sorte !== 'confirmer';

// ---------------------------------------------------------------------------------------------- le bloc Questions

// Un message d'un fil de question, tel que le publie le sujet `city.fils` (`ts` en secondes).
export interface MessageFil {
  auteur: string;
  texte: string;
  ts: number;
}
export interface VueFils {
  rev: number;
  fils: Record<string, MessageFil[]>;
  erreur?: string;
}

const MAX_CHAINE = 200; // bornes du schéma de la commande `city.repondre`
const MAX_QUESTION = 500;
const coupe = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const pluriel = (n: number, un: string, plusieurs = `${un}s`) => (n > 1 ? plusieurs : un);

// BR-001 : le titre dit d'abord si quelque chose attend le user. N ne compte que les bloquantes, décisions comprises.
export function titreBloc(qs: Question[]): string {
  const n = qs.filter((q) => q.sorte === 'bloquante').length;
  return n === 0 ? "Questions · rien ne t'attend" : n === 1 ? "Questions · 1 t'attend" : `Questions · ${n} t'attendent`;
}

// Le titre d'un lot sans son préfixe de rang : « WI-3 Fournisseur » → « Fournisseur ».
export const titreLot = (titre: string): string => titre.replace(/^WI-\d+\b[\s:—–-]*/, '').trim();

// BR-002 : « jusqu'au lot n/N », ou « avant l'implémentation » ; rien pour une question qui ne vise aucun lot.
export function echeanceTexte(q: Question): string | null {
  if (!q.vise) return null;
  return 'lot' in q.vise ? `jusqu'au lot ${q.vise.lot.rang}/${q.vise.lot.total}` : "avant l'implémentation";
}

// BR-005 : « lot 3/4, « Fournisseur », à venir » ou « Implémentation, à venir ».
export function modifiableJusquau(q: Question): string | null {
  const v = q.vise;
  if (!v) return null;
  if ('lot' in v) {
    const titre = titreLot(v.lot.titre);
    return `lot ${v.lot.rang}/${v.lot.total}${titre ? `, « ${titre} »` : ''}, ${MOT[v.lot.etat]}`;
  }
  return `Implémentation, ${MOT[v.etat] || MOT.a_venir}`;
}

export interface LigneQuestion {
  question: string;
  reponse: string;
  marque: string;
  echeance: string | null;
}

// BR-002 : « question → réponse par défaut ». La question est le titre de l'entrée (une question, ou une étiquette) ;
// aucun code interne n'est ajouté à la ligne.
export function ligneQuestion(q: Question): LigneQuestion {
  return { question: q.question, reponse: q.reponse || 'pas de défaut écrit', marque: 'défaut, sans toi', echeance: echeanceTexte(q) };
}

// Le rang du lot visé ; 0 pour « avant l'implémentation », qui précède tout lot.
const rangVise = (q: Question): number => (q.vise && 'lot' in q.vise ? q.vise.lot.rang : 0);

export interface Groupe {
  chaine: string;
  ref: string;
  titre: string;
  entete: string;
  defauts: Question[];
  hypotheses: Question[];
  revue: number | null; // fin de la revue du plan ; null tant qu'elle n'est pas faite
}

// Le nom court d'une chaîne : son ticket (résolu), à défaut son titre.
export function refChaine(c: ChaineVue | undefined, ticket: string | null, t: Tickets | undefined): string {
  const r = ticket ?? c?.ticket ?? null;
  return r ? resoudre(r, t).ref : (c?.titre ?? '');
}

// « groupe/depot#1 : titre » → « titre » (le préfixe « ref : » est dit par l'en-tête).
const sansRef = (titre: string, refs: string[]): string => {
  for (const r of refs) if (r && titre.startsWith(`${r} :`)) return titre.slice(r.length + 2).trim();
  return titre.replace(/^[^\s:]+#\d+\s*:\s*/, '');
};

// BR-003, BR-004 : les questions « à confirmer » non passées, un groupe par chaîne, la plus ancienne d'abord, dans
// l'ordre du document. L'échéance de l'en-tête est la plus tardive des réponses par défaut du groupe.
export function groupes(qs: Question[], chaines: ChaineVue[], t?: Tickets): Groupe[] {
  const par = new Map<string, Question[]>();
  for (const q of qs) if (q.sorte === 'confirmer' && !q.passee) par.set(q.chaine, [...(par.get(q.chaine) ?? []), q]);
  const ancien = (l: Question[]) => Math.min(...l.map((q) => q.a));
  return [...par.entries()]
    .sort(([, x], [, y]) => ancien(x) - ancien(y))
    .map(([id, l]) => {
      const c = chaines.find((x) => x.id === id);
      const ref = refChaine(c, l[0].ticket, t);
      const defauts = l.filter((q) => q.genre !== 'hypothese');
      const hypotheses = l.filter((q) => q.genre === 'hypothese');
      const tard = [...defauts].sort((a, b) => rangVise(b) - rangVise(a)).find((q) => q.vise);
      const jusque = tard ? echeanceTexte(tard) : null;
      const titre = c && ref !== c.titre ? sansRef(c.titre, [c.ticket ?? '', ref]) : ''; // sans ticket, le titre est déjà le nom
      const n = defauts.length;
      const compte = n ? ` · ${n} ${pluriel(n, 'question')}, ${pluriel(n, 'réponse', 'réponses')} par défaut ${pluriel(n, 'modifiable')}${jusque ? ` ${jusque}` : ''}` : '';
      return {
        chaine: id,
        ref,
        titre,
        entete: `${ref}${titre ? ` — ${titre}` : ''}${compte}`,
        defauts,
        hypotheses,
        revue: hypotheses.find((q) => q.revue != null)?.revue ?? null,
      };
    });
}

// BR-004 : la ligne repliée des hypothèses du plan ; rien sans hypothèse.
export function ligneHypotheses(g: Pick<Groupe, 'hypotheses' | 'revue'>): string | null {
  const n = g.hypotheses.length;
  if (!n) return null;
  return `${n} ${pluriel(n, 'hypothèse technique', 'hypothèses techniques')} du plan, ${g.revue != null ? `${pluriel(n, 'revue')} à ${heure(g.revue)}` : 'en revue'}`;
}

export interface Detail {
  champs: [string, string][];
  source: string | null; // la seule ligne qui porte un code d'entrée (« OQ-3 »), en petit
}

// BR-005 : qui a choisi, jusqu'à quand c'est modifiable, la source en petit. Ni la question répétée, ni l'extrait brut.
// Une bloquante ou une coincée garde ses champs utiles : ce qu'elle bloque, depuis quand, les options.
export function detail(q: Question, ref: string): Detail {
  const champs: [string, string][] = [];
  if (q.sorte === 'confirmer') {
    if (q.choisi && (q.choisi.agent || q.choisi.a != null)) champs.push(['Choisi par', [q.choisi.agent, q.choisi.a != null ? heure(q.choisi.a) : null].filter(Boolean).join(' · ')]);
    const jusque = modifiableJusquau(q);
    if (jusque) champs.push(["Modifiable jusqu'au", jusque]);
    const source = q.source ? `source : ${q.genre === 'hypothese' ? 'plan' : 'exigences'} de ${ref}, ${q.source}` : null;
    return { champs, source };
  }
  const debut = q.titre.replace(/…$/, '');
  if (q.question && q.question !== q.titre && !q.question.startsWith(debut)) champs.push(['Question', q.question]);
  for (const [k, v] of [['Bloque', q.bloque], ['Sans réponse', q.sansReponse], ['Options', q.options]] as const) if (v) champs.push([k, v]);
  return { champs, source: null };
}

// TS-002 : ce que la page ajoute à la commande `city.repondre`, dans les bornes de son schéma. Pour une chaîne sans
// ticket, c'est le titre de la chaîne ; la question est le texte de la ligne.
// #94 (BR-29) : avec plusieurs maires le serveur adresse la question (`maire`) et la page le redit à `city.repondre` ;
// sans `maire` (un seul maire, question de décision), le champ n'est pas envoyé et la commande reste celle d'avant.
export function contexteRelais(q: Question, chaines: ChaineVue[], t?: Tickets): { chaine: string; question: string; maire?: string } {
  const c = chaines.find((x) => x.id === q.chaine);
  const ligne = q.sorte === 'confirmer' ? q.question : q.titre;
  const base = { chaine: coupe(refChaine(c, q.ticket, t).replace(/\s+/g, ' ').trim() || q.chaine, MAX_CHAINE), question: coupe(ligne.replace(/\s+/g, ' ').trim(), MAX_QUESTION) };
  return q.maire ? { ...base, maire: q.maire } : base;
}

export interface Adresse {
  libelle: string; // « maire-1 · projet-a »
  parDefaut: { texte: string; title: string } | null; // la pastille : texte visible ET title, jamais la couleur seule
}

// #94 (US-6, BR-29, AC-24) : à qui s'adresse la question. Rien sans `maire` (un seul maire, décision de ticket) : la page
// reste alors celle d'avant. L'identité `<projet>/<maire>` se lit « <maire> · <projet> » ; une valeur d'une autre forme est
// montrée telle quelle (le serveur ne publie que des identités, la page ne s'y fie pas).
export function adresse(q: Pick<Question, 'maire' | 'maireParDefaut'>): Adresse | null {
  if (!q.maire) return null;
  const m = /^([^/]+)\/([^/]+)$/.exec(q.maire);
  return {
    libelle: m ? `${m[2]} · ${m[1]}` : q.maire,
    parDefaut: q.maireParDefaut ? { texte: 'maire par défaut', title: "Cette chaîne n'a pas dit qui l'a lancée : la question va au premier maire du projet de son rig." } : null,
  };
}

// BR-007, EX-007 : le message d'une erreur de commande, sans le code de statut qui le précède (« 409 le maire… »).
export const messageErreur = (m: string): string => m.replace(/^\d{3}\s+/, '');

export interface Passees {
  phase: 'Exigences' | 'Plan';
  libelle: string;
  questions: Question[];
}

// OQ-003, EX-005 : les questions passées d'une chaîne, sous la phase qui les a posées (les réponses par défaut sous
// Exigences, les hypothèses sous Plan), dans l'ordre du document.
export function passees(qs: Question[], chaineId: string): Passees[] {
  const pas = qs.filter((q) => q.passee && q.chaine === chaineId && q.sorte === 'confirmer');
  const defauts = pas.filter((q) => q.genre !== 'hypothese');
  const hypotheses = pas.filter((q) => q.genre === 'hypothese');
  const n = defauts.length;
  const h = hypotheses.length;
  return [
    ...(n ? [{ phase: 'Exigences' as const, libelle: `${n} ${pluriel(n, 'réponse', 'réponses')} par défaut ${pluriel(n, 'appliquée')}`, questions: defauts }] : []),
    ...(h ? [{ phase: 'Plan' as const, libelle: `${h} ${pluriel(h, 'hypothèse')} ${pluriel(h, 'appliquée')}`, questions: hypotheses }] : []),
  ];
}

// ---------------------------------------------------------------------------------------------- graphe de la file

// Le graphe de la file : les nœuds qui ont au moins un lien (une chaîne que rien ne retient n'y figure pas), les
// décisions en plus, les seules chaînes visibles.
export function grapheFile(file: VueChaines['file'], d: Decisions, chaines: { id: string }[]): { noeuds: NoeudGraphe[]; liens: LienGraphe[] } {
  const vues = new Set(chaines.map((c) => c.id));
  const noeuds = [...file.noeuds, ...d.noeuds].filter((n) => n.sorte !== 'chaine' || vues.has(n.id)); // une chaîne qui n'est pas visible n'y figure pas
  const ids = new Set(noeuds.map((n) => n.id));
  const liens: LienGraphe[] = [...file.liens, ...d.liens].filter((l) => ids.has(l.de) && ids.has(l.vers));
  const lies = new Set(liens.flatMap((l) => [l.de, l.vers]));
  return { noeuds: noeuds.filter((n) => lies.has(n.id)), liens };
}

export interface Place {
  x: number; // centre
  y: number;
  w: number;
  h: number;
}
export interface Disposition {
  largeur: number;
  hauteur: number;
  places: Record<string, Place>;
  liste: boolean; // au-delà de 12 nœuds, la liste remplace le dessin
}
export const NOEUDS_MAX = 12;
const LARGEUR_MIN = 360;
const NOEUD = { w: 150, h: 30, ecart: 14, rangee: 54 };

// BR-004 : couches par plus long chemin depuis les sources (un lien qui boucle est ignoré), une couche par rangée ;
// une couche trop pleine passe sur des rangées de plus. Deux nœuds par rangée au plus sous 480 px.
export function disposer(noeuds: { id: string }[], liens: { de: string; vers: string }[], largeur: number): Disposition {
  const L = Math.max(LARGEUR_MIN, Math.floor(largeur));
  const ids = new Set(noeuds.map((n) => n.id));
  const entrants = new Map<string, string[]>();
  for (const l of liens) if (ids.has(l.de) && ids.has(l.vers) && l.de !== l.vers) entrants.set(l.vers, [...(entrants.get(l.vers) ?? []), l.de]);
  const couche = new Map<string, number>();
  const calc = (id: string, chemin: Set<string>): number => {
    const connue = couche.get(id);
    if (connue != null) return connue;
    chemin.add(id);
    let n = 0;
    for (const p of entrants.get(id) ?? []) if (!chemin.has(p)) n = Math.max(n, calc(p, chemin) + 1);
    chemin.delete(id);
    couche.set(id, n);
    return n;
  };
  for (const n of noeuds) calc(n.id, new Set());
  const parRangee = L < 480 ? 2 : Math.max(1, Math.floor(L / (NOEUD.w + NOEUD.ecart)));
  const w = Math.min(NOEUD.w, Math.floor(L / parRangee) - NOEUD.ecart);
  const rangs = new Map<number, string[]>();
  for (const n of [...noeuds].sort((a, b) => a.id.localeCompare(b.id))) rangs.set(couche.get(n.id)!, [...(rangs.get(couche.get(n.id)!) ?? []), n.id]);
  const places: Record<string, Place> = {};
  let rangee = 0;
  for (const c of [...rangs.keys()].sort((a, b) => a - b)) {
    const membres = rangs.get(c)!;
    for (let i = 0; i < membres.length; i += parRangee, rangee++) {
      const ligne = membres.slice(i, i + parRangee);
      ligne.forEach((id, k) => {
        places[id] = { x: Math.round((L / ligne.length) * (k + 0.5)), y: rangee * NOEUD.rangee + NOEUD.rangee / 2, w, h: NOEUD.h };
      });
    }
  }
  return { largeur: L, hauteur: Math.max(1, rangee) * NOEUD.rangee, places, liste: noeuds.length > NOEUDS_MAX };
}

// ---------------------------------------------------------------------------------------------- barre des phases

export const SIGNE: Record<VuePhase['etat'], string> = { faite: '✓', en_cours: '●', a_venir: '○', echec: '✗', attente: '⏸', absente: '' };
export const MOT: Record<VuePhase['etat'], string> = { faite: 'faite', en_cours: 'en cours', a_venir: 'à venir', echec: 'en échec', attente: 'en attente', absente: '' };

export interface Puce {
  nom: string;
  etat: VuePhase['etat'];
  signe: string; // l'état ne se lit jamais par la couleur seule
  mot: string;
  note: string | null;
}

// BR-002 : les phases présentes (Installation seulement quand la chaîne attend quelque chose), signe et mot compris.
// Formule hors table : pas de barre.
export const barre = (c: Pick<Chaine, 'phases'>): Puce[] =>
  (c.phases ?? []).filter((p) => p.etat !== 'absente').map((p) => ({ nom: p.nom, etat: p.etat, signe: SIGNE[p.etat], mot: MOT[p.etat], note: p.note }));

export const texteBarre = (b: Puce[]): string => b.map((p) => `${p.signe} ${p.nom}${p.note ? ` (${p.note})` : ''}`).join(' ');

// ---------------------------------------------------------------------------------------------- heures

// « 3 h 38 » : heure locale ; « 1 h 42 », « 25 min » : durée.
export function heure(ms: number): string {
  const d = new Date(ms);
  return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`;
}
export function duree(ms: number): string {
  const min = Math.max(0, Math.round(ms / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`;
}
