// Fixtures de #93 (plusieurs maires) : un faux tmux partagé, en script exécutable, et un faux Gas City `node:http`. Noms factices.
//
// Faux tmux (`creerFauxTmux`) : un seul serveur tmux simulé pour tous les maires d'un test, comme le vrai quand deux maires
// partagent un socket. Il range les tampons PAR SOCKET ET PAR NOM (deux `load-buffer -b <même nom>` s'écrasent, comme dans le
// vrai tmux ; un `paste-buffer -b <nom>` sans tampon échoue « no buffer »), note ce que chaque session reçoit, et ralentit
// `load-buffer` (200 ms par défaut) pour que deux envois simultanés se chevauchent à coup sûr. Le faux tmux ne lance rien
// d'autre qu'un script `bash` du dossier de test, en tête du PATH ; jamais la session vivante du maire.
// Faux Gas City (`creerFauxGasCity`) : la liste des cities, une session par gabarit, `pending`, un flux qui reste ouvert,
// `submit` noté. Il n'écoute que sur 127.0.0.1.
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { delimiter, join } from 'node:path';
import type { TestContext } from 'node:test';

export const US = '\x1f'; // séparateur des arguments dans le journal du faux tmux
export const RS = '\x1e'; // séparateur des messages reçus par une session

// ── Faux tmux ───────────────────────────────────────────────────────────────────────────────────
// Le script (bash) est un fichier à part, copié en tête du PATH : fixtures/faux-tmux.sh.
const SCRIPT_TMUX = readFileSync(new URL('./fixtures/faux-tmux.sh', import.meta.url), 'utf8');
const SCRIPT_CONTROLE = readFileSync(new URL('./fixtures/faux-tmux-controle.mjs', import.meta.url), 'utf8'); // le faux de mode contrôle (#108), appelé par `tmux -C` à côté de lui

export interface FauxTmux {
  bin: string; // dossier à mettre en tête du PATH
  etat: string; // dossier d'état du faux (journal, tampons, ce que reçoivent les sessions)
  socket(nom: string): string; // un chemin de socket (les deux maires d'un même socket partagent ses tampons)
  session(nom: string, opts?: { gabarit?: string; id?: string; cree?: number }): void; // déclare une session (list-sessions, show-environment)
  ecran(contenu: string, session?: string): void; // écran capturé : par défaut pour toutes les sessions, ou pour une seule
  ecranLarge(hauteur: number, contenu: string, session: string): void; // #115 : sortie de la ligne composée (hauteur, puis capture avec historique) pour cette session ; sans cet appel, `display-message` reste muet
  ecransParFrappe(session: string, ecrans: string[]): void; // #131 : l'écran de cette session avance d'un cran à chaque `send-keys` (ecrans[n] = après n frappes ; le rang 0 est l'écran déjà posé)
  journal(): string[][]; // [commande, ...args] pour chaque appel, dans l'ordre (sans `tmux -S <socket>` en tête)
  chargements(): string[]; // noms de tampon des `load-buffer`, dans l'ordre
  recu(session: string): string[]; // messages collés dans cette session
  tampons(): string[]; // tampons qui existent encore (tous sockets)
  lenteur(secondes: number): void; // délai de `load-buffer`
  tenir(socket: string, commande?: 'display-message'): () => void; // tient ouvert le `load-buffer` de ce socket (et de lui seul), ou sa lecture large (`display-message`, #131), jusqu'à l'appel de la fonction rendue (#112)
  relacherTout(): void; // lève toutes les barrières
  echecs(...commandes: string[]): void; // #109 : ces commandes tmux sortent en erreur (aucune : plus aucune panne)
  sansCollage(oui: boolean): void; // #109 : `paste-buffer` réussit mais rien n'apparaît dans la saisie
  muetApresEntree(oui: boolean): void; // #109 : après une Entrée, `capture-pane` échoue (écran illisible)
  env(): Record<string, string>; // à poser dans process.env pendant le test
  vider(): void; // remet à zéro journal, tampons et réceptions
}

