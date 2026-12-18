// Lignes de la colonne des maires (#101), sans React ni DOM : état en mot et en signe, ligne « en ce moment », durée grossière,
// pluriels, non lus et leur stockage, phrase de résumé de la colonne repliée, réducteur du repli, noms accessibles. Testé sous node
// (test/lignes.test.ts). Noms factices seulement dans les exemples (`projet-a`, `maire-1`).
//
// Les instants sont en SECONDES (comme `dernier`, publié par `maire.maires`) : la page passe `Date.now() / 1000`. L'horloge est celle
// du navigateur (OQ-006) ; un instant publié dans le futur se lit comme « moins d'une minute ».
import type { MaireVue, ProjetListe } from '../identite.ts';

type Stockage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// ── État d'un maire (BR-006) ────────────────────────────────────────────────────────────────────────
export interface EtatLigne {
  genre: 'attend' | 'travaille' | 'repos';
  signe: '●' | '⟳' | '○';
  mot: string;
}
// L'attente prime sur le travail : un maire qui attend ET travaille s'affiche « attend ta réponse ». Jamais la couleur seule.
export function etatDe(m: Pick<MaireVue, 'attend' | 'travaille'>): EtatLigne {
  if (m.attend) return { genre: 'attend', signe: '●', mot: 'attend ta réponse' };
  if (m.travaille) return { genre: 'travaille', signe: '⟳', mot: 'travaille' };
  return { genre: 'repos', signe: '○', mot: 'au repos' };
}

