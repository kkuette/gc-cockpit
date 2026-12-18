// Module questions, côté serveur : lit le fichier des questions du maire (le même que l'écran F8), publie la liste, l'indicateur du bandeau
// et l'état de l'écoute du maire, et passe les réponses du user à la commande configurée (`valider`). Il n'écrit jamais le fichier : seule la
// commande l'écrit, sous son propre verrou. Aucun réseau ; la seule chose lancée est `questions.commande`, par execFile, sans shell.
import { execFile, type ExecFileException } from 'node:child_process';
import { readFileSync, statSync, watch, type FSWatcher } from 'node:fs';
import { basename, dirname, isAbsolute } from 'node:path';
import type { Commande, Contexte, ModuleServeur, Source } from '../../serveur/src/contrat.ts';
import {
  garder, indicateur, lireEtat, lireRangee, msgEchec, msgEnvoyee, msgPlusEnAttente, msgRefusee, vueListe, MSG_ECOUTE_ABSENTE, MSG_RIEN,
  type Etat, type Illisible, type Lu, type Question,
} from './donnees.ts';
import { connue, plusieurs, premier } from './maires.ts';

export const DELAI_VALIDER_MS = 10_000;
export const MAX_FICHIER = 8 * 1024 * 1024; // borne anti-abus, pas un seuil d'usage : seules 500 questions et 50 réponses sont publiées
export const SECOURS_MS = 3000; // relecture de secours : fs.watch ne dit rien sur certains systèmes de fichiers
const MAX_SORTIE = 256 * 1024;
const CADENCE_ECOUTE = 15; // s

const texte = (v: unknown) => (typeof v === 'string' ? v : '');
const absolu = (v: unknown): v is string => typeof v === 'string' && v !== '' && isAbsolute(v);
const maintenant = () => Math.floor(Date.now() / 1000);

export interface Sortie {
  code: number | null; // code de sortie ; null = pas de code (délai, spawn impossible, sortie trop longue)
  sortie: string;
  erreur: string;
  echec?: string; // pourquoi il n'y a pas de code
}

// Lance `commande` sans shell. Ne lève jamais : toute erreur (spawn impossible, délai, sortie trop longue, EPIPE) est rendue dans `echec`.
export function lancer(commande: string, args: string[], entree: string, delaiMs: number, env: NodeJS.ProcessEnv, signal?: AbortSignal): Promise<Sortie> {
  return new Promise((fini) => {
    const enfant = execFile(commande, args, { timeout: delaiMs, maxBuffer: MAX_SORTIE, env, signal, encoding: 'utf8', windowsHide: true }, (err: ExecFileException | null, sortie, erreur) => {
      if (!err) return fini({ code: 0, sortie, erreur });
      if (typeof err.code === 'number') return fini({ code: err.code, sortie, erreur });
      const echec = err.killed && err.signal ? 'délai dépassé' : err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'sortie trop longue' : err.name === 'AbortError' ? 'interrompu' : String(err.code ?? 'lancement impossible');
      fini({ code: null, sortie, erreur, echec });
    });
    // La commande peut sortir sans lire son entrée : l'EPIPE est sans conséquence, et ne doit pas tomber en exception non rattrapée.
    enfant.stdin?.on('error', () => {});
    enfant.stdin?.end(entree);
  });
}

// Tout ce qu'un module vivant tient : la dernière lecture valide, l'état de la lecture en cours, l'écoute du maire.
class Moteur {
  lu: Lu | null = null;
  illisible: Illisible | null = null;
  ecoute: Etat | null = null;
  private publie = new Map<string, string>();
  private inconnues = new Set<number>(); // questions dont l'identité inconnue est déjà journalisée : une ligne par question et par chargement
  private ecarts = '';
  private veilleur: FSWatcher | undefined;
  private planifie: NodeJS.Timeout | undefined;

  readonly ctx: Contexte;
  constructor(ctx: Contexte) {
    this.ctx = ctx;
  }

  get fichier(): string {
    return texte(this.ctx.config['fichier']);
  }
  get commande(): string {
    return texte(this.ctx.config['commande']);
  }

  // Lit le fichier (borné), garde la dernière lecture valide si celle-ci échoue, publie ce qui a changé.
  lire(a = maintenant()): void {
    const r = this.lecture();
    if (r.ok) {
      this.lu = r;
      this.illisible = null;
      const sig = r.ecarts.join('\n');
      if (sig !== this.ecarts) for (const e of r.ecarts) this.ctx.journal(`questions : ${e}`);
      this.ecarts = sig;
    } else if (this.illisible?.raison !== r.raison) {
      this.illisible = { raison: r.raison, depuis: a };
      this.ctx.journal(`questions : fichier illisible (${r.raison})`);
    }
    this.publier(a);
  }

