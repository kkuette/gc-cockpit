// Faux tmux (à latence réglable, qui avance une horloge injectée), faux Gas City (réponse retenue, que l'essai libère) et maire
// d'essai communs aux essais de l'envoi (#106 : `envoi-mesure.test.ts`, `envoi-remis.test.ts`). Tout est factice : noms `projet-a`,
// `maire-1`, jamais une session vivante.
import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after } from 'node:test';
import { Maire, type ConfigMaire, type Json, type Tour } from '../maire.ts';
import { Pieces } from '../pieces.ts';
import * as E from './fixtures-ecrans.ts';

export { createHash, E, join, Pieces };

export const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-envoi-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

export const TEXTE = 'bonjour de projet-a, ceci est un message secret';
export const MARQUEUR = 'MARQUEUR-ECRAN-4711';
export const SID = 'sid-secret-42';
export const SESSION = 'tmux-secret-maire-1';
export const DIALOGUE = 'Bash command\n  rm -rf $X\nDangerous rm operation on possibly-empty variable path\nDo you want to proceed?\n❯ 1. Yes\n  2. No\nEsc to cancel';
export const attendre = async (ok: () => boolean, quoi: string, ms = 10_000): Promise<void> => {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > fin) throw new Error(`attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};

// ── Gas City factice : `submit` enregistré, réponse réglable, retenue possible ─────────────────────────────────
export interface Reponse {
  code: number;
  corps: string;
}
export async function fauxGasCity() {
  const recu: { chemin: string; corps: Json }[] = [];
  // `suite` : réponses des prochaines requêtes (une par requête, dans l'ordre d'arrivée), puis `reponse`.
  const etat = { reponse: { code: 202, corps: '{"status":"accepted"}' } as Reponse, suite: [] as Reponse[], coupe: false, pending: null as Json | null };
  let liberer: (() => void) | null = null;
  let barriere: Promise<void> = Promise.resolve();
  const srv: Server = createServer((req, r) => {
    const u = req.url ?? '';
    if (req.method === 'GET') return void (u.endsWith('/pending') ? r.end(JSON.stringify({ pending: etat.pending })) : r.writeHead(404).end('{}'));
    let b = '';
    req.on('data', (d) => (b += d));
    req.on('end', () => {
      recu.push({ chemin: u, corps: JSON.parse(b) as Json });
      const rep = etat.suite.shift();
      void barriere.then(() => {
        if (etat.coupe) return req.socket.destroy(); // coupure en route : ni refus de connexion ni réponse
        const x = rep ?? etat.reponse;
        r.writeHead(x.code).end(x.corps);
      });
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return {
    api: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`,
    recu,
    etat,
    soumis: () => recu.filter((r) => r.chemin.endsWith('/submit')).map((r) => r.corps.message as string),
    // Retient la prochaine réponse jusqu'à `relacher()`.
    retenir: () => void (barriere = new Promise<void>((ok) => (liberer = ok))),
    relacher: () => liberer?.(),
    arrivee: (n: number) => attendre(() => recu.length >= n, `requête ${n} chez Gas City`),
    fermer: () => srv.close(),
  };
}
export type GasCity = Awaited<ReturnType<typeof fauxGasCity>>;

// Un port où personne n'écoute : connexion refusée (superviseur arrêté).
export async function portFerme(): Promise<string> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const port = (s.address() as AddressInfo).port;
  await new Promise((ok) => s.close(ok));
  return `http://127.0.0.1:${port}`;
}

