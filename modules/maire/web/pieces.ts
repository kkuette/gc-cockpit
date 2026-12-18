// Pièces jointes au maire, côté page (gc-cockpit#54), sans React : `televerser` (contrôle, empreinte, morceaux) est pur à
// l'injection de `commande` près et se teste sous node ; le brouillon de pièces vit hors des composants (le panneau et la
// page montent chacun un Chat, celui qui disparaît au changement d'onglet n'emporte ni les puces ni l'envoi en cours).
// Les règles (types, noms, bornes) sont celles du serveur : `../regles-pieces.ts`.
// #93 : le brouillon de pièces est rangé par maire (`maire` : son identité, `''` pour le maire d'origine), en mémoire seulement.
// #114 : `piece_debut` et `piece_adresse` portent le champ facultatif `maire` quand l'identité est explicite (le serveur range les
// pièces d'un maire à clé dans son dossier partagé) ; morceaux, fin et annulation n'ont jamais ce champ (l'id de la pièce suffit).
import { MAX_PIECE, MAX_PIECES, MORCEAU, nettoyer, PIECES_SANS_PARTAGE, reconnaitre, typeDeNom } from '../regles-pieces.ts';

export type Commande = (nom: string, args: unknown) => Promise<unknown>;
export interface Fichier {
  name: string;
  size: number;
  type?: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}
export interface PieceRecue {
  id: string;
  jour: string;
  nom: string;
  type: string;
  taille: number;
}

export const SANS_CRYPTO = 'joindre un fichier demande une page sécurisée (https ou 127.0.0.1)';

const base64 = (o: Uint8Array) => {
  let s = '';
  for (let i = 0; i < o.length; i += 0x2000) s += String.fromCharCode(...o.subarray(i, i + 0x2000));
  return btoa(s);
};
const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join('');

// Contrôle (nom, taille, premiers octets), début, empreinte SHA-256 (elle ne sert qu'à `piece_fin`, donc après la réponse du
// début), morceaux de 32 Kio un à un, fin. Une faute lève une Error dont le message est la raison, avant tout envoi quand elle se
// voit d'ici. `signal` : arrêt entre deux morceaux, la pièce déjà commencée est annulée côté serveur. `type` annoncé : celui que
// nos règles tirent du nom, jamais File.type. `opts.maire` : identité explicite, posée sur `piece_debut` seulement (vide : rien,
// la trame d'avant) ; `opts.debute` : appelé dès que le serveur a accepté le début (il n'a pas refusé la pièce).
export interface OptsTeleversement {
  maire?: string;
  debute?: () => void;
}
export async function televerser(fichier: Fichier, commande: Commande, avancement: (octets: number) => void = () => {}, signal?: AbortSignal, opts: OptsTeleversement = {}): Promise<PieceRecue> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error(SANS_CRYPTO);
  const nom = nettoyer(fichier.name);
  const t = typeDeNom(nom);
  if ('refus' in t) throw new Error(t.refus);
  if (fichier.size <= 0) throw new Error('fichier vide');
  if (fichier.size > MAX_PIECE) throw new Error('pièce trop grosse (25 Mio au plus)');
  const octets = new Uint8Array(await fichier.arrayBuffer());
  const r = reconnaitre(nom, octets.subarray(0, MORCEAU));
  if ('refus' in r) throw new Error(r.refus);
  const arret = () => new Error('envoi interrompu');
  if (signal?.aborted) throw arret();
  const { id } = (await commande('maire.piece_debut', { nom, type: r.type, taille: octets.length, ...(opts.maire && { maire: opts.maire }) })) as { id: string };
  try {
    opts.debute?.();
    const sha256 = hex(await subtle.digest('SHA-256', octets));
    for (let rang = 0; rang * MORCEAU < octets.length; rang++) {
      if (signal?.aborted) throw arret();
      await commande('maire.piece_morceau', { id, rang, donnees: base64(octets.subarray(rang * MORCEAU, (rang + 1) * MORCEAU)) });
      avancement(Math.min(octets.length, (rang + 1) * MORCEAU));
    }
    if (signal?.aborted) throw arret();
    return (await commande('maire.piece_fin', { id, sha256 })) as PieceRecue;
  } catch (e) {
    if (signal?.aborted) await commande('maire.piece_annuler', { id }).catch(() => undefined); // le serveur efface sinon au bout de 10 min
    throw e;
  }
}