  private lecture(): ReturnType<typeof garder> {
    const f = this.fichier;
    if (!absolu(f)) return { ok: false, raison: 'chemin absolu attendu dans questions.fichier' };
    try {
      const taille = statSync(f).size;
      if (taille > MAX_FICHIER) return { ok: false, raison: `trop gros (plafond ${MAX_FICHIER / 1024 / 1024} Mio)` };
      return garder(readFileSync(f, 'utf8'));
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      return { ok: false, raison: code === 'ENOENT' ? 'fichier absent' : code === 'EACCES' ? 'droits insuffisants' : 'lecture impossible' };
    }
  }

  publier(a = maintenant()): void {
    const v = vueListe(this.lu, this.illisible, a, this.ctx.instance.nom, this.maires());
    this.pousser('liste', v);
    this.pousser('indicateur', indicateur(v, this.ecoute?.a_lire ?? 0));
    this.pousser('ecoute', this.ecoute ? { connue: true, maireEcoute: this.ecoute.maire_ecoute, aLire: this.ecoute.a_lire } : { connue: false, maireEcoute: false, aLire: 0 });
  }

  // Plusieurs maires (D-1) : au moins deux identités dans les projets de l'instance. Sinon rien ne change (BR-21, BR-22).
  get plusieurs(): boolean {
    return plusieurs(this.ctx.projets ?? []);
  }

  // Le maire d'une question (BR-20) : son identité si la config la connaît, sinon le premier maire ; `undefined` avec un seul maire.
  // Une identité bien formée mais inconnue est journalisée une fois par question et par chargement, sans la valeur.
  resoudre(q: Question): string | undefined {
    if (!this.plusieurs) return undefined;
    const projets = this.ctx.projets ?? [];
    if (q.maire !== undefined && connue(q.maire, projets)) return q.maire;
    if (q.maire !== undefined && !this.inconnues.has(q.n)) {
      this.inconnues.add(q.n);
      this.ctx.journal(`questions : question n° ${q.n} : maire inconnu de la config, lue comme celle du premier maire`);
    }
    return premier(projets) ?? undefined;
  }

  // n → identité résolue de chaque question lue, ou `undefined` avec un seul maire.
  private maires(): Map<number, string> | undefined {
    if (!this.plusieurs) return undefined;
    const m = new Map<number, string>();
    for (const q of this.lu?.questions ?? []) {
      const id = this.resoudre(q);
      if (id) m.set(q.n, id);
    }
    return m;
  }

  private pousser(sujet: string, valeur: unknown): void {
    const s = JSON.stringify(valeur);
    if (this.publie.get(sujet) === s) return;
    this.publie.set(sujet, s);
    this.ctx.publier(sujet, valeur);
  }

  // fs.watch sur le DOSSIER du fichier (l'outil le remplace par renommage : une veille posée sur le fichier se perdrait), plus une relecture de secours.
  demarrer(): void {
    this.lire();
    const veiller = () => {
      if (this.veilleur || !absolu(this.fichier)) return;
      try {
        const f = basename(this.fichier);
        this.veilleur = watch(dirname(this.fichier), (_evt, nom) => {
          if (nom && String(nom) !== f) return;
          clearTimeout(this.planifie);
          this.planifie = setTimeout(() => this.lire(), 50);
        });
        this.veilleur.on('error', () => {
          this.veilleur?.close();
          this.veilleur = undefined;
        });
      } catch {
        this.veilleur = undefined; // dossier absent : la relecture de secours réessaiera
      }
    };
    veiller();
    const secours = setInterval(() => {
      veiller();
      this.lire();
    }, SECOURS_MS);
    secours.unref();
    this.ctx.signal.addEventListener('abort', () => {
      clearInterval(secours);
      clearTimeout(this.planifie);
      this.veilleur?.close();
    });
  }

  // `maire` : l'identité résolue de la question (plusieurs maires seulement). La variable ne vient jamais de la page ; une valeur
  // héritée du processus du cœur n'est jamais transmise (à un seul maire, la variable n'est pas posée).
  env(maire?: string): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env, QUESTIONS_DONNEES: this.fichier };
    delete env['QUESTIONS_MAIRE'];
    if (maire) env['QUESTIONS_MAIRE'] = maire;
    return env;
  }
}

