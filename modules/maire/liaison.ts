// Liaison permanente avec le tmux d'un maire (gc-cockpit#108, WI-1) : un processus `tmux -C attach-session` tenu ouvert, des lignes
// FERMÉES écrites sur son entrée, des réponses lues entre `%begin` et `%end`/`%error`. Ce fichier ne dépend pas de `maire.ts`.
//
// Garanties (plan §2) :
//   - rien de ce qui vient de la page n'entre dans une ligne : `ligneLiaison` est le SEUL constructeur de `LigneFermee` et
//     `Liaison.envoyer` n'accepte que ce type ; valeurs variables = cible et nom jugés `RE_ID`, une touche et une variable de listes
//     fermées, le témoin fabriqué ici ;
//   - chaque ligne porte un témoin aléatoire (` ; display-message -p '<32 hex>'`) : un écran qui imite `%end` ne peut pas le deviner ;
//   - tmux abandonne le reste d'une liste `;` au premier `%error` (C-1) : un `%error` TERMINE la ligne, sans bloc de témoin, sans chute ;
//   - hors bloc, seules les notifications d'une liste fermée sont ignorées ; `%begin` sans attente, `%end`/`%error` hors bloc,
//     numéro qui ne croît pas, ligne inconnue = chute (C-2) ;
//   - mémoire bornée partout ; aucune exception ne sort de l'analyseur : toute anomalie est une chute.
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { randomBytes } from 'node:crypto';

export const MAX_LIGNE_LIAISON = 256 * 1024; // une ligne reçue (octets de texte)
export const MAX_REPONSE_LIAISON = 1024 * 1024; // les données d'un bloc
export const MAX_EN_VOL_LIAISON = 8; // lignes écrites dont la réponse n'est pas complète
export const RECUL_LIAISON_MS = 1000;
export const RECUL_MAX_LIAISON_MS = 60_000;
export const TENUE_STABLE_MS = 60_000; // une liaison tenue aussi longtemps remet le recul à son premier délai
export const DELAI_LIAISON_MS = 10_000; // borne d'une ligne (et de l'ouverture), comme `CAPTURE_MS` de `maire.ts`
export const FERMETURE_TERM_MS = 1000;
export const FERMETURE_KILL_MS = 1000;

// Touches de `touches` (liste fermée du module) et `C-u` (effacer la saisie).
export const TOUCHES_LIAISON: readonly string[] = ['Up', 'Down', 'Left', 'Right', 'Enter', 'Escape', 'Tab', 'BTab', 'BSpace', 'Space', 'C-u'];
const VARIABLES_LIAISON: readonly string[] = ['GC_SESSION_ID', 'GC_TEMPLATE'];
// Nom de session tmux ou identifiant lu hors de la config : ni espace, `;`, apostrophe, guillemet, `\`, `$`, `#`, `%`, `~`, accolade,
// saut de ligne ni caractère de contrôle (même motif que `RE_ID` de `maire.ts`, rejugé ici pour cet usage).
const RE_ID = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,127}$/;

// Notifications de tmux 3.4 qui peuvent arriver hors bloc (relevées dans la source de tmux). `begin`, `end`, `error` n'en sont pas.
export const NOTIFICATIONS_TMUX: readonly string[] = [
  'client-detached', 'client-session-changed', 'config-error', 'continue', 'extended-output', 'layout-change', 'message', 'output',
  'pane-mode-changed', 'paste-buffer-changed', 'paste-buffer-deleted', 'pause', 'session-changed', 'session-renamed',
  'session-window-changed', 'sessions-changed', 'subscription-changed', 'unlinked-window-add', 'unlinked-window-close',
  'unlinked-window-renamed', 'window-add', 'window-close', 'window-pane-changed', 'window-renamed',
];
const NOTIFICATIONS = new Set(NOTIFICATIONS_TMUX);

export const RAISONS_CHUTE = ['attache refusée', 'processus sorti', 'ligne illisible', 'ligne trop longue', 'réponse trop longue', 'délai dépassé', 'témoin en désaccord'] as const;
export const RAISONS_FERMETURE = ['personne ne regarde', 'cible changée', 'terminal injoignable', 'arrêt du module'] as const;
export type RaisonChute = (typeof RAISONS_CHUTE)[number];
export type RaisonFermeture = (typeof RAISONS_FERMETURE)[number];

