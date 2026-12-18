// Protocole de la WebSocket du cockpit, partagé par le serveur et la coque React.
// Ce fichier n'importe rien : le serveur le charge tel quel (typage retiré par Node),
// Vite le construit avec la coque. Page wiki : Conception, « Protocole ».

// 2 (#88) : le `bonjour` ne porte plus de jeton ; un onglet resté en version 1 reçoit la fermeture « version » et se recharge.
export const VERSION_PROTOCOLE = 2;
export const TAILLE_MAX_TRAME = 64 * 1024;
export const RE_SUJET = '^[a-z][a-z0-9_]{0,31}\\.[a-z][a-z0-9_.-]{0,63}$';

// Codes de fermeture propres au cockpit (4000-4999 : réservés aux applications).
export const FERMETURE = {
  protocole: 1008, // trame hors schéma, avant le bonjour, ou bonjour tardif (raison « bonjour »), ou version (raison « version »)
  tropGros: 1009, // posé par ws au-delà de TAILLE_MAX_TRAME
  retard: 1013, // le client ne lit plus assez vite : il se reconnecte et reprend
} as const;

export interface Curseur {
  epoque: string;
  seq: number;
}

// Chaque sujet a sa propre époque, renouvelée quand son module est rechargé :
// un curseur d'une autre époque vaut une page entière.

// Navigateur → serveur. Le premier message est toujours `bonjour`.
export type MessageClient =
  | { t: 'bonjour'; v: number }
  | { t: 'abonner'; sujet: string; depuis?: Curseur }
  | { t: 'desabonner'; sujet: string }
  | { t: 'commande'; id: string; nom: string; args?: unknown };

export interface Evenement {
  seq: number;
  ev: unknown;
}

// Serveur → navigateur.
export type MessageServeur =
  | { t: 'bienvenue'; v: number; epoque: string }
  // sujet retiré (module déchargé, ou sa nouvelle version ne le déclare plus)
  | { t: 'fin'; sujet: string }
  | { t: 'etat'; sujet: string; epoque: string; seq: number; valeur: unknown }
  // journal : `page` remplace tout ce que le client tient, `ajouts` complète (seq croissants)
  | { t: 'page'; sujet: string; epoque: string; evs: Evenement[] }
  | { t: 'ajouts'; sujet: string; epoque: string; evs: Evenement[] }
  | { t: 'reponse'; id: string; ok: true; resultat: unknown }
  | { t: 'reponse'; id: string; ok: false; erreur: { code: CodeErreur; message: string } }
  | { t: 'erreur'; code: CodeErreur; message: string }
  | { t: 'battement' };

export type CodeErreur = 'protocole' | 'sujet' | 'inconnue' | 'schema' | 'echec' | 'delai';

// Sujets du cœur.
export interface EtatSource {
  nom: string;
  libelle: string;
  etat: 'ok' | 'erreur' | 'jamais';
  a?: number; // ms epoch de la dernière réponse bonne
  erreur?: string;
  // #111 : posé à la reprise du regard (premier client après une pause), sur chaque source due, jusqu'au retour de sa première
  // lecture ; la page dit alors « en rafraîchissement » au lieu de présenter la donnée gardée comme fraîche. Champ additif :
  // absent quand la source n'est pas en train d'être relue, une page d'avant l'ignore.
  rafraichit?: true;
}

// Valeur attendue sur le sujet d'un indicateur du bandeau ; la coque n'affiche rien si `compte` vaut 0 ou si la valeur est mal formée.
export interface Indicateur {
  compte: number;
  texte: string;
  titre: string;
  ton?: 'attention' | 'alerte'; // facultatif : colore le bouton (--warn, --danger) ; toute autre valeur est ignorée par la coque
}

// Thèmes de couleur admis (clé `palette` de la config, `data-palette` sur <html>, `palette=` du cadre des
// planches) ; `actuel` est celui d'un <html> sans data-palette. La coque (web/src/palette.ts) et le cadre
// (modules/planches/cadre/planche.js) en tiennent chacun une copie, qu'une recette garde égale à celle-ci.
export const PALETTES = ['actuel', 'monokai', 'solarized', 'gruvbox', 'nord', 'tokyo-night', 'catppuccin'] as const;

// Version du cœur installé, écrite à l'installation (outils/instance.ts) dans `version.json` à la racine de la génération.
// Rien d'autre que ces champs : ni chemin, ni adresse, ni URL de distant (serveur/src/version.ts les borne à la lecture).
export interface VersionCockpit {
  commit: string; // commit court de la source
  date: string; // date du committer, ISO 8601 avec son décalage
  branche?: string; // absente si HEAD était détachée
  installe: string; // heure de l'installation, ISO 8601
  modifie: boolean; // la source avait des changements dans ce qui s'installe
}

// Comparaison du cœur installé à la branche suivie de sa forge (serveur/src/mise-a-jour.ts, clé `mise_a_jour` de la config).
// `a` : heure du dernier relevé bon ; `raison` + `essai` : le dernier relevé a échoué (si `a` est là aussi, le résultat est périmé).
// Texte de `raison` : liste fermée de textes génériques, jamais de jeton, de chemin ni de corps de réponse.
export interface MiseAJour {
  etat: 'a_jour' | 'retard' | 'diverge' | 'inconnu';
  branche?: string;
  retard?: number; // commits de la branche suivie que le commit installé n'a pas (ceux des MR fusionnées compris)
  retard_plus?: boolean; // le décompte s'est arrêté à `retard` : il y en a davantage
  mrs?: { iid: number; titre: string; lien?: string }[]; // MR fusionnées dans ce retard, la plus récente d'abord, bornées
  autres?: number; // MR retenues au-delà de la liste
  a?: string; // ISO
  essai?: string; // ISO
  raison?: string;
}