const moteurs = new WeakMap<Contexte, Moteur>();
const moteur = (ctx: Contexte) => moteurs.get(ctx) ?? moteurs.set(ctx, new Moteur(ctx)).get(ctx)!;

// Le nom d'une source est aussi son sujet d'état (`questions.etat`) : il ne doit pas être celui d'un sujet du module (`ecoute`).
const sourceEcoute: Source = {
  nom: 'etat',
  libelle: 'Écoute du maire',
  cadence: CADENCE_ECOUTE,
  lire: async (ctx) => {
    const m = moteur(ctx);
    const r = await lancer(m.commande, ['etat', '--json'], '', DELAI_VALIDER_MS, m.env(), ctx.signal);
    const etat = r.code === 0 ? lireEtat(r.sortie) : null;
    m.ecoute = etat;
    m.publier();
    if (!etat) throw new Error(r.code === 0 ? "sortie de « etat --json » non conforme" : `« etat --json » : ${r.echec ?? `code ${r.code}`}`);
    return { maireEcoute: etat.maire_ecoute, aLire: etat.a_lire };
  },
};

export type Statut = 'envoyee' | 'gardee' | 'plus_en_attente' | 'rien' | 'refusee' | 'echec';
export interface Resultat {
  statut: Statut;
  message: string;
  n: number;
  efface: boolean; // la question est sortie de la liste : le brouillon du navigateur n'a plus d'objet
}

export const schemaValider = {
  type: 'object',
  properties: {
    n: { type: 'integer', minimum: 1 },
    lettre: { type: 'string', pattern: '^[a-z]$' },
    commentaire: { type: 'string', maxLength: 4000 },
  },
  required: ['n'],
  additionalProperties: false,
};
export interface ArgsValider {
  n: number;
  lettre?: string;
  commentaire?: string;
}

export function creerValider({ delaiMs }: { delaiMs: number }): Commande {
  return {
    schema: schemaValider,
    async traiter(args: ArgsValider, ctx: Contexte): Promise<Resultat> {
      const m = moteur(ctx);
      const { n } = args;
      const lettre = args.lettre ?? '';
      const commentaire = args.commentaire ?? '';
      const fin = (statut: Statut, message: string, efface = false): Resultat => ({ statut, message, n, efface });
      if (!absolu(m.commande)) return fin('echec', "questions.commande manque ou n'est pas un chemin absolu");
      if (!lettre && !commentaire.trim()) return fin('rien', MSG_RIEN);
      m.lire(); // la liste d'avant le clic peut être périmée : on revérifie sur le fichier
      if (!m.lu) return fin('echec', 'Questions illisibles : la réponse n\'est pas envoyée.');
      const q = m.lu.questions.find((x) => x.n === n);
      if (!q) return fin('plus_en_attente', msgPlusEnAttente(n), true);
      if (lettre && !q.choix.some((c) => c[0] === lettre)) return fin('refusee', `Demande refusée : la proposition « ${lettre} » n'existe pas pour la question ${n}.`);

      const r = await lancer(m.commande, ['valider', String(n), ...(lettre ? ['--lettre', lettre] : []), '--ecran', 'cockpit'], commentaire, delaiMs, m.env(m.resoudre(q)), ctx.signal);
      m.lire(); // la carte sort sans attendre le tour de relecture
      if (r.code === 0) {
        const { reponse, quand, ecoute } = lireRangee(r.sortie, n, lettre, commentaire, maintenant());
        return ecoute === false ? fin('gardee', MSG_ECOUTE_ABSENTE, true) : fin('envoyee', msgEnvoyee(quand, reponse), true);
      }
      if (r.code === 3) return fin('plus_en_attente', msgPlusEnAttente(n), true);
      if (r.code === 2) return fin('refusee', msgRefusee(r.erreur));
      return fin('echec', msgEchec(r.echec ?? `code ${r.code}`));
    },
  };
}

export default {
  nom: 'questions',
  defauts: { fichier: '', commande: '' }, // chemins absolus ; `~` n'est pas développé
  sujets: { liste: { genre: 'etat' }, indicateur: { genre: 'etat' }, ecoute: { genre: 'etat' } },
  // Sans commande configurée il n'y a pas d'écoute à interroger : pas de source (une source jamais lancée colore le pouls), et « Valider » le dit.
  sources: (config) => (absolu(config['commande']) ? [sourceEcoute] : []),
  commandes: { valider: creerValider({ delaiMs: DELAI_VALIDER_MS }) },
  demarrer: (ctx) => moteur(ctx).demarrer(),
} satisfies ModuleServeur;
