// Contrat d'un module, côté serveur. Page wiki : « Écrire un module ».
// Types seulement : un module l'importe avec `import type`, son code ne dépend donc pas
// de l'endroit où vit le cœur. Chaque module tourne dans son propre worker (hote-module.ts).

export interface Instance {
  nom: string;
  port: number; // port du cockpit (liens imprimés pour le user)
  etat: string; // dossier des données durables de l'instance (vide hors instance)
  theme: string; // theme.css de la coque : jetons à injecter dans un document isolé
}

// Un maire d'un projet (#96) : `id` et les clés de l'actuelle section `maire` (`api`, `city`, `modele`, `tmux`, `acces`…).
// Le cœur ne juge que `id`, `api`, `city` et `modele` (unicités) ; les autres clés passent telles quelles au module, qui les
// juge (voir « Module maire »).
export interface MaireConfig {
  readonly id: string;
  readonly api?: string;
  readonly city?: string;
  readonly modele?: string;
  readonly [cle: string]: unknown;
}

// Un projet (#96), tel que la config `projets` le décrit, ou le projet implicite `principal` d'une config sans `projets`
// (`implicite` : son seul maire est `maire`, il porte tous les rigs — `rigs` est alors vide —, les sources de
// `tickets.sources` et les racines de `documents.racines`).
export interface Projet {
  readonly id: string;
  readonly nom: string;
  readonly maires: readonly MaireConfig[];
  readonly rigs: readonly string[];
  readonly sources: readonly Readonly<Record<string, unknown>>[];
  readonly racines: readonly string[];
  readonly implicite?: true;
}

export interface Contexte {
  nom: string; // nom du module
  config: Record<string, unknown>; // section `<nom>` de la config de l'instance, sur `defauts`
  // Les projets de l'instance, normalisés par le cœur (jamais vide : au moins le projet implicite), en lecture seule. Ils
  // portent la config des maires (socket, accès) : un module n'en publie rien qu'il n'ait choisi. Un module qui les lit
  // déclare `projets: true` dans son manifeste : un changement de `projets` le recharge. Toujours présent dans un contexte
  // donné par le cœur ; facultatif dans le type pour que les contextes factices des tests de modules d'avant #96 compilent
  // encore (le module qui le lit prévoit le projet implicite, `normaliserProjets`, quand il manque).
  readonly projets?: readonly Projet[];
  instance: Instance;
  publier(sujet: string, valeur: unknown): void; // sujet d'état, nom court
  ajouter(sujet: string, ...evs: unknown[]): void; // sujet de journal, nom court ; plusieurs = un seul envoi
  vider(sujet: string): void; // journal : repart de zéro (nouvelle époque, page vide chez les abonnés)
  lire(sujet: string): unknown; // dernière valeur publiée par le module sur un sujet d'état
  // Commande d'un module chargé (`<module>.<commande>`), arguments validés par son schéma.
  commande(nom: string, args?: unknown): Promise<unknown>;
  // Adresse signée, de courte durée, d'un document du module (`document`), à poser dans un
  // iframe : le cœur le sert sous une CSP sandbox, sans same-origin ni réseau.
  adresse(chemin: string, dureeMs?: number): string;
  journal(message: string): void; // journal du service
  signal: AbortSignal; // levé à l'arrêt ou au rechargement du module
  // #111 : quelqu'un regarde-t-il l'instance (un client passé par le `bonjour`, ou parti depuis moins du délai de grâce) ?
  // Toujours vrai quand la pause est éteinte par la config (`regard.pause: false`). Facultatifs dans le type (contextes
  // factices d'avant #111) ; toujours présents dans un contexte donné par le cœur. Un module qui ne les lit pas tourne comme
  // avant : ses sources déclarées sont mises en pause par le cœur quoi qu'il fasse, seules ses boucles propres (un flux, une
  // relecture périodique) lui reviennent. Avant tout message du cœur, et chez un cœur d'avant #111, le module se croit regardé.
  regarde?(): boolean;
  // Appelé à chaque changement de `regarde()` (jamais pour un état inchangé : un rechargement de page dans la grâce n'en fait
  // aucun) ; rend le désabonnement. Une exception de `f` va au journal du module et n'arrête pas les autres abonnés.
  surRegard?(f: (regarde: boolean) => void): () => void;
}

// Le sujet `graphe` est réservé : un module qui le déclare (genre `etat`) y publie une
// `ContributionGraphe` (protocole.ts), nœuds rattachés à un rig ou à un agent de la city.
export interface Sujet {
  genre: 'etat' | 'journal';
  garde?: number; // journal : événements gardés pour la reprise (défaut 500)
}

export interface Source {
  nom: string;
  libelle: string;
  cadence: number; // secondes
  lire(ctx: Contexte): Promise<unknown>;
}

export interface Commande {
  schema: object; // JSON Schema des arguments : type object, additionalProperties false
  // Commande que seule la page appelle (#116) : le registre refuse l'appel de `ctx.commande` d'un module (le même compris), avant la
  // validation et avant le module. La voie de la page ne change pas.
  seulementPage?: true;
  traiter(args: never, ctx: Contexte): Promise<unknown>;
}

// Document servi dans un cadre isolé ; null = introuvable (404).
// `telechargement` : le cœur ajoute `Content-Disposition: attachment` (le navigateur enregistre au lieu d'afficher).
export interface Document {
  type: string;
  corps: string | Uint8Array;
  telechargement?: boolean;
}

export interface ModuleServeur {
  nom: string;
  defauts?: Record<string, unknown>;
  // Une fonction est appelée une fois au chargement avec ctx.config (défauts et section de l'instance) et les projets ;
  // elle ne doit pas lever. Au test de contrat (sans config), elle reçoit les défauts et le projet implicite : elle doit
  // alors rendre les sujets de l'instance à un seul maire. Chaque nom rendu est revérifié (RE_SUJET) à chaque chargement.
  sujets?: Record<string, Sujet> | ((config: Record<string, unknown>, projets: readonly Projet[]) => Record<string, Sujet>);
  // Une fonction est appelée une fois au chargement avec ctx.config (défauts et section de l'instance) et les projets (#95,
  // comme `sujets`) ; elle ne doit pas lever. Une fonction à un seul argument (`(config) => …`) continue de marcher : le
  // second est simplement ignoré. Au test de contrat (sans config), elle reçoit les défauts et le projet implicite.
  sources?: Source[] | ((config: Record<string, unknown>, projets: readonly Projet[]) => Source[]);
  commandes?: Record<string, Commande>;
  document?(chemin: string, ctx: Contexte): Promise<Document | null>;
  demarrer?(ctx: Contexte): void | Promise<void>;
}

// Ce que le worker décrit au cœur : le module sans ses fonctions.
export interface Description {
  nom: string;
  sujets?: Record<string, Sujet>;
  sujetsCalcules?: true; // `sujets` du module est une fonction : son manifeste doit déclarer `projets: true`
  sources?: { nom: string; libelle: string; cadence: number }[];
  commandes?: Record<string, { schema: object; seulementPage?: true }>;
  document?: boolean;
}
