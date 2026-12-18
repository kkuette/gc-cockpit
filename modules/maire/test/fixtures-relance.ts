// Faux superviseur STRICT des essais de la relance (#116). Noms factices seulement (city `essai`, sessions `s-1`, `s-2`).
// Il enregistre chaque requête (méthode, chemin, requête, en-têtes utiles, corps) ; il répond aux lectures que fait le module
// (`/v0/cities`, `/session/<sid>`, `/pending`, `/stream`, `/sessions`) et à UNE seule écriture : `POST …/session/<sid>/kill`, sans requête.
// Toute autre route en écriture (`reset`, `wake`, `stop`, `suspend`, `close`, `?force`, une autre méthode) est notée dans `interdits`
// (et répond 404) : chaque essai finit par `assert.deepEqual(faux.interdits, [])`. Réglages : réponse du `kill` (code, corps piégé,
// retenu jusqu'à `relacher()`, connexion coupée), état de chaque session lue, lenteur de la lecture d'une session.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach } from 'node:test';
import { Maire, LECTURE_RETOUR_MS, type ConfigMaire } from '../maire.ts';
import * as E from './fixtures-ecrans.ts';
import { creerFauxTmux } from './fixtures-plusieurs.ts';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface RequeteVue {
  methode: string;
  chemin: string;
  requete: string; // la requête (`search`), vide pour la route attendue
  entetes: { xgc?: string; cle?: string; type?: string };
  corps: string;
}
export interface ReglageKill {
  code: number;
  corps: string; // corps rendu : les essais y mettent un faux nom de pod, qui ne doit jamais ressortir
  retenir: boolean; // la réponse attend `relacher()` (ou la fermeture du faux)
  couper: boolean; // la connexion est coupée sans réponse
}
export interface FauxSuperviseur {
  api: string;
  requetes: RequeteVue[]; // toutes
  interdits: string[]; // `METHODE chemin?requete` de toute écriture autre que le `kill` attendu
  reglage: { kill: ReglageKill; lectureMs: number; lectureCode: number | null; retenirSubmit: boolean; submitCode: number };
  envois: { op: 'submit' | 'respond'; sid: string; corps: string }[]; // (#120 : `corps` pour lire le texte reçu) les `submit` et `respond` reçus : les envois du module, d'avant la relance (jamais une écriture interdite)
  relacherEnvois(): void;
  sessions: Map<string, Record<string, unknown>>; // ce que rend `GET /session/<sid>` (404 si absente)
  kills(sid?: string): RequeteVue[];
  lectures(sid: string): RequeteVue[]; // `GET /session/<sid>` (sans sous-route)
  ecritures(): RequeteVue[]; // tout ce qui n'est ni un GET ni un `submit`/`respond` : le `kill`, et rien d'autre
  relacher(): void;
  ferme(): Promise<void>;
}

