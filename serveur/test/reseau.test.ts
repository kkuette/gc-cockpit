// Écoute réseau sur un serveur réel (#88 : plus de jeton de navigateur) : en bouclage, l'adresse et Host/Origin ; derrière un
// relais de confiance, le jeton du relais et l'identité qu'il transmet. 127.0.0.2 écoute, 127.0.0.3 est le relais, 127.0.0.4 et
// .5 des clients directs (alias de bouclage, tout 127.0.0.0/8 est sur `lo`).
// Adresses de documentation seulement pour les cas qui n'ouvrent rien (192.0.2.0/24).
// Les attentes sont des états observés, bornés, sans délai fixe.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { connect } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { publier } from '../../modules/planches/planche.ts';
import { ErreurEcoute } from '../src/ecoute.ts';
import type { MessageServeur } from '../src/protocole.ts';
import { Cockpit, type ConfigInstance, type Options } from '../src/serveur.ts';
import { client, entetesRelais, JETON_RELAIS, lancer, obtenir, ouverture, RACINE, UTILISATEUR, type Client } from './aide.ts';

const BORNE_MS = 5000;
const ENTETES_WS = 'Connection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n';

// Client brut : écrit la requête, compte les octets reçus jusqu'à la fermeture. Le serveur détruit la
// socket refusée : un ECONNRESET est toléré (la requête était peut-être déjà partie), pas exigé.
function octetsRecus(port: number, local: string, requete: string, hote = '127.0.0.2'): Promise<number> {
  return new Promise((ok, ko) => {
    let n = 0;
    const s = connect({ host: hote, port, localAddress: local });
    const t = setTimeout(() => {
      s.destroy();
      ko(new Error(`pas de fermeture en ${BORNE_MS} ms`));
    }, BORNE_MS);
    s.on('data', (d) => (n += d.length));
    s.on('error', () => {});
    s.on('close', () => {
      clearTimeout(t);
      ok(n);
    });
    s.write(requete);
  });
}

const get = (port: number, chemin: string, entetes = '', host = `127.0.0.2:${port}`) => `GET ${chemin} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n${entetes}\r\n`;

function corps(port: number, entetes: Record<string, string>, chemin = '/', local?: string, hote?: string): Promise<{ code: number; entetes: Record<string, unknown>; corps: string }> {
  return new Promise((ok, ko) => {
    const r = request({ host: hote ?? '127.0.0.1', localAddress: local, port, path: chemin, headers: entetes }, (res) => {
      let b = '';
      res.on('data', (d) => (b += d));
      res.on('end', () => ok({ code: res.statusCode ?? 0, entetes: res.headers, corps: b }));
    });
    r.on('error', ko);
    r.end();
  });
}

async function refuse(config: ConfigInstance): Promise<{ e: unknown; ecoute: boolean }> {
  const c = new Cockpit({ config, chemins: [join(RACINE, 'modules')], port: 0, veille: false, journal: () => {} });
  const e = await c.demarrer().then(
    () => null,
    (x: unknown) => x,
  );
  const ecoute = c.app.server.listening;
  await c.arreter();
  return { e, ecoute };
}

// Config d'entrée d'un relais de confiance, pour les cas de refus qui n'ouvrent rien.
const entreeRelais = (relais: string, jeton: string) => ({ relais: [relais], noms: ['cockpit.example.internal'], relais_jeton_fichier: jeton, utilisateurs: [UTILISATEUR] });

// Le fichier du secret du relais, posé en 600 comme le cœur l'exige.
function fichierJetonRelais(dossier: string, contenu = JETON_RELAIS): string {
  const f = join(dossier, `jeton-relais-${Math.random().toString(36).slice(2)}`);
  writeFileSync(f, `${contenu}\n`);
  chmodSync(f, 0o600);
  return f;
}

