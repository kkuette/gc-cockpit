// Module questions, partie pure : garde du fichier du maire, ordre de F8, heures de Paris, vue, indicateur, messages de « Valider ».
// Sans `node:` ni horloge : l'heure vient de l'appelant (secondes Unix). Rien n'est jamais levé sur des données mal formées.
import type { Indicateur } from '../../serveur/src/protocole.ts';
import { decouper } from './maires.ts';

export const FUSEAU = 'Europe/Paris';
export const MAX_QUESTIONS = 500; // au-delà : comptées, jamais affichées
export const MAX_HISTORIQUE = 50;
export const BUDGET_VUE = 1024 * 1024; // octets de JSON des questions publiées : au-delà, les moins pressantes sont comptées comme non affichées
export const MAX_NS = 20; // numéros nommés dans « pas affichées »
const MAX = { sujet: 200, titre: 500, texte: 20_000, conseil: 4_000, ref: 500, bloque: 1_000, source: 40, choixTexte: 1_000, choix: 26, commentaire: 4_000, reponse: 5_000, par: 40 };
const RE_LETTRE = /^[a-z]$/;
const MAX_TEXTE_INDICATEUR = 40; // garde de la coque (lireIndicateur)

export type Choix = [string, string];
export interface Question {
  n: number;
  sujet: string;
  titre: string;
  texte: string;
  choix: Choix[];
  avis?: string;
  conseil?: string;
  ref: string;
  presse: boolean;
  bloque?: string;
  posee: number;
  source: string;
  maire?: string; // identité `<projet>/<maire>` écrite par l'outil du maire (#94) ; absente si le champ manque ou est mal formé
}
export interface Repondue {
  n: number;
  titre: string;
  reponse: string;
  lettre: string;
  commentaire: string;
  par: string;
  ecran?: string;
  quand: number;
}
export interface Lu {
  questions: Question[];
  repondues: Repondue[];
  ecartees: number[]; // numéros valides des questions non gardées (mal formées, doublons, au-delà de MAX_QUESTIONS)
  nEcartees: number; // leur nombre, numéros invalides compris
  ecarts: string[]; // une ligne par défaut, rang et champ seulement, jamais une valeur
}
export type Lecture = ({ ok: true } & Lu) | { ok: false; raison: string };

const objet = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const entier = (v: unknown, min: number): number | undefined => (typeof v === 'number' && Number.isSafeInteger(v) && v >= min ? v : undefined);