// tmux a répondu `%error` à une commande de la ligne : une réponse, pas une perte. Son texte n'est jamais gardé.
export class ErreurCommandeLiaison extends Error {
  constructor() {
    super('tmux a répondu par une erreur');
  }
}
// La liaison est tombée (ou a été fermée) pendant que la ligne était en vol, ou n'était pas tenue.
export class ChuteLiaison extends Error {
  readonly raison: RaisonChute | RaisonFermeture | 'non tenue';
  constructor(raison: RaisonChute | RaisonFermeture | 'non tenue') {
    super(`liaison tmux : ${raison}`);
    this.raison = raison;
  }
}

// ── Lignes fermées ──────────────────────────────────────────────────────────

const JETON = Symbol('ligne fermée');
// Seul `ligneLiaison` en fabrique (le jeton n'est pas exporté) : `Liaison.envoyer` n'accepte rien d'autre.
export class LigneFermee {
  readonly #texte: string;
  readonly #commandes: number;
  readonly #ecriture: boolean;
  constructor(jeton: symbol, texte: string, commandes: number, ecriture: boolean) {
    if (jeton !== JETON) throw new Error('LigneFermee : seule ligneLiaison en fabrique');
    this.#texte = texte;
    this.#commandes = commandes;
    this.#ecriture = ecriture;
  }
  get texte(): string {
    return this.#texte;
  }
  get commandes(): number {
    return this.#commandes;
  }
  get ecriture(): boolean {
    return this.#ecriture;
  }
}
const fermee = (texte: string, commandes: number, ecriture = false) => new LigneFermee(JETON, texte, commandes, ecriture);
const egal = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);

// Les `args` reçus par `Maire.tmux()` contre les gabarits G1 à G7 (plan §2.2), élément par élément. Hors liste : `null` (voie processus).
export function ligneLiaison(args: readonly string[], cible: string | null): LigneFermee | null {
  if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) return null;
  const nom = args[0];
  const c = typeof cible === 'string' && RE_ID.test(cible) ? cible : null;
  if (nom === 'capture-pane') {
    if (c === null) return null;
    if (egal(args, ['capture-pane', '-p'])) return fermee(`capture-pane -t ${c} -p`, 1);
    if (egal(args, ['capture-pane', '-p', '-J'])) return fermee(`capture-pane -t ${c} -p -J`, 1);
    if (egal(args, ['capture-pane', '-p', '-S', '-120'])) return fermee(`capture-pane -t ${c} -p -S -120`, 1);
    return null;
  }
  if (nom === 'display-message') {
    if (c === null) return null;
    const modele = ['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', c, '-p', '-S', '-120'];
    if (!egal(args, modele)) return null;
    return fermee(`display-message -t ${c} -p '#{pane_height}' ; capture-pane -t ${c} -p -S -120`, 2);
  }
  if (nom === 'list-sessions') {
    if (!egal(args, ['list-sessions', '-F', '#{session_name} #{session_created}'])) return null;
    return fermee(`list-sessions -F '#{session_name} #{session_created}'`, 1);
  }
  if (nom === 'show-environment') {
    if (args.length !== 4 || args[1] !== '-t') return null;
    const cibleEnv = args[2] as string;
    const variable = VARIABLES_LIAISON.find((v) => v === args[3]);
    if (!cibleEnv.startsWith('=') || !RE_ID.test(cibleEnv.slice(1)) || variable === undefined) return null;
    return fermee(`show-environment -t =${cibleEnv.slice(1)} ${variable}`, 1);
  }
  if (nom === 'send-keys') {
    if (c === null || args.length !== 2) return null;
    const touche = TOUCHES_LIAISON.find((k) => k === args[1]); // la constante du module, jamais la chaîne reçue
    return touche === undefined ? null : fermee(`send-keys -t ${c} ${touche}`, 1, true);
  }
  return null;
}

// ── La liaison ──────────────────────────────────────────────────────────────

export type EtatLiaison = 'fermee' | 'ouverture' | 'tenue' | 'recul';
export type ChangementLiaison = { etat: 'ouverte' } | { etat: 'tombée'; raison: RaisonChute } | { etat: 'fermée'; raison: RaisonFermeture };
export type Annuler = () => void;
export interface OptionsLiaison {
  // Lance `tmux -S … -C attach-session -t =<cible> -f ignore-size,no-output` (derrière l'accès du maire, sans shell, sans délai).
  lancer: (cible: string) => ChildProcessWithoutNullStreams;
  maintenant?: () => number;
  planifier?: (f: () => void, ms: number) => Annuler;
  auChangement?: (c: ChangementLiaison) => void; // une fois par changement d'(état, raison), jamais par tentative
  temoin?: () => string;
}

