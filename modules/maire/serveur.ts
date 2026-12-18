// Plusieurs maires (#93) : `demarrer` lit `ctx.projets` (le projet implicite sans `projets`) et bâtit une table `identité →
// Maire` (`<projet>/<maire>`), une instance, ses sujets et ses minuteries par maire, dans l'ordre de la config. Les quatorze
// commandes qui visent un maire portent un champ facultatif `maire` (schéma fermé, S_MAIRE) : `vivant(maire)` en est la première
// instruction, avant toute lecture ou écriture ; sans `maire`, l'identité d'origine `principal/maire` si elle est configurée, sinon le maire unique, sinon 400
// (D-4, révisée par #104), jamais un autre maire ; une identité inconnue : 404 au texte fixe. La valeur n'est jamais qu'une clé de table, jamais un chemin, un argument tmux ni un morceau de
// message. Aucune commande n'accepte une liste de maires : pas de diffusion. Pour le seul maire historique (config sans
// `projets`), tout est comme avant : sujets nus, dossier `<état>/maire`, journal sans préfixe, pas de `maire.maires`.
//
// Module maire : la session de chaque maire suivie (maire.ts) tant que quelqu'un regarde le cockpit ou que quelque chose retient ce maire
// (#111 : file du panneau, envoi en vol, commande en vol ; sinon le suivi de Gas City est en pause), poussée au navigateur
// par cinq sujets (par maire, sauf `indicateur`, additionné) — `etat` (tête du panneau : question, état en direct, approbation, erreur),
// `fil` (journal des tours, la dernière page gardée pour la reprise), `taches` (le bloc des tâches de fond,
// sans aucun chemin), `ecran` (l'écran interactif du terminal du maire, #74 : ouvert ou fermé, ses lignes) et `indicateur` (le compte du
// bandeau, déclaré par module.json) — et dix-neuf commandes : trois
// écrivent vers la city (`envoyer`, `repondre`, `approuver`) et quatre autres tapent dans le terminal du maire : trois à touches
// fixes (`annuler_claude`, `modifier_claude`, `interrompre` : jamais un texte venu de la page, seulement si la saisie est vide et
// qu'aucun dialogue n'est à l'écran) et `touches` (#74 : une touche d'une liste fermée ou un texte littéral borné sans caractère de
// contrôle, seulement quand un écran interactif est reconnu à l'écran au moment du geste, rien n'en est écrit au journal) — ce sont
// les seules écritures du cockpit ; `modifier` et `retirer` ne touchent que la file
// du panneau (état du module), `precedents`, `commandes` (le catalogue de la complétion), `historique` (le
// rappel ↑, filtré par projet) et `sous_agent` (une tranche de la conversation d'un sous-agent de la session suivie)
// lisent seulement. Les planches relaient leurs commentaires par `envoyer`, avec les mêmes règles.
// Maire dans un autre conteneur (#76) : `acces` (config de l'instance seulement, aucun défaut) place une commande devant chaque
// appel à tmux, sans shell ; invalide, le module ne démarre pas (maire.ts, lireAcces).
// Cinq commandes `piece_*` reçoivent les fichiers joints (début, morceaux de 32 Kio en base64, fin avec l'empreinte,
// annulation, adresse signée d'une vignette) : pieces.ts les range sous `<état>/pieces`, `envoyer` les cite par id et le
// serveur compose lui-même les lignes du message. Maire dans un autre conteneur (#114) : la clé `pieces` d'un maire dit où ses pièces
// sont écrites et sous quel chemin il les lit (`piece_debut` et `piece_adresse` portent le champ facultatif `maire`) ; un maire à `acces`
// sans clé est refusé par un texte fermé avant tout appel (`piece_debut`, `envoyer`) ; une pièce n'est prise que par son maire. `document` sert une pièce à cette adresse signée (cadre du cœur), et de même une
// image d'un résultat d'outil (`image_adresse`, #74) : octets gardés en mémoire par maire.ts, type d'une liste fermée.
import { join, normalize } from 'node:path';
import type { Contexte, ModuleServeur } from '../../serveur/src/contrat.ts';
import { ErreurMaire, type EntreeCommande } from './file.ts';
import { Pieces } from './pieces.ts';
import { MAX_RANG } from './regles-pieces.ts';
import { documentImage, INVITE_MS, Maire, MAX_TEXTE_TOUCHES, PAGE, TACHES_MS, TOUCHES, VEILLE_MS, type ConfigMaire, type Reponse } from './maire.ts';
import { creerRegulateur, type OptionsRegulateur } from './regulateur.ts';
import { dossierDe, estHistorique, estImplicite, HISTORIQUE, indicateurSomme, listeDe, motsAcces, S_MAIRE, sujetsDe, type ProjetLu } from './identite.ts';