describe('bouclage sur une adresse posée, sans relais (#88 : ni jeton ni identité)', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-reseau-'));
  const dossier = join(tmp, 'planches');
  const lignes: string[] = [];
  const reseau = { hote: '127.0.0.2', local: '127.0.0.3' };
  let c: Cockpit;
  let port: number;
  let k: Client;
  let n = 0;

  const commande = async (nom: string, args: unknown) => {
    const id = `c${++n}`;
    k.envoyer({ t: 'commande', id, nom, args });
    return (await k.attendre((m) => m.t === 'reponse' && m.id === id, BORNE_MS)) as Extract<MessageServeur, { t: 'reponse' }>;
  };

  before(async () => {
    ({ c, port } = await lancer({
      config: { modules: ['demo', 'planches'], planches: { dossier }, ecoute: '127.0.0.2' },
      etat: tmp,
      journal: (m) => lignes.push(m),
      delaiBonjour: 300, // EX-003 juge l'échéance du bonjour ; les autres essais ne dépendent d'aucun délai (défaut du cœur : 5 s)
    }));
    k = await client(port, { hote: '127.0.0.2', local: '127.0.0.3' });
  });
  after(async () => {
    k.ws.close();
    await c.arreter();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('EX-001 : sans les clés, Host, Origin, CSP, corps et ligne de journal sont ceux d\'avant', async () => {
    const vues: string[] = [];
    const d = await lancer({ config: { modules: ['demo'] }, journal: (m) => vues.push(m) });
    try {
      assert.ok(vues.includes(`écoute sur http://127.0.0.1:${d.port}/`), vues.join('|'));
      const h = { Host: `localhost:${d.port}` };
      const r = await corps(d.port, h);
      assert.equal(r.code, 200);
      assert.match(
        String(r.entetes['content-security-policy']),
        new RegExp(
          `^default-src 'self'; script-src [^;]+; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; ` +
            `connect-src 'self' ws://localhost:${d.port}; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'$`,
        ),
      );
      assert.equal((await corps(d.port, { Host: `127.0.0.1:${d.port}`, Origin: `http://127.0.0.1:${d.port}` })).code, 200);
      assert.equal((await corps(d.port, { Host: `127.0.0.2:${d.port}` })).code, 403); // l'adresse d'écoute n'est admise que si posée
      // même coque servie à l'adresse d'écoute posée
      const p = await corps(port, { Host: `127.0.0.2:${port}` }, '/', '127.0.0.3', '127.0.0.2');
      assert.equal(p.code, 200);
      assert.equal(p.corps, r.corps);
    } finally {
      await d.c.arreter();
    }
  });

  it('EX-002 et EX-012 : la page et la WebSocket s\'ouvrent sans jeton ni identité ; un en-tête d\'identité ou de jeton présenté n\'y change rien', async () => {
    const page = await obtenir(port, { Host: `127.0.0.2:${port}` }, '/', reseau);
    assert.equal(page.code, 200);
    assert.match(String(page.entetes['content-security-policy']), new RegExp(`connect-src 'self' ws://127\\.0\\.0\\.2:${port};`));
    assert.ok(k.recus.some((m) => m.t === 'bienvenue'));
    const intrusions: Record<string, string>[] = [{ 'Remote-User': 'mallory' }, { 'Remote-User': UTILISATEUR, 'X-Relais-Jeton': 'faux' }, { 'Remote-User': '' }];
    for (const intrus of intrusions) {
      assert.equal((await obtenir(port, { Host: `127.0.0.2:${port}`, ...intrus }, '/', reseau)).code, 200, JSON.stringify(intrus));
      assert.equal(await ouverture(port, { Host: `127.0.0.2:${port}`, Origin: `http://127.0.0.2:${port}`, ...intrus }, reseau), 101, JSON.stringify(intrus));
    }
    const avec = await client(port, { ...reseau, entetes: { 'Remote-User': 'mallory' } });
    assert.ok(avec.recus.some((m) => m.t === 'bienvenue'));
    avec.ws.close();
  });

  it('EX-003 : sans le bonjour, la WebSocket ouverte ne reçoit aucune donnée et se ferme', async () => {
    const sans = await client(port, { ...reseau, bonjour: false });
    assert.deepEqual(await sans.fermeture, { code: 1008, raison: 'bonjour' });
    assert.deepEqual(sans.recus, []);
  });

  it('EX-004 : Host et Origin restent exigés, et chaque refus laisse une ligne de journal sans en-tête ni chemin', async () => {
    const avant = lignes.length;
    const h = { Host: `127.0.0.2:${port}` };
    assert.equal((await obtenir(port, { Host: `evil.example:${port}` }, '/', reseau)).code, 403);
    assert.equal((await obtenir(port, { ...h, Origin: `http://evil.example:${port}` }, '/', reseau)).code, 403);
    assert.equal(await ouverture(port, h, reseau), 403); // WebSocket sans Origin
    assert.equal((await obtenir(port, { Host: `127.0.0.2:${port + 1}` }, '/', reseau)).code, 403);
    const vues = lignes.slice(avant);
    assert.deepEqual(vues, ['requête refusée : 127.0.0.3 (Host ou Origin non admis)']);
    assert.ok(!vues.join('\n').includes('evil') && !vues.join('\n').includes('Host:'));
  });

  it('EX-008 : le cadre est encadré par l\'adresse d\'écoute en plus des deux bouclages', async () => {
    const html = Buffer.from('<!doctype html><html><head><title>E</title></head><body><p>e</p></body></html>');
    publier(dossier, html, 'Essai', 'essai');
    const r = await commande('planches.adresse', { id: 'essai' });
    assert.ok(r.ok, JSON.stringify(r));
    const adresse = (r.resultat as { adresse: string }).adresse;
    const p = await obtenir(port, { Host: `127.0.0.2:${port}` }, adresse, reseau);
    assert.equal(p.code, 200);
    assert.ok(
      String(p.entetes['content-security-policy']).endsWith(`frame-ancestors http://localhost:${port} http://127.0.0.1:${port} http://127.0.0.2:${port}`),
      String(p.entetes['content-security-policy']),
    );
  });

  it('EX-016 : X-Forwarded-For est sans effet', async () => {
    assert.equal((await obtenir(port, { Host: `127.0.0.2:${port}`, 'X-Forwarded-For': '192.0.2.40' }, '/', reseau)).code, 200);
  });

  it('EX-013 : une adresse d\'écoute qui n\'existe pas sur le poste fait échouer le démarrage, sans repli ; une adresse du réseau sans relais est refusée avant', async () => {
    const { e, ecoute } = await refuse({ modules: ['demo'], ecoute: '192.0.2.10', ...entreeRelais('192.0.2.20', fichierJetonRelais(tmp)) });
    assert.ok(e instanceof ErreurEcoute && e.message.includes('192.0.2.10'), String(e));
    assert.equal(ecoute, false);
    const sans = await refuse({ modules: ['demo'], ecoute: '192.0.2.10' });
    assert.ok(sans.e instanceof ErreurEcoute && /relais inverse de confiance/.test(sans.e.message), String(sans.e));
    assert.equal(sans.ecoute, false);
  });

  it('configuration invalide : 0.0.0.0 est refusée avant toute écoute ; `clients` n\'existe plus', async () => {
    const { e, ecoute } = await refuse({ modules: ['demo'], ecoute: '0.0.0.0', ...entreeRelais('192.0.2.20', fichierJetonRelais(tmp)) });
    assert.ok(e instanceof ErreurEcoute && e.message.includes('0.0.0.0'), String(e));
    assert.equal(ecoute, false);
    const clients = await refuse({ modules: ['demo'], ecoute: '127.0.0.2', clients: ['127.0.0.3'] });
    assert.ok(clients.e instanceof ErreurEcoute && /`clients` n'existe plus/.test(clients.e.message), String(clients.e));
    assert.equal(clients.ecoute, false);
  });
});

// Relais de confiance : 127.0.0.2 écoute, .3 est le relais (il présente un nom, le jeton du relais et l'identité), .4 est un client
// direct (adresse hors `relais`), .5 un étranger. Noms d'exemple seulement ; chaque connexion pose `localAddress` explicitement.
describe('relais de confiance et identité', () => {
  const NOM = 'cockpit.example.internal';
  const AUTRE = 'autre.example.internal';
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-relais-'));
  const CONFIG: ConfigInstance = { ecoute: '127.0.0.2', relais: ['127.0.0.3'], noms: [NOM, AUTRE], relais_jeton_fichier: fichierJetonRelais(tmp), utilisateurs: [UTILISATEUR] };
  const dossier = join(tmp, 'planches');
  const lignes: string[] = [];
  const parRelais = { hote: '127.0.0.2', local: '127.0.0.3' };
  const parPoste = { hote: '127.0.0.2', local: '127.0.0.4' };
  const ouvert = (nom = NOM) => ({ ...parRelais, nom, origine: `https://${nom}`, entetes: entetesRelais() });
  let c: Cockpit;
  let port: number;

  before(async () => {
    ({ c, port } = await lancer({
      config: { modules: ['demo', 'planches'], planches: { dossier }, ...CONFIG },
      etat: tmp,
      journal: (m) => lignes.push(m),
    }));
  });
  after(async () => {
    await c.arreter();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('EX-001 : le relais authentifié obtient la page et la WebSocket sous un nom listé, sans jeton de navigateur', async () => {
    const page = await obtenir(port, { Host: NOM, ...entetesRelais() }, '/', parRelais);
    assert.equal(page.code, 200);
    const k = await client(port, ouvert());
    try {
      k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
      await k.attendre((m) => m.t === 'etat' && m.sujet === 'coeur.config', BORNE_MS);
    } finally {
      k.ws.close();
    }
  });

  it('EX-002 : un étranger et un client direct n\'obtiennent aucun octet, même avec le jeton et l\'identité, et une ligne de journal sans en-tête ni chemin', async () => {
    const forge = `X-Relais-Jeton: ${JETON_RELAIS}\r\nRemote-User: ${UTILISATEUR}\r\n`;
    for (const local of ['127.0.0.4', '127.0.0.5']) {
      const routes = [
        get(port, '/', forge, NOM),
        get(port, '/modules/demo/index.js', forge, NOM),
        get(port, '/cadre/planches/x', forge, NOM),
        get(port, '/ws', `${ENTETES_WS}Origin: https://${NOM}\r\n${forge}`, NOM),
        get(port, '/', forge),
      ];
      for (const r of routes) assert.equal(await octetsRecus(port, local, r), 0, `${local} ${r.split('\r\n')[0]}`);
      assert.equal(lignes.filter((l) => l.includes(local)).length, 1, lignes.join('|'));
    }
    const tout = lignes.join('\n');
    assert.ok(!tout.includes(NOM) && !tout.includes('/cadre') && !tout.includes('Host') && !tout.includes(JETON_RELAIS) && !tout.includes('Remote-User'), tout);
  });

  it('EX-003 : du relais, tout Host qui n\'est pas exactement un nom listé est refusé, en HTTP et à l\'ouverture', async () => {
    const hotes = [`127.0.0.2:${port}`, `localhost:${port}`, 'inconnu.example.internal', `${NOM}:${port}`, NOM.toUpperCase(), `${NOM}.`];
    for (const Host of hotes) {
      assert.equal((await obtenir(port, { Host, ...entetesRelais() }, '/', parRelais)).code, 403, `HTTP ${Host}`);
      assert.equal(await ouverture(port, { Host, Origin: `https://${Host}`, ...entetesRelais() }, parRelais), 403, `WS ${Host}`);
    }
  });

  it('EX-005 : du relais, l\'Origin doit être exactement https://<Host>, et la WebSocket l\'exige', async () => {
    for (const Origin of [`http://${NOM}`, `https://${AUTRE}`, `https://${NOM}:${port}`, `http://127.0.0.2:${port}`]) {
      assert.equal((await obtenir(port, { Host: NOM, Origin, ...entetesRelais() }, '/', parRelais)).code, 403, Origin);
      assert.equal(await ouverture(port, { Host: NOM, Origin, ...entetesRelais() }, parRelais), 403, Origin);
    }
    assert.equal(await ouverture(port, { Host: NOM, ...entetesRelais() }, parRelais), 403); // pas d'Origin
    assert.equal((await obtenir(port, { Host: NOM, Origin: `https://${NOM}`, ...entetesRelais() }, '/', parRelais)).code, 200);
    assert.equal(await ouverture(port, { Host: AUTRE, Origin: `https://${AUTRE}`, ...entetesRelais() }, parRelais), 101);
  });

  it('EX-006 : CSP de la page avec wss sous un nom ; celle du bouclage est celle d\'une instance sans noms', async () => {
    const page = (scripts: string, hote: string, ws: string) =>
      `default-src 'self'; script-src ${scripts}; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; ` +
      `connect-src 'self' ${ws}://${hote}; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'`;
    const nomme = await obtenir(port, { Host: NOM, ...entetesRelais() }, '/', parRelais);
    assert.equal(nomme.entetes['content-security-policy'], page("'self'", NOM, 'wss'));
    const d = await lancer({ config: { modules: ['demo'], ecoute: '127.0.0.2' } });
    try {
      const sans = await obtenir(d.port, { Host: `127.0.0.2:${d.port}` }, '/', parPoste);
      assert.equal(sans.entetes['content-security-policy'], page("'self'", `127.0.0.2:${d.port}`, 'ws'));
    } finally {
      await d.c.arreter();
    }
  });

  it('EX-007 : le cadre ajoute https://<nom> pour chaque nom à frame-ancestors, rien d\'autre ne change', async () => {
    const html = Buffer.from('<!doctype html><html><head><title>E</title></head><body><p>e</p></body></html>');
    publier(dossier, html, 'Essai', 'essai');
    const id = 'r' + Date.now();
    const k = await client(port, ouvert());
    try {
      k.envoyer({ t: 'commande', id, nom: 'planches.adresse', args: { id: 'essai' } });
      const r = (await k.attendre((m) => m.t === 'reponse' && m.id === id, BORNE_MS)) as Extract<MessageServeur, { t: 'reponse' }>;
      assert.ok(r.ok, JSON.stringify(r));
      const adresse = (r.resultat as { adresse: string }).adresse;
      const p = await obtenir(port, { Host: NOM, ...entetesRelais() }, adresse, parRelais);
      assert.equal(p.code, 200);
      assert.equal(
        p.entetes['content-security-policy'],
        "sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'; " +
          `frame-ancestors http://localhost:${port} http://127.0.0.1:${port} http://127.0.0.2:${port} https://${NOM} https://${AUTRE}`,
      );
      // le document du cadre passe lui aussi par l'authentification du relais
      assert.equal((await obtenir(port, { Host: NOM }, adresse, parRelais)).code, 403);
    } finally {
      k.ws.close();
    }
  });

  it('EX-009 : aucun autre en-tête de relais ne change ni le statut, ni les en-têtes, ni le journal', async () => {
    const intrus = {
      'X-Forwarded-For': '192.0.2.40',
      'X-Forwarded-Proto': 'http',
      'X-Forwarded-Host': 'evil.example',
      Forwarded: 'for=192.0.2.40;proto=http',
      'X-Remote-User': 'autre',
      'X-Forwarded-User': 'autre',
    };
    const sansDate = (e: Record<string, unknown>) => ({ ...e, date: undefined });
    // Instance fraîche (#131) : aucun client WebSocket encore connecté ni refus antérieur de plus de 60 s, donc ni ligne
    // `regard : …` ni purge `… en 60 s` pendant la tranche ; l'état stable (ligne d'écoute écrite) est attendu avant le repère,
    // puis le journal est jugé SANS filtre : toutes les formes de ligne comptent.
    const vues: string[] = [];
    mkdirSync(join(tmp, 'ex-009'), { recursive: true });
    const d = await lancer({ config: { modules: ['demo', 'planches'], planches: { dossier }, ...CONFIG }, etat: join(tmp, 'ex-009'), journal: (m) => vues.push(m) });
    try {
      await new Promise<void>((ok, ko) => {
        const fin = Date.now() + BORNE_MS;
        const voir = () => (vues.some((l) => l.startsWith('écoute sur ')) ? ok() : Date.now() > fin ? ko(new Error(`pas de ligne d'écoute : ${vues.join('|')}`)) : setTimeout(voir, 20));
        voir();
      });
      const avant = vues.length;
      const nu = await obtenir(d.port, { Host: NOM, ...entetesRelais() }, '/', parRelais);
      const avec = await obtenir(d.port, { Host: NOM, ...entetesRelais(), ...intrus }, '/', parRelais);
      assert.equal(avec.code, nu.code);
      assert.deepEqual(sansDate(avec.entetes), sansDate(nu.entetes));
      assert.deepEqual(vues.slice(avant), []);
      // ils ne tiennent pas lieu d'identité : sans `Remote-User`, le relais authentifié par son jeton est refusé
      assert.equal((await obtenir(d.port, { Host: NOM, ...entetesRelais(null), ...intrus }, '/', parRelais)).code, 403);
    } finally {
      await d.c.arreter();
    }
  });

  it('ID-001 : du relais, sans jeton, avec un faux jeton ou un jeton répété : 403 en HTTP et à l\'ouverture, WebSocket comprise', async () => {
    const faux = JETON_RELAIS.slice(0, -1) + 'X';
    const variantes: Record<string, string>[] = [{ 'Remote-User': UTILISATEUR }, { 'Remote-User': UTILISATEUR, 'X-Relais-Jeton': faux }, { 'Remote-User': UTILISATEUR, 'X-Relais-Jeton': '' }, { 'Remote-User': UTILISATEUR, 'X-Relais-Jeton': `${JETON_RELAIS}, ${JETON_RELAIS}` }];
    for (const entetes of variantes) {
      assert.equal((await obtenir(port, { Host: NOM, ...entetes }, '/', parRelais)).code, 403, JSON.stringify(entetes));
      assert.equal(await ouverture(port, { Host: NOM, Origin: `https://${NOM}`, ...entetes }, parRelais), 403, JSON.stringify(entetes));
    }
  });

  it('ID-002 : du relais authentifié par son jeton, sans identité, identité vide, hors liste ou de casse différente : 403 en HTTP et à l\'ouverture', async () => {
    // (une espace en fin de valeur est retirée par l'analyseur HTTP : `alice ` arrive comme `alice`, ce n'est pas un cas)
    for (const identite of [null, '', 'mallory', 'Alice', 'ALICE', `${UTILISATEUR}, ${UTILISATEUR}`, `x${UTILISATEUR}`]) {
      const entetes = entetesRelais(identite);
      assert.equal((await obtenir(port, { Host: NOM, ...entetes }, '/', parRelais)).code, 403, JSON.stringify(identite));
      assert.equal(await ouverture(port, { Host: NOM, Origin: `https://${NOM}`, ...entetes }, parRelais), 403, JSON.stringify(identite));
      await assert.rejects(client(port, { ...ouvert(), entetes }), /403/, JSON.stringify(identite));
    }
  });

  it('ID-003 : un en-tête d\'identité répété (deux lignes) est refusé', async () => {
    const dur = (entetes: string) => octetsRecus(port, '127.0.0.3', get(port, '/', `X-Relais-Jeton: ${JETON_RELAIS}\r\n${entetes}`, NOM), '127.0.0.2');
    assert.ok((await dur(`Remote-User: ${UTILISATEUR}\r\n`)) > 0, 'une seule ligne : servi');
    const reponse = await new Promise<string>((ok, ko) => {
      const s = connect({ host: '127.0.0.2', port, localAddress: '127.0.0.3' });
      let b = '';
      s.on('data', (d) => (b += d));
      s.on('close', () => ok(b));
      s.on('error', ko);
      s.write(get(port, '/', `X-Relais-Jeton: ${JETON_RELAIS}\r\nRemote-User: ${UTILISATEUR}\r\nRemote-User: ${UTILISATEUR}\r\n`, NOM));
    });
    assert.match(reponse, /^HTTP\/1\.1 403/);
  });

  it('ID-004 : chaque refus est journalisé sans secret : adresse du relais, motif, première identité refusée ; ni jeton, ni en-tête, ni chemin', async () => {
    const vues: string[] = [];
    const d = await lancer({ config: { modules: ['demo'], ...CONFIG, planches: undefined }, journal: (m) => vues.push(m) });
    try {
      await obtenir(d.port, { Host: NOM, 'X-Relais-Jeton': 'jeton-forge-xyz' }, '/', parRelais);
      await obtenir(d.port, { Host: NOM, 'X-Relais-Jeton': JETON_RELAIS }, '/', parRelais);
      await obtenir(d.port, { Host: NOM, ...entetesRelais('mallory') }, '/', parRelais);
      await obtenir(d.port, { Host: NOM, ...entetesRelais('eve') }, '/', parRelais);
      await obtenir(d.port, { Host: NOM, ...entetesRelais('aéb') }, '/', parRelais).catch(() => undefined);
      await obtenir(d.port, { Host: 'evil.example', ...entetesRelais() }, '/', parRelais);
      const refus = vues.filter((l) => l.includes('refusée'));
      assert.deepEqual(refus, [
        'requête refusée : 127.0.0.3 (jeton du relais absent ou faux)',
        'requête refusée : 127.0.0.3 (identité absente)',
        'requête refusée : 127.0.0.3 (identité hors liste : mallory)',
        'requête refusée : 127.0.0.3 (Host ou Origin non admis)',
      ]);
      const tout = vues.join('\n');
      for (const secret of [JETON_RELAIS, 'jeton-forge-xyz', 'evil.example', 'eve', 'X-Relais-Jeton', 'Remote-User']) assert.ok(!tout.includes(secret), secret);
    } finally {
      await d.c.arreter();
    }
  });

  it('ID-005 : `identite_entete` règle le nom de l\'en-tête ; l\'ancien nom n\'a alors plus d\'effet', async () => {
    const d = await lancer({ config: { modules: ['demo'], ...CONFIG, planches: undefined, identite_entete: 'X-Authelia-User' } });
    try {
      assert.equal((await obtenir(d.port, { Host: NOM, ...entetesRelais() }, '/', parRelais)).code, 403, 'Remote-User ne compte plus');
      const reglee = { 'X-Relais-Jeton': JETON_RELAIS, 'X-Authelia-User': UTILISATEUR };
      assert.equal((await obtenir(d.port, { Host: NOM, ...reglee }, '/', parRelais)).code, 200);
      assert.equal(await ouverture(d.port, { Host: NOM, Origin: `https://${NOM}`, ...reglee }, parRelais), 101);
      assert.equal(await ouverture(d.port, { Host: NOM, Origin: `https://${NOM}`, ...reglee, 'X-Authelia-User': 'mallory' }, parRelais), 403);
    } finally {
      await d.c.arreter();
    }
  });

  it('ID-006 : une liste `utilisateurs` de plusieurs identités : chacune passe, une autre non', async () => {
    const d = await lancer({ config: { modules: ['demo'], ...CONFIG, planches: undefined, utilisateurs: [UTILISATEUR, 'bob'] } });
    try {
      for (const identite of [UTILISATEUR, 'bob']) assert.equal((await obtenir(d.port, { Host: NOM, ...entetesRelais(identite) }, '/', parRelais)).code, 200, identite);
      assert.equal((await obtenir(d.port, { Host: NOM, ...entetesRelais('carol') }, '/', parRelais)).code, 403);
    } finally {
      await d.c.arreter();
    }
  });

  it('ID-007 : l\'identité admise est gardée avec chaque connexion (plusieurs personnes sur un cockpit) ; rien n\'en dépend', async () => {
    const d = await lancer({ config: { modules: ['demo'], ...CONFIG, planches: undefined, utilisateurs: [UTILISATEUR, 'bob'] } });
    const identites = () => [...(d.c as unknown as { clients: Map<unknown, { identite?: string }> }).clients.values()].map((x) => x.identite).sort();
    const ouverts: Client[] = [];
    try {
      for (const identite of [UTILISATEUR, 'bob']) ouverts.push(await client(d.port, { ...ouvert(), entetes: entetesRelais(identite) }));
      assert.deepEqual(identites(), [UTILISATEUR, 'bob']);
    } finally {
      for (const k of ouverts) k.ws.close();
      await d.c.arreter();
    }
    // en bouclage, il n'y a pas d'identité
    const b = await lancer({ config: { modules: ['demo'] } });
    const k = await client(b.port, { entetes: { 'Remote-User': 'mallory' } });
    try {
      assert.deepEqual([...(b.c as unknown as { clients: Map<unknown, { identite?: string }> }).clients.values()].map((x) => x.identite), [undefined]);
    } finally {
      k.ws.close();
      await b.c.arreter();
    }
  });

  it('EX-015 : 1 000 connexions refusées d\'un client direct donnent une seule ligne, sans gêner le relais', async () => {
    for (let lot = 0; lot < 20; lot++) {
      const r = await Promise.all(Array.from({ length: 50 }, () => octetsRecus(port, '127.0.0.5', get(port, '/'))));
      assert.ok(r.every((o) => o === 0));
    }
    assert.equal(lignes.filter((l) => l.includes('127.0.0.5')).length, 1, lignes.join('|'));
    assert.equal((await obtenir(port, { Host: NOM, ...entetesRelais() }, '/', parRelais)).code, 200);
  });

  it('EX-016 : X-Forwarded-For est sans effet, seule l\'adresse de la socket compte', async () => {
    assert.equal(await octetsRecus(port, '127.0.0.4', get(port, '/', 'X-Forwarded-For: 127.0.0.3\r\n')), 0);
    assert.equal(await octetsRecus(port, '127.0.0.4', get(port, '/', `X-Forwarded-For: 127.0.0.3\r\nX-Relais-Jeton: ${JETON_RELAIS}\r\nRemote-User: ${UTILISATEUR}\r\n`, NOM)), 0);
  });

  it('R-6 : appliquer une config sans les clés laisse le filtre et l\'identité en place', async () => {
    await c.appliquer({ modules: ['demo'] });
    assert.equal(await octetsRecus(port, '127.0.0.4', get(port, '/')), 0);
    assert.equal((await obtenir(port, { Host: NOM, ...entetesRelais() }, '/', parRelais)).code, 200);
    assert.equal((await obtenir(port, { Host: NOM, ...entetesRelais('mallory') }, '/', parRelais)).code, 403);
  });

  it('EX-014 : démarrage refusé, aucune écoute : noms sans relais, relais sans noms, sans ecoute, sans jeton du relais, sans utilisateurs, `clients`', async () => {
    const entree = { ecoute: '127.0.0.2', relais: ['127.0.0.3'], noms: [NOM], relais_jeton_fichier: CONFIG.relais_jeton_fichier, utilisateurs: [UTILISATEUR] };
    const sans = (cle: string) => Object.fromEntries(Object.entries(entree).filter(([k]) => k !== cle));
    const cas: [string, ConfigInstance, RegExp][] = [
      ['noms sans relais', { modules: ['demo'], ecoute: '127.0.0.2', noms: [NOM] }, /`noms` sans `relais`/],
      ['relais sans noms', { modules: ['demo'], ...sans('noms') }, /`relais` sans `noms`/],
      ['sans ecoute', { modules: ['demo'], ...sans('ecoute') }, /sans `ecoute`/],
      ['sans jeton du relais', { modules: ['demo'], ...sans('relais_jeton_fichier') }, /`relais` sans `relais_jeton_fichier`/],
      ['sans utilisateurs', { modules: ['demo'], ...sans('utilisateurs') }, /`relais` sans `utilisateurs`/],
      ['utilisateurs vide', { modules: ['demo'], ...entree, utilisateurs: [] }, /`utilisateurs` est vide/],
      ['clients', { modules: ['demo'], ...entree, clients: ['127.0.0.4'] }, /`clients` n'existe plus/],
      ['fichier du jeton absent', { modules: ['demo'], ...entree, relais_jeton_fichier: join(tmp, 'absent') }, /illisible/],
    ];
    for (const [nom, config, motif] of cas) {
      const { e, ecoute } = await refuse(config);
      assert.ok(e instanceof ErreurEcoute && motif.test(e.message), `${nom} : ${String(e)}`);
      assert.equal(ecoute, false, nom);
    }
  });
});

// Montage « relais local » (gc-cockpit#76) : le cockpit écoute sur la boucle locale, un relais du même conteneur ou du même pod le
// joint par 127.0.0.1, et le relais inverse du réseau (qui porte l'authentification) ne parle qu'à ce relais. `relais` ne liste que
// 127.0.0.1 : aucune plage, aucun nom. Le choix le plus strict l'emporte : une connexion de 127.0.0.1 est jugée en relais, donc Host
// `localhost:<port>` ne passe plus, et un processus local qui forge Host et Origin n'a ni le jeton du relais, ni l'identité.
describe('relais local sur la boucle locale (gc-cockpit#76)', () => {
  const NOM = 'cockpit.example.internal';
  const AUTRE = 'autre.example.internal';
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-relais-local-'));
  const FICHIER = fichierJetonRelais(tmp);
  const MONTAGE = { ecoute: '127.0.0.1', relais: ['127.0.0.1'], noms: [NOM], relais_jeton_fichier: FICHIER, utilisateurs: [UTILISATEUR] };
  const parRelais = { hote: '127.0.0.1', local: '127.0.0.1' };
  const E = entetesRelais();
  after(() => rmSync(tmp, { recursive: true, force: true }));

  // Les mêmes recettes, l'adresse venant de la clé `ecoute` ou de l'option du lancement (`--ecoute` → Options.ecoute).
  const voies: [string, Partial<Options>][] = [
    ['clé ecoute', { config: { modules: ['demo'], ...MONTAGE } }],
    ['adresse du lancement', { config: { modules: ['demo'], relais: MONTAGE.relais, noms: MONTAGE.noms, relais_jeton_fichier: FICHIER, utilisateurs: MONTAGE.utilisateurs }, ecoute: '127.0.0.1' }],
  ];
  for (const [voie, o] of voies) {
    describe(voie, () => {
      const lignes: string[] = [];
      let c: Cockpit;
      let port: number;
      before(async () => {
        ({ c, port } = await lancer({ ...o, journal: (m) => lignes.push(m) }));
      });
      after(async () => {
        await c.arreter();
      });

      it('démarre ; la page sous le nom, CSP en wss ; la WebSocket avec Host = nom, Origin https://<nom>, le jeton du relais et l\'identité reçoit les données', async () => {
        const page = await obtenir(port, { Host: NOM, ...E }, '/', parRelais);
        assert.equal(page.code, 200);
        assert.match(String(page.entetes['content-security-policy']), new RegExp(`connect-src 'self' wss://${NOM.replaceAll('.', '\\.')};`));
        const k = await client(port, { ...parRelais, nom: NOM, origine: `https://${NOM}`, entetes: E });
        try {
          k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
          await k.attendre((m) => m.t === 'etat' && m.sujet === 'coeur.config', BORNE_MS);
        } finally {
          k.ws.close();
        }
      });

      it('refusés en 403 : Host localhost, 127.0.0.1, nom:port, hors noms ; Origin http ou d’un autre nom ; WebSocket sans Origin', async () => {
        for (const Host of [`localhost:${port}`, `127.0.0.1:${port}`, `${NOM}:${port}`, AUTRE, 'localhost']) {
          assert.equal((await obtenir(port, { Host, ...E }, '/', parRelais)).code, 403, `HTTP ${Host}`);
          assert.equal(await ouverture(port, { Host, Origin: Host.startsWith('localhost') || Host.startsWith('127.') ? `http://${Host}` : `https://${Host}`, ...E }, parRelais), 403, `WS ${Host}`);
        }
        for (const Origin of [`http://${NOM}`, `https://${AUTRE}`, `https://${NOM}:${port}`, `http://localhost:${port}`]) {
          assert.equal((await obtenir(port, { Host: NOM, Origin, ...E }, '/', parRelais)).code, 403, Origin);
          assert.equal(await ouverture(port, { Host: NOM, Origin, ...E }, parRelais), 403, Origin);
        }
        assert.equal(await ouverture(port, { Host: NOM, ...E }, parRelais), 403, 'WebSocket sans Origin');
      });

      it('X-Forwarded-Host et Forwarded portant le nom, avec Host localhost : 403 (en-têtes ignorés)', async () => {
        const intrusions: Record<string, string>[] = [{ 'X-Forwarded-Host': NOM }, { Forwarded: `host=${NOM};proto=https` }, { 'X-Forwarded-Host': NOM, 'X-Forwarded-Proto': 'https', 'X-Forwarded-For': '127.0.0.1' }];
        for (const intrus of intrusions) {
          assert.equal((await obtenir(port, { Host: `localhost:${port}`, ...E, ...intrus }, '/', parRelais)).code, 403, JSON.stringify(intrus));
        }
      });

      it('une autre adresse de la boucle (127.0.0.2) : connexion fermée sans un octet, une ligne de journal', async () => {
        assert.equal(await octetsRecus(port, '127.0.0.2', get(port, '/', '', NOM), '127.0.0.1'), 0);
        assert.equal(await octetsRecus(port, '127.0.0.2', get(port, '/', '', `localhost:${port}`), '127.0.0.1'), 0);
        assert.equal(lignes.filter((l) => l.includes('127.0.0.2')).length, 1, lignes.join('|'));
      });

      it('::1 : rien n’y écoute, la connexion échoue', async () => {
        await assert.rejects(obtenir(port, { Host: NOM }, '/', { hote: '::1' }));
      });

      it('un processus local qui forge Host et Origin passe comme le relais seulement avec le jeton du relais ET l\'identité', async () => {
        const forge = { Host: NOM, Origin: `https://${NOM}` };
        const variantes: Record<string, string>[] = [{}, { 'X-Relais-Jeton': JETON_RELAIS }, { 'Remote-User': UTILISATEUR }, entetesRelais('mallory')];
        for (const entetes of variantes) {
          assert.equal((await obtenir(port, { ...forge, ...entetes }, '/', parRelais)).code, 403, JSON.stringify(entetes));
          assert.equal(await ouverture(port, { ...forge, ...entetes }, parRelais), 403, JSON.stringify(entetes));
        }
        assert.equal((await obtenir(port, { ...forge, ...E }, '/', parRelais)).code, 200);
        assert.equal(await ouverture(port, { ...forge, ...E }, parRelais), 101);
        // la WebSocket ne s'ouvre pas non plus, donc aucune donnée ni bonjour possible
        await assert.rejects(client(port, { ...parRelais, nom: NOM, origine: `https://${NOM}` }), /403/);
        assert.ok(!lignes.join('\n').includes(JETON_RELAIS));
      });
    });
  }

  it('sans relais_jeton_fichier ou sans utilisateurs, le montage refuse de démarrer, avant toute écoute', async () => {
    const sans = (cle: string) => Object.fromEntries(Object.entries(MONTAGE).filter(([k]) => k !== cle));
    for (const [config, motif] of [[sans('relais_jeton_fichier'), /`relais_jeton_fichier`/], [sans('utilisateurs'), /`utilisateurs`/]] as const) {
      const r = await refuse({ modules: ['demo'], ...config });
      assert.ok(r.e instanceof ErreurEcoute && motif.test(r.e.message), String(r.e));
      assert.equal(r.ecoute, false);
    }
  });

  it('le jeton du relais : fichier lisible par d\'autres, trop court ou absent : démarrage refusé, sans citer le contenu', async () => {
    const lisible = fichierJetonRelais(tmp, 'secret-lisible-0123456789abcdef');
    chmodSync(lisible, 0o644);
    const court = fichierJetonRelais(tmp, 'court');
    for (const f of [lisible, court, join(tmp, 'absent')]) {
      const r = await refuse({ modules: ['demo'], ...MONTAGE, relais_jeton_fichier: f });
      assert.ok(r.e instanceof ErreurEcoute && !String(r.e.message).includes('secret-lisible'), String(r.e));
      assert.equal(r.ecoute, false);
    }
  });

  it('l’adresse du lancement passe par les mêmes règles : 0.0.0.0, ::, vide, nom → refus avant toute écoute', async () => {
    for (const ecoute of ['0.0.0.0', '::', '', 'cockpit.example.internal']) {
      const c = new Cockpit({ config: { modules: ['demo'] }, ecoute, chemins: [join(RACINE, 'modules')], port: 0, veille: false, journal: () => {} });
      await assert.rejects(c.demarrer(), ErreurEcoute, JSON.stringify(ecoute));
      await c.arreter();
    }
  });
});