interface Bloc {
  t: string;
  n: string;
  f: string;
  donnees: string[];
  taille: number;
}
interface EnVol {
  commandes: number; // k ; la sonde en a 0
  ecriture: boolean;
  temoin: string;
  depuis: number;
  reponses: string[]; // une chaîne par bloc de commande reçu
  ok: (s: string) => void;
  ko: (e: Error) => void;
}

const RE_DEBUT = /^%begin (\d+) (\d+) (\d+)$/;
const planifierReel = (f: () => void, ms: number): Annuler => {
  const h = setTimeout(f, ms);
  h.unref();
  return () => clearTimeout(h);
};

export class Liaison {
  readonly #o: Required<Omit<OptionsLiaison, 'auChangement'>> & Pick<OptionsLiaison, 'auChangement'>;
  #etat: EtatLiaison = 'fermee';
  #cible: string | null = null;
  #proc: ChildProcessWithoutNullStreams | null = null;
  #tampon = '';
  #bloc: Bloc | null = null;
  #dernierNumero = -1;
  #attacheAttendue = false;
  #file: EnVol[] = [];
  #annulerDelai: Annuler | null = null;
  #depuisOuverture = 0;
  #tenueDepuis: number | null = null;
  #recul = RECUL_LIAISON_MS;
  #echeance = 0;
  #dernierChangement = '';

