// Le module tickets dans le cœur, face à des forges factices (GitLab, puis GitLab et GitHub) : la vue
// arrive poussée par la WebSocket, et le jeton d'une forge n'apparaît ni dans un message de la
// WebSocket ni dans le journal du service, même quand la forge le renvoie dans une erreur, un
// en-tête ou le corps d'un ticket. Une redirection n'est pas suivie ; la panne d'une forge
// laisse l'autre en `ok`.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { EtatSource } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';
import { client, lancer, type Client } from './aide.ts';

const SECRET = 'glpat-jamais-affiche-9f8e7d6c5b4a';

describe('module tickets : jeton de la forge', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-tickets-'));
  const journal: string[] = [];
  let panne = false;
  const forge = createServer((req, r) => {
    if (req.headers['private-token'] !== SECRET) return r.writeHead(401).end('{}');
    if (panne) return r.writeHead(500, { 'x-echo': SECRET }).end(JSON.stringify({ message: `erreur ${SECRET}` }));
    const ouverts = new URL(req.url ?? '', 'http://x').searchParams.get('state') === 'opened';
    r.setHeader('content-type', 'application/json');
    r.end(JSON.stringify(ouverts ? [{ references: { full: 'g/a#1' }, title: 't', web_url: 'https://f/1', labels: ['owner::user'], description: SECRET, milestone: null }] : []));
  });
  let c: Cockpit;
  let k: Client;

  before(async () => {
    await new Promise<void>((ok) => forge.listen(0, '127.0.0.1', ok));
    writeFileSync(join(tmp, 'jeton'), SECRET, { mode: 0o600 });
    const gitlab = { url: `http://127.0.0.1:${(forge.address() as AddressInfo).port}`, jeton: join(tmp, 'jeton'), groupes: ['g'] };
    let port: number;
    ({ c, port } = await lancer({
      config: { modules: ['tickets'], tickets: { gitlab, cadence: 1, plancher: 1 } },
      journal: (m) => journal.push(m),
      etat: join(tmp, 'etat'),
    }));
    k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'tickets.donnees' });
    k.envoyer({ t: 'abonner', sujet: 'coeur.sources' });
  });
  after(async () => {
    k?.ws.close();
    await c?.arreter();
    forge.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('vue poussée, puis panne de la forge : le jeton ne sort ni par la WebSocket ni par le journal', { timeout: 30_000 }, async () => {
    const vue = await k.attendre((m) => m.t === 'etat' && m.sujet === 'tickets.donnees', 15_000);
    assert.equal((vue as { valeur: { n_open: number } }).valeur.n_open, 1);
    // `tickets.vue` et `tickets.gitlab` sont deux sources lues et publiées chacune de son côté : leurs messages
    // `coeur.sources` peuvent arriver dans n'importe quel ordre. Les deux prédicats `dans` sont posés avant la panne :
    // ils capturent `k.recus.length` à leur appel, donc chaque attente porte sur un message reçu après ce repère.
    const vueEnErreur = dans(k, 'tickets.vue', 'erreur');
    const gitlabEnErreur = dans(k, 'tickets.gitlab', 'erreur');
    panne = true;
    const e = await k.attendre(vueEnErreur, 15_000);
    assert.match(JSON.stringify(e), /HTTP 500 sur \/groups\/g\//);
    const tout = [...k.recus.map((m) => JSON.stringify(m)), ...journal];
    assert.ok(!tout.some((x) => x.includes(SECRET)), 'le jeton est sorti');
    // la même panne se lit aussi sur l'état propre de la source (`tickets.gitlab`), dans le message qui la porte
    const g = await k.attendre(gitlabEnErreur, 15_000);
    const gitlab = (g.t === 'etat' ? (g.valeur as EtatSource[]) : []).find((x) => x.nom === 'tickets.gitlab');
    assert.equal(gitlab?.etat, 'erreur');
    assert.match(gitlab?.erreur ?? '', /HTTP 500 sur \/groups\/g\//);
  });
});

const SECRET_GH = 'ghp_jamais-affiche-1a2b3c4d5e6f';
const CORPS = 'corps-unique-8c1f0e2a'; // marqueur du `body` d'un ticket : il ne sort jamais vers la page

type Source = { nom: string; etat: EtatSource['etat']; erreur?: string };
// État des sources dans le dernier message `coeur.sources` reçu.
const dernier = (k: Client): Source[] => {
  const m = k.recus.filter((x) => x.t === 'etat' && x.sujet === 'coeur.sources').at(-1);
  return m?.t === 'etat' ? (m.valeur as Source[]) : [];
};

// Attend l'état d'une source dans un message reçu APRÈS cet appel (l'historique du client garde les anciens états).
const dans = (k: Client, nom: string, etat: EtatSource['etat']) => {
  const depuis = k.recus.length;
  return (m: (typeof k.recus)[number]) =>
    k.recus.indexOf(m) >= depuis && m.t === 'etat' && m.sujet === 'coeur.sources' && (m.valeur as Source[]).some((s) => s.nom === nom && s.etat === etat);
};

describe('module tickets : deux forges, GitLab et GitHub', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-tickets2-'));
  const journal: string[] = [];
  let panneGh = false;
  let redirection = false;
  const visites: string[] = []; // requêtes reçues par le second serveur : doit rester vide
  const ailleurs = createServer((req, r) => {
    visites.push(`${req.method} ${req.url} ${req.headers.authorization ?? ''}`);
    r.end('[]');
  });
  const gitlab = createServer((req, r) => {
    if (req.headers['private-token'] !== SECRET) return r.writeHead(401).end('{}');
    const ouverts = new URL(req.url ?? '', 'http://x').searchParams.get('state') === 'opened';
    r.setHeader('content-type', 'application/json');
    r.end(JSON.stringify(ouverts ? [{ references: { full: 'g/a#1' }, title: 'tg', web_url: 'https://f/1', labels: ['owner::user'], description: SECRET, milestone: null }] : []));
  });
  const github = createServer((req, r) => {
    if (req.headers.authorization !== `Bearer ${SECRET_GH}`) return r.writeHead(401).end('{}');
    if (redirection) return r.writeHead(302, { location: `http://127.0.0.1:${(ailleurs.address() as AddressInfo).port}/vol` }).end();
    if (panneGh) return r.writeHead(500, { 'x-echo': SECRET_GH }).end(JSON.stringify({ message: `erreur ${SECRET_GH} ${req.headers.authorization}` }));
    r.setHeader('content-type', 'application/json');
    const ouverts = new URL(req.url ?? '', 'http://x').searchParams.get('state') === 'open';
    r.end(JSON.stringify(ouverts ? [{ number: 1, title: 'th', html_url: 'https://w/1', state: 'open', updated_at: '2026-10-14T20:00:00Z', labels: [{ name: 'owner::user' }], milestone: null, body: `${CORPS} ${SECRET_GH}` }] : []));
  });
  let c: Cockpit;
  let k: Client;

  before(async () => {
    await Promise.all([gitlab, github, ailleurs].map((x) => new Promise<void>((ok) => x.listen(0, '127.0.0.1', ok))));
    const url = (x: typeof gitlab) => `http://127.0.0.1:${(x.address() as AddressInfo).port}`;
    writeFileSync(join(tmp, 'jeton-gl'), SECRET, { mode: 0o600 });
    writeFileSync(join(tmp, 'jeton-gh'), SECRET_GH, { mode: 0o600 });
    const sources = [
      { nom: 'gitlab', type: 'gitlab', libelle: 'GitLab', url: url(gitlab), jeton: join(tmp, 'jeton-gl'), groupes: ['g'] },
      { nom: 'github', type: 'github', libelle: 'GitHub', url: url(github), jeton: join(tmp, 'jeton-gh'), depots: ['org/depot'] },
    ];
    let port: number;
    ({ c, port } = await lancer({
      config: { modules: ['tickets'], tickets: { sources, cadence: 1, plancher: 1 } },
      journal: (m) => journal.push(m),
      etat: join(tmp, 'etat'),
    }));
    k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'tickets.donnees' });
    k.envoyer({ t: 'abonner', sujet: 'coeur.sources' });
  });
  after(async () => {
    k?.ws.close();
    await c?.arreter();
    for (const x of [gitlab, github, ailleurs]) x.close();
    rmSync(tmp, { recursive: true, force: true });
  });

  const rien = (...secrets: string[]) => {
    const tout = [...k.recus.map((m) => JSON.stringify(m)), ...journal];
    for (const s of secrets) assert.ok(!tout.some((x) => x.includes(s)), `${s.slice(0, 4)}… est sorti`);
  };

  it('vue fusionnée des deux forges, puis panne de GitHub : GitLab reste ok, aucun jeton ni corps ne sort', { timeout: 30_000 }, async () => {
    const vue = await k.attendre((m) => m.t === 'etat' && m.sujet === 'tickets.donnees' && ((m.valeur as { n_open?: number }).n_open ?? 0) === 2, 15_000);
    assert.equal((vue as { valeur: { n_open: number } }).valeur.n_open, 2);
    await k.attendre(dans(k, 'tickets.github', 'ok'), 15_000);
    panneGh = true;
    const e = await k.attendre(dans(k, 'tickets.github', 'erreur'), 15_000);
    assert.match(JSON.stringify(e), /HTTP 500 sur \/repos\/org\/depot\/issues/);
    await k.attendre(dans(k, 'tickets.vue', 'erreur'), 15_000); // le pire état gagne sur la vue d'ensemble
    assert.equal(dernier(k).find((s) => s.nom === 'tickets.gitlab')?.etat, 'ok');
    rien(SECRET, SECRET_GH);
    assert.ok(!k.recus.some((m) => JSON.stringify(m).includes(CORPS)), 'le corps d’un ticket est sorti vers la page');
  });

  it('redirection 302 de GitHub : non suivie, source en erreur, rien chez l’autre serveur, GitLab reste ok', { timeout: 30_000 }, async () => {
    panneGh = false;
    await k.attendre(dans(k, 'tickets.github', 'ok'), 15_000);
    redirection = true;
    const e = await k.attendre(dans(k, 'tickets.github', 'erreur'), 15_000);
    assert.match(JSON.stringify(e), /redirect/);
    assert.deepEqual(visites, [], 'la redirection a été suivie, jeton compris');
    assert.equal(dernier(k).find((s) => s.nom === 'tickets.gitlab')?.etat, 'ok');
    rien(SECRET, SECRET_GH);
  });
});