// ── Durée grossière (BR-008) ────────────────────────────────────────────────────────────────────────
export function duree(secondes: number): string {
  const s = Number.isFinite(secondes) && secondes > 0 ? secondes : 0;
  if (s < 60) return "moins d'une minute";
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h`;
  return `${Math.floor(s / 86400)} j`;
}

// ── La ligne « en ce moment » (BR-007) ──────────────────────────────────────────────────────────────
export const LIGNE_TERMINAL = 'Réponse attendue dans le terminal';
export const LIGNE_AUCUN = "Aucun message pour l'instant";
export const LIGNE_REFLECHIT = 'En ce moment : réfléchit';

// Une seule ligne, quatre formes. Le genre du texte publié ne compte que s'il va avec l'état : une question publiée pour un maire qui
// n'attend plus (deux publications qui se croisent) n'est pas montrée. `maintenant` : secondes.
export function ligneDe(m: Pick<MaireVue, 'attend' | 'travaille' | 'activite' | 'dernier'>, maintenant: number): string {
  const a = m.activite;
  if (m.attend) {
    if (a?.genre === 'question' && a.texte !== '') return `Question : ${a.texte}`;
    if (a?.genre === 'approbation' && a.texte !== '') return `Approbation : ${a.texte}`;
    return LIGNE_TERMINAL;
  }
  if (m.travaille && a?.genre === 'travail') return a.texte === '' ? LIGNE_REFLECHIT : `En ce moment : ${a.texte}`;
  if (typeof m.dernier === 'number') return `Dernier message il y a ${duree(maintenant - m.dernier)}`;
  return LIGNE_AUCUN;
}

// ── Pluriels et initiale (BR-005, BR-009) ───────────────────────────────────────────────────────────
const compte = (n: number): number => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);
export function plurielTaches(n: number): string {
  const k = compte(n);
  return k === 0 ? '' : k === 1 ? '1 tâche de fond' : `${k} tâches de fond`;
}
export function plurielNonLus(n: number): string {
  const k = compte(n);
  return k === 0 ? '' : k === 1 ? '1 non lu' : `${k} non lus`;
}
export function initiale(maire: string): string {
  const [c] = Array.from(maire.trim());
  return c ? c.toLocaleUpperCase('fr') : '?';
}

// ── Non lus (D-5, BR-017 à BR-020) ──────────────────────────────────────────────────────────────────
export interface Compteur {
  e: string; // époque du fil (`Maire.cle`)
  n: number; // messages du maire dans cette époque
}
export const CLE_VUS_BASE = 'gc-cockpit.maire.vus';
// Même grammaire que la clé du brouillon d'un maire explicite : `<base>:<projet>/<maire>`.
export const cleVus = (identite: string): string => `${CLE_VUS_BASE}:${identite}`;

const MAX_EPOQUE = 64;
// Un compteur bien formé : époque non vide de 64 caractères au plus, `n` entier sûr ≥ 0. Sinon `null` (= « aucun »).
export function compteurDe(v: unknown): Compteur | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const { e, n } = v as { e?: unknown; n?: unknown };
  if (typeof e !== 'string' || e === '' || e.length > MAX_EPOQUE) return null;
  if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 0) return null;
  return { e, n };
}

// Mémoire de repli (EX-014) : quand le stockage refuse ou manque, les `vu` de cette page se tiennent ici, comptés depuis le chargement.
export type MemoireVus = Map<string, Compteur>;

// Le dernier compteur vu d'un maire : celui du stockage s'il est lisible et bien formé (valeur illisible, négative ou non entière =
// aucune), sinon celui de la mémoire de repli, sinon `null`. Jamais d'exception.
export function lireVu(s: Stockage | undefined, identite: string, memoire?: MemoireVus): Compteur | null {
  const cle = cleVus(identite);
  try {
    const brut = s?.getItem(cle);
    if (typeof brut === 'string') {
      const c = compteurDe(JSON.parse(brut));
      if (c) return c;
    }
  } catch {
    /* stockage refusé ou valeur illisible : on se rabat sur la mémoire */
  }
  return memoire?.get(cle) ?? null;
}
// Écrit le compteur vu : toujours en mémoire de repli, et dans le stockage s'il accepte. Un compteur mal formé n'est pas écrit.
export function ecrireVu(s: Stockage | undefined, identite: string, vu: Compteur, memoire?: MemoireVus): void {
  const c = compteurDe(vu);
  if (!c) return;
  memoire?.set(cleVus(identite), c);
  try {
    s?.setItem(cleVus(identite), JSON.stringify(c));
  } catch {
    /* stockage refusé : la mémoire de repli garde le compteur pour cette page */
  }
}

// Règle pure (BR-018, BR-020). Aucun vu, autre époque ou compteur publié plus petit que le vu : zéro non lu et resynchronisation sur le
// compteur publié (`resync`). Sinon la différence, sans écriture. Compteur publié inconnu : zéro, rien à écrire.
export function nonLus(publie: Compteur | undefined, vu: Compteur | null): { n: number; resync: Compteur | null } {
  if (!publie) return { n: 0, resync: null };
  if (!vu || vu.e !== publie.e || publie.n < vu.n) return { n: 0, resync: { e: publie.e, n: publie.n } };
  return { n: publie.n - vu.n, resync: null };
}

// Les non lus de toute la liste et les écritures à faire (PRÉCISION 2 de la revue du plan). Le maire choisi, quand la page est
// visible, vaut 0 non lu et son vu est remis au compteur publié (BR-019) : le chiffre affiché ne dépend donc pas d'une écriture déjà
// relue. Les autres maires ne sont resynchronisés que dans les cas de `nonLus`. Un maire sans compteur publié n'a ni non lu ni écriture.
export function bilanVus(
  maires: readonly Pick<MaireVue, 'id' | 'messages'>[],
  lire: (identite: string) => Compteur | null,
  choisi: string | null,
  visible: boolean,
): { nonLus: Map<string, number>; ecritures: { id: string; vu: Compteur }[] } {
  const parId = new Map<string, number>();
  const ecritures: { id: string; vu: Compteur }[] = [];
  for (const m of maires) {
    const publie = m.messages;
    if (!publie) {
      parId.set(m.id, 0);
      continue;
    }
    const vu = lire(m.id);
    if (visible && m.id === choisi) {
      parId.set(m.id, 0);
      if (!vu || vu.e !== publie.e || vu.n !== publie.n) ecritures.push({ id: m.id, vu: { e: publie.e, n: publie.n } });
      continue;
    }
    const r = nonLus(publie, vu);
    parId.set(m.id, r.n);
    if (r.resync) ecritures.push({ id: m.id, vu: r.resync });
  }
  return { nonLus: parId, ecritures };
}

// Ce que fait marquer lu le maire dont le fil est monté, page OU panneau (D-6, PRÉCISION 1 de la revue du plan) : avec au moins deux
// maires (BR-003 : aucune clé nouvelle sans sélecteur) et une page visible, son `vu` est remis au compteur publié. Le panneau n'a pas de
// colonne mais écrit cette clé : le choix est partagé, il montre le même fil. Page masquée : rien n'est marqué. Rend le compteur écrit,
// `null` si rien n'a été écrit (un maire sans compteur publié, ou déjà à jour, n'écrit rien).
export function marquerLu(
  s: Stockage | undefined,
  maires: readonly Pick<MaireVue, 'id' | 'messages'>[],
  identite: string | null,
  visible: boolean,
  memoire?: MemoireVus,
): Compteur | null {
  if (!visible || identite === null || maires.length < 2) return null;
  const publie = maires.find((m) => m.id === identite)?.messages;
  if (!publie) return null;
  const vu = lireVu(s, identite, memoire);
  if (vu && vu.e === publie.e && vu.n === publie.n) return null;
  const c = { e: publie.e, n: publie.n };
  ecrireVu(s, identite, c, memoire);
  return c;
}

// ── Colonne repliée (D-10, BR-026, BR-027) ──────────────────────────────────────────────────────────
// « 1 autre maire attend ta réponse », « 2 autres maires attendent ta réponse », « 3 non lus ailleurs » ; rien si ni l'un ni l'autre.
// « Ailleurs » = les maires autres que le choisi. `echoueDe` (#105) : un envoi échoué sans qu'on y soit revenu ; « 1 autre maire : envoi
// échoué » vient après les attentes et avant les non lus. Sans ce paramètre, les phrases sont celles d'avant.
export function resume(
  projets: readonly Pick<ProjetListe, 'maires'>[],
  choisi: string | null,
  nonLusDe: (identite: string) => number,
  echoueDe?: (identite: string) => boolean,
): string {
  let attendent = 0;
  let echoues = 0;
  let ailleurs = 0;
  for (const p of projets) {
    for (const m of p.maires) {
      if (m.id === choisi) continue;
      if (m.attend) attendent += 1;
      if (echoueDe?.(m.id)) echoues += 1;
      ailleurs += compte(nonLusDe(m.id));
    }
  }
  const parties: string[] = [];
  if (attendent > 0) parties.push(attendent === 1 ? '1 autre maire attend ta réponse' : `${attendent} autres maires attendent ta réponse`);
  if (echoues > 0) parties.push(echoues === 1 ? '1 autre maire : envoi échoué' : `${echoues} autres maires : envoi échoué`);
  if (ailleurs > 0) parties.push(`${ailleurs} ${ailleurs === 1 ? 'non lu' : 'non lus'} ailleurs`);
  return parties.join(' · ');
}

export interface EtatReplie {
  ouvert: boolean; // la liste complète est montrée
  focus: 'bouton' | null; // où rendre le focus après cette transition (`null` : ne pas le déplacer)
}
export type ActionReplie = 'ouvrir' | 'choisir' | 'echap';
export const REPLIE_INITIAL: EtatReplie = { ouvert: false, focus: null };

// Transitions pures du repli : ouvrir montre toutes les lignes ; choisir replie (le radio choisi disparaît avec la liste : le focus
// revient au bouton) ; Échap replie et rend le focus au bouton, sans changer le choix. Échap sur une liste déjà repliée ne fait rien.
export function reduireReplie(etat: EtatReplie, action: ActionReplie): EtatReplie {
  switch (action) {
    case 'ouvrir':
      return { ouvert: true, focus: null };
    case 'choisir':
      return { ouvert: false, focus: 'bouton' };
    case 'echap':
      return etat.ouvert ? { ouvert: false, focus: 'bouton' } : { ouvert: false, focus: null };
    default:
      return etat;
  }
}

// ── Accessibilité (D-9, BR-024) ─────────────────────────────────────────────────────────────────────
// Nom accessible d'un radio : `<maire> · <projet>` puis l'état en mots (jamais la couleur seule), puis « envoi échoué » (#105) quand le
// dernier envoi de ce maire a échoué sans qu'on y soit revenu.
export function nomAccessible(m: Pick<MaireVue, 'maire' | 'attend' | 'travaille'>, projetNom: string, echoue = false): string {
  return `${m.maire} · ${projetNom} — ${etatDe(m).mot}${echoue ? ' — envoi échoué' : ''}`;
}
// Description lue après le nom : la ligne « en ce moment », puis les tâches de fond et les non lus quand ils existent.
export function description(m: Pick<MaireVue, 'attend' | 'travaille' | 'activite' | 'dernier' | 'taches'>, maintenant: number, nonLusMaire: number): string {
  return [ligneDe(m, maintenant), plurielTaches(m.taches), plurielNonLus(nonLusMaire)].filter((x) => x !== '').join('. ');
}