// Garde du fichier : n'écarte une question que si son `n` ou son `titre` manque ; tout autre champ fautif est tronqué
// ou ignoré, pour qu'une question qui attend dans F8 ne disparaisse pas du cockpit.
export function garder(brut: string): Lecture {
  let json: unknown;
  try {
    json = JSON.parse(brut);
  } catch {
    return { ok: false, raison: 'JSON invalide' };
  }
  if (!objet(json) || !Array.isArray(json['questions'])) return { ok: false, raison: 'forme inattendue (questions absentes)' };
  const ecarts: string[] = [];
  const ecartees: number[] = [];
  let nEcartees = 0;
  const questions: Question[] = [];
  const vus = new Set<number>();
  const ecarter = (rang: number, n: number | undefined, motif: string) => {
    nEcartees++;
    if (n !== undefined && ecartees.length < MAX_NS) ecartees.push(n);
    ecarts.push(`question de rang ${rang} écartée : ${motif}`);
  };
  json['questions'].forEach((q: unknown, i: number) => {
    const rang = i + 1;
    const n = objet(q) ? entier(q['n'], 1) : undefined;
    if (!objet(q) || n === undefined) return ecarter(rang, undefined, 'n absent ou invalide');
    if (vus.has(n)) return ecarter(rang, undefined, 'n en double');
    vus.add(n);
    if (questions.length >= MAX_QUESTIONS) return ecarter(rang, n, `au-delà de ${MAX_QUESTIONS} questions`);
    const note = (champ: string, motif: string) => ecarts.push(`question de rang ${rang} : champ « ${champ} » ${motif}`);
    const chaine = (champ: keyof typeof MAX, defaut = ''): string => {
      const v = q[champ];
      if (v === undefined) return defaut;
      if (typeof v !== 'string') {
        note(champ, 'ignoré (type)');
        return defaut;
      }
      if (v.length > MAX[champ]) note(champ, 'tronqué');
      return v.slice(0, MAX[champ]);
    };
    const titre = chaine('titre');
    if (!titre.trim()) return ecarter(rang, n, 'titre absent');
    const choix: Choix[] = [];
    if (q['choix'] !== undefined && !Array.isArray(q['choix'])) note('choix', 'ignoré (type)');
    for (const e of Array.isArray(q['choix']) ? q['choix'] : []) {
      if (!Array.isArray(e) || typeof e[0] !== 'string' || !RE_LETTRE.test(e[0]) || typeof e[1] !== 'string' || choix.some((c) => c[0] === e[0]) || choix.length >= MAX.choix) {
        note('choix', 'une proposition ignorée');
        continue;
      }
      if (e[1].length > MAX.choixTexte) note('choix', 'une proposition tronquée');
      choix.push([e[0], e[1].slice(0, MAX.choixTexte)]);
    }
    const avis = typeof q['avis'] === 'string' && choix.some((c) => c[0] === q['avis']) ? q['avis'] : undefined;
    if (q['avis'] !== undefined && q['avis'] !== '' && avis === undefined) note('avis', 'ignoré (aucune proposition de cette lettre)');
    const conseil = chaine('conseil');
    const bloque = chaine('bloque');
    // Jamais un motif d'écart (BR-20) : absent, non textuel ou hors grammaire d'identité, le champ est lu comme absent, sans ligne d'écart.
    const maire = decouper(q['maire']) ? (q['maire'] as string) : undefined;
    questions.push({
      n,
      sujet: chaine('sujet'),
      titre,
      texte: chaine('texte'),
      choix,
      ...(avis ? { avis } : {}),
      ...(conseil ? { conseil } : {}),
      ref: chaine('ref'),
      presse: q['presse'] === true,
      ...(bloque ? { bloque } : {}),
      posee: entier(q['posee'], 0) ?? 0,
      source: chaine('source').trim() || 'maire',
      ...(maire ? { maire } : {}),
    });
  });

  const repondues: Repondue[] = [];
  for (const r of Array.isArray(json['repondues']) ? (json['repondues'] as unknown[]) : []) {
    const n = objet(r) ? entier(r['n'], 1) : undefined;
    if (!objet(r) || n === undefined) continue;
    const texte = (champ: string, max: number) => (typeof r[champ] === 'string' ? (r[champ] as string).slice(0, max) : '');
    const lettre = RE_LETTRE.test(texte('lettre', 1)) ? texte('lettre', 1) : '';
    const commentaire = texte('commentaire', MAX.commentaire);
    const ecran = texte('ecran', MAX.par);
    repondues.push({
      n,
      titre: texte('titre', MAX.titre),
      reponse: texte('reponse', MAX.reponse) || phrase(n, lettre, commentaire),
      lettre,
      commentaire,
      par: texte('par', MAX.par),
      ...(ecran ? { ecran } : {}),
      quand: entier(r['quand'], 0) ?? 0,
    });
  }
  return { ok: true, questions, repondues, ecartees, nEcartees, ecarts };
}

// « 57 = a », « 57 = a — commentaire », « 57 : réponse libre » (les mots de F8).
export function phrase(n: number, lettre: string, commentaire: string): string {
  const c = commentaire.trim();
  if (!lettre) return `${n} : réponse libre`;
  return c ? `${n} = ${lettre} — ${c}` : `${n} = ${lettre}`;
}