// Un maire de la table : son instance et ses minuteries (arrêtées à l'`abort`).
interface Entree {
  identite: string;
  maire: Maire;
  minuteries: NodeJS.Timeout[];
}
let table = new Map<string, Entree>(); // clé : identité `<projet>/<maire>`, dans l'ordre de la config
let pieces: Pieces | undefined;
const MSG_PLUSIEURS = 'champ maire requis : plusieurs maires configurés';
// Le maire visé par un geste. Sans clé : l'identité d'origine si elle est dans la table (la page n'envoie pas de champ pour elle),
// sinon le maire unique, sinon 400 ; jamais un autre maire (#104). Première instruction de chaque commande : aucune lecture ni écriture avant. `cle` n'est qu'une clé de
// `Map` ; une valeur qui n'en est pas une (déjà refusée par le schéma) tombe dans « inconnu », avec un texte fixe qui ne la cite pas.
const entreeDe = (cle?: string): Entree => {
  if (table.size === 0) throw new Error('503 module maire pas encore démarré');
  if (cle === undefined) {
    const h = table.get(HISTORIQUE);
    if (h) return h;
    if (table.size === 1) return table.values().next().value as Entree;
    throw new ErreurMaire(400, MSG_PLUSIEURS);
  }
  const e = typeof cle === 'string' ? table.get(cle) : undefined;
  if (!e) throw new ErreurMaire(404, 'maire inconnu');
  return e;
};
const vivant = (cle?: string): Maire => entreeDe(cle).maire;
// #111 : une commande qui vise un maire le retient (et réveille son suivi) tant qu'elle court. Le maire est jugé avant (404, 400, 503 inchangés).
// `session` : pour les trois commandes qui écrivent vers la city, une session encore inconnue pendant la pause attend la première relecture.
// `avant` (#119) : un contrôle synchrone passé juste après `vivant` et AVANT `tenir` (qui réveille le suivi, donc peut lire la ville) et `attendreSession`.
const avecMaire = <T>(cle: string | undefined, f: (m: Maire) => Promise<T> | T, session = false, avant?: (m: Maire) => void): Promise<T> => {
  const m = vivant(cle);
  avant?.(m);
  return m.tenir(async () => {
    if (session) await m.attendreSession();
    return f(m);
  });
};
const rangee = () => {
  if (!pieces) throw new Error('503 module maire pas encore démarré');
  return pieces;
};
// « Instance locale » (#114) : aucun maire de la table n'a ni clé `pieces` ni `acces`. Les commandes `piece_*` font alors exactement ce qu'elles
// faisaient avant (une pièce sans maire, rangée sous `<état>/pieces`), le champ `maire` n'étant que jugé.
const instanceLocale = (): boolean => [...table.values()].every((e) => e.maire.modePieces() === 'local');
const ID = '^[0-9a-f]{16}$';
const S_ID = { type: 'string', pattern: ID };
// Identifiant de suivi d'une livraison (#106) : 8 caractères hexadécimaux tirés par la page ; avec lui, `envoyer` répond « remis ».
const S_SUIVI = { type: 'string', pattern: '^[0-9a-f]{8}$' };
const MAIRE = { maire: S_MAIRE }; // champ facultatif des commandes qui visent un maire
// Id d'un élément de la file de Claude Code : rang de son `enqueue` et empreinte de son texte (file.ts, `idClaude`).
const S_ID_CLAUDE = { type: 'string', pattern: '^c[0-9]{1,12}-[0-9a-f]{8}$' };

const S_REPONSE = {
  type: 'object',
  properties: {
    option: { type: 'integer' },
    options: { type: 'array', maxItems: 8, items: { type: 'integer' } },
    text: { type: 'string', maxLength: 20000 },
  },
  additionalProperties: false,
};

const DEFAUTS = {
  api: 'http://127.0.0.1:8372',
  city: '',
  modele: 'mayor',
  tmux: '',
  crochets: '~/.cache/gc-cockpit/crochets',
  transcripts: '~/.claude/projects',
  racine: '',
  historique: '~/.claude/history.jsonl',
  sessions: '~/.claude/sessions',
} satisfies ConfigMaire;

