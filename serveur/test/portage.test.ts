// Les modules city, maire et planches dans le cœur, de bout en bout sur la boucle locale, face
// à un Gas City factice (jamais la session vivante du maire) : panneau, documents en cadre
// isolé (adresse signée, CSP, Origin null refusée), commentaire relayé d'un module à l'autre
// jusqu'à Gas City, 409 pendant une question, fil poussé et repris par curseur.
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { adresseSignee, signatureValide } from '../src/cadre.ts';
import type { ConfigVue, Evenement, MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';
import { fil, publier } from '../../modules/planches/planche.ts';
import { client, lancer, type Client } from './aide.ts';

type Json = Record<string, unknown>;
const ln = (u: string, texte: string): Json => ({ uuid: u, type: 'user', timestamp: '2026-10-21T01:00:00Z', message: { role: 'user', content: texte } });

function brut(port: number, methode: string, chemin: string, entetes: Record<string, string>, corps?: string) {
  return new Promise<{ code: number; entetes: Record<string, unknown>; corps: string }>((ok, ko) => {
    const r = request({ host: '127.0.0.1', port, method: methode, path: chemin, headers: entetes }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => ok({ code: res.statusCode ?? 0, entetes: res.headers, corps: b }));
    });
    r.on('error', ko);
    r.end(corps);
  });
}