  constructor(o: OptionsLiaison) {
    this.#o = {
      lancer: o.lancer,
      maintenant: o.maintenant ?? Date.now,
      planifier: o.planifier ?? planifierReel,
      temoin: o.temoin ?? (() => randomBytes(16).toString('hex')),
      auChangement: o.auChangement,
    };
  }

  get etat(): EtatLiaison {
    return this.#etat;
  }
  get cible(): string | null {
    return this.#cible;
  }
  get enVol(): number {
    return this.#file.length;
  }
  // Prochain délai de recul (pour les essais) et échéance de la prochaine tentative.
  get recul(): number {
    return this.#recul;
  }
  get echeance(): number {
    return this.#echeance;
  }

  // Vrai seulement si la liaison est tenue, attachée à `cible`, et qu'une ligne de plus tient dans la file (file pleine : voie processus).
  tenuePour(cible: string | null): boolean {
    return this.#etat === 'tenue' && cible !== null && cible === this.#cible && this.#file.length < MAX_EN_VOL_LIAISON;
  }

  // Tente une ouverture sur `cible` (synchrone, au plus un processus). Sans effet si déjà ouverte ou en ouverture pour cette cible, ou
  // si le recul n'est pas échu. Une autre cible ferme d'abord, sans pénalité de recul.
  ouvrir(cible: string | null): boolean {
    if (cible === null || !RE_ID.test(cible)) return false;
    if (this.#etat !== 'fermee' && this.#cible === cible) {
      if (this.#etat !== 'recul' || this.#o.maintenant() < this.#echeance) return false; // déjà ouverte, en ouverture, ou recul non échu
    } else if (this.#etat !== 'fermee') {
      this.fermer('cible changée'); // une autre cible : fermeture, puis ouverture sans pénalité de recul
    }
    this.#cible = cible;
    this.#demarrer(cible);
    return true;
  }

  #demarrer(cible: string): void {
    this.#etat = 'ouverture';
    this.#tampon = '';
    this.#bloc = null;
    this.#dernierNumero = -1;
    this.#attacheAttendue = true;
    this.#depuisOuverture = this.#o.maintenant();
    let p: ChildProcessWithoutNullStreams;
    try {
      p = this.#o.lancer(cible);
    } catch {
      this.#proc = null;
      this.#chute('attache refusée');
      return;
    }
    this.#proc = p;
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d: string) => {
      if (this.#proc === p) this.#lire(d);
    });
    p.stderr.on('data', () => undefined); // lu et jeté : aucun tampon, aucune publication
    p.stdin.on('error', () => undefined); // la sortie du processus dit l'échec
    p.on('error', () => {
      if (this.#proc === p) this.#chute(this.#etat === 'ouverture' ? 'attache refusée' : 'processus sorti');
    });
    p.on('exit', () => {
      if (this.#proc === p) this.#chute(this.#etat === 'ouverture' ? 'attache refusée' : 'processus sorti');
    });
    this.#armerDelai();
  }

  // Écrit une ligne fermée, de façon SYNCHRONE (aucun `await` entre le contrôle de l'appelant et l'écriture).
  envoyer(ligne: LigneFermee): Promise<string> {
    return new Promise((ok, ko) => {
      if (!(ligne instanceof LigneFermee)) return ko(new ChuteLiaison('non tenue'));
      if (this.#etat !== 'tenue' || this.#proc === null) return ko(new ChuteLiaison('non tenue'));
      if (this.#file.length >= MAX_EN_VOL_LIAISON) return ko(new ChuteLiaison('non tenue'));
      const temoin = this.#o.temoin();
      const texte = `${ligne.texte} ; display-message -p '${temoin}'\n`;
      this.#file.push({ commandes: ligne.commandes, ecriture: ligne.ecriture, temoin, depuis: this.#o.maintenant(), reponses: [], ok, ko });
      try {
        this.#proc.stdin.write(texte);
      } catch {
        this.#chute('processus sorti');
        return;
      }
      this.#armerDelai();
    });
  }

  // Fermeture voulue, synchrone : les lignes en vol sont rejetées (`ChuteLiaison`), l'entrée est fermée, puis SIGTERM, puis SIGKILL.
  fermer(raison: RaisonFermeture): void {
    if (this.#etat === 'fermee') return;
    this.#arreter();
    this.#etat = 'fermee';
    this.#cible = null;
    this.#tenueDepuis = null;
    this.#recul = RECUL_LIAISON_MS; // une fermeture voulue ne pénalise pas la prochaine ouverture
    this.#rejeterTout(new ChuteLiaison(raison));
    this.#dire({ etat: 'fermée', raison }, `fermée ${raison}`);
  }

  #dire(c: ChangementLiaison, cle: string): void {
    if (cle === this.#dernierChangement) return;
    this.#dernierChangement = cle;
    try {
      this.#o.auChangement?.(c);
    } catch {
      /* un observateur fautif ne fait pas tomber la liaison */
    }
  }

  #rejeterTout(e: Error): void {
    const file = this.#file;
    this.#file = [];
    for (const l of file) l.ko(e);
  }

  // Ferme l'entrée du processus courant et le tue s'il ne sort pas ; il n'est plus écouté.
  #arreter(): void {
    this.#annulerDelai?.();
    this.#annulerDelai = null;
    const p = this.#proc;
    this.#proc = null;
    this.#tampon = '';
    this.#bloc = null;
    if (!p) return;
    let sorti = p.exitCode !== null || p.signalCode !== null;
    p.once('exit', () => (sorti = true));
    try {
      p.stdin.end();
    } catch {
      /* déjà fermée */
    }
    if (sorti) return;
    this.#o.planifier(() => {
      if (sorti) return;
      try {
        p.kill('SIGTERM');
      } catch {
        /* déjà sorti */
      }
      this.#o.planifier(() => {
        if (sorti) return;
        try {
          p.kill('SIGKILL');
        } catch {
          /* déjà sorti */
        }
      }, FERMETURE_KILL_MS);
    }, FERMETURE_TERM_MS);
  }

  #chute(raison: RaisonChute): void {
    if (this.#etat === 'fermee' || this.#etat === 'recul') return;
    const maintenant = this.#o.maintenant();
    if (this.#tenueDepuis !== null && maintenant - this.#tenueDepuis >= TENUE_STABLE_MS) this.#recul = RECUL_LIAISON_MS;
    this.#arreter();
    this.#tenueDepuis = null;
    this.#etat = 'recul';
    this.#echeance = maintenant + this.#recul;
    this.#recul = Math.min(this.#recul * 2, RECUL_MAX_LIAISON_MS);
    this.#rejeterTout(new ChuteLiaison(raison));
    this.#dire({ etat: 'tombée', raison }, `tombée ${raison}`);
  }

  #armerDelai(): void {
    this.#annulerDelai?.();
    this.#annulerDelai = null;
    let depuis: number;
    if (this.#etat === 'ouverture') depuis = this.#depuisOuverture;
    else if (this.#file.length > 0) depuis = (this.#file[0] as EnVol).depuis;
    else return;
    const reste = Math.max(0, depuis + DELAI_LIAISON_MS - this.#o.maintenant());
    this.#annulerDelai = this.#o.planifier(() => {
      this.#annulerDelai = null;
      const t = this.#etat === 'ouverture' ? this.#depuisOuverture : this.#file[0]?.depuis;
      if (t === undefined) return;
      if (this.#o.maintenant() - t >= DELAI_LIAISON_MS) this.#chute('délai dépassé');
      else this.#armerDelai();
    }, reste);
  }

  // ── Analyseur : une ligne à la fois, mémoire bornée, aucune exception qui sorte ──

  #lire(morceau: string): void {
    try {
      this.#tampon += morceau;
      for (;;) {
        const i = this.#tampon.indexOf('\n');
        if (i < 0) {
          if (this.#tampon.length > MAX_LIGNE_LIAISON) this.#chute('ligne trop longue');
          return;
        }
        if (i > MAX_LIGNE_LIAISON) return this.#chute('ligne trop longue');
        const ligne = this.#tampon.slice(0, i);
        this.#tampon = this.#tampon.slice(i + 1);
        if (!this.#ligne(ligne)) return; // chute : on ne lit plus
      }
    } catch {
      this.#chute('ligne illisible');
    }
  }

  // Rend faux si la liaison est tombée.
  #ligne(ligne: string): boolean {
    const bloc = this.#bloc;
    if (bloc) {
      if (ligne === `%end ${bloc.t} ${bloc.n} ${bloc.f}`) return this.#fermerBloc(bloc, false);
      if (ligne === `%error ${bloc.t} ${bloc.n} ${bloc.f}`) return this.#fermerBloc(bloc, true);
      bloc.taille += ligne.length + 1;
      if (bloc.taille > MAX_REPONSE_LIAISON) {
        this.#chute('réponse trop longue');
        return false;
      }
      bloc.donnees.push(ligne);
      return true;
    }
    // Hors bloc (C-2), dans l'ordre du plan §2.3.
    const m = RE_DEBUT.exec(ligne);
    if (m) {
      const numero = Number(m[2]);
      const attend = this.#attacheAttendue || this.#file.length > 0;
      if (!attend || !Number.isSafeInteger(numero) || numero <= this.#dernierNumero) {
        this.#chute('ligne illisible'); // bloc en surnombre ou numéro qui ne croît pas
        return false;
      }
      this.#dernierNumero = numero;
      this.#bloc = { t: m[1] as string, n: m[2] as string, f: m[3] as string, donnees: [], taille: 0 };
      return true;
    }
    if (ligne === '%exit' || ligne.startsWith('%exit ')) {
      this.#chute('processus sorti');
      return false;
    }
    if (ligne.startsWith('%')) {
      const fin = ligne.indexOf(' ');
      const nom = ligne.slice(1, fin < 0 ? undefined : fin);
      if (NOTIFICATIONS.has(nom)) return true; // notification connue : sa donnée est jetée sans être gardée ni analysée
    }
    this.#chute('ligne illisible'); // %end/%error hors bloc, notification inconnue, ligne sans %
    return false;
  }

  #fermerBloc(bloc: Bloc, erreur: boolean): boolean {
    this.#bloc = null;
    if (this.#attacheAttendue) {
      this.#attacheAttendue = false;
      if (erreur) {
        this.#chute('attache refusée');
        return false;
      }
      return this.#sonde();
    }
    const tete = this.#file[0];
    if (!tete) {
      this.#chute('ligne illisible');
      return false;
    }
    const position = tete.reponses.length + 1; // 1 à k : commandes ; k + 1 : témoin
    if (position <= tete.commandes) {
      if (erreur) {
        // C-1 : tmux a abandonné le reste de la liste, la ligne est terminée à ce bloc, sans témoin ; son texte n'est jamais rendu.
        this.#file.shift();
        this.#armerDelai();
        tete.ko(new ErreurCommandeLiaison());
        return true;
      }
      tete.reponses.push(bloc.donnees.length === 0 ? '' : `${bloc.donnees.join('\n')}\n`);
      return true;
    }
    // Position du témoin.
    if (erreur || bloc.donnees.length !== 1 || bloc.donnees[0] !== tete.temoin) {
      this.#chute('témoin en désaccord');
      return false;
    }
    this.#file.shift();
    this.#armerDelai();
    if (this.#etat === 'ouverture') {
      // La sonde est revenue : preuve de bout en bout, la liaison est tenue.
      this.#etat = 'tenue';
      this.#tenueDepuis = this.#o.maintenant();
      this.#dire({ etat: 'ouverte' }, 'ouverte');
    }
    tete.ok(tete.reponses.join(''));
    return true;
  }

  // La sonde : la ligne du témoin seule, qui doit revenir avant le délai.
  #sonde(): boolean {
    const proc = this.#proc;
    if (!proc) return false;
    this.#depuisOuverture = this.#o.maintenant();
    const temoin = this.#o.temoin();
    this.#file.push({ commandes: 0, ecriture: false, temoin, depuis: this.#o.maintenant(), reponses: [], ok: () => undefined, ko: () => undefined });
    try {
      proc.stdin.write(`display-message -p '${temoin}'\n`);
    } catch {
      this.#chute('processus sorti');
      return false;
    }
    this.#armerDelai();
    return true;
  }
}