export function creerFauxTmux(racine: string): FauxTmux {
  const bin = join(racine, 'bin');
  const etat = join(racine, 'faux-tmux');
  mkdirSync(bin, { recursive: true });
  mkdirSync(etat, { recursive: true });
  writeFileSync(join(bin, 'tmux'), SCRIPT_TMUX);
  chmodSync(join(bin, 'tmux'), 0o755);
  writeFileSync(join(bin, 'faux-tmux-controle.mjs'), SCRIPT_CONTROLE);
  let lenteurS = 0.2;
  const sessions: string[] = [];
  const barriere = (socket: string, commande = '') => join(etat, 'barrieres', socket.replaceAll('/', '_') + (commande && `.${commande}`)); // même nom que dans faux-tmux.sh
  // Un écran se remplace d'un coup (fichier voisin, puis renommage) : le faux tmux le lit par `cat` dans un autre processus, et une
  // écriture en place lui laisserait voir un fichier vide entre la troncature et l'écriture. Un écran vide n'est pas un écran sans
  // dialogue : sous charge, une réponse se croyait finie après deux touches (essai S-8 de #115, vu en relisant #116).
  let nEcran = 0;
  const poserEcran = (fichier: string, contenu: string) => {
    const voisin = join(etat, `.ecran-${process.pid}-${++nEcran}`);
    writeFileSync(voisin, contenu);
    renameSync(voisin, fichier);
  };
  const vider = () => {
    for (const n of ['journal', 'sessions', 'ecran-defaut', 'tampons', 'recu', 'collage', 'ecrans', 'ecrans-frappe', 'frappes', 'env', 'barrieres', 'entree', 'echecs', 'sans-collage', 'muet-apres-entree', 'large']) rmSync(join(etat, n), { recursive: true, force: true });
    for (const d of ['tampons', 'recu', 'collage', 'ecrans', 'ecrans-frappe', 'frappes', 'env', 'barrieres', 'entree', 'large']) mkdirSync(join(etat, d), { recursive: true });
    writeFileSync(join(etat, 'journal'), '');
    writeFileSync(join(etat, 'ecran-defaut'), '');
    sessions.length = 0;
  };
  vider();
  const lister = (d: string): string[] => (existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name) : []);
  const journal = () =>
    readFileSync(join(etat, 'journal'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => l.split(US).slice(3)); // [commande, ...args] : sans `tmux`, `-S`, socket
  return {
    bin,
    etat,
    socket: (nom) => join(racine, `${nom}.sock`),
    session(nom, { gabarit = 'mayor', id = nom, cree = 1 } = {}) {
      sessions.push(`${nom} ${cree}`);
      writeFileSync(join(etat, 'sessions'), sessions.join('\n') + '\n');
      mkdirSync(join(etat, 'env', nom), { recursive: true });
      writeFileSync(join(etat, 'env', nom, 'GC_TEMPLATE'), gabarit);
      writeFileSync(join(etat, 'env', nom, 'GC_SESSION_ID'), id);
    },
    ecran(contenu, session) {
      poserEcran(session ? join(etat, 'ecrans', session) : join(etat, 'ecran-defaut'), contenu);
    },
    ecranLarge(hauteur, contenu, session) {
      mkdirSync(join(etat, 'large'), { recursive: true });
      poserEcran(join(etat, 'large', session), `${hauteur}\n${contenu.endsWith('\n') ? contenu : contenu + '\n'}`);
    },
    ecransParFrappe(session, ecrans) {
      const d = join(etat, 'ecrans-frappe', session);
      mkdirSync(d, { recursive: true });
      rmSync(join(etat, 'frappes', session), { force: true });
      ecrans.forEach((contenu, n) => {
        if (n > 0) poserEcran(join(d, String(n)), contenu);
      });
    },
    journal,
    chargements: () => journal().filter((a) => a[0] === 'load-buffer').map((a) => a[a.indexOf('-b') + 1] ?? ''),
    recu: (session) => (existsSync(join(etat, 'recu', session)) ? readFileSync(join(etat, 'recu', session), 'utf8').split(RS).slice(0, -1) : []),
    tampons: () => lister(join(etat, 'tampons')),
    lenteur(s) {
      lenteurS = s;
    },
    tenir(socket, commande) {
      const f = barriere(socket, commande);
      writeFileSync(f, '');
      return () => rmSync(f, { force: true });
    },
    relacherTout() {
      rmSync(join(etat, 'barrieres'), { recursive: true, force: true });
      mkdirSync(join(etat, 'barrieres'), { recursive: true });
    },
    echecs(...commandes) {
      if (commandes.length === 0) rmSync(join(etat, 'echecs'), { force: true });
      else writeFileSync(join(etat, 'echecs'), commandes.join('\n') + '\n');
    },
    sansCollage: (oui) => (oui ? writeFileSync(join(etat, 'sans-collage'), '') : rmSync(join(etat, 'sans-collage'), { force: true })),
    muetApresEntree: (oui) => (oui ? writeFileSync(join(etat, 'muet-apres-entree'), '') : rmSync(join(etat, 'muet-apres-entree'), { force: true })),
    env: () => ({ PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`, FAUX_ETAT: etat, FAUX_LOAD_BUFFER_S: String(lenteurS) }),
    vider,
  };
}

// ── Faux Gas City ───────────────────────────────────────────────────────────────────────────────
export interface OptionsGasCity {
  city?: string; // nom de la city (défaut `essai`)
  racine?: string; // `path` annoncé de la city
  sessions: Record<string, { id: string; session_name?: string }>; // une session par gabarit (`template`)
}
export interface FauxGasCity {
  api: string;
  vus: string[]; // `METHODE /chemin`
  soumis: { sid: string; corps: unknown }[]; // les `submit` reçus
  // #111 : réglages et observations de la pause. `pending` : ce que rend `/pending` ; `retenirSubmit` : la réponse du `submit` attend `relacher()`.
  reglage: { pending: unknown; retenirSubmit: boolean };
  ouverts(): number; // flux `/stream` actuellement ouverts
  coupeFlux(): void; // Gas City ferme tous les flux
  evenement(nom: string, donnees: unknown): void; // un événement SSE sur chaque flux ouvert
  relacher(): void; // libère les `submit` retenus
  ferme(): Promise<void>;
}

export async function creerFauxGasCity(o: OptionsGasCity): Promise<FauxGasCity> {
  const city = o.city ?? 'essai';
  const vus: string[] = [];
  const soumis: { sid: string; corps: unknown }[] = [];
  const ouvertes = new Set<ServerResponse>();
  const reglage = { pending: null as unknown, retenirSubmit: false };
  let barriere: Promise<void> | null = null; // posée au premier `submit` retenu, levée par `relacher`
  let liberer: () => void = () => undefined;
  const parGabarit = Object.entries(o.sessions).map(([template, s]) => ({ template, running: true, session_name: s.session_name ?? s.id, id: s.id }));
  const json = (res: ServerResponse, v: unknown, code = 200) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(v));
  };
  const srv = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    vus.push(`${req.method} ${url.pathname}`);
    const p = url.pathname;
    if (p === '/v0/cities') return json(res, { items: [{ name: city, path: o.racine ?? '/nulle/part/city', running: true }] });
    const m = new RegExp(`^/v0/city/${city}/(.*)$`).exec(p);
    if (!m) return json(res, { error: 'not found' }, 404);
    const [, reste] = m;
    if (reste === 'sessions') {
      const t = url.searchParams.get('template');
      return json(res, { items: parGabarit.filter((s) => !t || s.template === t) });
    }
    const s = /^session\/([^/]+)(?:\/(.*))?$/.exec(reste ?? '');
    const sid = decodeURIComponent(s?.[1] ?? '');
    const connue = parGabarit.find((x) => x.id === sid);
    if (!s || !connue) return json(res, { error: 'unknown session' }, 404);
    const op = s[2] ?? '';
    if (op === '') return json(res, connue);
    if (op === 'pending') return json(res, { pending: reglage.pending });
    if (op === 'transcript') return json(res, { messages: [] });
    if (op === 'stream') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(': ouvert\n\n');
      ouvertes.add(res);
      res.on('close', () => ouvertes.delete(res));
      return; // le flux reste ouvert, sans événement
    }
    if (op === 'submit' && req.method === 'POST') {
      let corps = '';
      req.on('data', (c) => (corps += String(c)));
      req.on('end', () => {
        try {
          soumis.push({ sid, corps: JSON.parse(corps) });
        } catch {
          soumis.push({ sid, corps });
        }
        if (reglage.retenirSubmit) barriere ??= new Promise<void>((ok) => (liberer = ok));
        void (reglage.retenirSubmit && barriere ? barriere : Promise.resolve()).then(() => json(res, { status: 'accepted' }));
      });
      return;
    }
    return json(res, { error: 'not found' }, 404);
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return {
    api: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`,
    vus,
    soumis,
    reglage,
    ouverts: () => ouvertes.size,
    coupeFlux() {
      for (const r of ouvertes) r.destroy();
    },
    evenement(nom, donnees) {
      for (const r of ouvertes) r.write(`event: ${nom}\ndata: ${JSON.stringify(donnees)}\n\n`);
    },
    relacher() {
      reglage.retenirSubmit = false;
      liberer();
      barriere = null;
    },
    ferme: () =>
      new Promise<void>((ok) => {
        for (const r of ouvertes) r.destroy();
        srv.closeAllConnections();
        srv.close(() => ok());
      }),
  };
}

// Les délais des minuteries armées à partir de l'appel : juger « aucun sommeil » sans mesurer une durée (la durée se juge contre l'horloge réelle).
export function delaisArmes(t: TestContext): number[] {
  const delais: number[] = [];
  const armer = globalThis.setTimeout;
  t.mock.method(globalThis, 'setTimeout', ((f: () => void, ms?: number, ...a: unknown[]) => (delais.push(ms ?? 0), armer(f, ms, ...a))) as typeof setTimeout);
  return delais;
}