// Le projet implicite d'une config sans `projets` (ou d'un contexte factice d'avant #96) : un seul maire, l'historique.
const PROJET_IMPLICITE: ProjetLu & { implicite: true } = { id: 'principal', nom: 'principal', maires: [{ id: 'maire' }], implicite: true };
const projetsDe = (projets: readonly ProjetLu[] | undefined): readonly ProjetLu[] => (projets && projets.length > 0 ? projets : [PROJET_IMPLICITE]);
const COURT = 'maire.'; // les sujets d'un module se déclarent et se publient sous leur nom court
const court = (sujet: string): string => sujet.slice(COURT.length);

// Clés de chemin d'un maire explicite, rejugées par le module (le cœur ne juge que id, api, city, modele).
const CLES_TEXTE = ['tmux', 'crochets', 'transcripts', 'racine', 'historique', 'sessions'] as const;
const RE_CONTROLE = /[\u0000-\u001f\u007f-\u009f]/;
// Config d'un maire explicite : défauts, puis son entrée sans `id`. Le refus nomme le maire et la clé, jamais la valeur.
function configDe(identite: string, entree: Record<string, unknown>): ConfigMaire {
  const cfg: Record<string, unknown> = { ...DEFAUTS, ...entree };
  delete cfg.id;
  for (const cle of CLES_TEXTE) {
    const v = cfg[cle];
    if (v !== undefined && (typeof v !== 'string' || v.length > 4096 || RE_CONTROLE.test(v))) {
      throw new Error(`maire ${identite} : \`${cle}\` doit être une chaîne de 0 à 4096 caractères sans caractère de contrôle`);
    }
  }
  return cfg as unknown as ConfigMaire;
}

// Options du régulateur de `maire.maires` (#103) : horloge MONOTONE (un recul de l'horloge murale ne fige plus la colonne) ;
// sa valeur ne sert qu'à mesurer l'écart entre deux publications, jamais publiée ni comparée à une date (`dernier` reste en heure murale).
export function optionsRegulateur<T>(publier: (valeur: T) => void): OptionsRegulateur<T> {
  return { publier, maintenant: () => performance.now(), planifier: (fn, ms) => setTimeout(fn, ms), annuler: (t) => clearTimeout(t as NodeJS.Timeout) };
}

// Recoupements des clés `pieces` à l'échelle de l'instance (#114, REQ-002, TS-6), jugés après la construction de TOUS les maires et avant la moindre
// minuterie : deux maires ne partagent ni ne s'imbriquent leurs dossiers, aucun dossier n'est égal à, dans ou autour de `<état>/pieces`
// (sauté quand l'instance n'a pas de dossier d'état). Les textes nomment les maires et jamais un chemin.
const imbriques = (a: string, b: string): boolean => a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
function verifierPieces(entrees: ReadonlyMap<string, Entree>, etatPieces: string): void {
  const cles = [...entrees.values()].flatMap((e) => (e.maire.piecesPartagees ? [{ identite: e.identite, dossier: e.maire.piecesPartagees.dossier }] : []));
  for (let i = 0; i < cles.length; i++) {
    for (let j = i + 1; j < cles.length; j++) {
      if (imbriques(cles[i]!.dossier, cles[j]!.dossier)) throw new Error(`\`pieces\` des maires ${cles[i]!.identite} et ${cles[j]!.identite} : dossiers égaux ou imbriqués`);
    }
  }
  if (!etatPieces) return;
  const chez = normalize(etatPieces).replace(/\/+$/, '');
  for (const c of cles) {
    if (imbriques(c.dossier, chez)) throw new Error(`\`pieces\` du maire ${c.identite} : dossier confondu avec le dossier des pièces de l'instance`);
  }
}

