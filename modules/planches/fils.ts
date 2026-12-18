// Les fils d'une planche : regrouper les messages du fil.jsonl par fil et dire quelles pastilles le
// cadre doit poser. UNE définition pour la CLI (`planche.ts fil`) et pour le navigateur
// (web/fils.tsx). Pur et sans import, comme commentaire.ts : à la racine du module, parce que
// l'installation retire web/ (sources). Un message sans `fil` (toute ligne d'avant les fils, ou une
// réponse générale du maire) appartient au fil « général ».

export interface MessageDeFil {
  fil?: string;
  rev?: number;
  ancres?: string[];
}
export interface FilGroupe<M> {
  id: string;
  rang: number; // 1… dans l'ordre d'ouverture : le numéro de la pastille, stable quand un fil se résout
  rev?: number; // la révision commentée, portée par le message qui ouvre le fil
  ancres: string[]; // celles du message qui ouvre le fil
  resolu: boolean;
  messages: M[];
}

export function grouper<M extends MessageDeFil>(messages: readonly M[], resolus: readonly string[]): { general: M[]; fils: FilGroupe<M>[] } {
  const general: M[] = [];
  const fils = new Map<string, FilGroupe<M>>();
  for (const m of messages) {
    if (!m.fil) {
      general.push(m);
      continue;
    }
    let f = fils.get(m.fil);
    if (!f) {
      f = { id: m.fil, rang: fils.size + 1, ...(m.rev !== undefined ? { rev: m.rev } : {}), ancres: m.ancres ?? [], resolu: resolus.includes(m.fil), messages: [] };
      fils.set(m.fil, f);
    }
    f.messages.push(m);
  }
  return { general, fils: [...fils.values()] };
}

export const MAX_PASTILLES = 300; // pastilles de fils au plus par envoi au cadre (le cadre en lit 800 en tout avec le lot)

// Les repères de fils pour le cadre : [nom de l'élément, « #rang », id du fil], un par fil OUVERT et par
// point où il est accroché. Un fil sans point (planche entière) n'a pas de pastille. Au-delà de
// MAX_PASTILLES, les plus récents l'emportent.
export function pastilles(fils: readonly FilGroupe<unknown>[]): [string, string, string][] {
  const sortie: [string, string, string][] = [];
  for (const f of fils) if (!f.resolu) for (const a of f.ancres) sortie.push([a, `#${f.rang}`, f.id]);
  return sortie.slice(-MAX_PASTILLES);
}
