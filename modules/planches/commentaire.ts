// Le commentaire d'une planche et le message qui part au maire : bornes, nettoyage des points et
// mise en forme, UNE définition pour le serveur (serveur.ts, planche.ts) et pour le navigateur
// (web/lot.ts), qui comptent ainsi les mêmes caractères. Pur, sans aucun import : à la racine du
// module, parce que l'installation retire web/ (sources) et que planche.ts lit des fichiers.

export const MAX_TEXTE = 20000;
export const MAX_ANCRE = 200;
export const MAX_POINTS = 20; // éléments accrochés à un même commentaire
export const MAX_LOT = 20; // commentaires d'un lot
export const MAX_MESSAGE = 20000; // message entier d'un lot, en-tête compris : la limite du panneau du maire

export const RE_FIL = /^[0-9a-f]{8}$/; // id d'un fil : 8 chiffres hexadécimaux
const FIL_SANS_ID = '00000000'; // pour compter la place d'un id que le serveur donnera

export interface Commentaire {
  texte: string;
  ancres: string[];
  fil?: string; // id du fil que ce commentaire ouvre ; absent côté navigateur, donné par le serveur
}

const RE_CTRL = /[\x00-\x1f\x7f]+/g;

export const ancrePropre = (a: unknown): string =>
  typeof a === 'string' ? a.replace(RE_CTRL, ' ').trim().slice(0, MAX_ANCRE) : '';

// Liste de points du user → nettoyés, sans vide ni doublon, dans l'ordre. Erreur hors bornes :
// pas une liste, plus de MAX_POINTS, un point qui n'est pas un texte ou dépasse MAX_ANCRE.
export function pointsPropres(ancres: unknown): string[] {
  if (!Array.isArray(ancres) || ancres.length > MAX_POINTS) throw new Error(`points : une liste de ${MAX_POINTS} au plus`);
  if (!ancres.every((a) => typeof a === 'string' && a.length <= MAX_ANCRE)) {
    throw new Error(`point : un texte de ${MAX_ANCRE} caractères au plus`);
  }
  return [...new Set(ancres.map(ancrePropre).filter(Boolean))];
}

// « point « a » » ou « points « a », « b » ».
export const nommer = (points: string[]): string => `point${points.length > 1 ? 's' : ''} ` + points.map((a) => `« ${a} »`).join(', ');

// « · point « a » » ou « · points « a », « b » » ; vide sans point.
export const libelle = (ancres?: string[]): string => (ancres?.length ? ' · ' + nommer(ancres) : '');

// Le message au maire. Un commentaire : `[Planche id « titre » · fil F · point « a »] texte` (« fil F »
// seulement si le commentaire ouvre un fil). Plusieurs : une ligne de tête, puis un bloc numéroté par
// commentaire (`1. fil F · point « a » : texte`) ; les lignes de texte après la première sont indentées
// de trois espaces, pour qu'une ligne « 2. … » du texte ne passe jamais pour le commentaire 2.
export function message(id: string, titre: string, cs: Commentaire[]): string {
  if (cs.length === 1) return `[Planche ${id} « ${titre} »${cs[0].fil ? ` · fil ${cs[0].fil}` : ''}${libelle(pointsPropres(cs[0].ancres))}] ${cs[0].texte.trim()}`;
  const blocs = cs.map((c, i) => {
    const points = pointsPropres(c.ancres);
    const [premiere, ...suite] = c.texte.replace(/\r\n?/g, '\n').trim().split('\n');
    const cible = [c.fil ? `fil ${c.fil}` : '', points.length ? nommer(points) : 'planche entière'].filter(Boolean).join(' · ');
    return [`${i + 1}. ${cible} : ${premiere}`, ...suite.map((l) => '   ' + l)].join('\n');
  });
  return [`[Planche ${id} « ${titre} » · lot de ${cs.length} commentaires]`, ...blocs].join('\n');
}

// null si ces commentaires peuvent partir ensemble, sinon la raison, en clair. Un commentaire seul
// n'a que ses propres bornes (comme avant les lots) ; la borne du message entier vaut dès deux.
export function controle(id: string, titre: string, cs: Commentaire[]): string | null {
  if (!cs.length) return 'aucun commentaire';
  if (cs.length > MAX_LOT) return `${MAX_LOT} commentaires au plus`;
  for (const c of cs) {
    if (typeof c.texte !== 'string' || !c.texte.trim() || c.texte.length > MAX_TEXTE) return 'commentaire vide ou trop long';
    if (c.fil !== undefined && !RE_FIL.test(c.fil)) return 'fil invalide';
    try {
      pointsPropres(c.ancres);
    } catch (e) {
      return (e as Error).message;
    }
  }
  // l'id d'un fil que le serveur donnera pèse déjà dans le compte : navigateur et serveur concluent pareil
  if (cs.length > 1 && message(id, titre, cs.map((c) => ({ ...c, fil: c.fil ?? FIL_SANS_ID }))).length > MAX_MESSAGE) return 'le lot dépasserait 20 000 caractères'; // = MAX_MESSAGE
  return null;
}