// ── Le brouillon de pièces ───────────────────────────────────────────────────────────────────────────

export interface Puce {
  cle: number;
  nom: string;
  taille: number;
  etat: 'cours' | 'prete' | 'envoi' | 'erreur';
  octets: number; // reçus par le serveur, pour la barre d'avancement
  apercu?: string; // data: de 160 px au plus, pour une image
  erreur?: string;
  piece?: PieceRecue;
  ctrl: AbortController;
  maire: string; // à qui est ce brouillon : l'identité du maire, `''` pour le maire d'origine
  attente?: boolean; // ajoutée, `piece_debut` pas encore répondu : comptée (bouton Envoyer, borne) mais pas affichée (`affichees`)
}

let puces: Puce[] = [];
let cle = 0;
let vues = new Map<string, Puce[]>(); // lirePuces(maire) mémorisée jusqu'au prochain changement
let vuesAffichees = new Map<string, Puce[]>(); // idem pour affichees(maire)
const abonnes = new Set<() => void>();
const notifier = () => {
  puces = [...puces]; // nouvelle identité pour useSyncExternalStore
  vues = new Map();
  vuesAffichees = new Map();
  for (const f of abonnes) f();
};
// Les puces d'un maire : la même liste (même identité) tant que rien n'a changé, comme l'exige useSyncExternalStore.
export const lirePuces = (maire = ''): Puce[] => {
  let v = vues.get(maire);
  if (!v) vues.set(maire, (v = puces.filter((p) => p.maire === maire)));
  return v;
};
// Les puces à montrer : celles dont le serveur a accepté le début (ou qui sont en erreur) ; même identité tant que rien n'a changé.
export const affichees = (maire = ''): Puce[] => {
  let v = vuesAffichees.get(maire);
  if (!v) vuesAffichees.set(maire, (v = lirePuces(maire).filter((p) => !p.attente)));
  return v;
};
export const abonner = (f: () => void) => {
  abonnes.add(f);
  return () => abonnes.delete(f);
};
const modifier = (p: Puce, m: Partial<Puce>) => {
  Object.assign(p, m);
  notifier();
};

// Aperçu réduit à 160 px : la CSP de la page admet `data:` en img-src, pas `blob:`. Sans DOM (node) ou sur une erreur : aucun aperçu.
async function apercu(f: Blob): Promise<string | undefined> {
  try {
    const b = await createImageBitmap(f);
    const k = Math.min(1, 160 / Math.max(b.width, b.height));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(b.width * k));
    c.height = Math.max(1, Math.round(b.height * k));
    c.getContext('2d')?.drawImage(b, 0, 0, c.width, c.height);
    b.close();
    return c.toDataURL('image/png');
  } catch {
    return undefined;
  }
}