export default {
  nom: 'maire',
  defauts: DEFAUTS,
  // Sujets par maire (D-1, D-2) : sans projets explicites, les cinq d'aujourd'hui ; sinon `etat`, `fil`, `taches`, `ecran` de chaque
  // maire (`etat.<projet>.<maire>`…), plus `indicateur` (commun, additionné) et `maires` (la liste, D-2).
  sujets: (_config: Record<string, unknown>, projets: readonly ProjetLu[] | undefined) =>
    Object.fromEntries(
      sujetsDe(projetsDe(projets)).tous.map((nom) => [court(nom), nom === `${COURT}fil` || nom.startsWith(`${COURT}fil.`) ? { genre: 'journal' as const, garde: PAGE } : { genre: 'etat' as const }]),
    ),
  commandes: {
    envoyer: {
      schema: {
        type: 'object',
        // `message` peut être vide quand des pièces sont jointes ; Maire.envoyer refuse un message sans texte ni pièce
        properties: { message: { type: 'string', maxLength: 20000 }, pieces: { type: 'array', maxItems: 10, items: S_ID }, suivi: S_SUIVI, vocal: { type: 'boolean' }, ...MAIRE },
        required: ['message'],
        additionalProperties: false,
      },
      // #114 : un maire ailleurs sans dossier partagé ne cite aucune pièce : refus fermé AVANT `tenir` et `attendreSession` (zéro lecture de la ville, zéro tmux)
      // #121 : `vocal` (mode appel). La garde du mode appel passe avec celle des pièces, avant `tenir` et `attendreSession` : clé éteinte, zéro requête.
      traiter: async (a: { message: string; pieces?: string[]; suivi?: string; vocal?: boolean; maire?: string }) =>
        avecMaire(a.maire, (m) => m.envoyer(a.message, a.pieces, a.suivi, a.vocal === true), true, (m) => {
          m.garderAppel(a.message, a.pieces, a.vocal === true);
          if (a.pieces?.length) m.garderPieces();
        }),
    },
    piece_debut: {
      schema: {
        type: 'object',
        properties: { nom: { type: 'string', minLength: 1, maxLength: 300 }, type: { type: 'string', maxLength: 100 }, taille: { type: 'integer' }, ...MAIRE },
        required: ['nom', 'type', 'taille'],
        additionalProperties: false,
      },
      // #114 : ni `tenir` ni `attendreSession` (rien n'est lu ni écrit chez la ville ou tmux). Instance locale : comme avant. Sinon le maire est
      // résolu comme pour toute commande (champ, sinon l'historique, sinon l'unique, sinon 400), un maire ailleurs sans clé est refusé AVANT
      // `debut` (rien d'écrit, rien de compté), et la pièce est liée à ce maire.
      traiter: async (a: { nom: string; type: string; taille: number; maire?: string }) => {
        const r = rangee();
        if (instanceLocale()) {
          if (a.maire !== undefined) entreeDe(a.maire); // jugé seulement : 404 si inconnu
          return r.debut(a);
        }
        const e = entreeDe(a.maire);
        e.maire.garderPieces();
        return r.debut(a, { maire: e.identite });
      },
    },
    piece_morceau: {
      // 32 Kio bruts = 43 692 caractères en base64 ; la trame entière reste sous 64 Kio (recette de sécurité)
      schema: {
        type: 'object',
        properties: { id: S_ID, rang: { type: 'integer', minimum: 0, maximum: MAX_RANG }, donnees: { type: 'string', maxLength: 43692, pattern: '^[A-Za-z0-9+/]*={0,2}$' } },
        required: ['id', 'rang', 'donnees'],
        additionalProperties: false,
      },
      traiter: async (a: { id: string; rang: number; donnees: string }) => rangee().morceau(a),
    },
    piece_fin: {
      schema: { type: 'object', properties: { id: S_ID, sha256: { type: 'string', pattern: '^[0-9a-fA-F]{64}$' } }, required: ['id', 'sha256'], additionalProperties: false },
      traiter: async (a: { id: string; sha256: string }) => rangee().fin(a),
    },
    piece_annuler: {
      schema: { type: 'object', properties: { id: S_ID }, required: ['id'], additionalProperties: false },
      traiter: async ({ id }: { id: string }) => rangee().annuler(id),
    },
    // Adresse signée de l'aperçu ou du téléchargement d'une pièce. « Inconnue » et « inachevée » donnent la même 404.
    piece_adresse: {
      schema: { type: 'object', properties: { id: S_ID, jour: { type: 'string', pattern: '^\\d{4}-\\d\\d-\\d\\d$' }, ...MAIRE }, required: ['id', 'jour'], additionalProperties: false },
      // #114 : champ présent → `entreeDe` (404 inconnu) ; maire à clé → SON rangement, adresse `pieces/<projet>.<maire>/<jour>/<id>` (une pièce d'un autre
      // maire : la même 404 qu'une pièce inconnue). Champ absent : le rangement d'instance et l'adresse d'avant (pas de 400 nouveau), sauf le maire
      // que la commande aurait désigné (l'historique, ou l'unique) quand il a une clé.
      traiter: async ({ id, jour, maire }: { id: string; jour: string; maire?: string }, ctx: Contexte) => {
        const r = rangee();
        let e: Entree | undefined;
        if (maire !== undefined) e = entreeDe(maire);
        else if (!instanceLocale()) {
          try {
            e = entreeDe(undefined);
          } catch {
            e = undefined;
          }
        }
        if (e?.maire.piecesPartagees) {
          if (!r.existe(jour, id, e.identite)) throw new ErreurMaire(404, 'pièce introuvable');
          return { adresse: ctx.adresse(`pieces/${e.identite.replace('/', '.')}/${jour}/${id}`) };
        }
        if (!r.existe(jour, id)) throw new ErreurMaire(404, 'pièce introuvable');
        return { adresse: ctx.adresse(`pieces/${jour}/${id}`) };
      },
    },
    // Adresse signée d'une image d'un résultat d'outil (miniature du fil). Clé `<tool_use_id>-<rang>`, motif strict ; inconnue (plus en mémoire) : 404.
    image_adresse: {
      schema: { type: 'object', properties: { cle: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,80}-[0-9]{1,2}$' }, ...MAIRE }, required: ['cle'], additionalProperties: false },
      traiter: async ({ cle, maire }: { cle: string; maire?: string }, ctx: Contexte) => {
        const e = entreeDe(maire);
        return e.maire.tenir(async () => {
          if (!e.maire.image(cle)) throw new ErreurMaire(404, 'image plus en mémoire');
          // D-7 : `images/<projet>.<maire>.<clé>` pour un maire explicite (sans ambiguïté : ni `.` ni `/` dans un id ni dans une clé)
          return { adresse: ctx.adresse(estHistorique(e.identite) ? `images/${cle}` : `images/${e.identite.replace('/', '.')}.${cle}`) };
        });
      },
    },
    repondre: {
      schema: {
        type: 'object',
        properties: { id: { type: 'string', maxLength: 200 }, answers: { type: 'array', maxItems: 8, items: S_REPONSE }, ...MAIRE },
        required: ['id', 'answers'],
        additionalProperties: false,
      },
      traiter: async (a: { id: string; answers: Reponse[]; maire?: string }) => avecMaire(a.maire, (m) => m.repondre(a.id, a.answers), true),
    },
    approuver: {
      schema: {
        type: 'object',
        properties: {
          action: { type: 'string', minLength: 1, maxLength: 2000 },
          request_id: { type: 'string', maxLength: 200 },
          text: { type: 'string', maxLength: 2000 },
          ...MAIRE,
        },
        required: ['action'],
        additionalProperties: false,
      },
      traiter: async (a: { action: string; request_id?: string; text?: string; maire?: string }) => {
        return avecMaire(a.maire, (m) => {
          const reste = { ...a };
          delete reste.maire; // le champ `maire` n'est jamais posté à Gas City
          return m.approuver(reste);
        }, true);
      },
    },
    commandes: {
      schema: { type: 'object', properties: MAIRE, additionalProperties: false },
      traiter: async (a: { maire?: string }): Promise<EntreeCommande[]> => avecMaire(a.maire, (m) => m.commandes()),
    },
    modifier: {
      schema: {
        type: 'object',
        properties: { id: { type: 'string', maxLength: 200 }, message: { type: 'string', minLength: 1, maxLength: 20000 }, ...MAIRE },
        required: ['id', 'message'],
        additionalProperties: false,
      },
      traiter: async (a: { id: string; message: string; maire?: string }) => avecMaire(a.maire, (m) => m.modifier(a.id, a.message)),
    },
    retirer: {
      schema: { type: 'object', properties: { id: { type: 'string', maxLength: 200 }, ...MAIRE }, required: ['id'], additionalProperties: false },
      traiter: async (a: { id: string; maire?: string }) => avecMaire(a.maire, (m) => m.retirer(a.id)),
    },
    // Messages en file chez Claude Code : ↑ dans le terminal du maire (touche fixe), preuve par le transcript, saisie effacée.
    annuler_claude: {
      schema: { type: 'object', properties: { id: S_ID_CLAUDE, ...MAIRE }, required: ['id'], additionalProperties: false },
      traiter: async (a: { id: string; maire?: string }) => avecMaire(a.maire, (m) => m.annulerClaude(a.id)),
    },
    modifier_claude: {
      schema: { type: 'object', properties: { id: S_ID_CLAUDE, ...MAIRE }, required: ['id'], additionalProperties: false },
      traiter: async (a: { id: string; maire?: string }) => avecMaire(a.maire, (m) => m.modifierClaude(a.id)),
    },
    // Relance la session du maire (#116) : l'UNIQUE appel du module à la route `kill` du superviseur, sur la session que le module suit
    // (jamais un identifiant venu de la page), au schéma fermé `{maire?}`. Réservée à la page : le cœur refuse l'appel d'un module.
    relancer: {
      schema: { type: 'object', properties: MAIRE, additionalProperties: false },
      seulementPage: true,
      traiter: async (a: { maire?: string }) => avecMaire(a.maire, (m) => m.relancer(), true, (m) => m.gardeCleRelance()), // #119 : la clé éteinte refuse avant `tenir` et `attendreSession`
    },
    // Échap seul au terminal du maire, pendant un tour.
    interrompre: {
      schema: { type: 'object', properties: MAIRE, additionalProperties: false },
      traiter: async (a: { maire?: string }) => avecMaire(a.maire, (m) => m.interrompre()),
    },
    // Écran interactif du terminal du maire (/login, /model, /config…) : une touche ou un texte, jamais les deux ; refusé (409) hors écran
    // interactif reconnu. Le schéma refuse tout caractère de contrôle (un saut de ligne aussi : Entrée est une touche à part).
    touches: {
      schema: {
        type: 'object',
        properties: {
          touche: { type: 'string', enum: [...TOUCHES] },
          texte: { type: 'string', minLength: 1, maxLength: MAX_TEXTE_TOUCHES, pattern: '^[^\\x00-\\x1f\\x7f-\\x9f]+$' },
          ...MAIRE,
        },
        // une touche OU un texte, jamais les deux ni aucun (`maire` ne compte pas) : même contrainte qu'avant #93
        oneOf: [{ required: ['touche'] }, { required: ['texte'] }],
        additionalProperties: false,
      },
      traiter: async (a: { touche?: string; texte?: string; maire?: string }) => avecMaire(a.maire, (m) => m.touchesEcran({ touche: a.touche, texte: a.texte })),
    },
    // Gestes de la barre (#110) : un nom d'une liste fermée, jamais une touche ni un texte ; `interrompre` garde sa commande. Jugé par le
    // maire sur une capture juste avant de taper (409 sinon, rien n'est tapé).
    geste: {
      schema: { type: 'object', properties: { nom: { type: 'string', enum: ['fond', 'retour'] }, ...MAIRE }, required: ['nom'], additionalProperties: false },
      traiter: async (a: { nom: string; maire?: string }) => avecMaire(a.maire, (m) => m.gesteNomme(a.nom)),
    },
    historique: {
      schema: { type: 'object', properties: MAIRE, additionalProperties: false },
      traiter: async (a: { maire?: string }): Promise<string[]> => avecMaire(a.maire, (m) => m.historique()),
    },
    // Conversation d'un sous-agent, en lecture seule : l'identifiant doit être celui d'un sous-agent du relevé de la
    // session suivie ; le fichier se lit par la lecture confinée, jamais par un chemin venu de la page.
    sous_agent: {
      schema: {
        type: 'object',
        properties: { id: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,64}$' }, avant: { type: 'integer', minimum: 1 }, apres: { type: 'integer', minimum: 0 }, ...MAIRE },
        required: ['id'],
        additionalProperties: false,
      },
      traiter: async (a: { id: string; avant?: number; apres?: number; maire?: string }) => avecMaire(a.maire, (m) => m.sousAgent(a.id, { avant: a.avant, apres: a.apres })),
    },
    precedents: {
      schema: { type: 'object', properties: { avant: { type: 'integer' }, ...MAIRE }, required: ['avant'], additionalProperties: false },
      traiter: async (a: { avant: number; maire?: string }) => avecMaire(a.maire, (m) => m.precedents(a.avant)),
    },
  },
  // `images/<clé>` (maire historique) ou `images/<projet>.<maire>.<clé>` (D-7) : seule la table d'images du maire désigné est lue.
  async document(chemin: string) {
    if (chemin.startsWith('images/')) {
      const r = /^images\/(?:([a-z][a-z0-9-]{0,23})\.([a-z][a-z0-9-]{0,23})\.)?([^./]+)$/.exec(chemin);
      if (!r) return null;
      const e = table.get(r[1] === undefined ? HISTORIQUE : `${r[1]}/${r[2]}`);
      return e ? documentImage(e.maire, `images/${r[3]}`) : null;
    }
    // `pieces/<projet>.<maire>/<jour>/<id>` (#114) : seulement un maire de la table qui a une clé ; sinon `pieces/<jour>/<id>` (instance)
    const m = /^pieces\/([a-z][a-z0-9-]{0,23})\.([a-z][a-z0-9-]{0,23})\//.exec(chemin);
    if (m && !table.get(`${m[1]}/${m[2]}`)?.maire.piecesPartagees) return null;
    return pieces?.document(chemin) ?? null;
  },
  demarrer(ctx: Contexte) {
    demarrerAvecHorloge(ctx);
  },
} satisfies ModuleServeur;

// #131 : la même chose que `demarrer`, avec l'horloge du délai d'Échap injectable (option de construction du `Maire`) ; le cœur ne passe
// jamais par cette porte (il appelle `demarrer(ctx)` sans option) : les essais seuls s'en servent. Défaut : `Date.now`, comportement inchangé.
export function demarrerAvecHorloge(ctx: Contexte, options: { horlogeEchap?: () => number } = {}): void {
  const projets = projetsDe(ctx.projets as readonly (ProjetLu & { maires: readonly Record<string, unknown>[] })[] | undefined);
  const explicite = !estImplicite(projets);
  const carte = sujetsDe(projets);
  pieces = new Pieces(ctx.instance.etat ? join(ctx.instance.etat, 'pieces') : '');
  const etats = new Map<string, unknown>(); // dernier état publié de chaque maire (`maire.maires`)
  const indicateurs = new Map<string, unknown>(); // dernier indicateur de chaque maire, dans l'ordre de la config
  // Chaînes à ne jamais laisser sortir dans le texte « en ce moment » (#101, D-3) : valeurs de config de chaque maire, bâties une
  // fois ici ; `sid` et session tmux de son dernier état s'y ajoutent à chaque calcul. Jamais publiées elles-mêmes.
  // S'y ajoutent, dans une table voisine (#103), les éléments de l'`acces` de CE maire, choisis par `motsAcces` et retirés comme
  // mots entiers : jamais publiés, jamais prêtés à un autre maire.
  const interditsFixes = new Map<string, string[]>();
  const motsFixes = new Map<string, string[]>();
  const entreesTable = new Map<string, Entree>(); // rempli plus bas, lu à chaque calcul
  // `maire.maires` (D-2, BR-014) : jamais deux fois la même valeur, au plus une publication par seconde (dernière valeur gardée),
  // sauf un changement dans l'ensemble des maires qui attendent, publié aussitôt. Une minuterie au plus, effacée à l'`abort`.
  // « Au plus une publication par seconde » se mesure sur une horloge monotone (#103) : un recul de l'horloge murale ne fige plus la colonne.
  const regulateur = carte.maires === null
    ? null
    : creerRegulateur<ReturnType<typeof listeDe>>(optionsRegulateur((liste) => ctx.publier(court(carte.maires as string), liste)));
  const listerMaires = () => {
    if (carte.maires === null || !regulateur) return;
    const comptes = Object.fromEntries([...indicateurs].map(([id, v]) => [id, (v as { compte?: unknown } | null)?.compte]));
    const fils: Record<string, { n: number; e: string; dernier: number | null }> = {};
    const interdits: Record<string, string[]> = {};
    const mots: Record<string, string[]> = {};
    for (const [id, e] of entreesTable) {
      mots[id] = motsFixes.get(id) ?? [];
      const st = e.maire.state;
      interdits[id] = [...(interditsFixes.get(id) ?? []), ...(st.sid ? [st.sid] : []), ...(st.tmux ? [st.tmux] : [])];
      // le fil n'est connu qu'une fois la session du maire trouvée : avant, ni compteur ni instant (champs omis)
      if (st.sid) {
        const f = e.maire.fil();
        fils[id] = { n: f.n, e: f.e, dernier: f.dernier > 0 ? f.dernier : null };
      }
    }
    const liste = listeDe(projets, Object.fromEntries(etats), comptes as Record<string, number>, { fils, interdits, mots });
    const attente = liste.projets.flatMap((p) => p.maires).filter((m) => m.attend).map((m) => m.id).join('\n');
    regulateur.proposer(liste, attente);
  };
  // Toutes les instances sont construites AVANT la moindre minuterie : un refus (D-3) lève ici et le module ne se charge pas.
  const entrees = new Map<string, Entree>();
  for (const p of projets) {
    for (const mc of p.maires as readonly Record<string, unknown>[]) {
      const identite = `${p.id}/${String(mc.id)}`;
      const s = carte.parMaire[identite];
      if (!s) throw new Error(`maire ${identite} : aucun sujet`);
      const prefixe = estHistorique(identite) ? '' : `${identite} : `; // BR-016
      const cfg = p.implicite ? (ctx.config as unknown as ConfigMaire) : configDe(identite, mc);
      const dossierEtat = ctx.instance.etat ? dossierDe(ctx.instance.etat, identite) : '';
      interditsFixes.set(identite, [cfg.tmux, cfg.crochets, cfg.transcripts, cfg.racine, cfg.historique, cfg.sessions, dossierEtat].filter((x): x is string => typeof x === 'string' && x !== ''));
      const m = new Maire(
        cfg,
        {
          publier: (v) => {
            etats.set(identite, v);
            ctx.publier(court(s.etat), v);
            listerMaires();
          },
          ajouter: (...t) => ctx.ajouter(court(s.fil), ...t),
          vider: () => ctx.vider(court(s.fil)),
          journal: (t) => ctx.journal(prefixe + t),
          ecran: (v) => ctx.publier(court(s.ecran), v),
          taches: (vue, indicateur) => {
            if (vue !== undefined) ctx.publier(court(s.taches), vue);
            if (indicateur !== undefined) {
              indicateurs.set(identite, indicateur);
              const dans = [...entrees.keys()]  // dans l'ordre de la config, pas celui des arrivées
                .filter((id) => indicateurs.has(id)).map((id) => indicateurs.get(id));
              ctx.publier(court(carte.indicateur), dans.length === 1 ? dans[0] : indicateurSomme(dans)); // un seul maire : sa valeur telle quelle
              listerMaires();
            }
          },
        },
        dossierEtat, // la file du panneau survit à un redémarrage
        pieces,
        { identite, regarde: () => ctx.regarde?.() ?? true, horlogeEchap: options.horlogeEchap }, // #111 : sans signal du cœur, le module se croit regardé
      );
      // `new Maire` a déjà validé `cfg.acces` (`lireAcces`) ou levé : un `acces` invalide refuse le chargement comme avant (#103)
      motsFixes.set(identite, motsAcces(cfg.acces));
      entrees.set(identite, { identite, maire: m, minuteries: [] });
      const cle = m.piecesPartagees; // #114 : les deux chemins de la clé ne sortent jamais dans le texte « en ce moment » (TS-6, REQ-014)
      if (cle) {
        interditsFixes.set(identite, [...(interditsFixes.get(identite) ?? []), cle.dossier, cle.chezLeMaire]);
        pieces.inscrire(identite, cle);
      }
    }
  }
  verifierPieces(entrees, ctx.instance.etat ? join(ctx.instance.etat, 'pieces') : '');
  pieces.purger(); // les .part d'un processus précédent : l'instance et chaque dossier partagé, avant `menage` et toute minuterie (`demarrer` est synchrone)
  table = entrees;
  for (const [id, e] of entrees) entreesTable.set(id, e);
  if (explicite) listerMaires();
  for (const e of entrees.values()) {
    const m = e.maire;
    const prefixe = estHistorique(e.identite) ? '' : `${e.identite} : `;
    m.bump();
    void m.run(ctx.signal);
    e.minuteries.push(
      setInterval(() => {
        try {
          m.pollFiles();
        } catch (err) {
          ctx.journal(`${prefixe}veille : ${(err as Error).message}`.slice(0, 300));
        }
      }, VEILLE_MS),
      setInterval(() => void m.majInvite(), INVITE_MS),
      setInterval(() => {
        try {
          m.majTaches();
        } catch (err) {
          ctx.journal(`${prefixe}tâches de fond : ${(err as Error).message}`.slice(0, 300));
        }
      }, TACHES_MS),
    );
  }
  const menage = setInterval(() => {
    try {
      pieces?.menage();
    } catch (e) {
      ctx.journal(`ménage des pièces : ${(e as Error).message}`.slice(0, 300));
    }
  }, 60_000);
  // #111 : chaque maire se suspend et reprend seul, selon ses propres conditions (regard, file, envois, commandes)
  const desabonner = ctx.surRegard?.(() => {
    for (const e of entrees.values()) e.maire.reveiller();
  });
  ctx.signal.addEventListener('abort', () => {
    desabonner?.();
    clearInterval(menage);
    regulateur?.arreter(); // la minuterie du régulateur et sa valeur en attente
    for (const e of entrees.values()) {
      for (const t of e.minuteries) clearInterval(t);
      e.maire.fermerVue(); // la capture de la vue (1 s) s'arrête avec le module
      e.maire.fermerLiaison(); // et la liaison tmux (#108) : entrée fermée, puis signaux
    }
  });
}
