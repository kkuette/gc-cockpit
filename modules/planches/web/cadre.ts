// Messages entre une planche et le cockpit. Cadre → parent : seuls cinq messages sont admis,
// exactement : {ancre: texte de 1 à 200 caractères}, {fil: id de 8 chiffres hexadécimaux, la pastille
// d'un fil cliquée}, {hauteur: nombre fini de 0 à 100000}, {etat: {cle, valeur}} (clé et valeur dans les
// bornes d'etat.ts, rien de plus) et {envoyer: true}.
// Tout le reste (autre clé, clé en plus, autre type, prototype trafiqué) → null, ignoré.
// Parent → cadre : {selection: [noms]} pour le surlignage, {reperes} pour le lot et les fils, {etat} pour
// l'état de la planche ; jamais dans l'autre sens. Ne dépend que de ../commentaire.ts et ../etat.ts (purs) :
// passé sous node par les tests du module.
import { MAX_POINTS, RE_FIL } from '../commentaire.ts';
import { cleValide, type Valeur, valeurValide } from '../etat.ts';
export { MAX_POINTS }; // la borne du serveur, une seule définition

export type MessageCadre = { ancre: string } | { fil: string } | { hauteur: number } | { etat: { cle: string; valeur: Valeur } } | { envoyer: true };

export const lireCadre = (d: unknown): MessageCadre | null => {
  if (!d || typeof d !== 'object' || Array.isArray(d) || Object.getPrototypeOf(d) !== Object.prototype) return null;
  const k = Object.keys(d);
  if (k.length !== 1) return null;
  const v = (d as Record<string, unknown>)[k[0]];
  if (k[0] === 'ancre' && typeof v === 'string' && v.length >= 1 && v.length <= 200) return { ancre: v };
  if (k[0] === 'fil' && typeof v === 'string' && RE_FIL.test(v)) return { fil: v };
  if (k[0] === 'hauteur' && typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100000) return { hauteur: v };
  if (k[0] === 'envoyer' && v === true) return { envoyer: true };
  if (k[0] === 'etat' && v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype) {
    const e = v as Record<string, unknown>;
    if (Object.keys(e).length === 2 && Object.hasOwn(e, 'cle') && Object.hasOwn(e, 'valeur') && cleValide(e['cle']) && valeurValide(e['valeur'])) return { etat: { cle: e['cle'], valeur: e['valeur'] } };
  }
  return null;
};

// Un clic sur un élément : ajouté à la sélection, ou retiré s'il y est déjà ; au-delà de
// MAX_POINTS, la sélection ne bouge pas.
export const basculer = (sel: string[], a: string): string[] =>
  sel.includes(a) ? sel.filter((x) => x !== a) : sel.length < MAX_POINTS ? [...sel, a] : sel;

// Focus rendu à la saisie après un clic sur un élément, sans faire défiler la page jusqu'à elle :
// la vue reste sur ce qu'on regardait (la boîte se colle en bas tant que la sélection n'est pas vide).
export const rendreFocus = (el: { focus(o?: { preventScroll?: boolean }): void } | null): void => el?.focus({ preventScroll: true });

// Heure locale d'une note, sans zéro devant l'heure : `4 h 20`.
export const heureNote = (ts: number): string => {
  const d = new Date(ts * 1000);
  return `${d.getHours()} h ${String(d.getMinutes()).padStart(2, '0')}`;
};

// Nom accrochable d'une note du coin (point de la sélection) : `note 4 h 20`. Deux notes de la
// même minute portent le même nom et s'accrochent ensemble.
export const nomNote = (ts: number): string => `note ${heureNote(ts)}`;

// « Répondre » à une note : l'onglet Maire reçoit la citation dans sa saisie (jamais envoyée d'ici ;
// le maire la coupe à 1 000 caractères).
export const lienRepondreNote = (n: { ts: number; texte: string }): string =>
  `#maire/citer/${encodeURIComponent(`Note du maire de ${heureNote(n.ts)} : ${n.texte}`)}`;