export async function creerFauxSuperviseur(o: { city?: string; sessions: Record<string, Record<string, unknown>> }): Promise<FauxSuperviseur> {
  const city = o.city ?? 'essai';
  const requetes: RequeteVue[] = [];
  const interdits: string[] = [];
  const sessions = new Map<string, Record<string, unknown>>(Object.entries(o.sessions));
  const reglage = { kill: { code: 200, corps: '{"status":"ok","id":"x"}', retenir: false, couper: false } as ReglageKill, lectureMs: 0, lectureCode: null as number | null, retenirSubmit: false, submitCode: 200 };
  const envois: { op: 'submit' | 'respond'; sid: string; corps: string }[] = [];
  const envoisRetenus = new Set<ServerResponse>();
  const retenues = new Set<ServerResponse>();
  const json = (res: ServerResponse, v: unknown, code = 200) => {
    res.writeHead(code, { 'Content-Type': 'application/json' });
    res.end(typeof v === 'string' ? v : JSON.stringify(v));
  };
  const ouvertes = new Set<ServerResponse>();
  const srv = createServer((req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    let corps = '';
    req.on('data', (c) => (corps += String(c)));
    req.on('end', () => {
      const h = (n: string) => (typeof req.headers[n] === 'string' ? (req.headers[n] as string) : undefined);
      const vue: RequeteVue = { methode: req.method ?? '', chemin: url.pathname, requete: url.search, entetes: { xgc: h('x-gc-request'), cle: h('idempotency-key'), type: h('content-type') }, corps };
      requetes.push(vue);
      const p = url.pathname;
      if (req.method === 'GET') {
        if (p === '/v0/cities') return json(res, { items: [{ name: city, path: '/nulle/part/city', running: true }] });
        const m = new RegExp(`^/v0/city/${city}/(.*)$`).exec(p);
        if (!m) return json(res, { error: 'not found' }, 404);
        const reste = m[1] ?? '';
        if (reste === 'sessions') return json(res, { items: [...sessions.values()] });
        const s = /^session\/([^/]+)(?:\/(.*))?$/.exec(reste);
        const sid = decodeURIComponent(s?.[1] ?? '');
        const connue = sessions.get(sid);
        if (!s || !connue) return json(res, { error: 'unknown session' }, 404);
        const op = s[2] ?? '';
        if (op === 'pending') return json(res, { pending: null });
        if (op === 'transcript') return json(res, { messages: [] });
        if (op === 'stream') {
          res.writeHead(200, { 'Content-Type': 'text/event-stream' });
          res.write(': ouvert\n\n');
          ouvertes.add(res);
          res.on('close', () => ouvertes.delete(res));
          return;
        }
        if (op === '') {
          const repondre = () => (reglage.lectureCode !== null ? json(res, { error: 'x' }, reglage.lectureCode) : json(res, connue));
          if (reglage.lectureMs > 0) setTimeout(repondre, reglage.lectureMs);
          else repondre();
          return;
        }
        return json(res, { error: 'not found' }, 404);
      }
      // L'unique écriture admise : POST …/session/<sid>/kill, sans requête.
      const k = new RegExp(`^/v0/city/${city}/session/([A-Za-z0-9_][A-Za-z0-9._-]{0,127})/kill$`).exec(p);
      if (req.method === 'POST' && k && url.search === '') {
        const sid = k[1] ?? '';
        if (!sessions.has(sid)) return json(res, { error: 'session-not-found' }, 404);
        if (reglage.kill.couper) return void req.socket.destroy();
        if (reglage.kill.retenir) {
          retenues.add(res);
          res.on('close', () => retenues.delete(res));
          return;
        }
        return json(res, reglage.kill.corps, reglage.kill.code);
      }
      const e = new RegExp(`^/v0/city/${city}/session/([A-Za-z0-9_][A-Za-z0-9._-]{0,127})/(submit|respond)$`).exec(p);
      if (req.method === 'POST' && e && url.search === '' && sessions.has(e[1] ?? '')) {
        envois.push({ op: e[2] as 'submit' | 'respond', sid: e[1] ?? '', corps });
        if (reglage.retenirSubmit) {
          envoisRetenus.add(res);
          res.on('close', () => envoisRetenus.delete(res));
          return;
        }
        if (reglage.submitCode !== 200) return json(res, { error: 'essai' }, reglage.submitCode);
        return json(res, { status: 'accepted' });
      }
      interdits.push(`${req.method ?? ''} ${p}${url.search}`);
      json(res, { error: 'not found' }, 404);
    });
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const estKill = (v: RequeteVue) => v.methode === 'POST' && /\/kill$/.test(v.chemin);
  return {
    api: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`,
    requetes,
    interdits,
    reglage,
    sessions,
    envois,
    relacherEnvois() {
      reglage.retenirSubmit = false;
      for (const r of [...envoisRetenus]) json(r, { status: 'accepted' });
      envoisRetenus.clear();
    },
    kills: (sid) => requetes.filter((v) => estKill(v) && (sid === undefined || v.chemin.endsWith(`/session/${sid}/kill`))),
    lectures: (sid) => requetes.filter((v) => v.methode === 'GET' && v.chemin === `/v0/city/${city}/session/${sid}`),
    ecritures: () => requetes.filter((v) => v.methode !== 'GET' && !/\/(submit|respond)$/.test(v.chemin)), // sans les envois du module
    relacher() {
      for (const r of [...retenues]) json(r, reglage.kill.corps, reglage.kill.code);
      retenues.clear();
    },
    ferme: () =>
      new Promise<void>((ok) => {
        for (const r of [...ouvertes, ...retenues, ...envoisRetenus]) r.destroy();
        srv.closeAllConnections();
        srv.close(() => ok());
      }),
  };
}

// ── Le monde d'un essai : un maire, un faux superviseur, un faux tmux, une horloge injectée ─────────────────────────────────────

export const SESSION = 'projet-a.maire-1';
export const RE_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const CORPS_PIEGE = '{"pod":"pod-secret-7","detail":"nom-de-pod-interdit"}';
export const ACTIVE = { id: 's-1', template: 'mayor', state: 'active', running: true, session_name: SESSION };
export const tousJournaux: string[] = [];

export const attendre = async (ok: () => boolean, quoi: string, ms = 10_000): Promise<void> => {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > fin) throw new Error(`attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};

export interface Monde<M extends Maire = Maire> {
  faux: FauxSuperviseur;
  m: M;
  journal: string[];
  c: { v: number };
}
export interface OptionsMonde {
  sid?: string;
  modele?: string;
  session?: Record<string, unknown>;
  faux?: FauxSuperviseur;
  regarde?: () => boolean;
  ferme?: boolean;
  tmux?: boolean; // le maire a un terminal (défaut oui)
  cfg?: Partial<ConfigMaire>;
  classe?: new (...a: ConstructorParameters<typeof Maire>) => Maire;
}
export const interne = (m: Maire) => m as unknown as { relanceSession: { etat: string; lecture: boolean; parti: boolean } | null };
export const relanceDe = (m: Maire) => m.etat().relance as { etat: string; depuis: number; offert_a?: number } | undefined;
export const rejet = (p: Promise<unknown>, re: RegExp): Promise<void> => assert.rejects(p, (e: Error) => re.test(e.message) || assert.fail(`message : ${e.message}`) === undefined);

// À appeler une fois, en tête du fichier d'essais : pose les crochets de `node:test` et rend les aides de cet environnement.
export function preparer(nom: string) {
  const TMP = mkdtempSync(join(tmpdir(), `maire-${nom}-`));
  const tmux = creerFauxTmux(TMP);
  const SOCK = tmux.socket(nom);
  const ancien: Record<string, string | undefined> = {};
  const ouverts: FauxSuperviseur[] = [];
  before(() => {
    for (const [k, v] of Object.entries(tmux.env())) {
      ancien[k] = process.env[k];
      process.env[k] = v;
    }
  });
  after(() => {
    for (const [k, v] of Object.entries(ancien)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    rmSync(TMP, { recursive: true, force: true });
  });
  beforeEach(() => {
    tmux.vider();
    tmux.lenteur(0);
    process.env.FAUX_LOAD_BUFFER_S = '0';
    tmux.ecran(E.SAISIE);
  });
  afterEach(async () => {
    await Promise.all(ouverts.splice(0).map((f) => f.ferme()));
  });

  async function monde<M extends Maire = Maire>(o: OptionsMonde = {}): Promise<Monde<M>> {
    const sid = o.sid ?? 's-1';
    const modele = o.modele ?? 'mayor';
    const faux = o.faux ?? (await creerFauxSuperviseur({ sessions: { [sid]: o.session ?? { ...ACTIVE, id: sid, template: modele } } }));
    if (!o.faux) ouverts.push(faux);
    if (o.ferme) await faux.ferme();
    const journal: string[] = [];
    const cfg: ConfigMaire = { api: faux.api, city: 'essai', modele, tmux: SOCK, crochets: join(TMP, `crochets-${sid}`), transcripts: join(TMP, 'projets'), relance: true, ...(o.cfg ?? {}) }; // #119 — prouvait : la relance de #116 sans clé ; prouve : la même chose clé allumée (la clé éteinte est prouvée par `relance-cle.test.ts`)
    const Classe = o.classe ?? Maire;
    const m = new Classe(
      cfg,
      { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: (s) => void (journal.push(s), tousJournaux.push(s)) },
      '',
      undefined,
      { regarde: o.regarde ?? (() => true) },
    ) as M;
    const c = { v: 1000 };
    m.horloge = () => c.v;
    if (o.tmux !== false) tmux.session(SESSION, { gabarit: modele, id: sid }); // le terminal du maire est listé : la cible se retrouve après la relance
    m.reset(sid, o.tmux === false ? null : SESSION);
    return { faux, m, journal, c };
  }
  // Un tour du guet, `ms` plus tard sur l'horloge ; avec `lecture`, on attend la lecture du retour que ce tour lance.
  async function tour(w: Monde, ms: number, lecture = false): Promise<void> {
    w.c.v += ms;
    const avant = w.faux.lectures('s-1').length;
    await w.m.majInvite();
    if (lecture) await attendre(() => w.faux.lectures('s-1').length > avant && interne(w.m).relanceSession?.lecture !== true, 'la lecture du retour est faite');
  }
  const session = (w: Monde, etat: string, running: boolean, plus: Record<string, unknown> = {}) => w.faux.sessions.set('s-1', { ...ACTIVE, state: etat, running, ...plus });
  // La session part puis revient, vue par deux lectures du suivi : la relance est « revenue ».
  async function retour(w: Monde, ms = LECTURE_RETOUR_MS): Promise<void> {
    session(w, 'asleep', false);
    await tour(w, LECTURE_RETOUR_MS, true);
    session(w, 'active', true);
    await tour(w, ms, true);
    assert.equal(relanceDe(w.m)?.etat, 'revenue');
  }
  return { TMP, SOCK, tmux, ouverts, monde, tour, session, retour };
}