// Un projet vu de la page (#96) : ids, nom, rigs et ids des maires. AUCUNE valeur de config d'un maire (socket, accès,
// chemins), ni source de tickets ni racine de documents : la page n'en a pas besoin et ne doit pas les recevoir.
// `implicite` : le projet `principal` d'une config sans `projets` ; il porte tous les rigs (`rigs` est alors vide).
export interface ProjetVue {
  id: string;
  nom: string;
  rigs: string[];
  maires: string[];
  implicite?: true;
}

export interface ConfigVue {
  titre: string;
  palette: string; // défaut de l'instance, une valeur de PALETTES ; une page plus récente que le serveur peut ne pas le recevoir : actuel
  accueil: string;
  titres: Record<string, string>; // nom de module -> `titre` du manifeste ; le pouls s'en sert pour titrer les groupes
  // onglet de module : `v` change à chaque installation (adresse de sa partie web), `css` si elle a une feuille
  // `etat` : module (ou, pour un tableau, module d'un de ses sujets) pas encore prêt, ou en échec avec `erreur` ; l'onglet garde sa place (#27)
  onglets: {
    id: string;
    titre: string;
    module?: string;
    v?: string;
    css?: boolean;
    tableau?: Tableau;
    panneau?: 'fixe' | 'aucun';
    cache?: boolean; // adresse sans lien au bandeau
    etat?: 'chargement' | 'erreur';
    erreur?: string;
  }[];
  // panneau latéral (le premier module qui en déclare un), même chargement qu'un onglet de module
  panneau?: { titre: string; module: string; v: string; css: boolean };
  // boutons du bandeau déclarés par les manifestes (sujet complet `<module>.<sujet>`, nourri d'un `Indicateur`)
  indicateurs: { module: string; sujet: string; ancre: string }[];
  // sections déclarées par les manifestes, rendues sur l'onglet `onglet` (d'un module ou d'un tableau) ; même chargement qu'un onglet de module
  // `place` : avant (`tete`) ou après (`pied`, défaut quand absent) le contenu de l'onglet
  sections: { id: string; onglet: string; titre: string; place?: 'tete' | 'pied'; module: string; v: string; css: boolean }[];
  erreurs: string[];
  // `null` : version inconnue (pas de fichier, illisible, hors schéma) ; absent : serveur d'avant ce champ, qu'une page plus récente doit prévoir
  version?: VersionCockpit | null;
  // `null` : comparaison non configurée ; absent : serveur d'avant ce champ, la page n'en montre rien (#73)
  mise_a_jour?: MiseAJour | null;
  modules?: { nom: string; version: string }[]; // versions des manifestes, pour le détail du pied de la coque
  // les projets de l'instance dans l'ordre de la config (#96) ; jamais vide, un seul projet implicite pour une config sans
  // `projets` ; absent : serveur d'avant ce champ, la page se comporte en instance à un seul maire
  projets?: ProjetVue[];
}

// Graphe de la city : un module y contribue en déclarant le sujet d'état `graphe` et en publiant
// une `ContributionGraphe`. Le cœur valide chaque nœud par schéma (modules.ts) et agrège ce qui
// reste dans le sujet `coeur.graphe`. Rattachement : par nom de rig ou par identifiant, alias ou
// nom de session d'un agent ; ce que la city ne connaît pas est ignoré par la vue, sans erreur.
// Page wiki : « Écrire un module », « Contribuer au graphe de la city ».
export interface NoeudGraphe {
  id: string; // unique chez le module ; préfixé `<module>:` par la vue
  libelle: string;
  etat?: 'travaille' | 'attend' | 'inactif';
  rig?: string; // exactement un de `rig` et `agent`
  agent?: string;
  lien?: 'trait' | 'pointille'; // défaut côté vue : pointillé
  detail?: string;
}

export interface ContributionGraphe {
  noeuds: NoeudGraphe[];
}

// Valeur de `coeur.graphe` : les nœuds retenus, par module, triés par nom de module.
export type GrapheAgrege = { module: string; noeuds: NoeudGraphe[] }[];

// Tableau de bord déclaratif : un onglet décrit en JSON. Page wiki : Conception, « Tableaux ».
export interface Tableau {
  id: string;
  titre: string;
  cartes: Carte[];
}

export type Carte =
  | { widget: 'chiffre'; titre: string; sujet: string; champ?: string; unite?: string; large?: boolean }
  | { widget: 'tableau'; titre: string; sujet: string; champ?: string; colonnes: { cle: string; titre: string }[]; large?: boolean }
  | { widget: 'courbe'; titre: string; sujet: string; champ?: string; series?: string[]; large?: boolean }
  | { widget: 'markdown'; titre: string; texte?: string; sujet?: string; champ?: string; large?: boolean }
  | { widget: 'frise'; titre: string; sujet: string; champ?: string; large?: boolean };