describe('portage de City, Maire et Planches', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-portage-'));
  const dossier = join(tmp, 'planches');
  const crochets = join(tmp, 'crochets');
  const recu: { chemin: string; corps: Json }[] = [];
  const flux: ServerResponse[] = [];
  const segment = [ln('a1', 'premier'), ln('a2', 'deuxième')];
  let gc: ReturnType<typeof createServer>;
  let c: Cockpit;
  let port: number;
  let k: Client;
  let n = 0;

  const commande = async (nom: string, args: unknown) => {
    const id = `c${++n}`;
    k.envoyer({ t: 'commande', id, nom, args });
    return (await k.attendre((m) => m.t === 'reponse' && m.id === id, 5000)) as Extract<MessageServeur, { t: 'reponse' }>;
  };

  before(async () => {
    gc = createServer((req, r) => {
      const u = req.url ?? '';
      if (u.split('?')[0].endsWith('/sessions')) return r.end(JSON.stringify({ items: [{ id: 's1', template: 'mayor', running: true, session_name: 'maire-essai' }] }));
      if (u.endsWith('/pending')) return r.end(JSON.stringify({ pending: null }));
      if (u.includes('/stream?format=raw')) {
        r.writeHead(200, { 'content-type': 'text/event-stream' });
        r.write(`data: ${JSON.stringify({ messages: segment })}\n\n`);
        flux.push(r);
        return;
      }
      if (req.method === 'POST') {
        let b = '';
        req.on('data', (d) => (b += d));
        req.on('end', () => {
          recu.push({ chemin: u, corps: JSON.parse(b) as Json });
          r.writeHead(202).end('{"status":"accepted"}');
        });
        return;
      }
      r.writeHead(404).end('{}');
    });
    await new Promise<void>((ok) => gc.listen(0, '127.0.0.1', ok));
    const api = `http://127.0.0.1:${(gc.address() as AddressInfo).port}`;
    mkdirSync(crochets, { recursive: true });
    ({ c, port } = await lancer({
      config: {
        modules: ['city', 'maire', 'planches'],
        city: { api, city: 'essai' },
        maire: { api, city: 'essai', tmux: join(tmp, 'pas-de-tmux'), crochets, transcripts: join(tmp, 'projects') },
        planches: { dossier },
      },
      etat: tmp,
    }));
    k = await client(port);
  });
  after(async () => {
    k.ws.close();
    for (const f of flux) f.destroy();
    gc.close();
    await c.arreter();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('le panneau du maire est déclaré ; fixe sur Planches, absent sur la page du maire', async () => {
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    const v = ((await k.attendre((m) => m.t === 'etat' && m.sujet === 'coeur.config')) as { valeur: ConfigVue }).valeur;
    assert.equal(v.panneau?.module, 'maire');
    assert.equal(v.onglets.find((o) => o.id === 'planches')?.panneau, 'fixe');
    assert.equal(v.onglets.find((o) => o.id === 'maire')?.panneau, 'aucun');
    assert.deepEqual(v.erreurs, []);
    assert.deepEqual(v.indicateurs, [{ module: 'maire', sujet: 'maire.indicateur', ancre: 'maire/taches' }]); // le maire seul déclare un indicateur (#11)
    assert.deepEqual(v.sections, [
      { id: 'chaines', onglet: 'aujourdhui', titre: 'Chaînes', module: 'city', v: 'dev', css: false }, // sous la revue de cap
      { id: 'lots', onglet: 'aujourdhui', titre: 'Lots', module: 'city', v: 'dev', css: false }, // sous les chaînes (#36)
      { id: 'coin', onglet: 'aujourdhui', titre: 'Coin du maire', place: 'tete', module: 'planches', v: 'dev', css: false }, // en tête de la revue de cap
    ]); // city et planches sont les seuls à déclarer une section
  });

  it('planche servie à une adresse signée, sous CSP sandbox sans same-origin ni réseau', async () => {
    publier(dossier, Buffer.from('<!doctype html><html><head><title>B</title></head><body><p data-ancre="a">a</p></body></html>'), 'Fournée B', 'fournee-b');
    const r = await commande('planches.adresse', { id: 'fournee-b' });
    assert.ok(r.ok, JSON.stringify(r));
    const adresse = (r.resultat as { adresse: string }).adresse;
    assert.match(adresse, /^\/cadre\/planches\/fournee-b\?exp=\d+&sig=[\w-]+$/);
    const hote = { Host: `localhost:${port}` };
    const p = await brut(port, 'GET', `${adresse}&rev=1&theme=dark`, hote);
    assert.equal(p.code, 200);
    const csp = String(p.entetes['content-security-policy']);
    assert.match(csp, /^sandbox allow-scripts;/);
    assert.match(csp, /default-src 'none'/);
    assert.ok(!csp.includes('allow-same-origin') && !csp.includes('connect-src'), csp);
    assert.match(csp, new RegExp(`frame-ancestors http://localhost:${port} http://127.0.0.1:${port}$`));
    assert.equal(p.entetes['cache-control'], 'no-store');
    assert.equal(p.entetes['access-control-allow-origin'], undefined);
    assert.ok(p.corps.indexOf('--accent') < p.corps.indexOf('<title>'), 'thème injecté en tête');
    // signature faussée (premier caractère toujours changé), autre document, autre module, chemin qui sort : refusés
    const faussee = adresse.replace(/sig=(.)/, (_, c: string) => `sig=${c === 'A' ? 'B' : 'A'}`);
    assert.notEqual(faussee, adresse);
    assert.equal((await brut(port, 'GET', faussee, hote)).code, 403);
    assert.equal((await brut(port, 'GET', adresse.replace('fournee-b', 'budget'), hote)).code, 403);
    assert.equal((await brut(port, 'GET', adresse.replace('/planches/', '/maire/'), hote)).code, 403);
    assert.equal((await brut(port, 'GET', adresse.replace('/planches/', '/inconnu/'), hote)).code, 404);
    assert.equal((await brut(port, 'GET', adresse.replace('fournee-b', '..%2fsecret'), hote)).code, 403);
    assert.equal((await brut(port, 'GET', adresse, { Host: 'evil.example' })).code, 403);
    // une requête du cadre part avec Origin: null : refusée, en GET comme en POST
    assert.equal((await brut(port, 'GET', adresse, { ...hote, Origin: 'null' })).code, 403);
    assert.equal((await brut(port, 'POST', adresse, { ...hote, Origin: 'null', 'Content-Type': 'application/json' }, '{}')).code, 403);
    assert.ok(!(await commande('planches.adresse', { id: 'absente' })).ok);
  });

  it('adresse expirée ou d’une autre clé : refusée', () => {
    const cle = randomBytes(32);
    const params = (a: string) => new URL(a, 'http://x').searchParams;
    const vieille = params(adresseSignee(cle, 'planches', 'fournee-b', -1));
    assert.ok(!signatureValide(cle, 'fournee-b', vieille.get('exp') ?? '', vieille.get('sig') ?? ''));
    const bonne = params(adresseSignee(cle, 'planches', 'fournee-b'));
    assert.ok(signatureValide(cle, 'fournee-b', bonne.get('exp') ?? '', bonne.get('sig') ?? ''));
    assert.ok(!signatureValide(randomBytes(32), 'fournee-b', bonne.get('exp') ?? '', bonne.get('sig') ?? ''));
    assert.throws(() => adresseSignee(cle, 'planches', '../x'));
  });

  it('commentaire relayé au maire puis jusqu’à Gas City, au format exact, puis écrit au fil', async () => {
    const t = Date.now() + 30_000; // garde-fou : on sort dès que le flux est là
    while (!flux.length && Date.now() < t) await new Promise((r) => setTimeout(r, 20)); // le maire suit sa session
    const r = await commande('planches.commenter', { id: 'fournee-b', texte: 'trop haut ?', ancres: ['a', 'b\n', 'a'] });
    assert.ok(r.ok, JSON.stringify(r));
    const envoi = recu.pop();
    assert.equal(envoi?.chemin, '/v0/city/essai/session/s1/submit');
    const fils = fil(dossier, 'fournee-b').map((m) => m.fil);
    assert.match(fils[0] ?? '', /^[0-9a-f]{8}$/, 'le commentaire ouvre un fil');
    assert.deepEqual(envoi?.corps, { message: `[Planche fournee-b « Fournée B » · fil ${fils[0]} · points « a », « b »] trop haut ?` });
    assert.deepEqual(
      fil(dossier, 'fournee-b').map((m) => [m.auteur, m.texte, m.ancres]),
      [['user', 'trop haut ?', ['a', 'b']]],
    );
    const trop = await commande('planches.commenter', { id: 'fournee-b', texte: 'x', ancres: Array(21).fill('p') });
    assert.ok(!trop.ok && trop.erreur.code === 'schema', 'bornes : rien d’exécuté');
  });

  it('état d’une planche à travers le vrai cœur : schéma, écriture, relecture ; rien ne part au maire avant envoyer_etat, qui suit le 409 et le débit', async () => {
    const id = 'fournee-b';
    const avant = recu.length;
    // hors schéma : rien d'exécuté (objet, null, liste mêlée, texte trop long, clé hors motif, clé en plus)
    const base = { id, cle: 'case-1', valeur: true };
    for (const mauvais of [{ valeur: { a: 1 } }, { valeur: null }, { valeur: ['a', 1] }, { valeur: 'x'.repeat(2001) }, { cle: 'A' }, { cle: '-a' }, { cle: 'a'.repeat(65) }, { extra: 1 }]) {
      const r = await commande('planches.ecrire_etat', { ...base, ...mauvais });
      assert.ok(!r.ok && r.erreur.code === 'schema', JSON.stringify(mauvais));
    }
    assert.ok(!(await commande('planches.etat', { id: 'absente' })).ok);
    const ecrit = await commande('planches.ecrire_etat', base);
    assert.ok(ecrit.ok, JSON.stringify(ecrit));
    assert.deepEqual(ecrit.resultat, { etat: { 'case-1': true } });
    assert.deepEqual((await commande('planches.ecrire_etat', { id, cle: 'choix', valeur: ['a', 'b'] })).ok, true);
    const lu = await commande('planches.etat', { id });
    assert.ok(lu.ok);
    assert.deepEqual(lu.resultat, { etat: { 'case-1': true, choix: ['a', 'b'] } });
    assert.equal(recu.length, avant, 'des écritures n’envoient rien au maire');
    // une question ouverte refuse l'envoi (409), et ce refus ne consomme pas la fenêtre
    const fq = join(crochets, 'question-s1.json');
    writeFileSync(fq, JSON.stringify({ sid: 's1', id: 'toolu_e', ts: new Date().toISOString(), input: { questions: [{ question: 'Q ?', options: [{ label: 'A' }] }] } }));
    try {
      const r = await commande('planches.envoyer_etat', { id });
      assert.ok(!r.ok && r.erreur.message.startsWith('409 '), JSON.stringify(r));
    } finally {
      rmSync(fq);
    }
    assert.equal(recu.length, avant);
    const t = Date.now() + 30_000; // garde-fou : on sort dès que le flux est là
    while (!flux.length && Date.now() < t) await new Promise((r) => setTimeout(r, 20));
    const envoi = await commande('planches.envoyer_etat', { id });
    assert.ok(envoi.ok, JSON.stringify(envoi));
    assert.deepEqual(recu.pop(), { chemin: '/v0/city/essai/session/s1/submit', corps: { message: '[Planche fournee-b · état]\n- case-1 : true\n- choix : ["a","b"]' } });
    const encore = await commande('planches.envoyer_etat', { id });
    assert.ok(!encore.ok && encore.erreur.message.startsWith('429 '), JSON.stringify(encore));
    assert.equal(recu.length, avant);
  });

  it('question ouverte : commentaire et message refusés (409), rien relayé ni écrit', async () => {
    const fq = join(crochets, 'question-s1.json');
    writeFileSync(fq, JSON.stringify({ sid: 's1', id: 'toolu_x', ts: new Date().toISOString(), input: { questions: [{ question: 'Q ?', options: [{ label: 'A' }] }] } }));
    try {
      for (const [nom, args] of [
        ['planches.commenter', { id: 'fournee-b', texte: 'x' }],
        ['maire.envoyer', { message: 'x' }],
      ] as const) {
        const r = await commande(nom, args);
        assert.ok(!r.ok && r.erreur.code === 'echec' && r.erreur.message.startsWith('409 '), JSON.stringify(r));
      }
      assert.equal(recu.length, 0);
      assert.equal(fil(dossier, 'fournee-b').length, 1);
    } finally {
      rmSync(fq);
    }
  });

  it('fil du maire poussé tour par tour, repris par curseur sans perte ni doublon', async () => {
    k.envoyer({ t: 'abonner', sujet: 'maire.fil' });
    const page = (await k.attendre((m) => m.t === 'page' && m.sujet === 'maire.fil')) as { epoque: string; evs: Evenement[] };
    assert.deepEqual(
      page.evs.map((e) => (e.ev as { text: string }).text),
      ['premier', 'deuxième'],
    );
    flux.at(-1)?.write(`data: ${JSON.stringify({ messages: [ln('a3', 'troisième')] })}\n\n`);
    const a = (await k.attendre((m) => m.t === 'ajouts' && m.sujet === 'maire.fil')) as { evs: Evenement[] };
    assert.deepEqual(
      a.evs.map((e) => (e.ev as { text: string }).text),
      ['troisième'],
    );
    // « Poussé, pas sondé » sans horloge (PR-4, #131) : seul le lecteur du flux SSE en direct écrit un tour de `maire.fil` (les
    // veilles `majInvite` et `majTaches` publient d'autres sujets) ; sans la poussée, le tour n'arriverait qu'à la reconnexion du
    // flux après le silence `FLUX_MS` = 40 s, bien au-delà de la borne large de 10 s de `k.attendre` (`aide.ts`).
    const curseur = { epoque: page.epoque, seq: a.evs[0].seq };
    k.envoyer({ t: 'desabonner', sujet: 'maire.fil' });
    flux.at(-1)?.write(`data: ${JSON.stringify({ messages: [ln('a4', 'quatrième')] })}\n\n`);
    const k2 = await client(port);
    try {
      await new Promise((r) => setTimeout(r, 100));
      k2.envoyer({ t: 'abonner', sujet: 'maire.fil', depuis: curseur });
      const reprise = (await k2.attendre((m) => 'sujet' in m && m.sujet === 'maire.fil')) as { t: string; evs: Evenement[] };
      assert.equal(reprise.t, 'ajouts');
      assert.deepEqual(
        reprise.evs.map((e) => (e.ev as { text: string }).text),
        ['quatrième'],
      );
    } finally {
      k2.ws.close();
    }
  });
});

// #7 : la vue porte `titres` (titre déclaré par module) et plus de `bandeau` ; la clé `bandeau` d'une ancienne config est acceptée et ignorée.
describe('titres de la vue', () => {
  it('titres des modules qui en déclarent un, pas de bandeau, ancienne clé sans erreur', async () => {
    const { c, port } = await lancer({ config: { modules: ['contributeur'], bandeau: ['x.y'] }, chemins: [join(import.meta.dirname, 'modules')] });
    const k = await client(port);
    try {
      k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
      const v = ((await k.attendre((m) => m.t === 'etat' && m.sujet === 'coeur.config')) as { valeur: ConfigVue }).valeur;
      assert.deepEqual(v.titres, { contributeur: "Contributeur d'essai" });
      assert.ok(!('bandeau' in v));
      assert.deepEqual(v.erreurs, []);
    } finally {
      k.ws.close();
      await c.arreter();
    }
  });
});