// Joint des fichiers : le téléversement démarre aussitôt. Rend la raison si certains sont écartés (10 pièces au plus).
// Une pièce reste « en attente » (comptée, non affichée) jusqu'à la réponse de `piece_debut` : si le serveur refuse faute de dossier
// partagé pour ce maire (`PIECES_SANS_PARTAGE`), la puce est retirée et `auRefus` reçoit le texte, aucune puce n'a paru. Le refus
// n'est pas mémorisé : chaque ajout interroge le serveur (sans effet de bord), donc un dossier configuré se voit sans recharger la page.
let derniere: Commande | undefined; // pour le pagehide, qui n'a pas la commande du composant
export function joindre(fichiers: File[], commande: Commande, maire = '', auRefus?: (texte: string) => void): string | null {
  derniere = commande;
  let ecarte = false;
  for (const f of fichiers) {
    if (lirePuces(maire).length >= MAX_PIECES) {
      ecarte = true;
      continue;
    }
    const p: Puce = { cle: ++cle, nom: nettoyer(f.name), taille: f.size, etat: 'cours', octets: 0, ctrl: new AbortController(), maire, attente: true };
    puces.push(p);
    vues = new Map(); // `puces` a changé sans passer par `notifier` : la vue de ce maire est refaite à la prochaine lecture
    vuesAffichees = new Map();
    if (f.type.startsWith('image/')) void apercu(f).then((a) => a && modifier(p, { apercu: a }));
    televerser(f, commande, (o) => modifier(p, { octets: o }), p.ctrl.signal, { maire, debute: () => modifier(p, { attente: false }) }).then(
      (piece) => modifier(p, { etat: 'prete', piece, octets: p.taille, attente: false }),
      (e: Error) => {
        if (e.message.includes(PIECES_SANS_PARTAGE)) {
          puces = puces.filter((x) => x !== p);
          notifier();
          auRefus?.(PIECES_SANS_PARTAGE);
        } else modifier(p, { etat: 'erreur', erreur: e.message, attente: false });
      },
    );
  }
  notifier();
  return ecarte ? `${MAX_PIECES} pièces au plus par message` : null;
}

// Adresse signée d'une pièce : `piece_adresse` porte `maire` pour une identité explicite (le serveur la cherche dans son rangement),
// rien pour le maire d'origine (la trame d'avant).
export const adresseDePiece = (commande: Commande, id: string, jour: string, maire?: string | null) =>
  commande('maire.piece_adresse', { id, jour, ...(maire && { maire }) }) as Promise<{ adresse: string }>;

// ✕ : arrête l'envoi en cours ou efface la pièce reçue (jamais montrée au maire).
export function retirer(p: Puce, commande: Commande): void {
  p.ctrl.abort();
  if (p.piece) void commande('maire.piece_annuler', { id: p.piece.id }).catch(() => undefined);
  puces = puces.filter((x) => x !== p);
  notifier();
}

// Envoi du message : les pièces prêtes sont figées, puis retirées si le maire a reçu le message.
export const pretes = (maire = '') => lirePuces(maire).filter((p) => p.etat === 'prete');
export const enCours = (maire = '') => lirePuces(maire).some((p) => p.etat === 'cours');
export function figer(lot: Puce[]): void {
  for (const p of lot) p.etat = 'envoi';
  notifier();
}
export function envoyees(lot: Puce[]): void {
  puces = puces.filter((p) => !lot.includes(p));
  notifier();
}
// Envoi refusé : une pièce perdue (inconnue, déjà envoyée) passe en erreur sans rien effacer ; les autres refus la rendent.
export function echec(lot: Puce[], message: string): void {
  const perdue = /^(404|409) pièce/.test(message);
  for (const p of lot) {
    p.etat = perdue ? 'erreur' : 'prete';
    if (perdue) p.erreur = 'pièce perdue côté serveur : retire-la et joins le fichier de nouveau';
  }
  notifier();
}

// Quitter la page arrête les envois en cours (le téléversement annule alors sa pièce) et, au mieux, efface les pièces
// déjà reçues : la page suivante n'en connaît plus l'id. Sans cela le serveur les garde 1 h et elles comptent dans ses bornes.
export function quitter(commande: Commande | undefined = derniere): void {
  for (const p of puces) {
    p.ctrl.abort();
    if (p.piece && p.etat === 'prete' && commande) void commande('maire.piece_annuler', { id: p.piece.id }).catch(() => undefined);
  }
}
if (typeof addEventListener === 'function') addEventListener('pagehide', () => quitter());