// ── Maire à tmux factice et horloge injectée ────────────────────────────────────────────────────────────────
// `execTmux` est remplacé (pas `tmux`) : l'époque d'écran que `tmux` incrémente à chaque geste reste donc celle du vrai code.
export class MaireMesure extends Maire {
  t = 0; // l'horloge injectée (ms)
  latence = 0; // chaque appel tmux la fait avancer d'autant
  appels: string[][] = [];
  histo: string[] = []; // lignes d'historique (au-dessus de l'écran visible)
  ecran = E.SAISIE; // écran du maire, sans la zone de saisie (ajoutée ensuite)
  brut: string | null = null; // écran visible tel quel (écrans interactifs)
  zone = '';
  tampon = '';
  casse = false; // tmux muet
  // #109 : réglages de la voie tmux d'abord. `echecs` : commandes qui échouent (erreur de tmux) ; `coller` : ce que la saisie porte après un
  // `paste-buffer` (défaut : le texte collé, tel quel) ; `entreesPerdues` : combien d'Entrée ne valident rien ; `muetApresEntree` : tmux se tait dès
  // la première Entrée (capture illisible après Entrée) ; `tampons` : les tampons nommés qui existent encore ; `session` : ce que tmux répond
  // sur l'identifiant de la session (`show-environment`), `null` = aucune variable.
  echecs = new Set<string>();
  coller: ((tampon: string) => string) | null = null;
  entreesPerdues = 0;
  muetApresEntree = false;
  tampons = new Set<string>();
  session: string | null = SID;
  hauteur = 40;
  // #109 (F-2) : appelé juste après chaque capture large (`-S`, celle d'`expedierSous`) ; l'essai y change l'écran, comme un geste qui tient le
  // verrou des frappes pendant que l'envoi attend son tour.
  apresCaptureLarge: (() => void) | null = null;
  journal: string[] = [];
  vues: { ouvert: boolean }[] = [];
  // `ecoute` (#121) : ce que le maire publie (l'état, les tours ajoutés au fil), pour les essais qui jugent les sorties ; défaut : rien n'est gardé.
  constructor(api: string, o: Partial<ConfigMaire> = {}, etat = '', pieces?: Pieces, ecoute: { publier?: (e: unknown) => void; ajouter?: (...t: Tour[]) => void } = {}) {
    const journal: string[] = [];
    const vues: { ouvert: boolean }[] = [];
    const sortie = {
      publier: ecoute.publier ?? (() => undefined),
      ajouter: ecoute.ajouter ?? (() => undefined),
      vider: () => undefined,
      journal: (m: string) => void journal.push(m),
      ecran: (v: { ouvert: boolean }) => void vues.push(v),
    };
    // #109 : les essais de ce fichier prouvent des propriétés de la voie Gas City d'abord (appel `submit`, ligne `gc`, « remis » avant le
    // `submit`…) : leur scénario pose `envoi: 'gascity'`, sauf demande contraire de l'essai (`o.envoi`). La voie tmux est jouée par `envoi-tmux.test.ts`.
    super({ api, city: 'essai', modele: 'mayor', tmux: '/nulle/part', crochets: join(TMP, 'crochets'), transcripts: join(TMP, 'projects'), envoi: 'gascity', ...o }, sortie, etat, pieces);
    this.journal = journal;
    this.vues = vues;
    this.horloge = () => this.t;
    this.reset(SID, SESSION);
  }
  private visible(): string[] {
    const texte = this.brut ?? `${this.ecran}\n───\n❯ ${this.zone}\n───\n  ⏵⏵ bypass permissions on`;
    const l = texte.split('\n');
    return [...Array<string>(Math.max(0, this.hauteur - l.length)).fill(''), ...l.slice(-this.hauteur)];
  }
  protected override async execTmux(args: string[], stdin?: string): Promise<string> {
    this.appels.push(args);
    this.t += this.latence;
    if (this.casse) throw new Error(`tmux ${args[0]} : no server running`);
    if (this.echecs.has(args[0])) throw new Error(`tmux ${args[0]} : erreur factice`);
    if (args[0] === 'show-environment') {
      const v = args[args.length - 1];
      if (this.session === null) throw new Error('tmux show-environment : unknown variable');
      return `${v}=${v === 'GC_SESSION_ID' ? this.session : 'mayor'}\n`;
    }
    if (args[0] === 'delete-buffer') this.tampons.delete(args[2]);
    if (args[0] === 'display-message') return `${this.hauteur}\n${[...this.histo, ...this.visible()].join('\n')}\n`;
    if (args[0] === 'capture-pane') {
      const large = args.includes('-S');
      const texte = `${(large ? [...this.histo, ...this.visible()] : this.visible()).join('\n')}\n`;
      if (large) this.apresCaptureLarge?.();
      return texte;
    }
    if (args[0] === 'load-buffer') {
      this.tampon = stdin ?? '';
      this.tampons.add(args[2]);
    } else if (args[0] === 'paste-buffer') {
      this.zone = this.coller ? this.coller(this.tampon) : this.tampon;
      if (args.includes('-d')) this.tampons.delete(args[args.indexOf('-b') + 1]);
    } else if (args[0] === 'send-keys' && args[1] === 'Enter') {
      if (this.entreesPerdues > 0) this.entreesPerdues--;
      else this.zone = '';
      if (this.muetApresEntree) this.casse = true;
    }
    return '';
  }
  // Captures d'avant envoi lancées depuis `depuis` (forme `-S -120`, sans le tour du guet).
  capturesEnvoi = (depuis: number): number => this.appels.slice(depuis).filter((a) => a[0] === 'capture-pane' && a.includes('-S')).length;
  mesures = (): string[] => this.journal.filter((l) => l.startsWith('envoi : '));
  derniere = (): string => this.mesures().at(-1) ?? '';
}

export const tous: GasCity[] = [];
export async function monde(o: { latence?: number; ecran?: string; api?: string; cfg?: Partial<ConfigMaire> } = {}) {
  const gc = await fauxGasCity();
  tous.push(gc);
  const m = new MaireMesure(o.api ?? gc.api, o.cfg);
  m.latence = o.latence ?? 0;
  if (o.ecran !== undefined) m.ecran = o.ecran;
  return { gc, m };
}
after(() => tous.forEach((g) => g.fermer()));