// ── heures de Paris ──
const format = new Intl.DateTimeFormat('fr-FR', { timeZone: FUSEAU, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
function parties(epoch: number) {
  const p = Object.fromEntries(format.formatToParts(new Date(epoch * 1000)).map((x) => [x.type, x.value]));
  return { jour: `${p['day']}/${p['month']}`, an: p['year'], h: p['hour'], min: p['minute'] };
}
const memeJour = (a: number, b: number) => {
  const x = parties(a);
  const y = parties(b);
  return x.jour === y.jour && x.an === y.an;
};

export const heure = (epoch: number): string => {
  const p = parties(epoch);
  return `${p.h}h${p.min}`;
};
// « depuis 10h28 », ou « depuis le 05/11 » si ce n'est pas le jour même (jour de Paris) ; vide si la pose est inconnue.
export function depuis(posee: number, maintenant: number): string {
  if (!posee) return '';
  return memeJour(posee, maintenant) ? `depuis ${heure(posee)}` : `depuis le ${parties(posee).jour}`;
}

// ── la vue ──
export interface QuestionVue {
  n: number;
  source: string;
  sujet: string;
  titre: string;
  ligne: string; // sujet · ref · depuis 10h28 · presse
  texte: string;
  presse: boolean;
  bloque?: string;
  choix: Choix[];
  avis?: string;
  conseilLigne?: string; // « Conseil du maire : a — … » ou « Note du maire : … »
  posee: number;
  maire?: string; // identité résolue (#94) ; publiée seulement avec plusieurs maires, jamais à un seul
}
export interface HistoriqueVue {
  n: number;
  reponse: string;
  quand: string; // « 10h37 », ou « 05/11 10h37 » si ce n'est pas le jour même
  dOu: 'cockpit' | 'F8' | 'rangée par le maire';
}
export interface Illisible {
  raison: string;
  depuis: number; // epoch de la première lecture en échec
}
export interface VueListe {
  instance: string;
  questions: QuestionVue[];
  nonAffichees: { nombre: number; ns: number[] };
  illisible: { raison: string; depuis: string } | null;
  historique: HistoriqueVue[];
}

// Ordre de F8 : d'abord celles qui pressent, puis les autres groupées par sujet (les groupes dans l'ordre de leur première pose) ; dans un groupe, par pose puis par n.
export function trier(questions: Question[]): Question[] {
  const ordre = (a: Question, b: Question) => a.posee - b.posee || a.n - b.n;
  const presse = questions.filter((q) => q.presse).sort(ordre);
  const groupes = new Map<string, Question[]>();
  for (const q of questions.filter((x) => !x.presse).sort(ordre)) groupes.set(q.sujet, [...(groupes.get(q.sujet) ?? []), q]);
  return [...presse, ...[...groupes.values()].flat()];
}

export function conseilLigne(q: Pick<Question, 'avis' | 'conseil'>): string | undefined {
  if (q.avis) return q.conseil ? `Conseil du maire : ${q.avis} — ${q.conseil}` : `Conseil du maire : ${q.avis}`;
  return q.conseil ? `Note du maire : ${q.conseil}` : undefined;
}

export function vueQuestion(q: Question, maintenant: number, maire?: string): QuestionVue {
  const ligne = [q.sujet, q.ref, depuis(q.posee, maintenant), q.presse ? 'presse' : ''].filter(Boolean).join(' · ');
  const conseil = conseilLigne(q);
  return {
    n: q.n,
    source: q.source,
    sujet: q.sujet,
    titre: q.titre,
    ligne,
    texte: q.texte,
    presse: q.presse,
    ...(q.bloque ? { bloque: q.bloque } : {}),
    choix: q.choix,
    ...(q.avis ? { avis: q.avis } : {}),
    ...(conseil ? { conseilLigne: conseil } : {}),
    posee: q.posee,
    ...(maire ? { maire } : {}),
  };
}

export function vueHistorique(repondues: Repondue[], maintenant: number): HistoriqueVue[] {
  return [...repondues]
    .sort((a, b) => b.quand - a.quand || b.n - a.n)
    .slice(0, MAX_HISTORIQUE)
    .map((r) => ({
      n: r.n,
      reponse: r.reponse,
      quand: !r.quand ? '' : memeJour(r.quand, maintenant) ? heure(r.quand) : `${parties(r.quand).jour} ${heure(r.quand)}`,
      dOu: r.ecran === 'cockpit' ? 'cockpit' : r.par === 'vue' && !r.ecran ? 'F8' : 'rangée par le maire',
    }));
}

const encodeur = new TextEncoder();
const octetsDe = (v: unknown) => encodeur.encode(JSON.stringify(v)).length;

// `lu` : dernière lecture valide (null au démarrage sans fichier lisible) ; `illisible` : la lecture en cours échoue.
// `maires` (n → identité résolue) n'est donné qu'avec plusieurs maires : sans lui, la vue est celle d'avant #94, à l'octet près.
export function vueListe(lu: Lu | null, illisible: Illisible | null, maintenant: number, instance: string, maires?: ReadonlyMap<number, string>): VueListe {
  const trop: number[] = [];
  const questions: QuestionVue[] = [];
  let octets = 0;
  for (const q of trier(lu?.questions ?? [])) {
    const v = vueQuestion(q, maintenant, maires?.get(q.n));
    octets += octetsDe(v);
    if (questions.length > 0 && octets > BUDGET_VUE) trop.push(q.n);
    else questions.push(v);
  }
  return {
    instance,
    questions,
    nonAffichees: { nombre: (lu?.nEcartees ?? 0) + trop.length, ns: [...(lu?.ecartees ?? []), ...trop].slice(0, MAX_NS) },
    illisible: illisible ? { raison: illisible.raison, depuis: depuis(illisible.depuis, maintenant).replace(/^depuis /, '') } : null,
    historique: vueHistorique(lu?.repondues ?? [], maintenant),
  };
}

// Bouton du bandeau : le nombre de questions en attente (+ celles qu'on n'a pas pu afficher, que F8 montre), orange si l'une presse
// ou si l'une n'est pas affichée, rouge si le fichier est illisible. Zéro : `compte` 0, le bouton disparaît.
export function indicateur(v: VueListe, aLire: number): Indicateur {
  const presse = v.questions.filter((q) => q.presse).length;
  const total = v.questions.length + v.nonAffichees.nombre;
  const pluriel = (n: number, mot: string) => `${n} ${mot}${n > 1 ? 's' : ''}`;
  const parties = [`${pluriel(total, 'question')} en attente`];
  if (presse) parties.push(`dont ${presse} qui presse${presse > 1 ? 'nt' : ''}`);
  const titre = [parties.join(', ')];
  if (v.nonAffichees.nombre) titre.push(`${pluriel(v.nonAffichees.nombre, 'question')} pas affichée${v.nonAffichees.nombre > 1 ? 's' : ''} : à lire dans F8`);
  if (aLire > 0) titre.push(`${pluriel(aLire, 'réponse')} pas encore lue${aLire > 1 ? 's' : ''} par le maire`);
  if (v.illisible) titre.push(`fichier illisible depuis ${v.illisible.depuis} (${v.illisible.raison}) : la liste peut être périmée`);
  let texte = pluriel(total, 'question') + (presse ? ` · ${presse} presse` : '');
  if (v.illisible) texte = total ? `${texte} · illisible` : 'questions illisibles';
  if (texte.length > MAX_TEXTE_INDICATEUR) texte = pluriel(total, 'question');
  const ton = v.illisible ? 'alerte' : presse || v.nonAffichees.nombre ? 'attention' : undefined;
  return { compte: v.illisible ? Math.max(total, 1) : total, texte, titre: titre.join(' ; '), ...(ton ? { ton } : {}) };
}

// ── « Valider » ──
export const MSG_RIEN = 'Rien à envoyer : cochez une proposition ou écrivez une réponse.';
export const MSG_ECOUTE_ABSENTE = "✔ Gardée, mais le maire n'écoute pas en ce moment : écrivez-lui un mot s'il ne réagit pas.";
export const msgPlusEnAttente = (n: number) => `La question ${n} n'est plus en attente : le maire l'a rangée entre-temps.`;
export const msgEnvoyee = (quand: number, reponse: string) => `✔ Envoyée au maire à ${heure(quand)} : ${reponse}`;
export const msgRefusee = (erreur: string) => {
  const l = erreur.split('\n').find((x) => x.trim())?.trim().slice(0, 200);
  return l ? `Demande refusée : ${l}` : 'Demande refusée.';
};
export const msgEchec = (quoi: string) => `Échec de l'envoi (${quoi}) : la question reste en attente.`;

// Sortie standard d'un code 0 : la question rangée en JSON. Tolérante (la commande n'est pas livrée à ce jour) : un champ absent ou mal typé prend la valeur de repli.
export function lireRangee(sortie: string, n: number, lettre: string, commentaire: string, maintenant: number): { reponse: string; quand: number; ecoute: boolean | undefined } {
  let j: unknown;
  try {
    j = JSON.parse(sortie);
  } catch {
    j = undefined;
  }
  const o = objet(j) ? j : {};
  return {
    reponse: typeof o['reponse'] === 'string' && o['reponse'].trim() ? o['reponse'].slice(0, MAX.reponse) : phrase(n, lettre, commentaire),
    quand: entier(o['quand'], 1) ?? maintenant,
    ecoute: typeof o['maire_ecoute'] === 'boolean' ? o['maire_ecoute'] : undefined,
  };
}

export interface Etat {
  en_attente: number;
  presse: number;
  maire_ecoute: boolean;
  a_lire: number;
  mise_a_jour: number;
}
// Sortie de `etat --json` : une ligne JSON conforme, sinon null.
export function lireEtat(sortie: string): Etat | null {
  let j: unknown;
  try {
    j = JSON.parse(sortie.trim());
  } catch {
    return null;
  }
  if (!objet(j)) return null;
  const [a, p, l] = [entier(j['en_attente'], 0), entier(j['presse'], 0), entier(j['a_lire'], 0)];
  if (a === undefined || p === undefined || l === undefined || typeof j['maire_ecoute'] !== 'boolean') return null;
  return { en_attente: a, presse: p, maire_ecoute: j['maire_ecoute'], a_lire: l, mise_a_jour: entier(j['mise_a_jour'], 0) ?? 0 };
}
