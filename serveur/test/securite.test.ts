// Recettes de sécurité du cœur, de bout en bout sur la boucle locale.
import assert from 'node:assert/strict';
import { createServer, type IncomingMessage } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { client, lancer, obtenir, ouverture, RACINE, preparerModuleHorloge } from './aide.ts';
import { ERREURS } from '../src/projets.ts';
import { chmodSync, readFileSync } from 'node:fs';
import * as E from '../../modules/maire/test/fixtures-ecrans.ts';
import { creerFauxGasCity, creerFauxTmux, US, type FauxGasCity, type FauxTmux } from '../../modules/maire/test/fixtures-plusieurs.ts';
import { capturerReference, lignesMesure106, sansChampGestes, sansEvolutions } from '../../modules/maire/test/reference-93.ts';
import { VERSION_PROTOCOLE, type ConfigVue, type MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';
import { principal as principalPlanches } from '../../modules/planches/planche.ts';
import { appel, image as imageOutil, PNG_1X1, resultat as resultatOutil } from '../../modules/maire/test/fixtures-outils.ts';

describe('sécurité', () => {
  let c: Cockpit;
  let port: number;
  before(async () => ({ c, port } = await lancer()));
  after(() => c.arreter());

  it('écoute sur la boucle locale seulement', () => {
    assert.equal((c.app.server.address() as AddressInfo).address, '127.0.0.1');
  });

  it('Host étranger refusé (rebinding DNS), en HTTP et à l’ouverture de la WebSocket', async () => {
    assert.equal((await obtenir(port, { Host: 'evil.example:80' })).code, 403);
    assert.equal((await obtenir(port, { Host: `localhost:${port + 1}` })).code, 403);
    assert.equal((await obtenir(port, { Host: `localhost:${port}` })).code, 200);
    assert.equal((await obtenir(port, { Host: `127.0.0.1:${port}` })).code, 200);
    assert.equal(await ouverture(port, { Host: 'evil.example', Origin: `http://localhost:${port}` }), 403);
  });

  it('Origin étrangère refusée à l’ouverture de la WebSocket, et Origin absente aussi', async () => {
    const h = { Host: `localhost:${port}` };
    assert.equal(await ouverture(port, { ...h, Origin: 'http://evil.example' }), 403);
    assert.equal(await ouverture(port, { ...h, Origin: `http://localhost:${port + 1}` }), 403);
    assert.equal(await ouverture(port, { ...h, Origin: 'null' }), 403);
    assert.equal(await ouverture(port, h), 403);
    assert.equal(await ouverture(port, { ...h, Origin: `http://localhost:${port}` }), 101);
  });

  // gc-cockpit#81 (H1) : une cible mal formée dans l'upgrade levait une TypeError dans l'écouteur natif et tuait le cœur,
  // sans jeton. Le cœur reste debout, répond 403 (admission d'abord) ou 404, et rien d'autre n'est lu.
  it('upgrade avec une cible mal formée : le cœur reste debout (H1)', async () => {
    const brut = (cible: string, entetes: string[]) =>
      new Promise<string>((ok, ko) => {
        const s = connect(port, '127.0.0.1');
        let recu = '';
        s.on('data', (d) => (recu += d));
        s.on('close', () => ok(recu));
        s.on('error', ko);
        s.write([`GET ${cible} HTTP/1.1`, ...entetes, 'Connection: Upgrade', 'Upgrade: websocket', 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version: 13', '', ''].join('\r\n'));
      });
    const bonnes = [`Host: localhost:${port}`, `Origin: http://localhost:${port}`];
    for (const cible of ['http://[', 'http://a:b', 'http://%zz', '//[', 'http://', '*', '/ws%', '/ws/../x', '/ws?x=%zz']) {
      const mauvaisHote = await brut(cible, ['Host: evil.example', 'Origin: http://evil.example']);
      assert.ok(!mauvaisHote.startsWith('HTTP/1.1 101'), cible);
      const sansOrigine = await brut(cible, [`Host: localhost:${port}`]);
      assert.ok(!sansOrigine.startsWith('HTTP/1.1 101'), cible);
      const admis = await brut(cible, bonnes);
      assert.ok(!admis.startsWith('HTTP/1.1 101') || cible === '/ws?x=%zz', cible);
    }
    // l'hôte étranger est refusé 403 avant tout examen du chemin
    assert.match(await brut('http://[', ['Host: evil.example', 'Origin: http://evil.example']), /^HTTP\/1\.1 403/);
    assert.match(await brut('/autre', bonnes), /^HTTP\/1\.1 404/);
    assert.equal(await ouverture(port, { Host: `localhost:${port}`, Origin: `http://localhost:${port}` }), 101);
    assert.equal((await obtenir(port, { Host: `localhost:${port}` })).code, 200, 'le cœur répond encore');
  });

  it('Origin étrangère refusée sur une requête HTTP', async () => {
    assert.equal((await obtenir(port, { Host: `localhost:${port}`, Origin: 'http://evil.example' })).code, 403);
  });

  it('en-têtes de sécurité sur la coque', async () => {
    const r = await obtenir(port, { Host: `localhost:${port}` });
    const csp = String(r.entetes['content-security-policy']);
    assert.match(csp, /default-src 'self'/);
    assert.match(csp, /script-src 'self';/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(r.entetes['x-content-type-options'], 'nosniff');
    assert.equal(r.entetes['access-control-allow-origin'], undefined);
  });

  it('nom d’hôte refusé sans relais configuré (BR-011, US-002)', async () => {
    const h = { Host: 'cockpit.example.internal', Origin: 'https://cockpit.example.internal' };
    assert.equal((await obtenir(port, h)).code, 403);
    assert.equal((await obtenir(port, { Host: h.Host })).code, 403);
    assert.equal(await ouverture(port, h), 403);
  });

  it('origine https refusée sur une instance sans noms (BR-011, US-002)', async () => {
    assert.equal(await ouverture(port, { Host: `localhost:${port}`, Origin: `https://localhost:${port}` }), 403);
    assert.equal((await obtenir(port, { Host: `localhost:${port}`, Origin: `https://localhost:${port}` })).code, 403);
  });

  it('en-têtes de relais sans effet (BR-009)', async () => {
    const h = { Host: 'evil.example', 'X-Forwarded-Host': `localhost:${port}`, 'X-Forwarded-For': '127.0.0.1', Forwarded: 'for=127.0.0.1;host=localhost' };
    assert.equal((await obtenir(port, h)).code, 403);
    assert.equal(await ouverture(port, { ...h, Origin: `http://localhost:${port}` }), 403);
    // et ils n'ouvrent rien de plus à un Host déjà admis : même statut, même CSP
    const nu = await obtenir(port, { Host: `localhost:${port}` });
    const avec = await obtenir(port, { Host: `localhost:${port}`, 'X-Forwarded-Proto': 'https', 'X-Forwarded-Host': 'cockpit.example.internal' });
    assert.equal(avec.code, nu.code);
    assert.equal(avec.entetes['content-security-policy'], nu.entetes['content-security-policy']);
  });

  it('bonjour absent : fermeture 1008 « bonjour » à l\'échéance, sans aucune donnée', async () => {
    const court = await lancer({ delaiBonjour: 300 }); // l'essai juge l'échéance elle-même : seul cockpit à 300 ms (défaut du cœur : 5 s)
    const k = await client(court.port, { bonjour: false });
    assert.deepEqual(await k.fermeture, { code: 1008, raison: 'bonjour' });
    assert.deepEqual(k.recus, []);
    await court.c.arreter();
  });

  it('message avant le bonjour : fermeture 1008, sans aucune donnée', async () => {
    const k = await client(port, { bonjour: false });
    k.envoyer({ t: 'abonner', sujet: 'demo.compteur' });
    assert.deepEqual(await k.fermeture, { code: 1008, raison: 'protocole' });
    assert.deepEqual(k.recus, []);
  });

  it('bonjour d\'une autre version, ou d\'un ancien client qui porte encore un jeton : fermeture « version », champ jeton ignoré', async () => {
    const ancien = await client(port, { bonjour: false });
    ancien.envoyer({ t: 'bonjour', v: 1, jeton: 'ancien-jeton' });
    assert.deepEqual(await ancien.fermeture, { code: 1008, raison: 'version' });
    assert.deepEqual(ancien.recus, []);
    // un client à jour qui porterait un jeton superflu n'y gagne rien et n'y perd rien : il est ignoré, la version fait foi
    const k = await client(port, { bonjour: false });
    k.envoyer({ t: 'bonjour', v: VERSION_PROTOCOLE, jeton: 'ignoré' });
    await k.attendre((m) => m.t === 'bienvenue');
    k.ws.close();
  });

  it('commande hors schéma refusée, rien d’exécuté', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'demo.compteur' });
    const avant = await k.attendre((m) => m.t === 'etat');
    for (const [id, args] of [
      ['a', { pas: 'x' }],
      ['b', { pas: 1000 }],
      ['c', { pas: 1, pirate: true }],
      ['d', undefined],
    ] as const) {
      k.envoyer({ t: 'commande', id, nom: 'demo.incrementer', args });
      const r = await k.attendre((m) => m.t === 'reponse' && m.id === id);
      assert.ok(r.t === 'reponse' && !r.ok && r.erreur.code === 'schema', JSON.stringify(r));
    }
    k.envoyer({ t: 'commande', id: 'e', nom: 'demo.inexistante', args: {} });
    const r = await k.attendre((m) => m.t === 'reponse' && m.id === 'e');
    assert.ok(r.t === 'reponse' && !r.ok && r.erreur.code === 'inconnue');
    assert.equal(k.recus.filter((m) => m.t === 'etat').length, 1, 'aucun état publié');
    assert.ok(avant.t === 'etat');
    k.ws.close();
  });

  it('enveloppe hors schéma ou JSON illisible : fermeture 1008', async () => {
    for (const trame of ['{pas du json', JSON.stringify({ t: 'abonner', sujet: 'demo.compteur', pirate: 1 }), JSON.stringify({ t: 'inconnu' })]) {
      const k = await client(port);
      k.envoyer(trame);
      assert.equal((await k.fermeture).code, 1008, trame);
    }
  });

  it('trame de plus de 64 Kio : fermeture 1009', async () => {
    const k = await client(port);
    k.envoyer({ t: 'commande', id: 'x', nom: 'demo.noter', args: { texte: 'a'.repeat(70_000) } });
    assert.equal((await k.fermeture).code, 1009);
  });

  it('sujet inconnu : erreur, la connexion reste', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'demo.inconnu' });
    const e = await k.attendre((m) => m.t === 'erreur');
    assert.ok(e.t === 'erreur' && e.code === 'sujet');
    assert.equal(k.ws.readyState, k.ws.OPEN);
    k.ws.close();
  });
});

describe('coque servie', () => {
  const web = mkdtempSync(join(tmpdir(), 'gc-cockpit-web-'));
  const carte = '{"imports":{"react":"/partage/react.js"}}';
  writeFileSync(join(web, 'index.html'), `<!doctype html><script type="importmap">${carte}</script>`);
  let c: Cockpit;
  let port: number;
  before(async () => ({ c, port } = await lancer({ web })));
  after(() => c.arreter());

  it('seul script en ligne admis : l’import map, par son empreinte', async () => {
    const r = await obtenir(port, { Host: `localhost:${port}` });
    const h = createHash('sha256').update(carte).digest('base64');
    assert.match(String(r.entetes['content-security-policy']), new RegExp(`script-src 'self' 'sha256-${h.replace(/[+/]/g, '\\$&')}';`));
  });

  it('parties web des modules : deux fichiers d’un module chargé, rien d’autre', async () => {
    const h = { Host: `localhost:${port}` };
    for (const chemin of ['/modules/demo/serveur.ts', '/modules/demo/module.json', '/modules/demo/..%2Fserveur.ts', '/modules/inconnu/index.js', '/modules/demo/%2E%2E/module.json']) {
      assert.ok([403, 404].includes((await obtenir(port, h, chemin)).code), chemin);
    }
  });
});

describe('pièces jointes du maire (gc-cockpit#54)', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-pj-'));
  const etat = join(tmp, 'etat');
  let c: Cockpit;
  let port: number;
  let n = 0;
  // Fichiers d'essai du maire, jamais ceux du maire en service ; Gas City injoignable (les commandes de pièces n'en ont pas besoin).
  before(async () => {
    mkdirSync(etat);
    ({ c, port } = await lancer({
      config: { modules: ['demo', 'maire'], maire: { api: 'http://127.0.0.1:9', crochets: join(tmp, 'crochets'), transcripts: join(tmp, 'transcripts'), historique: join(tmp, 'historique.jsonl'), sessions: join(tmp, 'sessions') } },
      etat,
    }));
  });
  after(() => {
    void c.arreter();
    rmSync(tmp, { recursive: true, force: true });
  });

  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 5)]);
  const PDF = Buffer.from('%PDF-1.7\n%essai\n');
  const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
  const cmd = async (k: Awaited<ReturnType<typeof client>>, nom: string, args: unknown) => {
    const id = `p${++n}`;
    k.envoyer({ t: 'commande', id, nom: `maire.${nom}`, args });
    return (await k.attendre((m) => m.t === 'reponse' && m.id === id, 5000)) as Extract<MessageServeur, { t: 'reponse' }>;
  };
  const envoyer = async (k: Awaited<ReturnType<typeof client>>, nom: string, type: string, contenu: Buffer) => {
    const d = await cmd(k, 'piece_debut', { nom, type, taille: contenu.length });
    assert.ok(d.ok, JSON.stringify(d));
    const id = idDe(d);
    const m = await cmd(k, 'piece_morceau', { id, rang: 0, donnees: contenu.toString('base64') });
    assert.ok(m.ok, JSON.stringify(m));
    const f = await cmd(k, 'piece_fin', { id, sha256: sha(contenu) });
    assert.ok(f.ok, JSON.stringify(f));
    const jour = (f.resultat as { jour: string }).jour;
    const a = await cmd(k, 'piece_adresse', { id, jour });
    assert.ok(a.ok, JSON.stringify(a));
    return { id, jour, adresse: (a.resultat as { adresse: string }).adresse };
  };
  const idDe = (r: Extract<MessageServeur, { t: 'reponse' }>): string => (r.ok ? (r.resultat as { id: string }).id : '');
  const h = () => ({ Host: `localhost:${port}` });
  const rien = () => !existsSync(join(etat, 'pieces')) || readdirSync(join(etat, 'pieces')).every((j) => readdirSync(join(etat, 'pieces', j)).length === 0);

  it('sans bonjour, aucune commande de pièce ; rien n’est créé sur le disque', async () => {
    const k = await client(port, { bonjour: false });
    k.envoyer({ t: 'commande', id: 'x', nom: 'maire.piece_debut', args: { nom: 'a.png', type: 'image/png', taille: 10 } });
    assert.equal((await k.fermeture).code, 1008);
    assert.deepEqual(k.recus, []);
    assert.ok(rien());
    assert.ok(!existsSync(join(etat, 'pieces')));
  });

  it('morceau trop long ou hors base64, rang hors borne, id mal formé : refus du schéma, rien d’écrit', async () => {
    const k = await client(port);
    const id = '0123456789abcdef';
    for (const args of [
      { id, rang: 0, donnees: 'A'.repeat(43_693) },
      { id, rang: 0, donnees: '<script>' },
      { id, rang: 800, donnees: 'AAAA' },
      { id, rang: -1, donnees: 'AAAA' },
      { id: '../../etc', rang: 0, donnees: 'AAAA' },
      { id, rang: 0, donnees: 'AAAA', en_trop: 1 },
    ]) {
      const r = await cmd(k, 'piece_morceau', args);
      assert.ok(!r.ok && r.erreur.code === 'schema', JSON.stringify(args).slice(0, 80));
    }
    for (const args of [{ id, sha256: 'xyz' }, { id: 'pas-un-id', sha256: 'a'.repeat(64) }]) assert.ok(!(await cmd(k, 'piece_fin', args)).ok);
    assert.ok(!(await cmd(k, 'piece_adresse', { id, jour: '../..' })).ok);
    assert.ok(!(await cmd(k, 'envoyer', { message: 'x', pieces: Array(11).fill(id) })).ok, '11 pièces dans un message');
    assert.ok(rien());
    k.ws.close();
  });

  it('un morceau de 32 768 octets, avec son enveloppe de commande, tient dans une trame de 64 Kio', async () => {
    const k = await client(port);
    const contenu = Buffer.concat([PNG, Buffer.alloc(32 * 1024 - PNG.length, 9), Buffer.alloc(10, 1)]);
    const d = await cmd(k, 'piece_debut', { nom: 'gros.png', type: 'image/png', taille: contenu.length });
    assert.ok(d.ok);
    const id = idDe(d);
    const trame = JSON.stringify({ t: 'commande', id: 'p999999', nom: 'maire.piece_morceau', args: { id, rang: 0, donnees: contenu.subarray(0, 32768).toString('base64') } });
    assert.ok(Buffer.byteLength(trame) < 64 * 1024, `${Buffer.byteLength(trame)} octets`);
    k.envoyer(trame);
    assert.ok(((await k.attendre((m) => m.t === 'reponse' && m.id === 'p999999')) as Extract<MessageServeur, { t: 'reponse' }>).ok);
    k.ws.close();
  });

  it('envoi complet : l’adresse signée sert une image en image/png (nosniff, sans attachment), un PDF en octet-stream et attachment', async () => {
    const k = await client(port);
    const img = await envoyer(k, 'capture.png', 'image/png', PNG);
    const pdf = await envoyer(k, 'note.pdf', 'application/pdf', PDF);
    const i = await obtenir(port, h(), img.adresse);
    assert.equal(i.code, 200);
    assert.equal(i.entetes['content-type'], 'image/png');
    assert.equal(i.entetes['x-content-type-options'], 'nosniff');
    assert.equal(i.entetes['content-disposition'], undefined);
    assert.match(String(i.entetes['content-security-policy']), /^sandbox allow-scripts;/);
    const p = await obtenir(port, h(), pdf.adresse);
    assert.equal(p.code, 200);
    assert.equal(p.entetes['content-type'], 'application/octet-stream');
    assert.equal(p.entetes['content-disposition'], 'attachment');
    assert.equal(p.entetes['x-content-type-options'], 'nosniff');
    // le fichier est sur le disque, en 600, dans un dossier en 700
    const dossier = join(etat, 'pieces', img.jour);
    assert.equal(statSync(dossier).mode & 0o777, 0o700);
    const f = readdirSync(dossier).find((x) => x.startsWith(`${img.id}-`)) ?? '';
    assert.equal(statSync(join(dossier, f)).mode & 0o777, 0o600);
    k.ws.close();
  });

  it('adresse expirée, signature faussée ou réécrite vers une autre pièce : 403 ; pièce inconnue ou inachevée : 404 sans autre indice', async () => {
    const k = await client(port);
    const a = await envoyer(k, 'a.png', 'image/png', PNG);
    const b = await envoyer(k, 'b.png', 'image/png', Buffer.concat([PNG, Buffer.from('b')]));
    const faussee = a.adresse.replace(/sig=(.)/, (_, x: string) => `sig=${x === 'A' ? 'B' : 'A'}`);
    assert.notEqual(faussee, a.adresse);
    assert.equal((await obtenir(port, h(), faussee)).code, 403);
    assert.equal((await obtenir(port, h(), a.adresse.replace(a.id, b.id))).code, 403); // signature d'une pièce, id d'une autre
    assert.equal((await obtenir(port, h(), a.adresse.replace(/exp=\d+/, `exp=${Date.now() - 1000}`))).code, 403);
    assert.equal((await obtenir(port, h(), a.adresse.replace(`/${a.id}`, '/..%2F..%2Fa'))).code, 403);
    assert.equal((await obtenir(port, { ...h(), Origin: 'null' }, a.adresse)).code, 403, 'une requête du cadre part avec Origin: null');
    assert.equal((await obtenir(port, { Host: 'evil.example' }, a.adresse)).code, 403);
    const inconnue = await cmd(k, 'piece_adresse', { id: 'f'.repeat(16), jour: a.jour });
    assert.ok(!inconnue.ok && /404/.test(inconnue.erreur.message));
    const d = await cmd(k, 'piece_debut', { nom: 'cours.png', type: 'image/png', taille: 10 });
    const inachevee = await cmd(k, 'piece_adresse', { id: idDe(d), jour: a.jour });
    assert.ok(!inachevee.ok);
    assert.equal(inachevee.erreur.message, inconnue.erreur.message, 'inconnue et inachevée : même réponse');
    k.ws.close();
  });

  it('SVG, type annoncé faux, extension inconnue, faux contenu et taille dépassée : refusés, rien sur le disque', async () => {
    const k = await client(port);
    const avant = readdirSync(join(etat, 'pieces')).flatMap((j) => readdirSync(join(etat, 'pieces', j))).sort();
    const refus = async (r: Promise<Extract<MessageServeur, { t: 'reponse' }>>, code: RegExp) => {
      const x = await r;
      assert.ok(!x.ok && code.test(x.erreur.message), JSON.stringify(x));
    };
    await refus(cmd(k, 'piece_debut', { nom: 'dessin.svg', type: 'image/svg+xml', taille: 10 }), /^415 .*SVG/);
    await refus(cmd(k, 'piece_debut', { nom: 'a.pdf', type: 'image/png', taille: 10 }), /^415 /);
    await refus(cmd(k, 'piece_debut', { nom: 'prog.exe', type: 'application/octet-stream', taille: 10 }), /^415 /);
    await refus(cmd(k, 'piece_debut', { nom: 'gros.png', type: 'image/png', taille: 25 * 2 ** 20 + 1 }), /^413 /);
    for (const [nom, type, contenu, motif] of [
      ['a.png', 'image/png', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), /SVG/],
      ['a.txt', 'text/plain', Buffer.from('<?xml version="1.0"?><svg/>'), /SVG/],
      ['a.png', 'image/png', Buffer.from('pas une image'), /correspond/],
    ] as const) {
      const d = await cmd(k, 'piece_debut', { nom, type, taille: contenu.length });
      const id = idDe(d);
      await refus(cmd(k, 'piece_morceau', { id, rang: 0, donnees: contenu.toString('base64') }), motif);
    }
    // morceau hors ordre, empreinte fausse
    const d = await cmd(k, 'piece_debut', { nom: 'a.png', type: 'image/png', taille: PNG.length });
    const id = idDe(d);
    await refus(cmd(k, 'piece_morceau', { id, rang: 1, donnees: PNG.toString('base64') }), /^409 .*hors ordre/);
    const e = await cmd(k, 'piece_debut', { nom: 'a.png', type: 'image/png', taille: PNG.length });
    const idE = idDe(e);
    assert.ok((await cmd(k, 'piece_morceau', { id: idE, rang: 0, donnees: PNG.toString('base64') })).ok);
    await refus(cmd(k, 'piece_fin', { id: idE, sha256: 'a'.repeat(64) }), /^400 .*empreinte/);
    const apres = readdirSync(join(etat, 'pieces')).flatMap((j) => readdirSync(join(etat, 'pieces', j))).sort();
    assert.deepEqual(apres, avant);
    k.ws.close();
  });

  it('nom hostile : le fichier ne vit que sous pieces/<jour>/<id>-<nom nettoyé>, rien n’est écrit ailleurs', async () => {
    const k = await client(port);
    const ailleurs = () => readdirSync(tmp, { recursive: true }).map(String).filter((f) => !f.startsWith(join('etat', 'pieces'))).sort();
    const avant = ailleurs();
    const dossier = join(etat, 'pieces');
    const ids: string[] = [];
    for (const brut of ['../../x.png', '..\\..\\y.png', 'a/b\\c.png', 'sauts\nde\rligne.png', '[ ]·z.png', '/etc/passwd.png']) {
      const f = await envoyer(k, brut, 'image/png', PNG);
      ids.push(f.id);
      const noms = readdirSync(join(dossier, f.jour)).filter((n) => n.startsWith(`${f.id}-`));
      assert.equal(noms.length, 1, `${JSON.stringify(brut)} : un seul fichier`);
      assert.match(noms[0], /^[0-9a-f]{16}-[^/\\\x00-\x1f[\]·]+\.png$/, JSON.stringify(brut));
      assert.ok(!noms[0].includes('..'), noms[0]);
      assert.ok((await cmd(k, 'piece_annuler', { id: f.id })).ok); // la borne des 10 pièces est celle de l'instance, partagée par les recettes
    }
    assert.deepEqual(ailleurs(), avant, 'rien d’écrit hors de pieces/');
    for (const j of readdirSync(dossier)) assert.ok(readdirSync(join(dossier, j)).every((n) => !ids.some((i) => n.includes(i))), 'rien ne reste de ces pièces');
    k.ws.close();
  });

  it('piece_fin avant le dernier morceau : 409 morceau manquant, ni .part ni fichier', async () => {
    const k = await client(port);
    const contenu = Buffer.concat([PNG, Buffer.alloc(32 * 1024 + 10 - PNG.length, 7)]); // deux morceaux
    const tout = () => readdirSync(join(etat, 'pieces')).flatMap((j) => readdirSync(join(etat, 'pieces', j))).sort();
    const avant = tout();
    const d = await cmd(k, 'piece_debut', { nom: 'deux.png', type: 'image/png', taille: contenu.length });
    assert.ok(d.ok, JSON.stringify(d));
    const id = idDe(d);
    assert.ok((await cmd(k, 'piece_morceau', { id, rang: 0, donnees: contenu.subarray(0, 32768).toString('base64') })).ok);
    const f = await cmd(k, 'piece_fin', { id, sha256: sha(contenu) });
    assert.ok(!f.ok && /^409 .*manquant/.test(f.erreur.message), JSON.stringify(f));
    assert.deepEqual(tout(), avant, 'ni .part ni fichier');
    const apres = await cmd(k, 'piece_morceau', { id, rang: 1, donnees: contenu.subarray(32768).toString('base64') });
    assert.ok(!apres.ok, 'l’envoi est effacé : le second morceau n’est plus accepté');
    k.ws.close();
  });
});

describe('lecteur de documents (gc-cockpit#65)', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-lecteur-'));
  const etat = join(tmp, 'etat');
  const R = join(tmp, 'racine');
  let c: Cockpit;
  let port: number;
  let n = 0;
  const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 5)]);
  const ecrire = (p: string, t: string | Buffer) => (mkdirSync(join(p, '..'), { recursive: true }), writeFileSync(p, t));
  before(async () => {
    mkdirSync(etat);
    ecrire(join(R, 'notes.md'), '# notes');
    ecrire(join(R, 'image.png'), PNG);
    ecrire(join(R, 'page.html'), '<!doctype html><p>x</p><script>1</script>');
    ecrire(join(R, 'doc.pdf'), '%PDF-1.4\n%essai');
    ecrire(join(R, '.env'), 'CLE=valeur');
    ecrire(join(R, 'jeton'), 'valeur');
    ecrire(join(tmp, 'dehors', 'hors.md'), 'hors');
    symlinkSync(join(tmp, 'dehors', 'hors.md'), join(R, 'lien.md'));
    symlinkSync(join(tmp, 'dehors'), join(R, 'dossier-sortie'));
    ({ c, port } = await lancer({ config: { modules: ['demo', 'documents', 'planches'], documents: { racines: [R] }, planches: { dossier: join(tmp, 'planches') } }, etat }));
  });
  after(() => {
    void c.arreter();
    rmSync(tmp, { recursive: true, force: true });
  });

  type Rep = Extract<MessageServeur, { t: 'reponse' }>;
  const cmd = async (k: Awaited<ReturnType<typeof client>>, nom: string, args: unknown): Promise<Rep> => {
    const id = `d${++n}`;
    k.envoyer({ t: 'commande', id, nom: `documents.${nom}`, args });
    return (await k.attendre((m) => m.t === 'reponse' && m.id === id, 5000)) as Rep;
  };
  const ok = (r: Rep) => {
    assert.ok(r.ok, JSON.stringify(r));
    return r.resultat as Record<string, unknown> | null;
  };
  const h = () => ({ Host: `localhost:${port}` });
  const adresse = async (k: Awaited<ReturnType<typeof client>>, fichier: string, variante: string) => {
    const o = ok(await cmd(k, 'ouvrir', { chemin: join(R, fichier) })) as { id: string };
    return (ok(await cmd(k, 'adresse', { id: o.id, variante })) as { adresse: string }).adresse;
  };

  it('sans bonjour, aucune commande du lecteur', async () => {
    const k = await client(port, { bonjour: false });
    k.envoyer({ t: 'commande', id: 'x', nom: 'documents.ouvrir', args: { chemin: join(R, 'notes.md') } });
    assert.equal((await k.fermeture).code, 1008);
    assert.deepEqual(k.recus, []);
  });

  it('ouvrir et resoudre : hors racine (`..`, absolu, lien symbolique) et sur un secret, rien, de bout en bout', async () => {
    const k = await client(port);
    assert.equal((ok(await cmd(k, 'ouvrir', { chemin: join(R, 'notes.md') })) as { nom: string }).nom, 'notes.md');
    for (const chemin of [join(R, '..', 'dehors', 'hors.md'), join(tmp, 'dehors', 'hors.md'), '/etc/hostname', join(R, 'lien.md'), join(R, 'dossier-sortie', 'hors.md'), join(R, '.env'), join(R, 'jeton'), join(R, 'absent.md'), '~/.bashrc']) {
      assert.equal(ok(await cmd(k, 'ouvrir', { chemin })), null, chemin);
    }
    assert.equal(ok(await cmd(k, 'ouvrir', { chemin: '../dehors/hors.md', cwd: R })), null, 'cwd + `..`');
    assert.equal(ok(await cmd(k, 'ouvrir', { chemin: 'hors.md', cwd: join(tmp, 'dehors') })), null, 'cwd forgé hors racine');
    const r = ok(await cmd(k, 'resoudre', { chemins: [join(R, 'notes.md'), join(R, '.env'), join(tmp, 'dehors', 'hors.md')] })) as unknown as { nom: string }[];
    assert.deepEqual(r.map((x) => x.nom), ['notes.md']);
    const arbre = ok(await cmd(k, 'arbre', { racine: 0 })) as { entrees: { nom: string }[] };
    assert.ok(arbre.entrees.some((e) => e.nom === 'notes.md'));
    assert.deepEqual(arbre.entrees.map((e) => e.nom).filter((x) => ['.env', 'jeton', 'lien.md', 'dossier-sortie'].includes(x)), [], 'l’arbre ne liste aucun secret ni lien qui sort');
    k.ws.close();
  });

  it('dossier (gc-cockpit#75) : hors racine, secret, lien qui sort : rien, de bout en bout ; la racine liste sans secret ni lien sortant', async () => {
    const k = await client(port);
    ecrire(join(R, 'sous', '.git', 'config'), 'x');
    ecrire(join(R, 'sous', 'ok.md'), 'x');
    for (const chemin of [join(tmp, 'dehors'), join(R, '..'), '/etc', '/', join(R, 'dossier-sortie'), join(R, 'sous', '.git'), join(R, 'notes.md'), join(R, 'absent'), '~']) {
      assert.equal(ok(await cmd(k, 'dossier', { chemin })), null, chemin);
    }
    assert.equal(ok(await cmd(k, 'dossier', { chemin: '../dehors', cwd: R })), null, 'cwd + `..`');
    const racine = ok(await cmd(k, 'dossier', { chemin: R })) as unknown as { fil: unknown[]; entrees: { nom: string }[] };
    assert.equal(racine.fil.length, 1);
    assert.ok(racine.entrees.some((e) => e.nom === 'sous'));
    assert.deepEqual(racine.entrees.map((e) => e.nom).filter((x) => ['.env', 'jeton', 'lien.md', 'dossier-sortie'].includes(x)), []);
    const sous = ok(await cmd(k, 'dossier', { chemin: join(R, 'sous') })) as unknown as { entrees: { nom: string }[] };
    assert.deepEqual(sous.entrees.map((e) => e.nom), ['ok.md']);
    const r = await cmd(k, 'dossier', { chemin: 'x'.repeat(5000) });
    assert.ok(!r.ok && r.erreur.code === 'schema');
    k.ws.close();
    const sans = await client(port, { bonjour: false });
    sans.envoyer({ t: 'commande', id: 'x', nom: 'documents.dossier', args: { chemin: R } });
    assert.equal((await sans.fermeture).code, 1008);
    assert.deepEqual(sans.recus, []);
  });

  it('schéma : chemin trop long, argument en trop, 21 chemins : refusés par le cœur, sans écho du chemin', async () => {
    const k = await client(port);
    for (const [nom, args] of [['ouvrir', { chemin: 'x'.repeat(5000) }], ['ouvrir', { chemin: 'a', en_trop: 1 }], ['resoudre', { chemins: Array(21).fill('a') }], ['adresse', { id: '../x', variante: 'brut' }], ['adresse', { id: 'a'.repeat(24), variante: 'inconnue' }]] as const) {
      const r = await cmd(k, nom, args);
      assert.ok(!r.ok && r.erreur.code === 'schema', `${nom} ${JSON.stringify(args).slice(0, 60)}`);
    }
    k.ws.close();
  });

  it('adresse signée : image, HTML et PDF servis sous la CSP du cadre (sandbox sans allow-same-origin, default-src none), sans CORS', async () => {
    const k = await client(port);
    for (const [fichier, variante] of [['image.png', 'brut'], ['page.html', 'html'], ['page.html', 'html-scripts'], ['doc.pdf', 'pdf']] as const) {
      const a = await adresse(k, fichier, variante);
      const r = await obtenir(port, h(), a);
      assert.equal(r.code, 200, `${fichier} ${variante}`);
      const csp = String(r.entetes['content-security-policy']);
      assert.match(csp, /^sandbox allow-scripts; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data:;/, csp);
      assert.ok(!csp.includes('allow-same-origin'), csp);
      assert.equal(r.entetes['access-control-allow-origin'], undefined, 'aucun en-tête CORS');
      assert.equal(r.entetes['x-content-type-options'], 'nosniff');
    }
    k.ws.close();
  });

  it('adresse expirée, signature fausse ou d’un autre module, Origin: null, Host étranger : 403', async () => {
    const k = await client(port);
    const a = await adresse(k, 'image.png', 'brut');
    assert.equal((await obtenir(port, h(), a)).code, 200);
    assert.equal((await obtenir(port, h(), a.replace(/exp=\d+/, `exp=${Date.now() - 1000}`))).code, 403, 'expirée');
    assert.equal((await obtenir(port, h(), a.replace(/sig=(.)/, (_, x: string) => `sig=${x === 'A' ? 'B' : 'A'}`))).code, 403, 'signature fausse');
    assert.equal((await obtenir(port, h(), a.replace('/cadre/documents/', '/cadre/planches/'))).code, 403, 'signature d’un autre module');
    assert.equal((await obtenir(port, { ...h(), Origin: 'null' }, a)).code, 403, 'une requête du cadre part avec Origin: null');
    assert.equal((await obtenir(port, { Host: 'evil.example' }, a)).code, 403);
    assert.equal((await obtenir(port, h(), a.replace(/\/v\/[0-9a-f]+\//, '/v/..%2F..%2Fa/'))).code, 403);
    k.ws.close();
  });

  it('une adresse émise reste soumise à la liste des secrets : fichier remplacé ou renommé après l’émission → 404', async () => {
    const k = await client(port);
    ecrire(join(R, 'mobile.png'), PNG);
    const a = await adresse(k, 'mobile.png', 'brut');
    assert.equal((await obtenir(port, h(), a)).code, 200);
    renameSync(join(R, 'mobile.png'), join(R, 'token-mobile.png'));
    symlinkSync(join(R, 'token-mobile.png'), join(R, 'mobile.png'));
    assert.equal((await obtenir(port, h(), a)).code, 404, 'lien vers un secret');
    k.ws.close();
  });

  it('Origin étrangère à l’ouverture de la WebSocket : refusée', async () => {
    assert.equal(await ouverture(port, { Host: `localhost:${port}`, Origin: 'http://evil.example' }), 403);
    assert.equal(await ouverture(port, { Host: `localhost:${port}`, Origin: 'null' }), 403);
  });

  it('liste vide : le lecteur est inactif, ouvrir rend null, résoudre rend rien', async () => {
    const vide = await lancer({ config: { modules: ['demo', 'documents'] }, etat });
    try {
      const k = await client(vide.port);
      assert.equal(ok(await cmd(k, 'ouvrir', { chemin: join(R, 'notes.md') })), null);
      assert.deepEqual(ok(await cmd(k, 'resoudre', { chemins: [join(R, 'notes.md')] })), []);
      assert.equal(ok(await cmd(k, 'arbre', { racine: 0 })), null);
      assert.deepEqual(ok(await cmd(k, 'racines', {})), []);
      k.ws.close();
    } finally {
      await vide.c.arreter();
    }
  });
});

// Recettes 8 et 9 de « Plusieurs projets et plusieurs maires » (gc-cockpit#96) : une config de projets fautive est refusée au démarrage
// (la clé est ignorée, l'erreur est affichée, le cœur démarre sur une instance sans `projets`) et à chaud (l'ancienne config reste en
// vigueur), sans jamais citer une valeur. Noms factices ; un jeton planté dans chaque config vérifie le silence.
describe('projets : refus des configs fautives (recettes 8 et 9 de la conception, #96)', () => {
  const SECRET = 'SECRET-0123456789';
  const bonne = () => ({
    projets: [
      { id: 'projet-a', maires: [{ id: 'maire-1', modele: 'mayor-1', city: 'ville-x', tmux: `/chemin/${SECRET}` }, { id: 'maire-2', modele: 'mayor-2', city: 'ville-x' }], rigs: ['rig-a'], sources: [{ nom: 'tickets-a' }], racines: ['/chemin/docs-a'] },
      { id: 'projet-b', maires: [{ id: 'maire-3', modele: 'mayor-3', city: 'ville-x' }], rigs: ['rig-b'] },
    ],
  });
  type Config = ReturnType<typeof bonne> & Record<string, unknown>;
  const maire = (c: Config, p: number, m: number) => c.projets[p]!.maires[m] as Record<string, unknown>;
  // [intitulé, modification de la config, texte d'erreur attendu]
  const refus: [string, (c: Config) => void, string][] = [
    ['recette 8 : deux maires du même triplet (api, city, modele)', (c) => { maire(c, 1, 0).modele = 'mayor-1'; }, ERREURS.session],
    ['recette 8 : api différentes entre maires', (c) => { maire(c, 1, 0).api = `http://127.0.0.1:1/${SECRET}`; }, ERREURS.villes],
    ['recette 8 : city différentes entre maires', (c) => { maire(c, 1, 0).city = `ville-${SECRET}`; }, ERREURS.villes],
    ['recette 8 : ids de maire en double dans un projet', (c) => { maire(c, 0, 1).id = 'maire-1'; }, ERREURS.idMaireDouble],
    ['recette 8 : ids de projet en double', (c) => { c.projets[1]!.id = 'projet-a'; }, ERREURS.idProjetDouble],
    ['recette 8 : projet sans maire', (c) => { c.projets[1]!.maires = []; }, ERREURS.maires],
    ['recette 8 : rig dans deux projets', (c) => { c.projets[1]!.rigs = ['rig-a']; }, ERREURS.rigDouble],
    ['recette 8 : projet nommé citer', (c) => { c.projets[1]!.id = 'citer'; }, ERREURS.reserve],
    ['recette 8 : projet nommé taches', (c) => { c.projets[1]!.id = 'taches'; }, ERREURS.reserve],
    ['recette 9 : `maire` et `projets` ensemble', (c) => { c.maire = { tmux: `/chemin/${SECRET}` }; }, ERREURS.exclusionMaire],
    ['recette 9 : `tickets.sources` avec `projets`', (c) => { c.tickets = { sources: [{ nom: `s-${SECRET}` }] }; }, ERREURS.exclusionSources],
    ['recette 9 : `documents.racines` avec `projets`', (c) => { c.documents = { racines: [`/chemin/${SECRET}`] }; }, ERREURS.exclusionRacines],
  ];
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-securite-projets-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const vue = (c: Cockpit) => c.bus.lire('coeur.config') as ConfigVue;
  const attendre = async (ok: () => boolean) => {
    for (const fin = Date.now() + 8000; !ok(); await new Promise((r) => setTimeout(r, 25))) assert.ok(Date.now() < fin, 'état attendu non atteint');
  };

  it('au démarrage : la clé est ignorée, une seule erreur du texte attendu, aucune valeur, le cœur démarre sans `projets`', async () => {
    for (const [nom, modifier, attendu] of refus) {
      const config = bonne() as Config;
      modifier(config);
      const { c } = await lancer({ config: { modules: [], ...config } });
      try {
        await attendre(() => c.bus.lire('coeur.config') !== undefined);
        const v = vue(c);
        assert.deepEqual((v.projets ?? []).map((p) => p.id), ['principal'], nom);
        assert.equal(v.erreurs.length, 1, nom);
        assert.ok(v.erreurs[0]!.startsWith('config invalide au démarrage'), nom);
        assert.ok(v.erreurs[0]!.includes(attendu), `${nom} : ${v.erreurs[0]}`);
        assert.ok(!JSON.stringify(v).includes(SECRET), `${nom} : une valeur de la config est dans la trame`);
      } finally {
        await c.arreter();
      }
    }
  });

  it('à chaud : l’ancienne config reste en vigueur, l’erreur est affichée, aucune valeur', async () => {
    const fichier = join(tmp, 'config.json');
    writeFileSync(fichier, JSON.stringify({ modules: [], ...bonne() }));
    const { c } = await lancer({ config: { modules: [], ...bonne() }, fichierConfig: fichier, veille: true });
    try {
      await attendre(() => c.bus.lire('coeur.config') !== undefined);
      assert.deepEqual(vue(c).projets?.map((p) => p.id), ['projet-a', 'projet-b']);
      for (const [nom, modifier, attendu] of refus) {
        const config = bonne() as Config;
        modifier(config);
        writeFileSync(fichier, JSON.stringify({ modules: [], ...config }));
        await attendre(() => vue(c).erreurs.some((e) => e.includes(attendu)));
        const v = vue(c);
        assert.deepEqual(v.projets?.map((p) => p.id), ['projet-a', 'projet-b'], `${nom} : l'ancienne config doit rester`);
        assert.deepEqual(v.erreurs, [`config illisible, l'ancienne reste en vigueur : ${attendu}`], nom);
        assert.ok(!JSON.stringify(v).includes(SECRET), `${nom} : une valeur de la config est dans la trame`);
        // retour à la config bonne : l'erreur disparaît avant le cas suivant (deux cas peuvent porter le même texte)
        writeFileSync(fichier, JSON.stringify({ modules: [], ...bonne() }));
        await attendre(() => vue(c).erreurs.length === 0);
      }
    } finally {
      await c.arreter();
    }
  });
});

// AC-28, BR-12, BR-20 (#95) : les vues à projets (City, Tickets, Documents) sur une config à deux projets, deux maires avec `tmux` et
// `acces`, deux sources de forge aux jetons distincts. Rien de ce qu'elles publient (sujets, états des sources, réponses des commandes
// de lecture, journal) ne contient un jeton, le chemin d'un fichier de jeton, un socket ni une commande d'accès ; City et Tickets
// ne publient aucun chemin absolu de rig ni de racine ; Documents garde seulement les chemins sous ses racines qu'il donnait déjà (A-6).
// Faux Gas City et fausse forge sur la boucle locale, valeurs inventées, aucune instance réelle.
describe('vues à projets : rien de sensible ne passe (#95)', () => {
  const JETON_A = 'JETON-A-0123456789abcdef';
  const JETON_B = 'JETON-B-fedcba9876543210';
  const SOCKET = '/chemin/factice/SOCKET-tmux-maire-1';
  const ACCES = '/chemin/factice/bin/ACCES-conteneur';
  const ARG_ACCES = 'ARGUMENT-ACCES-pod-secret';
  const RIG_A1 = '/chemin/factice/atelier/rig-a1';
  const RIG_B = '/chemin/factice/atelier/rig-b';
  const VILLE = '/chemin/factice/ville';
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-securite-vues-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const attendre = async (ok: () => boolean, ms = 15_000) => {
    for (const fin = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 25))) assert.ok(Date.now() < fin, 'état attendu non atteint');
  };
  const ecoute = (srv: ReturnType<typeof createServer>) => new Promise<number>((ok) => srv.listen(0, '127.0.0.1', () => ok((srv.address() as AddressInfo).port)));

  it('City, Tickets et Documents ne publient ni jeton, ni chemin de jeton, ni socket, ni commande d’accès, ni chemin de rig ou de racine', async () => {
    // faux Gas City : une city, deux rigs de chemins absolus, une session ; le reste rend une liste vide ; GET seulement
    const routes: Record<string, unknown> = {
      '/v0/cities': { items: [{ name: 'essai', running: true }] },
      '/v0/city/essai/status': { name: 'essai', path: VILLE, uptime_sec: 60, agents: { running: 1, total: 1 }, work: { in_progress: 0 }, rig_details: [{ name: 'rig-a1', path: RIG_A1, suspended: false }, { name: 'rig-b', path: RIG_B, suspended: false }] },
      '/v0/city/essai/sessions': { items: [{ id: 's1', title: 'rig-a1/ouvrier-1', running: true, activity: 'idle', work_dir: RIG_A1, created_at: '2026-11-01T10:00:00Z' }] },
    };
    const methodesGc: string[] = [];
    const gc = createServer((req, rep) => {
      methodesGc.push(req.method ?? '');
      rep.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(routes[req.url ?? ''] ?? { items: [] }));
    });
    // fausse forge : note chaque requête (méthode, chemin, jeton) ; ne rend jamais de ticket
    const vus: { methode: string; url: string; jeton: string | undefined }[] = [];
    const forge = createServer((req: IncomingMessage, rep) => {
      vus.push({ methode: req.method ?? '', url: req.url ?? '', jeton: req.headers['private-token'] as string | undefined });
      rep.writeHead(200, { 'content-type': 'application/json' }).end('[]');
    });
    const portGc = await ecoute(gc);
    const portForge = await ecoute(forge);
    const fichierA = join(tmp, 'jeton-a');
    const fichierB = join(tmp, 'jeton-b');
    writeFileSync(fichierA, `${JETON_A}\n`, { mode: 0o600 });
    writeFileSync(fichierB, `${JETON_B}\n`, { mode: 0o600 });
    const racine = join(tmp, 'docs-a');
    mkdirSync(racine);
    writeFileSync(join(racine, 'note.md'), '# note factice\n');
    const lignes: string[] = [];
    const api = `http://127.0.0.1:${portGc}`;
    const url = `http://127.0.0.1:${portForge}`;
    const maire = (id: string, plus: Record<string, unknown> = {}) => ({ id, api, city: 'essai', modele: `mayor-${id}`, ...plus });
    const { c, port } = await lancer({
      config: {
        modules: ['city', 'tickets', 'documents'],
        city: { api, city: 'essai', etat_cadence: 1 },
        projets: [
          {
            id: 'projet-a',
            nom: 'Projet A',
            maires: [maire('maire-1', { tmux: SOCKET, acces: [ACCES, ARG_ACCES] }), maire('maire-2', { tmux: `${SOCKET}-2` })],
            rigs: ['rig-a1'],
            sources: [{ nom: 'tickets-a', type: 'gitlab', url, jeton: fichierA, groupes: ['groupe-a'], cadence: 0, plancher: 0 }],
            racines: [racine],
          },
          {
            id: 'projet-b',
            nom: 'Projet B',
            maires: [maire('maire-3', { acces: [ACCES, 'exec', ARG_ACCES] })],
            rigs: ['rig-b'],
            sources: [{ nom: 'tickets-b', type: 'gitlab', url, jeton: fichierB, groupes: ['groupe-b'], cadence: 0, plancher: 0 }],
          },
        ],
      } as never,
      journal: (m) => lignes.push(m),
    });
    const regard = await client(port); // la page est regardée : le cœur relève les sources
    try {
      const noms = () => c.bus.noms().filter((n) => /^(city|tickets|documents)\./.test(n));
      const etats = () => c.registre.etatsSources().filter((e) => /^(city|tickets)\./.test(e.nom));
      await attendre(() => ['city.etat', 'tickets.vue', 'tickets.tickets-a', 'tickets.tickets-b'].every((n) => etats().some((e) => e.nom === n && e.etat === 'ok')));
      await attendre(() => c.bus.lire('tickets.donnees') !== undefined);
      // des gestes de lecture de Documents : les racines, l'arbre d'une racine, la résolution d'un chemin
      const racines = (await c.registre.commande('documents.racines', {})) as { chemin: string; projet: string }[];
      const liste = await c.registre.commande('documents.arbre', { racine: 0 });
      const resolus = await c.registre.commande('documents.resoudre', { chemins: [join(racine, 'note.md')], session: 's1' }); // publie `documents.recents`
      assert.ok(c.bus.lire('documents.recents') !== undefined, 'documents.recents publié');
      assert.deepEqual(racines.map((r) => r.projet), ['projet-a'], 'Documents garde la racine de son projet');
      const publie = {
        sujets: Object.fromEntries(noms().map((n) => [n, c.bus.lire(n)])),
        sources: c.bus.lire('coeur.sources'),
        config: c.bus.lire('coeur.config'),
        racines,
        liste,
        resolus,
        journal: lignes,
      };
      const interdits: [string, string][] = [
        ['jeton A', JETON_A], ['jeton B', JETON_B], ['chemin du fichier de jeton A', fichierA], ['chemin du fichier de jeton B', fichierB],
        ['socket du maire', SOCKET], ['commande d’accès', ACCES], ['argument de la commande d’accès', ARG_ACCES],
      ];
      const texte = JSON.stringify(publie);
      for (const [quoi, valeur] of interdits) assert.ok(!texte.includes(valeur), `${quoi} publié`);
      // City et Tickets : aucun chemin absolu de rig, de la city ni de racine de documents
      const seuls = JSON.stringify({ city: Object.entries(publie.sujets).filter(([n]) => n.startsWith('city.')), tickets: Object.entries(publie.sujets).filter(([n]) => n.startsWith('tickets.')) });
      // la recette n'est pas vide : les vues portent bien les rigs (par leur nom) et leurs projets
      assert.ok(seuls.includes('rig-a1') && seuls.includes('projet-a') && seuls.includes('projet-b'), 'City et Tickets publient les noms de rig et les projets');
      for (const chemin of [RIG_A1, RIG_B, racine]) assert.ok(!seuls.includes(chemin), `chemin ${chemin.replace(tmp, '<tmp>')} publié par City ou Tickets`);
      // Documents : les chemins sous ses racines, ceux qu'il donnait déjà ; jamais autre chose
      assert.ok(racines.every((r) => r.chemin.startsWith(racine.slice(0, racine.lastIndexOf('/')))), 'Documents ne rend que le chemin de ses racines');
      // BR-20 : GET seulement ; chaque jeton ne part que vers sa source (groupe-a : jeton A, groupe-b : jeton B), jamais l'autre
      assert.ok(vus.length >= 2 && vus.every((v) => v.methode === 'GET'), 'la forge ne reçoit que des GET');
      assert.ok(vus.filter((v) => v.url.includes('groupe-a')).every((v) => v.jeton === JETON_A) && vus.some((v) => v.url.includes('groupe-a')), 'la source du projet A n’envoie que son jeton');
      assert.ok(vus.filter((v) => v.url.includes('groupe-b')).every((v) => v.jeton === JETON_B) && vus.some((v) => v.url.includes('groupe-b')), 'la source du projet B n’envoie que son jeton');
      assert.ok(methodesGc.length > 0 && methodesGc.every((m) => m === 'GET'), 'City ne fait que des GET');
    } finally {
      regard.ws.close();
      await c.arreter();
      gc.closeAllConnections();
      gc.close();
      forge.closeAllConnections();
      forge.close();
    }
  });
});

// ── Plusieurs maires (#93) : recettes 1 à 7, 11 et 12 de « Plusieurs projets et plusieurs maires » ─────────────────────────────
// Le vrai cœur, le vrai module maire (son processus), deux projets et trois maires factices (`projet-a/maire-1`, `projet-a/maire-2`,
// `projet-b/maire-3`), UN faux tmux enregistreur (script bash en tête du PATH ; il note le socket de chaque appel : fixtures-plusieurs.ts)
// et un faux Gas City `node:http`. Jamais le tmux, la city ni la session d'un vrai maire ; `HOME` temporaire, sans variables XDG.
// Un faux tmux voit passer aussi les appels qui ne font que lire (`capture-pane`, `list-sessions`…, les minuteries du module) : les
// recettes ne comptent que ceux qui TAPENT (`send-keys`, `load-buffer`, `paste-buffer`) et les `POST` vers Gas City.
const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const M3 = 'projet-b/maire-3';
const SESSION: Record<string, string> = { [M1]: 'projet-a.maire-1', [M2]: 'projet-a.maire-2', [M3]: 'projet-b.maire-3' };
const SID: Record<string, string> = { [M1]: 's-1', [M2]: 's-2', [M3]: 's-3' };
const MODELE: Record<string, string> = { [M1]: 'mayor-1', [M2]: 'mayor-2', [M3]: 'mayor-3' };
const sujetDe = (base: string, id: string) => `maire.${base}.${id.replace('/', '.')}`;
const ECRITURES = new Set(['send-keys', 'load-buffer', 'paste-buffer']);

type Reponse = Extract<MessageServeur, { t: 'reponse' }>;
type Client = Awaited<ReturnType<typeof client>>;
let numeroCmd = 0;
const commande = async (k: Client, nom: string, args: unknown): Promise<Reponse> => {
  const id = `m${++numeroCmd}`;
  k.envoyer({ t: 'commande', id, nom: `maire.${nom}`, args });
  return (await k.attendre((m) => m.t === 'reponse' && m.id === id, 10_000)) as Reponse;
};
const attendreVrai = async (ok: () => boolean, quoi: string, ms = 12_000): Promise<void> => {
  for (const fin = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < fin, `attente vaine : ${quoi}`);
};
const dernierEtat = (k: Client, sujet: string): unknown => {
  const r = [...k.recus].reverse().find((x) => x.t === 'etat' && x.sujet === sujet);
  return r?.t === 'etat' ? r.valeur : undefined;
};
// Le journal brut du faux tmux : [socket, commande, ...args] pour chaque appel, dans l'ordre.
const brutTmux = (tmux: FauxTmux): string[][] =>
  readFileSync(join(tmux.etat, 'journal'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(US).slice(2));
const sansEgal = (t: string | undefined) => t?.replace(/^=/, '');
// Variables d'environnement d'un essai : le faux tmux en tête du PATH, `HOME` à part, aucune variable XDG (le processus du module
// les hérite au moment où le cœur le lance).
function poserEnv(tmux: FauxTmux, home: string): () => void {
  const posees: Record<string, string | undefined> = { ...tmux.env(), HOME: home };
  for (const k of ['XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME']) posees[k] = undefined;
  const ancien: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(posees)) {
    ancien[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return () => {
    for (const [k, v] of Object.entries(ancien)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}
// Un maire factice : sa config (gabarit, socket et dossiers à lui) et ses fichiers d'état (crochet « travail », transcript d'une ligne).
function maireFactice(tmp: string, tmux: FauxTmux, gc: FauxGasCity, identite: string, o: { acces?: string[] } = {}): Record<string, unknown> {
  const id = identite.split('/')[1]!;
  const base = join(tmp, id);
  const transcripts = join(base, 'projets');
  mkdirSync(join(base, 'crochets'), { recursive: true });
  mkdirSync(transcripts, { recursive: true });
  const transcript = join(transcripts, 't.jsonl');
  writeFileSync(transcript, JSON.stringify({ uuid: `t-${id}`, type: 'assistant', timestamp: '2026-11-01T10:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'bonjour' }] } }) + '\n');
  writeFileSync(join(base, 'crochets', `etat-${SID[identite]}.json`), JSON.stringify({ etat: 'travail', transcript }));
  tmux.session(SESSION[identite]!, { gabarit: MODELE[identite]!, id: SID[identite]! });
  return {
    id,
    api: gc.api,
    city: 'essai',
    modele: MODELE[identite],
    tmux: tmux.socket(id),
    crochets: join(base, 'crochets'),
    transcripts,
    historique: join(base, 'historique.jsonl'),
    sessions: join(base, 'sessions'),
    ...(o.acces && { acces: o.acces }),
  };
}

describe('plusieurs maires (#93) : recettes 1 à 7 et journal', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-maires-'));
  const etat = join(tmp, 'etat');
  const tmux = creerFauxTmux(tmp);
  const lignes: string[] = [];
  const journalAcces = join(tmp, 'acces-maire-1.log');
  let gc: FauxGasCity;
  let c: Cockpit;
  let k: Client;
  let rendre: () => void;
  let horloge: ReturnType<typeof preparerModuleHorloge>;
  const socket = (m: string) => tmux.socket(m.split('/')[1]!);
  const repere = () => brutTmux(tmux).length;
  const ecritures = (depuis: number) => brutTmux(tmux).slice(depuis).filter((a) => ECRITURES.has(a[1]!));
  const ecran = (m: string, contenu: string) => tmux.ecran(contenu, SESSION[m]);
  const vueOuverte = (m: string) => (dernierEtat(k, sujetDe('ecran', m)) as { ouvert?: boolean } | undefined)?.ouvert === true;
  // #110 : la forme publiée de la vue d'un maire (« reconnue » ou « inconnue »), undefined si elle est fermée.
  const formeVue = (m: string) => (dernierEtat(k, sujetDe('ecran', m)) as { forme?: string } | undefined)?.forme;
  // #110 : l'écran du maire passe, vue déjà ouverte, à une forme inconnue (sans pied d'aide) : la vue reste ouverte et se republie aussitôt.
  const versFormeInconnue = async (m: string) => {
    ecran(m, E.SANS_PIED);
    await attendreVrai(() => vueOuverte(m) && formeVue(m) === 'inconnue', `la vue de ${m} est ouverte sur une forme inconnue`);
  };
  const question = (m: string, id: string) => {
    const fichier = join(tmp, m.split('/')[1]!, 'crochets', `question-${SID[m]}.json`);
    writeFileSync(fichier, JSON.stringify({ id, ts: new Date().toISOString(), input: { questions: [{ question: 'Laquelle ?', header: '', multiSelect: false, options: [{ label: 'Option A', description: '' }, { label: 'Option B', description: '' }] }] } }));
    return () => rmSync(fichier, { force: true });
  };
  // Tous les terminaux au repos, aucune question, aucune vue d'écran ouverte.
  const repos = async () => {
    tmux.ecran(E.SAISIE);
    for (const m of [M1, M2, M3]) {
      ecran(m, E.SAISIE);
      rmSync(join(tmp, m.split('/')[1]!, 'crochets', `question-${SID[m]}.json`), { force: true });
    }
    await attendreVrai(() => ![M1, M2, M3].some(vueOuverte), 'plus aucune vue d’écran ouverte');
  };
  // Un `interrompre` qui réussit : avance l'horloge injectée jusqu'à l'état observé « délai écoulé » (le module l'accepte).
  const interrompre = async (m: string): Promise<Reponse> => {
    for (const fin = Date.now() + 10_000; ; await new Promise((r) => setTimeout(r, 100))) {
      const r = await commande(k, 'interrompre', { maire: m });
      if (r.ok || !/interruption déjà envoyée/.test(r.erreur.message) || Date.now() > fin) return r;
      horloge.avancer();
    }
  };
  const refus = (r: Reponse, attendu: RegExp, quoi: string) => {
    assert.ok(!r.ok, `${quoi} : accepté (${JSON.stringify(r)})`);
    if (!r.ok) assert.match(r.erreur.message, attendu, quoi);
  };

  before(async () => {
    mkdirSync(etat, { recursive: true });
    mkdirSync(join(tmp, 'home'));
    gc = await creerFauxGasCity({ sessions: { 'mayor-1': { id: 's-1' }, 'mayor-2': { id: 's-2' }, 'mayor-3': { id: 's-3' } }, racine: join(tmp, 'city') });
    horloge = preparerModuleHorloge(tmp);
    rendre = poserEnv(tmux, join(tmp, 'home'));
    // maire-1 passe par une commande d'accès (EX-006) : un script qui note ses arguments puis lance la commande qui le suit.
    const acces = join(tmp, 'acces-maire-1');
    writeFileSync(acces, `#!/bin/bash\nprintf '%s\\n' "$*" >> '${journalAcces}'\nexec "$@"\n`);
    chmodSync(acces, 0o755);
    const m = (id: string, o = {}) => maireFactice(tmp, tmux, gc, id, o);
    const { c: coeur, port } = await lancer({
      config: { modules: ['maire'], projets: [{ id: 'projet-a', maires: [m(M1, { acces: [acces] }), m(M2)] }, { id: 'projet-b', maires: [m(M3)] }] },
      etat, chemins: [horloge.chemins, join(RACINE, 'modules')],
      journal: (l) => lignes.push(l),
    });
    c = coeur;
    k = await client(port);
    for (const id of [M1, M2, M3]) for (const base of ['etat', 'ecran']) k.envoyer({ t: 'abonner', sujet: sujetDe(base, id) });
    await attendreVrai(() => [M1, M2, M3].every((id) => (dernierEtat(k, sujetDe('etat', id)) as { sid?: string } | undefined)?.sid === SID[id]), 'les trois maires ont trouvé leur session');
    tmux.ecran(E.SAISIE);
  });
  after(async () => {
    k?.ws.close();
    await c?.arreter();
    await gc?.ferme();
    rendre?.();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('les trois maires sont chargés : une identité, un socket et une session chacun, `maire.maires` sans chemin ni socket', async () => {
    k.envoyer({ t: 'abonner', sujet: 'maire.maires' });
    const liste = (await k.attendre((m) => m.t === 'etat' && m.sujet === 'maire.maires')) as Extract<MessageServeur, { t: 'etat' }>;
    assert.deepEqual((liste.valeur as { projets: { id: string; maires: { id: string }[] }[] }).projets.map((p) => [p.id, p.maires.map((x) => x.id)]), [['projet-a', [M1, M2]], ['projet-b', [M3]]]);
    const texte = JSON.stringify(liste.valeur);
    for (const interdit of [tmp, '.sock', 'mayor-', 'tmux', gc.api, 'acces-maire']) assert.ok(!texte.includes(interdit), `maire.maires ne porte pas « ${interdit} »`);
    for (const id of [M1, M2, M3]) assert.ok(brutTmux(tmux).some((a) => a[0] === socket(id)), `${id} parle à son socket`);
  });

  // Recette 1 (EX-001, AC-001, AC-009) : tout geste vers maire-1 reste chez maire-1.
  it('recette 1 : envoyer, interrompre, touches, annuler_claude et modifier_claude vers maire-1 ne touchent rien chez maire-2 ni maire-3', async () => {
    await repos();
    ecran(M2, E.MODEL); // écran interactif ouvert chez maire-2
    ecran(M3, E.QUESTION); // question ouverte chez maire-3
    const oterQuestion = question(M3, 'q-3');
    try {
      await attendreVrai(() => vueOuverte(M2), 'écran interactif de maire-2 ouvert');
      // prouvait (#93) : la vue d'un écran à pied reconnu ouverte chez maire-2 ne laisse rien partir vers lui / prouve (#110) : même chose quand
      // cet écran est de forme inconnue (sans pied d'aide), ouvert lui aussi.
      await versFormeInconnue(M2);
      const d = repere();
      const [vus, soumis] = [gc.vus.length, gc.soumis.length];
      ecran(M1, E.ENQUETE);
      const e = await commande(k, 'envoyer', { maire: M1, message: 'message pour le maire un' });
      assert.ok(e.ok, JSON.stringify(e));
      ecran(M1, E.TOUR_EN_COURS);
      const i = await interrompre(M1);
      assert.ok(i.ok, JSON.stringify(i));
      ecran(M1, E.MODEL);
      await attendreVrai(() => vueOuverte(M1), 'écran interactif de maire-1 ouvert');
      const t = await commande(k, 'touches', { maire: M1, touche: 'Down' });
      assert.ok(t.ok, JSON.stringify(t));
      ecran(M1, E.SAISIE);
      refus(await commande(k, 'annuler_claude', { maire: M1, id: 'c1-0123abcd' }), /^404 élément de la file introuvable/, 'annuler_claude');
      refus(await commande(k, 'modifier_claude', { maire: M1, id: 'c1-0123abcd' }), /^404 élément de la file introuvable/, 'modifier_claude');
      const frappes = ecritures(d);
      assert.ok(frappes.some((a) => a[1] === 'paste-buffer') && frappes.some((a) => a.includes('Escape')) && frappes.some((a) => a.includes('Down')), `gestes vus : ${frappes.map((a) => a[1]).join(', ')}`);
      for (const a of frappes) {
        assert.equal(a[0], socket(M1), `${a.slice(1).join(' ')} est parti sur un autre socket que celui de maire-1`);
        const cible = sansEgal(a[a.indexOf('-t') + 1]);
        if (a.includes('-t')) assert.equal(cible, SESSION[M1], `cible de ${a[1]}`);
      }
      assert.deepEqual(tmux.recu(SESSION[M2]!), [], 'rien n’est collé chez maire-2');
      assert.deepEqual(tmux.recu(SESSION[M3]!), [], 'rien n’est collé chez maire-3');
      assert.deepEqual(tmux.recu(SESSION[M1]!), ['message pour le maire un']);
      const posts = gc.vus.slice(vus).filter((v) => v.startsWith('POST'));
      assert.ok(posts.every((v) => v.includes('/session/s-1/')), `POST vers Gas City : ${posts.join(', ')}`);
      assert.ok(gc.soumis.slice(soumis).every((x) => x.sid === 's-1'));
    } finally {
      oterQuestion();
    }
  });

  // Recette 2 (EX-002, BR-002) : une identité fautive ou inconnue ne lance rien et ne laisse pas de trace.
  it('recette 2 : identité vide, avec `..`, avec `/` en trop, en majuscules, de 200 caractères, inconnue : refusée, rien de tapé, aucune trace de la valeur', async () => {
    await repos();
    const temoin = 'temoin-9f2';
    const fautives: unknown[] = ['', '..', 'projet-a/../maire-1', 'projet-a/maire-1/x', 'PROJET-A/MAIRE-1', `projet-a/maire-1-${temoin}-${'x'.repeat(200)}`, 'projet-a/maire-1\n', 'projet-a.maire-1', 7, ['projet-a/maire-1'], { id: M1 }];
    const inconnues = [`projet-zz/${temoin}`, 'projet-c/maire-9', 'projet-a/maire-9', 'projet-a/maire-3', 'projet-b/maire-1', 'principal/maire'];
    const sans: [string, Record<string, unknown>][] = [
      ['envoyer', { message: 'bonjour' }], ['repondre', { id: 'q1', answers: [{ option: 0 }] }], ['approuver', { action: 'allow' }], ['commandes', {}],
      ['modifier', { id: 'e1', message: 'autre' }], ['retirer', { id: 'e1' }], ['annuler_claude', { id: 'c1-0123abcd' }], ['modifier_claude', { id: 'c1-0123abcd' }],
      ['interrompre', {}], ['touches', { touche: 'Up' }], ['geste', { nom: 'fond' }], ['relancer', {}], ['historique', {}], ['sous_agent', { id: 'agent-1' }], ['precedents', { avant: 1 }], ['image_adresse', { cle: 'x-0' }],
    ];
    const d = repere();
    const [vus, nLignes] = [gc.vus.length, lignes.length];
    for (const [nom, args] of sans) {
      for (const maire of fautives) {
        const r = await commande(k, nom, { ...args, maire });
        assert.ok(!r.ok && r.erreur.code === 'schema', `${nom} ${JSON.stringify(maire).slice(0, 40)} : ${JSON.stringify(r).slice(0, 160)}`);
        assert.ok(!JSON.stringify(r).includes(temoin), `${nom} : le refus recopie la valeur`);
      }
      for (const maire of inconnues) {
        const r = await commande(k, nom, { ...args, maire });
        refus(r, /^404 maire inconnu$/, `${nom} ${maire.slice(0, 30)}`);
        assert.ok(!JSON.stringify(r).includes('maire-9') && !JSON.stringify(r).includes(temoin), `${nom} : le refus recopie la valeur`);
      }
    }
    assert.deepEqual(ecritures(d), [], 'aucune frappe, aucun collage');
    assert.deepEqual(gc.vus.slice(vus).filter((v) => v.startsWith('POST')), [], 'aucun POST vers Gas City');
    assert.ok(!lignes.slice(nLignes).some((l) => l.includes(temoin) || l.includes('maire-9')), 'le journal ne contient aucune valeur d’identité inconnue');
  });

  // Recette 3 (EX-003, BR-003, D-4) : avec plusieurs maires, le champ `maire` est obligatoire ; avec un seul, il reste facultatif.
  it('recette 3 : sans `maire`, chacune des seize commandes est refusée (rien d’exécuté) ; avec un seul maire configuré, la même commande passe', async () => {
    await repos();
    const sans: [string, Record<string, unknown>][] = [
      ['envoyer', { message: 'bonjour' }], ['repondre', { id: 'q1', answers: [{ option: 0 }] }], ['approuver', { action: 'allow' }], ['commandes', {}],
      ['modifier', { id: 'e1', message: 'autre' }], ['retirer', { id: 'e1' }], ['annuler_claude', { id: 'c1-0123abcd' }], ['modifier_claude', { id: 'c1-0123abcd' }],
      ['interrompre', {}], ['touches', { touche: 'Up' }], ['geste', { nom: 'fond' }], ['relancer', {}], ['historique', {}], ['sous_agent', { id: 'agent-1' }], ['precedents', { avant: 1 }], ['image_adresse', { cle: 'x-0' }],
    ];
    const d = repere();
    const vus = gc.vus.length;
    for (const [nom, args] of sans) refus(await commande(k, nom, args), /^400 champ maire requis : plusieurs maires configurés$/, nom);
    assert.deepEqual(ecritures(d), []);
    assert.deepEqual(gc.vus.slice(vus).filter((v) => v.startsWith('POST')), []);
    // Un seul maire configuré (explicite) : `maire` reste facultatif. Instance à part, sur ses propres sockets et sa propre session.
    const seul = mkdtempSync(join(tmpdir(), 'gc-cockpit-un-maire-'));
    const un = creerFauxTmux(seul);
    const gcSeul = await creerFauxGasCity({ sessions: { 'mayor-1': { id: 's-1' } }, racine: join(seul, 'city') });
    const restaurer = poserEnv(un, join(seul, 'home'));
    // #119 — prouvait : `relancer` de #116 sans clé ; prouve : la même chose clé `relance` allumée (la clé éteinte est prouvée par `securite-cle-relance.test.ts`)
    const autre = await lancer({ config: { modules: ['maire'], projets: [{ id: 'projet-a', maires: [{ ...maireFactice(seul, un, gcSeul, M1), relance: true }] }] }, etat: join(seul, 'etat') }).catch(() => null);
    try {
      assert.ok(autre, 'instance à un seul maire lancée');
      const k1 = await client(autre.port);
      k1.envoyer({ t: 'abonner', sujet: sujetDe('etat', M1) });
      await attendreVrai(() => (dernierEtat(k1, sujetDe('etat', M1)) as { sid?: string } | undefined)?.sid === 's-1', 'maire unique prêt');
      assert.ok((await commande(k1, 'historique', {})).ok, 'historique sans `maire`');
      assert.ok((await commande(k1, 'commandes', {})).ok, 'commandes sans `maire`');
      un.ecran(E.ENQUETE);
      assert.ok((await commande(k1, 'envoyer', { message: 'message sans champ maire' })).ok, 'envoyer sans `maire`');
      assert.deepEqual(un.recu(SESSION[M1]!), ['message sans champ maire']);
      // #116 : `relancer` sans `maire` vise le maire unique (jamais le 400) ; le faux Gas City de cette recette répond 404 au `kill`, d'où le texte fermé.
      refus(await commande(k1, 'relancer', {}), /^502 session inconnue du superviseur : rien n’est relancé$/, 'relancer sans `maire`, maire seul');
      k1.ws.close();
    } finally {
      await autre?.c.arreter();
      await gcSeul.ferme();
      restaurer();
      poserEnv(tmux, join(tmp, 'home')); // l'environnement du bloc, pour la suite (l'ancien est déjà gardé par `rendre`)
      rmSync(seul, { recursive: true, force: true });
    }
  });

  // Recette 4 (EX-004, BR-010) : la vue d'écran de maire-1 n'ouvre rien pour maire-2.
  it('recette 4 : écran interactif ouvert chez maire-1 seulement : `touches` vers maire-2 ou maire-3 donne 409 et rien n’est tapé', async () => {
    await repos();
    ecran(M1, E.MODEL);
    await attendreVrai(() => vueOuverte(M1), 'écran interactif de maire-1 ouvert');
    assert.ok(!vueOuverte(M2) && !vueOuverte(M3));
    const d = repere();
    refus(await commande(k, 'touches', { maire: M2, touche: 'Down' }), /^409 aucun écran interactif/, 'touches vers maire-2');
    refus(await commande(k, 'touches', { maire: M3, texte: 'abc' }), /^409 aucun écran interactif/, 'touches vers maire-3');
    assert.deepEqual(ecritures(d), [], 'rien de tapé chez maire-2 ni maire-3');
    // Même chose si leur écran, lui, est interactif mais que leur propre vue n'est pas ouverte : la vue de maire-1 ne vaut rien pour eux.
    ecran(M3, E.MODEL);
    refus(await commande(k, 'touches', { maire: M2, touche: 'Enter' }), /^409 /, 'touches vers maire-2, écran de maire-3 interactif');
    // Écran de forme inconnue chez maire-1 : rien chez maire-2 ni maire-3 ; un texte y est refusé chez maire-1 même (409), une touche nommée y passe (voir plus bas).
    ecran(M3, E.SAISIE);
    await attendreVrai(() => !vueOuverte(M3), 'la vue de maire-3, ouverte par son propre écran de commande, est refermée'); // état observé : ce n'est plus qu'à maire-1 que la vue tient
    await versFormeInconnue(M1);
    assert.ok(!vueOuverte(M2) && !vueOuverte(M3));
    refus(await commande(k, 'touches', { maire: M2, touche: 'Down' }), /^409 aucun écran interactif/, 'touches vers maire-2, forme inconnue chez maire-1');
    refus(await commande(k, 'touches', { maire: M3, texte: 'abc' }), /^409 aucun écran interactif/, 'touches vers maire-3, forme inconnue chez maire-1');
    refus(await commande(k, 'touches', { maire: M1, texte: 'abc' }), /^409 le texte ne se tape que sur un écran de commande reconnu/, 'texte vers maire-1, forme inconnue');
    assert.deepEqual(ecritures(d), [], 'rien de tapé, texte compris');
    ecran(M1, E.MODEL);
    await attendreVrai(() => vueOuverte(M1) && formeVue(M1) === 'reconnue', 'la vue de maire-1 est revenue à un pied reconnu');
    // le geste vers maire-1 passe, et ne tape que chez lui ; son texte n'est écrit dans aucun journal (voir le dernier test)
    const t = await commande(k, 'touches', { maire: M1, touche: 'Down' });
    assert.ok(t.ok, JSON.stringify(t));
    const t2 = await commande(k, 'touches', { maire: M1, texte: 'texte-secret-tape-7f3' });
    assert.ok(t2.ok, JSON.stringify(t2));
    const frappes = ecritures(d);
    assert.deepEqual(frappes.map((a) => [a[0], sansEgal(a[a.indexOf('-t') + 1])]), [[socket(M1), SESSION[M1]], [socket(M1), SESSION[M1]]]);
    assert.deepEqual(frappes.map((a) => a.includes('Down') || a.includes('texte-secret-tape-7f3')), [true, true]);
  });

  // Recette 5 (EX-005, BR-009) : le délai de 3 s entre deux Échap est tenu par maire.
  it('recette 5 : un second Échap dans les 3 s est refusé pour maire-1, accepté pour maire-2 ; le délai de l’un ne bloque ni ne débloque l’autre', async () => {
    await repos();
    ecran(M1, E.TOUR_EN_COURS);
    ecran(M2, E.TOUR_EN_COURS);
    const d = repere();
    assert.ok((await interrompre(M1)).ok, 'premier Échap vers maire-1');
    refus(await commande(k, 'interrompre', { maire: M1 }), /^409 interruption déjà envoyée/, 'second Échap vers maire-1');
    const m2 = await commande(k, 'interrompre', { maire: M2 });
    assert.ok(m2.ok, `maire-2 n'est pas bloqué par maire-1 : ${JSON.stringify(m2)}`);
    refus(await commande(k, 'interrompre', { maire: M2 }), /^409 interruption déjà envoyée/, 'second Échap vers maire-2');
    refus(await commande(k, 'interrompre', { maire: M1 }), /^409 interruption déjà envoyée/, 'maire-1 reste bloqué par son propre délai');
    const touches = ecritures(d).filter((a) => a.includes('Escape'));
    assert.deepEqual(touches.map((a) => [a[0], sansEgal(a[a.indexOf('-t') + 1])]), [[socket(M1), SESSION[M1]], [socket(M2), SESSION[M2]]], 'un seul Échap chez chacun, sur son socket et sa session');
    assert.equal(ecritures(d).filter((a) => a[0] === socket(M3)).length, 0, 'rien chez maire-3');
  });

  // Recette 6 (EX-006, BR-011, BR-024) : la commande d'accès de maire-1 ne sert que maire-1.
  it('recette 6 : l’accès de maire-1 ne sert que maire-1 ; maire-2 lance tmux directement', async () => {
    await repos();
    const avant = existsSync(journalAcces) ? readFileSync(journalAcces, 'utf8').split('\n').filter(Boolean).length : 0;
    const d = repere();
    ecran(M1, E.ENQUETE); // la ligne d'enquête à l'écran : `envoyer` colle dans tmux (taper)
    ecran(M2, E.ENQUETE);
    assert.ok((await commande(k, 'envoyer', { maire: M1, message: 'par l’accès de maire-1' })).ok);
    assert.ok((await commande(k, 'envoyer', { maire: M2, message: 'sans accès, maire-2' })).ok);
    const acces = readFileSync(journalAcces, 'utf8').split('\n').filter(Boolean);
    assert.ok(acces.length > avant, 'la commande d’accès a servi');
    for (const l of acces) {
      assert.ok(l.startsWith(`tmux -S ${socket(M1)} `), `un appel de la commande d'accès ne vise pas le socket de maire-1 : ${l}`);
      assert.ok(!l.includes(socket(M2)) && !l.includes(socket(M3)), l);
      // Le faux tmux partage sa liste de sessions entre sockets : maire-1 y LIT le nom des autres (sur son socket). Il n'y tape jamais.
      if (/ (send-keys|paste-buffer) /.test(l)) assert.ok(!l.includes(SESSION[M2]!) && !l.includes(SESSION[M3]!), l);
    }
    const ecrits = ecritures(d);
    assert.ok(ecrits.some((a) => a[0] === socket(M2)), 'maire-2 a bien tapé, sans commande d’accès');
    assert.deepEqual(tmux.recu(SESSION[M2]!).slice(-1), ['sans accès, maire-2']);
    assert.deepEqual(tmux.recu(SESSION[M1]!).slice(-1), ['par l’accès de maire-1']);
  });

  it('recette 6 : une commande d’accès fautive (shell, ssh, env) est refusée au chargement, le message nomme `projet-b/maire-3` et jamais la valeur, aucun processus lancé pour les autres', async () => {
    const valeur = 'valeur-d-acces-secrete-5d1';
    for (const faute of [['/usr/bin/ssh', valeur], ['/usr/bin/env', valeur], ['/bin/bash', '-c', valeur]]) {
      const ici = mkdtempSync(join(tmpdir(), 'gc-cockpit-acces-'));
      const ft = creerFauxTmux(ici);
      const g = await creerFauxGasCity({ sessions: { 'mayor-1': { id: 's-1' }, 'mayor-2': { id: 's-2' }, 'mayor-3': { id: 's-3' } }, racine: join(ici, 'city') });
      const restaurer = poserEnv(ft, join(ici, 'home'));
      const journal: string[] = [];
      const m = (id: string, o = {}) => maireFactice(ici, ft, g, id, o);
      const { c: coeur } = await lancer({ config: { modules: ['maire'], projets: [{ id: 'projet-a', maires: [m(M1), m(M2)] }, { id: 'projet-b', maires: [m(M3, { acces: faute })] }] }, etat: join(ici, 'etat'), journal: (l) => journal.push(l) });
      try {
        await attendreVrai(() => journal.some((l) => l.includes('démarrage en échec')), `refus au chargement (${faute[0]})`);
        const echec = journal.find((l) => l.includes('démarrage en échec'))!;
        assert.ok(echec.includes(M3), echec);
        assert.ok(!journal.join('\n').includes(valeur), 'le journal ne contient pas la valeur de la commande d’accès');
        await new Promise((r) => setTimeout(r, 300));
        assert.deepEqual(brutTmux(ft), [], 'aucun appel à tmux : aucun maire n’a démarré, aucun processus lancé pour maire-1 ni maire-2');
      } finally {
        await coeur.arreter();
        await g.ferme();
        restaurer();
        rmSync(ici, { recursive: true, force: true });
      }
    }
    poserEnv(tmux, join(tmp, 'home'));
  });

  // Recette 7 (EX-007, BR-013) : l'id de la question de maire-1 ne vaut rien chez maire-2.
  it('recette 7 : la question ouverte de maire-1 ne peut être ni répondue ni approuvée par maire-2 ou maire-3 : refus, rien de tapé ni d’envoyé à leur place', async () => {
    await repos();
    ecran(M1, E.QUESTION);
    const oterQuestion = question(M1, 'q-1');
    try {
      await attendreVrai(() => (dernierEtat(k, sujetDe('etat', M1)) as { question?: { id?: string } | null } | undefined)?.question?.id === 'q-1', 'la question de maire-1 est publiée');
      for (const m of [M2, M3]) assert.equal((dernierEtat(k, sujetDe('etat', m)) as { question?: unknown } | undefined)?.question ?? null, null, `${m} n'a aucune question`);
      const d = repere();
      const vus = gc.vus.length;
      for (const m of [M2, M3]) {
        refus(await commande(k, 'repondre', { maire: m, id: 'q-1', answers: [{ option: 0 }] }), /^409 question close ou changée/, `repondre vers ${m}`);
        const a = await commande(k, 'approuver', { maire: m, action: 'approve', request_id: 'q-1' });
        assert.ok(!a.ok, `approuver vers ${m} : accepté (${JSON.stringify(a)})`);
      }
      assert.deepEqual(ecritures(d), [], 'rien de tapé');
      const posts = gc.vus.slice(vus).filter((v) => v.startsWith('POST'));
      assert.ok(posts.every((v) => !v.includes('/session/s-1/')), `rien n'est posté à la session de maire-1 : ${posts.join(', ')}`);
      // et la question est restée celle de maire-1 : un autre id y est refusé de la même façon
      refus(await commande(k, 'repondre', { maire: M1, id: 'q-2', answers: [{ option: 0 }] }), /^409 question close ou changée/, 'repondre vers maire-1 avec un autre id');
      assert.deepEqual(ecritures(d), []);
    } finally {
      oterQuestion();
    }
  });

  // « En ce moment » (#101, EX-007, EX-008, BR-013, BR-015, AC-006) : le texte de `maire.maires` ne laisse sortir ni chemin, ni socket, ni session.
  // Les trois genres d'activité, avec des fixtures qui contiennent à dessein un chemin absolu, un chemin `~/`, un socket, le nom de
  // session tmux, le `sid`, des retours à la ligne et un caractère de contrôle ; le tout bien plus long que 120 caractères.
  it('« en ce moment » (#101) : la question, l’approbation et l’outil de `maire.maires` ne portent ni chemin, ni socket, ni session, ni contrôle, en 120 caractères au plus', async () => {
    await repos();
    const MARQUE = 'marqueur-en-ce-moment';
    const base = (m: string) => join(tmp, m.split('/')[1]!);
    const transcript = (m: string) => join(base(m), 'projets', 't.jsonl');
    const fichierEtat = (m: string) => join(base(m), 'crochets', `etat-${SID[m]}.json`);
    const dossierSecret = join(base(M1), 'dossier-secret');
    const sockM3 = tmux.socket('maire-3');
    // Chemins, socket et noms de session que le texte ne doit jamais laisser passer (le texte brut les cite tous).
    const fragments = [tmp, '/home/x', '~/', './', '../', 'file://', '.sock', sockM3, dossierSecret, SESSION[M2]!, SESSION[M3]!, SID[M2]!, SID[M3]!];
    // EX-007 : outil `Bash` dont l'argument contient un chemin : « Bash » seul, jamais l'argument.
    writeFileSync(fichierEtat(M1), JSON.stringify({ etat: 'travail', outil: `[Bash] cat /home/x/projet/fichier.ts ${dossierSecret} ~/.ssh/id_rsa ${sockM3} ${SESSION[M1]}`, transcript: transcript(M1) }));
    // EX-008 : question de plus de 500 caractères, retours à la ligne, caractère de contrôle, chemins, socket, session et sid.
    const brute = `${MARQUE}\nvoir /home/x/projet/fichier.ts et ~/notes/secret.md\u0007 puis ${sockM3} ; session ${SESSION[M2]} sid ${SID[M2]}\r\n\t${tmp}/sortie.log ./relatif ../parent file:///etc/passwd ${'mot '.repeat(120)}`;
    assert.ok(brute.length > 500);
    const oterQuestion = ((id: string) => {
      const fichier = join(base(M2), 'crochets', `question-${SID[M2]}.json`);
      writeFileSync(fichier, JSON.stringify({ id, ts: new Date().toISOString(), input: { questions: [{ question: brute, header: '', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] } }));
      return () => rmSync(fichier, { force: true });
    })('q-ce-moment');
    // Approbation : invite d'autorisation à l'écran de maire-3, avec les mêmes fragments.
    ecran(M3, ['● Je lance une commande.', '', ` Do you want to ${MARQUE} lancer cat /home/x/projet/fichier.ts ~/notes ${sockM3} dans ${SESSION[M3]} sid ${SID[M3]} ?`, ' ❯ 1. Yes', '   2. No', '', ' Esc to cancel'].join('\n'));
    const vue = (m: string): { activite?: { genre: string; texte: string } } | undefined =>
      (dernierEtat(k, 'maire.maires') as { projets?: { maires: ({ id: string } & { activite?: { genre: string; texte: string } })[] }[] } | undefined)?.projets?.flatMap((p) => p.maires).find((x) => x.id === m);
    try {
      k.envoyer({ t: 'abonner', sujet: 'maire.maires' });
      await attendreVrai(() => vue(M1)?.activite?.genre === 'travail' && vue(M2)?.activite?.genre === 'question' && vue(M3)?.activite?.genre === 'approbation', 'les trois activités de `maire.maires` sont publiées');
      assert.deepEqual(vue(M1)?.activite, { genre: 'travail', texte: 'Bash' }, 'EX-007 : le nom de l’outil seul');
      for (const m of [M2, M3]) {
        const a = vue(m)!.activite!;
        assert.ok(a.texte.includes(MARQUE), `${m} : le texte est bien publié (sinon la recette ne prouve rien) : ${JSON.stringify(a.texte)}`);
        assert.ok(Array.from(a.texte).length <= 120, `${m} : ${Array.from(a.texte).length} caractères`);
        assert.ok(!/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/u.test(a.texte), `${m} : un caractère de contrôle ou un retour à la ligne`);
        assert.ok(!/\s{2,}/.test(a.texte) && a.texte === a.texte.trim(), `${m} : une seule ligne, espaces réduits`);
      }
      assert.equal(vue(M2)!.activite!.genre, 'question');
      assert.ok(Array.from(vue(M2)!.activite!.texte).length > 100, 'EX-008 : la question de plus de 500 caractères est coupée, pas supprimée');
      assert.ok(vue(M2)!.activite!.texte.endsWith('…'), 'EX-008 : la coupure est marquée');
      assert.equal(vue(M3)!.activite!.genre, 'approbation');
      // Rien de ce qui est interdit nulle part dans `maire.maires`, y compris pour les autres champs.
      const json = JSON.stringify(dernierEtat(k, 'maire.maires'));
      for (const f of [...fragments, SESSION[M1]!, 'id_rsa', 'passwd', 'sortie.log', 'notes']) assert.ok(!json.includes(f), `maire.maires porte « ${f} »`);
      // Le texte ne sort que par `maire.maires` (puis les sujets `etat` du maire, qui le portaient déjà) : jamais dans le journal du cockpit.
      assert.ok(!lignes.join('\n').includes(MARQUE), 'le journal du cockpit ne contient pas le texte « en ce moment »');
      for (const r of k.recus) {
        if (r.t === 'etat' && r.sujet !== 'maire.maires' && !r.sujet.startsWith('maire.etat.') && !r.sujet.startsWith('maire.ecran.')) assert.ok(!JSON.stringify(r.valeur).includes(MARQUE), `${r.sujet} porte le texte « en ce moment »`);
      }
    } finally {
      oterQuestion();
      writeFileSync(fichierEtat(M1), JSON.stringify({ etat: 'travail', transcript: transcript(M1) }));
      ecran(M3, E.SAISIE);
    }
  });

  // Journal (AC-010, BR-016) : l'identité devant chaque ligne de garde ; ni écran, ni texte tapé, ni identité inconnue.
  it('journal : chaque ligne de garde porte l’identité du maire ; ni écran capturé, ni texte tapé, ni valeur d’identité inconnue', () => {
    const gardes = lignes.filter((l) => l.includes('touches :'));
    assert.ok(gardes.length >= 3, `lignes de garde vues : ${JSON.stringify(gardes)}`);
    for (const l of gardes) assert.match(l, new RegExp(`^maire : ${M1} : touches : (touche Down|texte \\(21 caractères\\))$`), l);
    const tout = lignes.join('\n');
    for (const interdit of ['texte-secret-tape-7f3', 'Select model', 'Modèle inventé', 'Laquelle ?', 'message pour le maire un', 'par l’accès de maire-1', 'temoin-9f2', 'maire-9', 'valeur-d-acces-secrete']) {
      assert.ok(!tout.includes(interdit), `le journal contient « ${interdit} »`);
    }
    const ancien = lignes.filter((l) => /^maire : /.test(l) && !/^maire : (chargé|déchargé|rechargé)/.test(l) && !/^maire : projet-[ab]\/maire-[123] : /.test(l));
    assert.deepEqual(ancien, [], 'toute ligne du module porte l’identité de son maire');
  });
});

// Recette de #104 : une config qui garde l'identité d'origine `principal/maire` avec un second projet (`projet-a/maire-1`,
// `projet-a/maire-2`). La page n'envoie aucun champ `maire` pour l'origine : sans `maire`, chacune des seize commandes vise
// l'origine et JAMAIS un autre maire. Le vrai cœur, le vrai module maire, un faux tmux enregistreur et un faux Gas City ; noms factices.
// Les blocs « plusieurs maires (#93) » (recettes 2 et 3 : sans identité d'origine, le 400 et le 404 restent) ne sont pas touchés.
describe('plusieurs maires (#104) : identité d’origine et second maire, sans champ `maire`', () => {
  const O = 'principal/maire';
  const TOUS = [O, M1, M2];
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-origine-'));
  const etat = join(tmp, 'etat');
  const tmux = creerFauxTmux(tmp);
  const lignes: string[] = [];
  let gc: FauxGasCity;
  let c: Cockpit;
  let k: Client;
  let port = 0;
  let rendre: () => void;
  let horloge: ReturnType<typeof preparerModuleHorloge>;
  // Les sujets de l'origine sont nus (`maire.etat`) ; ceux des autres portent leur identité.
  const suj = (base: string, id: string) => (id === O ? `maire.${base}` : sujetDe(base, id));
  const socket = (m: string) => tmux.socket(m.split('/')[1]!);
  const repere = () => brutTmux(tmux).length;
  const ecritures = (depuis: number) => brutTmux(tmux).slice(depuis).filter((a) => ECRITURES.has(a[1]!));
  const ecran = (m: string, contenu: string) => tmux.ecran(contenu, SESSION[m]);
  const vueOuverte = (m: string) => (dernierEtat(k, suj('ecran', m)) as { ouvert?: boolean } | undefined)?.ouvert === true;
  const formeVue = (m: string) => (dernierEtat(k, suj('ecran', m)) as { forme?: string } | undefined)?.forme; // #110
  const fichierQuestion = (m: string) => join(tmp, m.split('/')[1]!, 'crochets', `question-${SID[m]}.json`);
  const question = (m: string, id: string) => {
    writeFileSync(fichierQuestion(m), JSON.stringify({ id, ts: new Date().toISOString(), input: { questions: [{ question: 'Laquelle ?', header: '', multiSelect: false, options: [{ label: 'Option A', description: '' }, { label: 'Option B', description: '' }] }] } }));
  };
  const questionPubliee = (m: string) => (dernierEtat(k, suj('etat', m)) as { question?: { id?: string } | null } | undefined)?.question?.id;
  // Tous les terminaux au repos, aucune question, aucune vue d'écran ouverte.
  const repos = async () => {
    tmux.ecran(E.SAISIE);
    for (const m of TOUS) {
      ecran(m, E.SAISIE);
      rmSync(fichierQuestion(m), { force: true });
    }
    await attendreVrai(() => !TOUS.some(vueOuverte) && TOUS.every((m) => !questionPubliee(m)), 'plus aucune vue d’écran ni question ouverte');
  };
  const refus = (r: Reponse, attendu: RegExp, quoi: string) => {
    assert.ok(!r.ok, `${quoi} : accepté (${JSON.stringify(r)})`);
    if (!r.ok) assert.match(r.erreur.message, attendu, quoi);
  };
  const resultat = (r: Reponse, quoi: string): unknown => {
    assert.ok(r.ok, `${quoi} : ${JSON.stringify(r)}`);
    return r.ok ? r.resultat : undefined;
  };
  // Le même appel avec l'origine explicite : sans `maire`, la réponse est la même (même issue, même code, même texte).
  const normal = (r: Reponse): unknown => JSON.parse(JSON.stringify(r.ok ? { ok: r.resultat } : { erreur: r.erreur }).replace(/"e":"[0-9a-f]+:/g, '"e":"<époque>:').replace(/exp=\d+&sig=[\w-]+/g, 'exp=<n>&sig=<s>'));
  const memeQueExplicite = async (nom: string, args: Record<string, unknown>): Promise<Reponse> => {
    const sans = await commande(k, nom, args);
    const avec = await commande(k, nom, { ...args, maire: O });
    assert.deepEqual(normal(sans), normal(avec), `${nom} : sans \`maire\` = avec \`${O}\``);
    if (!sans.ok) assert.ok(!/champ maire requis/.test(sans.erreur.message), `${nom} : le refus « champ maire requis » ne part plus`);
    return sans;
  };
  // Rien de tapé ni de posté ailleurs que chez l'origine.
  const seulementChezLOrigine = (d: number, vus: number, soumis: number, quoi: string) => {
    for (const a of ecritures(d)) {
      assert.equal(a[0], socket(O), `${quoi} : ${a.slice(1).join(' ')} est parti sur un autre socket que celui de l'origine`);
      if (a.includes('-t')) assert.equal(sansEgal(a[a.indexOf('-t') + 1]), SESSION[O], `${quoi} : cible de ${a[1]}`);
    }
    for (const a of brutTmux(tmux).slice(d)) assert.ok(a[0] === socket(O) || !ECRITURES.has(a[1]!), `${quoi} : écriture hors origine`);
    assert.deepEqual(tmux.recu(SESSION[M1]!), [], `${quoi} : rien n'est collé chez maire-1`);
    assert.deepEqual(tmux.recu(SESSION[M2]!), [], `${quoi} : rien n'est collé chez maire-2`);
    const posts = gc.vus.slice(vus).filter((v) => v.startsWith('POST'));
    assert.ok(posts.every((v) => v.includes('/session/s-0/')), `${quoi} : POST vers Gas City : ${posts.join(', ')}`);
    assert.ok(gc.soumis.slice(soumis).every((x) => x.sid === 's-0'), `${quoi} : submit vers Gas City`);
  };
  // Un `interrompre` qui réussit : avance l'horloge injectée jusqu'à l'état observé « délai écoulé » (le module l'accepte).
  const interrompre = async (args: Record<string, unknown>): Promise<Reponse> => {
    for (const fin = Date.now() + 10_000; ; await new Promise((r) => setTimeout(r, 100))) {
      const r = await commande(k, 'interrompre', args);
      if (r.ok || !/interruption déjà envoyée/.test(r.erreur.message) || Date.now() > fin) return r;
      horloge.avancer();
    }
  };
  const lire = (chemin: string): string | null => (existsSync(chemin) ? readFileSync(chemin, 'utf8') : null);
  // Les fichiers d'état propres à chaque maire : leur contenu sert de témoin « rien chez les autres ».
  const etatsDe = (m: string): (string | null)[] => {
    const racine = m === O ? join(etat, 'maire') : join(etat, 'maire', ...m.split('/'));
    return ['file.json', 'envois.jsonl'].map((f) => lire(join(racine, f)));
  };
  let avantAutres: (string | null)[][] = [];

  before(async () => {
    SESSION[O] = 'principal.maire';
    SID[O] = 's-0';
    MODELE[O] = 'mayor-0';
    mkdirSync(etat, { recursive: true });
    mkdirSync(join(tmp, 'home'));
    gc = await creerFauxGasCity({ sessions: { 'mayor-0': { id: 's-0' }, 'mayor-1': { id: 's-1' }, 'mayor-2': { id: 's-2' } }, racine: join(tmp, 'city') });
    horloge = preparerModuleHorloge(tmp);
    rendre = poserEnv(tmux, join(tmp, 'home'));
    const m = (id: string) => maireFactice(tmp, tmux, gc, id);
    const projets = [{ id: 'principal', maires: [m(O)] }, { id: 'projet-a', maires: [m(M1), m(M2)] }];
    // Données propres à l'origine : un texte à lui et une image d'outil (servie par `images/<clé>`).
    const transcript = join(tmp, 'maire', 'projets', 't.jsonl');
    const ligne = (v: unknown) => JSON.stringify(v) + '\n';
    writeFileSync(
      transcript,
      ligne({ uuid: 't-origine', type: 'assistant', timestamp: '2026-11-01T10:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'texte propre à l’origine' }] } }) +
        ligne(appel('i0', 'Read', { file_path: '/exemple/x.png' })) +
        ligne(resultatOutil('i0', [imageOutil('image/png', PNG_1X1)])),
    );
    const { c: coeur, port: p } = await lancer({ config: { modules: ['maire'], projets }, etat, chemins: [horloge.chemins, join(RACINE, 'modules')], journal: (l) => lignes.push(l) });
    c = coeur;
    port = p;
    k = await client(port);
    for (const id of TOUS) for (const base of ['etat', 'ecran']) k.envoyer({ t: 'abonner', sujet: suj(base, id) });
    await attendreVrai(() => TOUS.every((id) => (dernierEtat(k, suj('etat', id)) as { sid?: string } | undefined)?.sid === SID[id]), 'les trois maires ont trouvé leur session');
    tmux.ecran(E.SAISIE);
  });
  after(async () => {
    k?.ws.close();
    await c?.arreter();
    await gc?.ferme();
    rendre?.();
    delete SESSION[O];
    delete SID[O];
    delete MODELE[O];
    rmSync(tmp, { recursive: true, force: true });
  });

  it('l’origine garde ses sujets nus et les autres les leurs ; les trois maires sont chargés, chacun sur son socket', async () => {
    k.envoyer({ t: 'abonner', sujet: 'maire.maires' });
    const liste = (await k.attendre((m) => m.t === 'etat' && m.sujet === 'maire.maires')) as Extract<MessageServeur, { t: 'etat' }>;
    assert.deepEqual((liste.valeur as { projets: { id: string; maires: { id: string }[] }[] }).projets.map((p) => [p.id, p.maires.map((x) => x.id)]), [['principal', [O]], ['projet-a', [M1, M2]]]);
    for (const id of TOUS) assert.ok(brutTmux(tmux).some((a) => a[0] === socket(id)), `${id} parle à son socket`);
  });

  it('envoyer, interrompre et touches sans `maire` : tout part chez l’origine ; le second Échap et l’absence d’écran gardent leurs refus', async () => {
    await repos();
    const d = repere();
    const [vus, soumis] = [gc.vus.length, gc.soumis.length];
    ecran(O, E.ENQUETE);
    assert.ok((await commande(k, 'envoyer', { message: 'message pour l’origine' })).ok, 'envoyer');
    ecran(O, E.TOUR_EN_COURS);
    assert.ok((await interrompre({})).ok, 'interrompre');
    // un second Échap dans les 3 s : refusé, comme avec l'identité explicite
    const second = await memeQueExplicite('interrompre', {});
    refus(second, /^409 interruption déjà envoyée/, 'second interrompre');
    // `touches` : l'écran interactif est ouvert chez maire-1 seulement, pas chez l'origine : 409, aucune frappe
    ecran(M1, E.MODEL);
    await attendreVrai(() => vueOuverte(M1), 'écran interactif de maire-1 ouvert');
    assert.ok(!vueOuverte(O));
    const avantTouches = repere();
    refus(await memeQueExplicite('touches', { touche: 'Down' }), /^409 aucun écran interactif/, 'touches sans écran chez l’origine');
    assert.deepEqual(ecritures(avantTouches), []);
    // prouvait (#104) : la vue ouverte chez maire-1 (pied reconnu) n'ouvre rien chez l'origine / prouve (#110) : même chose pour une forme inconnue
    ecran(M1, E.SANS_PIED);
    await attendreVrai(() => vueOuverte(M1) && formeVue(M1) === 'inconnue', 'la vue de maire-1 est sur une forme inconnue');
    refus(await memeQueExplicite('touches', { touche: 'Down' }), /^409 aucun écran interactif/, 'touches sans écran chez l’origine, forme inconnue chez maire-1');
    refus(await memeQueExplicite('touches', { texte: 'abc' }), /^409 aucun écran interactif/, 'texte sans écran chez l’origine, forme inconnue chez maire-1');
    assert.deepEqual(ecritures(avantTouches), []);
    ecran(M1, E.SAISIE);
    ecran(O, E.MODEL);
    await attendreVrai(() => vueOuverte(O) && !vueOuverte(M1), 'écran interactif de l’origine seul ouvert');
    assert.ok((await commande(k, 'touches', { touche: 'Down' })).ok, 'touches');
    ecran(O, E.SAISIE);
    const frappes = ecritures(d);
    assert.ok(frappes.some((a) => a[1] === 'paste-buffer') && frappes.some((a) => a.includes('Escape')) && frappes.some((a) => a.includes('Down')), `gestes vus : ${frappes.map((a) => a[1]).join(', ')}`);
    assert.deepEqual(tmux.recu(SESSION[O]!), ['message pour l’origine']);
    seulementChezLOrigine(d, vus, soumis, 'écritures');
  });

  it('repondre et approuver sans `maire` : la question de l’origine est celle qui répond, la question d’un autre maire ne l’est jamais', async () => {
    await repos();
    ecran(O, E.QUESTION);
    ecran(M1, E.QUESTION);
    question(O, 'q-0');
    question(M1, 'q-1');
    await attendreVrai(() => questionPubliee(O) === 'q-0' && questionPubliee(M1) === 'q-1', 'les deux questions sont publiées');
    // l'identifiant de la question de maire-1 : refus, rien de tapé (la question de l'origine reste intacte)
    const d = repere();
    const [vus, soumis] = [gc.vus.length, gc.soumis.length];
    refus(await memeQueExplicite('repondre', { id: 'q-1', answers: [{ option: 1 }] }), /^409 question close ou changée/, 'repondre avec l’id de maire-1');
    assert.deepEqual(ecritures(d), []);
    // la question de l'origine : la réponse part chez l'origine seule
    // (le faux terminal ne change pas d'écran : le module tape la réponse chez l'origine puis juge le dialogue « toujours ouvert »,
    // comme avec l'identité explicite ; ce qui compte ici est que la frappe parte, et seulement chez l'origine)
    await memeQueExplicite('repondre', { id: 'q-0', answers: [{ option: 1 }] });
    assert.ok(ecritures(d).length > 0, 'la réponse a été tapée chez l’origine');
    // l'approbation : un `respond` vers la session de l'origine (le faux Gas City le refuse : même issue que l'identité explicite)
    await memeQueExplicite('approuver', { action: 'approve', request_id: 'q-0' });
    const posts = gc.vus.slice(vus).filter((v) => v.startsWith('POST'));
    assert.ok(posts.some((v) => v.endsWith('/session/s-0/respond')), `POST respond vers l'origine : ${posts.join(', ')}`);
    seulementChezLOrigine(d, vus, soumis, 'repondre, approuver');
    await repos();
  });

  it('modifier, retirer, annuler_claude, modifier_claude et commandes sans `maire` : la file de l’origine, jamais celle d’un autre', async () => {
    await repos();
    avantAutres = [M1, M2].map(etatsDe);
    ecran(O, E.TOUR_EN_COURS); // terminal occupé : une commande « / » reste en file
    const d = repere();
    const [vus, soumis] = [gc.vus.length, gc.soumis.length];
    const a = resultat(await commande(k, 'envoyer', { message: '/compact premier' }), 'envoyer 1') as { status: string; id: string };
    const b = resultat(await commande(k, 'envoyer', { message: '/compact second' }), 'envoyer 2') as { status: string; id: string };
    assert.equal(a.status, 'en_file');
    assert.equal(b.status, 'en_file');
    await memeQueExplicite('commandes', {}); // le catalogue des commandes de l'origine
    const file = () => (JSON.parse(lire(join(etat, 'maire', 'file.json')) ?? '{"file":[]}') as { file: { id: string; texte: string }[] }).file;
    assert.deepEqual(file().map((x) => x.id), [a.id, b.id], 'la file de l’origine est celle de `<état>/maire`');
    resultat(await commande(k, 'modifier', { id: a.id, message: '/compact premier, modifié' }), 'modifier');
    assert.deepEqual(file().map((x) => x.texte), ['/compact premier, modifié', '/compact second']);
    resultat(await commande(k, 'retirer', { id: b.id }), 'retirer');
    assert.deepEqual(file().map((x) => x.id), [a.id]);
    // les éléments de l'origine ne sont pas ceux d'un autre maire : l'identité explicite d'un autre ne les trouve pas
    refus(await commande(k, 'retirer', { id: a.id, maire: M1 }), /^404 élément de la file introuvable/, 'retirer vers maire-1 un élément de l’origine');
    assert.deepEqual(file().map((x) => x.id), [a.id]);
    // une commande de la file de Claude Code qui n'existe pas : même refus qu'avec l'identité explicite
    refus(await memeQueExplicite('annuler_claude', { id: 'c1-0123abcd' }), /^404 élément de la file introuvable/, 'annuler_claude');
    refus(await memeQueExplicite('modifier_claude', { id: 'c1-0123abcd' }), /^404 élément de la file introuvable/, 'modifier_claude');
    resultat(await commande(k, 'retirer', { id: a.id }), 'retirer le dernier');
    assert.deepEqual(file(), []);
    assert.deepEqual(ecritures(d), [], 'rien de tapé : le terminal est occupé');
    seulementChezLOrigine(d, vus, soumis, 'file');
    assert.deepEqual([M1, M2].map(etatsDe), avantAutres, 'la file de maire-1 et celle de maire-2 n’ont pas bougé d’un octet');
    await repos();
  });

  it('historique, precedents, sous_agent et image_adresse sans `maire` : la donnée de l’origine, jamais celle d’un autre', async () => {
    await repos();
    const histo = resultat(await commande(k, 'historique', {}), 'historique') as string[];
    assert.ok(histo.some((x) => x.includes('message pour l’origine')), `historique de l'origine : ${JSON.stringify(histo)}`);
    assert.deepEqual(histo, resultat(await commande(k, 'historique', { maire: O }), 'historique explicite'));
    assert.ok(!(resultat(await commande(k, 'historique', { maire: M1 }), 'historique de maire-1') as string[]).some((x) => x.includes('message pour l’origine')));
    const prec = JSON.stringify(resultat(await memeQueExplicite('precedents', { avant: 50 }), 'precedents'));
    assert.ok(prec.includes('texte propre à l’origine'), `precedents de l'origine : ${prec.slice(0, 200)}`);
    assert.ok(!JSON.stringify(resultat(await commande(k, 'precedents', { avant: 50, maire: M1 }), 'precedents de maire-1')).includes('texte propre à l’origine'));
    await memeQueExplicite('sous_agent', { id: 'agent-1' });
    // `image_adresse` : l'adresse rendue sans `maire` sert l'image de l'origine ; la même clé chez maire-1 : introuvable
    const adresse = (resultat(await memeQueExplicite('image_adresse', { cle: 'i0-0' }), 'image_adresse') as { adresse: string }).adresse;
    assert.match(adresse, /images\/i0-0\?/);
    assert.ok(!adresse.includes('projet-a'), 'adresse de l’origine : sans préfixe d’identité');
    const rep = await fetch(new URL(adresse, `http://127.0.0.1:${port}`));
    assert.equal(rep.status, 200);
    assert.equal(rep.headers.get('content-type'), 'image/png');
    assert.deepEqual(Buffer.from(await rep.arrayBuffer()), Buffer.from(PNG_1X1, 'base64'));
    refus(await commande(k, 'image_adresse', { cle: 'i0-0', maire: M1 }), /^404 image plus en mémoire$/, 'la même clé chez maire-1');
    refus(await memeQueExplicite('image_adresse', { cle: 'inconnue-0' }), /^404 image plus en mémoire$/, 'clé inconnue');
  });

  it('maire explicite : l’autre maire est visé tel quel ; identité inconnue : 404 sans la valeur ; refus de schéma inchangé', async () => {
    await repos();
    const d = repere();
    ecran(M2, E.ENQUETE);
    assert.ok((await commande(k, 'envoyer', { maire: M2, message: 'message pour le maire deux' })).ok);
    assert.deepEqual(tmux.recu(SESSION[M2]!), ['message pour le maire deux']);
    assert.deepEqual(tmux.recu(SESSION[M1]!), []);
    assert.ok(!tmux.recu(SESSION[O]!).includes('message pour le maire deux'), 'rien chez l’origine');
    for (const a of ecritures(d)) assert.equal(a[0], socket(M2), 'tout est parti sur le socket de maire-2');
    const [vus, apres] = [gc.vus.length, repere()];
    for (const [nom, args] of [['envoyer', { message: 'x' }], ['historique', {}], ['touches', { touche: 'Up' }], ['image_adresse', { cle: 'x-0' }]] as [string, Record<string, unknown>][]) {
      const r = await commande(k, nom, { ...args, maire: 'projet-zz/maire-9' });
      refus(r, /^404 maire inconnu$/, `${nom} vers une identité inconnue`);
      assert.ok(!JSON.stringify(r).includes('maire-9'), `${nom} : le refus recopie la valeur`);
      const s = await commande(k, nom, { ...args, maire: '' });
      assert.ok(!s.ok && s.erreur.code === 'schema', `${nom} : refus de schéma inchangé (${JSON.stringify(s)})`);
    }
    assert.deepEqual(ecritures(apres), []);
    assert.deepEqual(gc.vus.slice(vus).filter((v) => v.startsWith('POST')), []);
    assert.ok(!lignes.join('\n').includes('maire-9'), 'le journal ne contient pas la valeur inconnue');
  });
});

// Recette 11 (EX-009, AC-003, BR-006, BR-018, BR-019) : une config à section `maire` seule reste celle d'avant #93. La référence a été
// capturée sur 9d4f632, avant toute modification du module (modules/maire/test/reference-93.ts) ; un écart est un défaut du module,
// jamais une raison de régénérer le fichier. Deux preuves : la capture du module comparée octet pour octet (comme plusieurs.test.ts), et
// le vrai cœur chargé avec `maire` seule, comparé sur ses sujets, son dossier d'état, `file.json` et ses trames.
describe('plusieurs maires (#93) : recette 11, une config à `maire` seule est celle d’avant', () => {
  const reference = JSON.parse(readFileSync(join(import.meta.dirname, '..', '..', 'modules', 'maire', 'test', 'fixtures', 'reference-93.json'), 'utf8')) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  // Mêmes remplacements que la capture de référence : horodatages, époque et identifiants aléatoires.
  const CLES_HORLOGE = new Set(['now', 'ts', 'a', 'depuis', 'outil_ts', 'epoch', 'mtime']);
  const normaliser = (v: unknown, cle = ''): unknown => {
    if (Array.isArray(v)) return v.map((x) => normaliser(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, normaliser(x, k)]));
    if (typeof v === 'number' && CLES_HORLOGE.has(cle)) return 0;
    if (typeof v === 'string') {
      if (cle === 'ts' || cle === 'timestamp') return 'HORODATAGE';
      if (cle === 'id' && /^[0-9a-f]{8}$/.test(v)) return 'ID8';
      if (cle === 'e' || cle === 'epoque') return 'EPOQUE';
      return v.replace(/\d+\.\d+ s/g, 'N s');
    }
    return v;
  };

  it('la capture du module, refaite, est celle de la référence d’avant #93 (octet pour octet, hors les trois clés du manifeste voulues par #93)', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-reference-'));
    try {
      const vu = JSON.stringify(await capturerReference(tmp), null, 2) + '\n';
      const attendu = readFileSync(join(import.meta.dirname, '..', '..', 'modules', 'maire', 'test', 'fixtures', 'reference-93.json'), 'utf8');
      assert.equal(sansEvolutions(vu), sansEvolutions(attendu));
      assert.equal(lignesMesure106(vu), 1, 'le scénario fait un envoi : l’exception n’écarte exactement qu’une ligne de mesure');
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('le vrai cœur, `maire` seule : mêmes sujets (aucun `maire.maires`, aucun nom suffixé), même dossier d’état, mêmes `file.json`, `envois.jsonl`, trames et retours', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-seule-'));
    const tmux = creerFauxTmux(tmp);
    const rendre = poserEnv(tmux, join(tmp, 'home'));
    mkdirSync(join(tmp, 'home'));
    const etat = join(tmp, 'etat');
    const crochets = join(tmp, 'crochets');
    const projets = join(tmp, 'projets', 'p');
    for (const d of [etat, crochets, projets]) mkdirSync(d, { recursive: true });
    const transcript = join(projets, 't.jsonl');
    const ligne = (u: string, type: string, content: unknown) => JSON.stringify({ uuid: u, type, timestamp: '2026-11-01T10:00:00Z', message: { role: type, content } }) + '\n';
    writeFileSync(transcript, ligne('t0', 'user', 'avant') + ligne('t1', 'assistant', [{ type: 'text', text: 'bonjour' }]));
    writeFileSync(join(crochets, 'etat-s1.json'), JSON.stringify({ etat: 'travail', transcript }));
    tmux.session('mayor', { id: 's1' });
    tmux.ecran(E.SAISIE);
    const gc = await creerFauxGasCity({ sessions: { mayor: { id: 's1', session_name: 'mayor' } }, racine: join(tmp, 'city') });
    const { c, port } = await lancer({
      config: { modules: ['maire'], maire: { api: gc.api, city: 'essai', tmux: tmux.socket('ref'), crochets, transcripts: join(tmp, 'projets'), historique: join(tmp, 'home', 'history.jsonl'), sessions: join(tmp, 'home', 'sessions') } },
      etat,
    });
    try {
      const k = await client(port);
      k.envoyer({ t: 'abonner', sujet: 'maire.etat' });
      await attendreVrai(() => (dernierEtat(k, 'maire.etat') as { sid?: string } | undefined)?.sid === 's1', 'le maire a trouvé sa session');
      const retours = {
        envoyer: ((await commande(k, 'envoyer', { message: 'bonjour maire' })) as { resultat?: unknown }).resultat,
        envoyer_commande: ((await commande(k, 'envoyer', { message: '!pwd' })) as { resultat?: unknown }).resultat, // le maire travaille : la commande attend dans la file du panneau
      };
      await attendreVrai(() => existsSync(join(etat, 'maire', 'envois.jsonl')) && existsSync(join(etat, 'maire', 'file.json')), 'journal des envois et file écrits');
      await attendreVrai(() => c.bus.existe('maire.indicateur') && (c.bus.lire('maire.indicateur') ?? null) !== null && c.bus.existe('maire.taches') && c.bus.lire('maire.taches') !== undefined, 'première veille des tâches de fond', 15_000);

      // sujets : les cinq d'avant, rien d'autre
      assert.deepEqual(c.bus.noms().filter((n) => n.startsWith('maire.')).sort(), (reference.sujets as string[]).map((n) => `maire.${n}`).sort());
      assert.ok(!c.bus.existe('maire.maires'), 'aucun `maire.maires` avec une seule section `maire`');
      assert.ok(!c.bus.noms().some((n) => /^maire\.[a-z]+\.principal(\.|$)/.test(n)), 'aucun sujet suffixé par l’identité implicite');
      // dossier d'état : `<état>/maire/…`, aucun sous-dossier par identité
      const fichiers = readdirSync(etat, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(etat.length + 1)).sort();
      assert.deepEqual(fichiers, reference.dossier_etat);
      const lire = (f: string) => readFileSync(join(etat, 'maire', f), 'utf8');
      assert.deepEqual(normaliser(JSON.parse(lire('file.json'))), reference.file_json);
      assert.deepEqual(lire('envois.jsonl').split('\n').filter(Boolean).map((l) => normaliser(JSON.parse(l))), reference.envois_jsonl);
      assert.deepEqual(normaliser(retours), reference.retours);
      // trames : celles d'avant (formes et valeurs, horodatages remplacés)
      assert.deepEqual(normaliser(c.bus.lire('maire.indicateur')), reference.trames.indicateur);
      assert.deepEqual(normaliser(c.bus.lire('maire.taches')), reference.trames.taches);
      const attendu = reference.trames.etat as Record<string, unknown>;
      const vue = normaliser(c.bus.lire('maire.etat')) as Record<string, unknown>;
      // #110 : le seul champ de plus est `gestes` (exception nommée étroite `sansChampGestes`, reference-93.ts) ; tout autre champ de plus ou de moins échoue.
      assert.deepEqual(Object.keys(sansChampGestes(vue)).sort(), Object.keys(attendu).sort(), 'mêmes champs dans la trame d’état');
      assert.deepEqual(vue.file, attendu.file);
      assert.equal(vue.sid, attendu.sid);
      assert.equal(vue.tmux, attendu.tmux);
      k.ws.close();
    } finally {
      await c.arreter();
      await gc.ferme();
      rendre();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

// ── Plusieurs maires (#94) : recette 10, les planches et les chaînes ne parlent qu'au maire visé ───────────────────────────────
// Le vrai cœur avec les modules `maire`, `planches`, `questions` et `city`, sur le harnais de #93 (deux projets, trois maires
// factices, un faux tmux enregistreur, un faux Gas City pour les maires) et un second faux Gas City, en lecture seule, pour `city`.
// Les planches sont publiées par la vraie CLI (`planche.ts publier --maire …`). Rien n'est envoyé à un vrai maire : tout ce qui
// TAPE (`send-keys`, `load-buffer`, `paste-buffer`) passe par le faux tmux, et chaque geste est compté socket par socket.
// Couverture : commentaire, lot et envoi d'état d'une planche ; réponse à une question de chaîne (`city.repondre`, le chemin par
// `gc.var.maire` étant couvert au niveau du module, modules/city/test/questions-fils.test.ts) ; refus sans écriture ; parcours de
// ce que `planches`, `questions` et `city` publient (AC-30, BR-38).
describe('plusieurs maires (#94) : recette 10, planches et chaînes sur deux projets et trois maires factices', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-recette-10-'));
  const tmux = creerFauxTmux(tmp);
  const dossier = join(tmp, 'planches');
  const lignes: string[] = [];
  const RIG_A = '/chemin/factice/atelier/rig-a';
  const projetsLus = [
    { id: 'projet-a', maires: [{ id: 'maire-1', modele: MODELE[M1] }, { id: 'maire-2', modele: MODELE[M2] }] },
    { id: 'projet-b', maires: [{ id: 'maire-3', modele: MODELE[M3] }] },
  ];
  let gc: FauxGasCity;
  let city: ReturnType<typeof createServer>;
  let c: Cockpit;
  let k: Client;
  let rendre: () => void;
  let numero = 0;
  const socket = (m: string) => tmux.socket(m.split('/')[1]!);
  const ecritures = (depuis: number) => brutTmux(tmux).slice(depuis).filter((a) => ECRITURES.has(a[1]!));
  // Les sockets où l'on a tapé depuis le repère `d` : jamais plus d'un, et c'est celui du maire visé.
  const sockets = (d: number): string[] => [...new Set(ecritures(d).map((a) => a[0]!))];
  const reçus = (m: string) => tmux.recu(SESSION[m]!);
  const commandeDe = async (nom: string, args: unknown): Promise<Reponse> => {
    const id = `r10-${++numero}`;
    k.envoyer({ t: 'commande', id, nom, args });
    return (await k.attendre((x) => x.t === 'reponse' && x.id === id, 10_000)) as Reponse;
  };
  const ecran = (m: string, contenu: string) => tmux.ecran(contenu, SESSION[m]);
  const vueOuverte = (m: string) => (dernierEtat(k, sujetDe('ecran', m)) as { ouvert?: boolean } | undefined)?.ouvert === true;
  const questionDe = (m: string) => (dernierEtat(k, sujetDe('etat', m)) as { question?: { id?: string } | null } | undefined)?.question?.id;
  const fichierQuestion = (m: string) => join(tmp, m.split('/')[1]!, 'crochets', `question-${SID[m]}.json`);
  const ouvrirQuestion = (m: string, id: string) =>
    writeFileSync(fichierQuestion(m), JSON.stringify({ id, ts: new Date().toISOString(), input: { questions: [{ question: 'Laquelle ?', header: '', multiSelect: false, options: [{ label: 'Option A', description: '' }, { label: 'Option B', description: '' }] }] } }));
  // Tous les terminaux au repos, aucune question ouverte, aucune vue d'écran ouverte, rien reçu.
  const repos = async () => {
    for (const m of [M1, M2, M3]) {
      ecran(m, E.SAISIE);
      rmSync(fichierQuestion(m), { force: true });
    }
    await attendreVrai(() => ![M1, M2, M3].some(vueOuverte), 'plus aucune vue d’écran ouverte');
  };
  const html = join(tmp, 'planche.html');
  const planche = (id: string, maire?: string) => {
    const sortie: string[] = [];
    const lieu = { racine: dossier, lien: 'http://localhost:1/#planches/{id}', config: { projets: projetsLus } };
    const code = principalPlanches(['publier', html, '--titre', `Planche ${id}`, '--id', id, ...(maire ? ['--maire', maire] : [])], lieu, (s) => void sortie.push(s), {});
    assert.equal(code, 0, `publier ${id} : ${sortie.join(' ')}`);
  };
  const metaDe = (id: string) => join(dossier, id, 'meta.json');
  const retoucher = (id: string, f: (m: Record<string, unknown>) => void) => {
    const m = JSON.parse(readFileSync(metaDe(id), 'utf8')) as Record<string, unknown>;
    f(m);
    writeFileSync(metaDe(id), JSON.stringify(m, null, 2) + '\n');
  };
  // Une écriture a eu lieu chez le seul maire `m` : un seul socket, une seule session, le texte attendu et rien d'autre.
  const seulChez = (d: number, m: string, texte: RegExp, quoi: string) => {
    assert.deepEqual(sockets(d), [socket(m)], `${quoi} : sockets où l’on a tapé`);
    for (const autre of [M1, M2, M3].filter((x) => x !== m)) assert.deepEqual(reçus(autre), [], `${quoi} : rien n’est collé chez ${autre}`);
    assert.equal(reçus(m).length, 1, `${quoi} : un seul message chez ${m}`);
    assert.match(reçus(m)[0]!, texte, quoi);
  };
  const rienNeParti = (d: number, vus: number, quoi: string) => {
    assert.deepEqual(ecritures(d), [], `${quoi} : aucune frappe, aucun collage`);
    assert.deepEqual(gc.vus.slice(vus).filter((v) => v.startsWith('POST')), [], `${quoi} : aucun POST vers Gas City`);
    for (const m of [M1, M2, M3]) assert.deepEqual(reçus(m), [], `${quoi} : rien chez ${m}`);
  };
  const refus = (r: Reponse, attendu: RegExp, quoi: string) => {
    assert.ok(!r.ok, `${quoi} : accepté (${JSON.stringify(r)})`);
    if (!r.ok) assert.match(r.erreur.message, attendu, quoi);
  };

  before(async () => {
    mkdirSync(join(tmp, 'home'));
    mkdirSync(dossier);
    writeFileSync(html, "<!doctype html><html><head><title>A</title></head><body><svg><rect data-ancre='barre A'/></svg></body></html>");
    gc = await creerFauxGasCity({ sessions: { 'mayor-1': { id: 's-1' }, 'mayor-2': { id: 's-2' }, 'mayor-3': { id: 's-3' } }, racine: join(tmp, 'city') });
    // Le second faux Gas City est celui de `city` : une city, un rig de chemin absolu ; le reste est vide ; GET seulement.
    const routes: Record<string, unknown> = {
      '/v0/cities': { items: [{ name: 'essai', running: true }] },
      '/v0/city/essai/status': { name: 'essai', path: join(tmp, 'ville'), uptime_sec: 60, agents: { running: 1, total: 1 }, work: { in_progress: 0 }, rig_details: [{ name: 'rig-a', path: RIG_A, suspended: false }] },
    };
    city = createServer((req, rep) => void rep.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(routes[req.url ?? ''] ?? { items: [] })));
    const portCity = await new Promise<number>((ok) => city.listen(0, '127.0.0.1', () => ok((city.address() as AddressInfo).port)));
    rendre = poserEnv(tmux, join(tmp, 'home'));
    const acces = join(tmp, 'acces-maire-1');
    writeFileSync(acces, '#!/bin/bash\nexec "$@"\n');
    chmodSync(acces, 0o755);
    // Les questions du maire : un fichier de deux questions (l'une du maire-3) et un faux outil qui note la variable `QUESTIONS_MAIRE`.
    const questions = join(tmp, 'questions.json');
    const brute = (n: number, o: Record<string, unknown> = {}) => ({ n, sujet: 'Sujet factice', titre: `Question ${n}`, texte: 'Le contexte.', choix: [['a', 'Oui'], ['b', 'Non']], avis: 'a', conseil: 'Pourquoi.', ref: 'Message factice', presse: false, posee: 1_700_000_000, ...o });
    writeFileSync(questions, JSON.stringify({ mise_a_jour: 1_700_000_000, prochain: 900, questions: [brute(1), brute(2, { maire: M3 })], repondues: [] }));
    const outil = join(tmp, 'faux-questions');
    writeFileSync(outil, `#!/bin/bash\ncat > /dev/null\nif [ "$1" = etat ]; then echo '{"en_attente":2,"presse":0,"maire_ecoute":true,"a_lire":0,"mise_a_jour":1700000000}'; else printf '%s' "$QUESTIONS_MAIRE" > '${join(tmp, 'questions-maire')}'; echo '{"n":2,"reponse":"2 = a","quand":1700000000,"maire_ecoute":true}'; fi\n`);
    chmodSync(outil, 0o755);
    const m = (id: string, o = {}) => maireFactice(tmp, tmux, gc, id, o);
    const { c: coeur, port } = await lancer({
      config: {
        modules: ['maire', 'planches', 'questions', 'city'],
        planches: { dossier },
        questions: { fichier: questions, commande: outil },
        city: { api: `http://127.0.0.1:${portCity}`, city: 'essai', etat_cadence: 1 },
        projets: [{ id: 'projet-a', maires: [m(M1, { acces: [acces] }), m(M2)], rigs: ['rig-a'] }, { id: 'projet-b', maires: [m(M3)] }],
      } as never,
      etat: join(tmp, 'etat'),
      journal: (l) => lignes.push(l),
    });
    c = coeur;
    k = await client(port);
    for (const id of [M1, M2, M3]) for (const base of ['etat', 'ecran']) k.envoyer({ t: 'abonner', sujet: sujetDe(base, id) });
    for (const sujet of ['planches.liste', 'planches.coin', 'questions.liste', 'questions.indicateur', 'questions.ecoute', 'city.etat', 'city.chaines', 'city.fils', 'coeur.config']) k.envoyer({ t: 'abonner', sujet });
    await attendreVrai(() => [M1, M2, M3].every((id) => (dernierEtat(k, sujetDe('etat', id)) as { sid?: string } | undefined)?.sid === SID[id]), 'les trois maires ont trouvé leur session');
    // Les planches : une par maire, une sans clé (planche d'avant), une à clé fautive, une dont le maire a quitté la config.
    for (const [id, maire] of [['pl-m1', M1], ['pl-m2', M2], ['pl-lot', M2], ['pl-etat', M2], ['pl-m3', M3], ['pl-sans-cle', M1], ['pl-fautive', M2], ['pl-retire', M2]] as const) planche(id, maire);
    retoucher('pl-sans-cle', (x) => void delete x['maire']);
    retoucher('pl-fautive', (x) => void (x['maire'] = '../maire-2'));
    retoucher('pl-retire', (x) => void (x['maire'] = 'projet-a/maire-9'));
    await attendreVrai(() => (c.bus.lire('planches.liste') as { planches?: unknown[] } | undefined)?.planches?.length === 8, 'les huit planches sont listées');
    tmux.vider();
    for (const id of [M1, M2, M3]) tmux.session(SESSION[id]!, { gabarit: MODELE[id]!, id: SID[id]! });
  });
  after(async () => {
    k?.ws.close();
    await c?.arreter();
    await gc?.ferme();
    city?.closeAllConnections();
    city?.close();
    rendre?.();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('un commentaire, un lot et un envoi d’état d’une planche de maire-2 n’écrivent que chez maire-2, pendant que maire-1 a un écran interactif et maire-3 une question ouverte', async () => {
    await repos();
    ecran(M1, E.MODEL); // écran interactif ouvert chez maire-1
    ecran(M3, E.QUESTION);
    ouvrirQuestion(M3, 'q-3'); // question ouverte chez maire-3
    try {
      await attendreVrai(() => vueOuverte(M1), 'écran interactif de maire-1 ouvert');
      await attendreVrai(() => questionDe(M3) === 'q-3', 'la question de maire-3 est publiée');
      const cas: [string, () => Promise<Reponse>, RegExp][] = [
        ['commentaire', () => commandeDe('planches.commenter', { id: 'pl-m2', texte: 'Un commentaire du user', ancres: ['barre A'] }), /Un commentaire du user/],
        ['lot', () => commandeDe('planches.commenter', { id: 'pl-lot', commentaires: [{ texte: 'Premier du lot', ancres: ['barre A'] }, { texte: 'Deuxième du lot' }] }), /Premier du lot[\s\S]*Deuxième du lot/],
        [
          'état',
          async () => {
            assert.ok((await commandeDe('planches.ecrire_etat', { id: 'pl-etat', cle: 'choix', valeur: 'b' })).ok);
            return commandeDe('planches.envoyer_etat', { id: 'pl-etat' });
          },
          /pl-etat/,
        ],
      ];
      for (const [quoi, geste, texte] of cas) {
        tmux.vider();
        for (const id of [M1, M2, M3]) tmux.session(SESSION[id]!, { gabarit: MODELE[id]!, id: SID[id]! });
        const [d, vus] = [brutTmux(tmux).length, gc.vus.length];
        ecran(M2, E.ENQUETE); // la ligne d'enquête à l'écran : `envoyer` colle dans tmux (taper)
        const r = await geste();
        assert.ok(r.ok, `${quoi} : ${JSON.stringify(r)}`);
        seulChez(d, M2, texte, quoi);
        const posts = gc.vus.slice(vus).filter((v) => v.startsWith('POST'));
        assert.ok(posts.every((v) => v.includes('/session/s-2/')), `${quoi} : POST vers Gas City : ${posts.join(', ')}`);
      }
    } finally {
      rmSync(fichierQuestion(M3), { force: true });
    }
  });

  it('une planche sans clé, ou à clé mal formée, ne parle qu’à maire-1 (le premier maire) ; une planche de maire-1 aussi', async () => {
    await repos();
    for (const [id, quoi] of [['pl-sans-cle', 'planche sans clé'], ['pl-fautive', 'planche à clé mal formée'], ['pl-m1', 'planche de maire-1']] as const) {
      tmux.vider();
      for (const m of [M1, M2, M3]) tmux.session(SESSION[m]!, { gabarit: MODELE[m]!, id: SID[m]! });
      const d = brutTmux(tmux).length;
      ecran(M1, E.ENQUETE);
      const r = await commandeDe('planches.commenter', { id, texte: `pour ${id}` });
      // `pl-fautive` a été publiée pour maire-2 : sa clé retouchée à la main se lit comme absente, donc le premier maire (BR-11)
      assert.ok(r.ok, `${quoi} : ${JSON.stringify(r)}`);
      seulChez(d, M1, new RegExp(`pour ${id}`), quoi);
    }
  });

  it('une planche de maire-3 ne parle qu’à maire-3 ; si maire-3 a une question ouverte : 409, rien d’écrit nulle part', async () => {
    await repos();
    tmux.vider();
    for (const m of [M1, M2, M3]) tmux.session(SESSION[m]!, { gabarit: MODELE[m]!, id: SID[m]! });
    let d = brutTmux(tmux).length;
    ecran(M3, E.ENQUETE);
    const r = await commandeDe('planches.commenter', { id: 'pl-m3', texte: 'pour le maire trois' });
    assert.ok(r.ok, JSON.stringify(r));
    seulChez(d, M3, /pour le maire trois/, 'planche de maire-3');
    await repos();
    ecran(M3, E.QUESTION);
    ouvrirQuestion(M3, 'q-3b');
    try {
      await attendreVrai(() => questionDe(M3) === 'q-3b', 'la question de maire-3 est publiée');
      tmux.vider();
      for (const m of [M1, M2, M3]) tmux.session(SESSION[m]!, { gabarit: MODELE[m]!, id: SID[m]! });
      d = brutTmux(tmux).length;
      const vus = gc.vus.length;
      refus(await commandeDe('planches.commenter', { id: 'pl-m3', texte: 'pendant la question' }), /^409\b/, 'commentaire pendant une question ouverte');
      rienNeParti(d, vus, 'commentaire pendant une question ouverte');
    } finally {
      rmSync(fichierQuestion(M3), { force: true });
    }
  });

  it('maire de la planche retiré de la config : 409 sans rien écrire, sans consommer le débit de l’envoi d’état', async () => {
    await repos();
    tmux.vider();
    for (const m of [M1, M2, M3]) tmux.session(SESSION[m]!, { gabarit: MODELE[m]!, id: SID[m]! });
    const [d, vus] = [brutTmux(tmux).length, gc.vus.length];
    for (const geste of [
      () => commandeDe('planches.commenter', { id: 'pl-retire', texte: 'bonjour' }),
      () => commandeDe('planches.commenter', { id: 'pl-retire', commentaires: [{ texte: 'un' }, { texte: 'deux' }] }),
      () => commandeDe('planches.envoyer_etat', { id: 'pl-retire' }),
      () => commandeDe('planches.envoyer_etat', { id: 'pl-retire' }), // une seconde fois : toujours 409, jamais 429
    ]) {
      const r = await geste();
      refus(r, /^409 le maire de cette planche n'est plus configuré$/, 'planche d’un maire retiré');
      assert.ok(!JSON.stringify(r).includes('maire-9'), 'le refus recopie l’identité de la méta');
    }
    rienNeParti(d, vus, 'planche d’un maire retiré');
  });

  it('la réponse à une question de chaîne ne part que chez le maire nommé (`projet-b/maire-3`) ; maire-1 et maire-2 ne reçoivent rien', async () => {
    await repos();
    tmux.vider();
    for (const m of [M1, M2, M3]) tmux.session(SESSION[m]!, { gabarit: MODELE[m]!, id: SID[m]! });
    const [d, vus] = [brutTmux(tmux).length, gc.vus.length];
    ecran(M3, E.ENQUETE);
    const r = await commandeDe('city.repondre', { cle: 'confirmer:ab-r2:OQ-6', texte: 'Plutôt la seconde option', chaine: 'groupe/depot#1', question: 'Laquelle ?', maire: M3 });
    assert.ok(r.ok, JSON.stringify(r));
    seulChez(d, M3, /^\[Question confirmer:ab-r2:OQ-6 · groupe\/depot#1 « Laquelle \? »\] Plutôt la seconde option$/, 'réponse de chaîne');
    const posts = gc.vus.slice(vus).filter((v) => v.startsWith('POST'));
    assert.ok(posts.every((v) => v.includes('/session/s-3/')), `POST vers Gas City : ${posts.join(', ')}`);
  });

  it('une réponse de chaîne sans identité exploitable est refusée (400, 404 ou schéma) et rien n’est écrit, nulle part, ni dans le journal', async () => {
    await repos();
    tmux.vider();
    for (const m of [M1, M2, M3]) tmux.session(SESSION[m]!, { gabarit: MODELE[m]!, id: SID[m]! });
    const [d, vus, nLignes] = [brutTmux(tmux).length, gc.vus.length, lignes.length];
    const temoin = 'temoin-10c';
    const base = { cle: 'confirmer:ab-r2:OQ-7', texte: 'une réponse', chaine: 'groupe/depot#1', question: 'Laquelle ?' };
    refus(await commandeDe('city.repondre', base), /^400 champ maire requis/, 'sans maire');
    for (const maire of [`projet-a/${temoin}`, 'projet-c/maire-9', 'projet-a/maire-9', 'projet-b/maire-1', 'projet-a/maire-3', 'principal/maire']) {
      const r = await commandeDe('city.repondre', { ...base, maire });
      refus(r, /^404 maire inconnu$/, `maire inconnu ${maire.slice(0, 20)}`);
      assert.ok(!JSON.stringify(r).includes(temoin), 'le refus recopie la valeur');
    }
    for (const maire of ['', '..', 'projet-a/../maire-1', 'projet-a/maire-1/x', 'PROJET-A/MAIRE-1', `projet-a/${temoin}-${'x'.repeat(200)}`, 'projet-a/maire-1\n', 7, [M1], { id: M1 }]) {
      const r = await commandeDe('city.repondre', { ...base, maire });
      assert.ok(!r.ok && r.erreur.code === 'schema', `${JSON.stringify(maire).slice(0, 40)} : ${JSON.stringify(r).slice(0, 160)}`);
      assert.ok(!JSON.stringify(r).includes(temoin), 'le refus recopie la valeur');
    }
    // un message adressé à deux maires, ou à une liste, n'existe pas : le champ est une seule identité
    refus(await commandeDe('city.repondre', { ...base, maire: [M1, M2] }), /./, 'liste de maires');
    rienNeParti(d, vus, 'réponse de chaîne sans identité exploitable');
    assert.ok(!lignes.slice(nLignes).some((l) => l.includes(temoin) || l.includes('maire-9')), 'le journal ne contient aucune valeur d’identité refusée');
  });

  it('la variable QUESTIONS_MAIRE d’une réponse ne vient que de la question (maire-3), jamais de l’environnement du cœur', async () => {
    process.env['QUESTIONS_MAIRE'] = 'projet-a/maire-1'; // un héritage du processus du cœur : ne doit jamais passer
    try {
      const r = await commandeDe('questions.valider', { n: 2, lettre: 'a', commentaire: 'Oui' });
      assert.ok(r.ok, JSON.stringify(r));
      assert.equal(readFileSync(join(tmp, 'questions-maire'), 'utf8'), M3);
    } finally {
      delete process.env['QUESTIONS_MAIRE'];
    }
  });

  // AC-30, BR-38 : ce que planches, questions et city publient (sujets, retours de commandes, journal) ne porte ni socket, ni commande
  // d'accès, ni chemin de config (dossiers des planches, fichier et outil des questions, crochets et transcripts des maires, rigs).
  it('rien de ce que planches, questions et city publient ne porte un socket, une commande d’accès ou un chemin de config', async () => {
    await attendreVrai(() => ['planches.liste', 'planches.coin', 'questions.liste', 'city.etat'].every((n) => c.bus.lire(n) !== undefined), 'les sujets sont publiés');
    const noms = c.bus.noms().filter((n) => /^(planches|questions|city)\./.test(n));
    assert.ok(noms.length >= 4, `sujets publiés : ${noms.join(', ')}`);
    const retours = {
      etat: await commandeDe('planches.etat', { id: 'pl-etat' }),
      versions: await commandeDe('planches.versions', { id: 'pl-m2' }),
      commenter: await commandeDe('planches.commenter', { id: 'pl-retire', texte: 'x' }),
      repondre: await commandeDe('city.repondre', { cle: 'confirmer:ab-r2:OQ-8', texte: 'x', chaine: 'g/d#1', question: 'q', maire: 'projet-a/maire-9' }),
    };
    const publie = { sujets: Object.fromEntries(noms.map((n) => [n, c.bus.lire(n)])), config: c.bus.lire('coeur.config'), retours, journal: lignes };
    const texte = JSON.stringify(publie);
    const interdits: [string, string][] = [
      ['racine des essais (dossiers, fichiers et chemins de config)', tmp], ['socket', '.sock'], ['commande d’accès', 'acces-maire'], ['adresse de l’API des maires', gc.api],
      ['chemin d’un rig', RIG_A], ['outil des questions', 'faux-questions'], ['dossier des planches', dossier],
    ];
    for (const [quoi, valeur] of interdits) assert.ok(!texte.includes(valeur), `${quoi} publié`);
    // la recette n'est pas vide : les planches, les questions et la city publient bien leurs vues, avec les maires par leur identité
    const vue = (n: string) => JSON.stringify(c.bus.lire(n));
    assert.ok(vue('planches.liste').includes('pl-m2') && vue('planches.liste').includes(M2), 'la galerie porte les planches et leur maire');
    assert.ok(vue('questions.liste').includes(M3), 'la liste des questions porte le maire de la question');
    assert.ok(vue('city.etat').includes('rig-a'), 'city publie le nom du rig');
  });
});

// ── Envoi suivi (#106) : « remis » dès l'accusé, `livraisons` sans fuite ─────────────────────────────────────────────────────
// Bloc nouveau : aucune recette existante n'est touchée. Le vrai cœur, un maire factice (`maire` seule), le faux tmux et le faux Gas City.
// Le champ `suivi` est un motif fermé ; `livraisons` est omis tant que la page n'a pas donné de `suivi`, puis ne porte ni texte, ni écran,
// ni chemin, ni session.
describe('envoi suivi (#106) : « remis », `livraisons` et non-fuite', () => {
  const SECRET = 'texte-secret-de-projet-a-à-ne-jamais-republier';
  const MARQUEUR = 'MARQUEUR-ECRAN-DE-MAIRE-1';

  it('le schéma de `suivi` : huit caractères hexadécimaux en minuscules, rien d’autre ; une commande nouvelle aucune', async () => {
    const { ajv } = await import('../src/modules.ts');
    const { default: maire } = await import('../../modules/maire/serveur.ts');
    const valide = ajv.compile(maire.commandes.envoyer.schema);
    assert.ok(valide({ message: 'bonjour', suivi: 'a1b2c3d4' }));
    for (const suivi of ['', 'a1b2c3d', 'a1b2c3d45', 'A1B2C3D4', 'a1b2c3dg', 'a1b2c3d4\n', ' a1b2c3d4', '../../x', 5, null, ['a1b2c3d4']]) assert.equal(valide({ message: 'bonjour', suivi }), false, JSON.stringify(suivi));
    assert.equal(valide({ message: 'bonjour', suivi: 'a1b2c3d4', autre: 1 }), false, 'schéma toujours fermé');
    assert.equal(Object.keys(maire.commandes).length, 21, 'aucune commande nouvelle de #106 (la vingtième est `geste`, #110 ; la vingt et unième est `relancer`, #116)');
  });

  // #109 — prouvait : « remis » à l'accusé, puis `livraisons`, exactement un `submit` chez Gas City (la voie d'alors). Prouve : la même propriété
  // sous `envoi: "gascity"` (retour arrière : l'état d'avant, à l'octet) ; la voie par défaut (tmux d'abord : aucun `submit`, « livre » après la
  // vérification du collage) est prouvée par `securite-envoi-tmux.test.ts` et `modules/maire/test/envoi-tmux.test.ts`. Rien n'est retiré.
  it('le vrai cœur : « remis » à l’accusé, puis `livraisons` dans l’état publié, sans texte, écran, chemin ni session ; sans `suivi`, rien (sous envoi: "gascity", #109)', async () => {
    const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-suivi-'));
    const tmux = creerFauxTmux(tmp);
    const rendre = poserEnv(tmux, join(tmp, 'home'));
    mkdirSync(join(tmp, 'home'));
    const crochets = join(tmp, 'crochets');
    mkdirSync(crochets, { recursive: true });
    tmux.session('mayor', { id: 's1' });
    tmux.ecran(`${E.SAISIE}\n${MARQUEUR}`);
    const gc = await creerFauxGasCity({ sessions: { mayor: { id: 's1', session_name: 'mayor' } }, racine: join(tmp, 'city') });
    const { c, port } = await lancer({
      config: { modules: ['maire'], maire: { api: gc.api, city: 'essai', tmux: tmux.socket('suivi'), crochets, transcripts: join(tmp, 'projets'), historique: join(tmp, 'home', 'history.jsonl'), sessions: join(tmp, 'home', 'sessions'), envoi: 'gascity' } },
      etat: join(tmp, 'etat'),
    });
    try {
      const k = await client(port);
      k.envoyer({ t: 'abonner', sujet: 'maire.etat' });
      await attendreVrai(() => (dernierEtat(k, 'maire.etat') as { sid?: string } | undefined)?.sid === 's1', 'le maire a trouvé sa session');
      assert.ok(!('livraisons' in (dernierEtat(k, 'maire.etat') as object)), 'avant tout `suivi` : aucun champ');

      // sans `suivi` : la réponse de Gas City, comme avant, et toujours aucun champ
      const sans = await commande(k, 'envoyer', { message: 'sans suivi' });
      assert.deepEqual((sans as { resultat?: unknown }).resultat, { status: 'accepted' });
      assert.ok(!('livraisons' in (c.bus.lire('maire.etat') as object)));

      // un `suivi` hors motif : refusé par le schéma, rien n'est envoyé
      const avant = gc.soumis.length;
      const mauvais = await commande(k, 'envoyer', { message: SECRET, suivi: 'pas-un-suivi' });
      assert.equal(mauvais.ok, false, 'refus de schéma');
      assert.ok(!JSON.stringify(mauvais).includes(SECRET), 'l’erreur ne recopie pas le texte');
      assert.equal(gc.soumis.length, avant);

      // avec `suivi` : « remis », puis l'issue dans l'état publié
      const remis = await commande(k, 'envoyer', { message: SECRET, suivi: 'a1b2c3d4' });
      assert.deepEqual((remis as { resultat?: unknown }).resultat, { status: 'remis', id: 'a1b2c3d4' });
      await attendreVrai(() => (c.bus.lire('maire.etat') as { livraisons?: unknown[] }).livraisons !== undefined, 'l’issue de la livraison publiée');
      const etat = c.bus.lire('maire.etat') as { livraisons: Record<string, unknown>[] };
      assert.deepEqual(etat.livraisons, [{ id: 'a1b2c3d4', etat: 'livre' }]);
      assert.equal(gc.soumis.filter((s) => (s.corps as { message?: string }).message === SECRET).length, 1, 'exactement un submit');

      // un `suivi` déjà vu : 409, sans rien envoyer
      const double = await commande(k, 'envoyer', { message: 'autre texte', suivi: 'a1b2c3d4' });
      assert.match(JSON.stringify(double), /409 cet envoi est déjà parti/);
      assert.equal(gc.soumis.length, avant + 1);

      // non-fuite : le champ nouveau ne porte que l'identifiant de la page, l'état et le message d'erreur du serveur
      const champ = JSON.stringify(etat.livraisons);
      for (const interdit of [SECRET, MARQUEUR, 's1', 'mayor', tmp, tmux.socket('suivi'), 'sans suivi']) assert.ok(!champ.includes(interdit), `livraisons ne porte pas « ${interdit} »`);
      for (const interdit of [SECRET, MARQUEUR]) assert.ok(!JSON.stringify(c.bus.lire('maire.etat')).includes(interdit), `l'état publié ne porte pas « ${interdit} »`);
      k.ws.close();
    } finally {
      await c.arreter();
      await gc.ferme();
      rendre();
      rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('regard : la pause ne desserre rien (#111)', () => {
  const FIXTURES = join(import.meta.dirname, 'modules');
  const SECRET_REGARD = 'valeur-secrete-factice-111';
  const faux = async () => {
    let n = 0;
    const srv = createServer((_q, r) => {
      n += 1;
      r.end('ok');
    });
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
    return { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`, vus: () => n, fermer: () => new Promise((ok) => (srv.closeAllConnections(), srv.close(ok))) };
  };
  const attendre = async (ok: () => boolean, quoi: string) => {
    for (const fin = Date.now() + 8000; !ok(); await new Promise((r) => setTimeout(r, 25))) assert.ok(Date.now() < fin, quoi);
  };

  it('`regard` fautif : l’erreur de `coeur.config` nomme `regard.grace_s`, jamais la valeur', async () => {
    const { c } = await lancer({ config: { modules: [], regard: { grace_s: SECRET_REGARD } } as never });
    try {
      await attendre(() => c.bus.lire('coeur.config') !== undefined, 'coeur.config publié');
      const v = c.bus.lire('coeur.config') as ConfigVue;
      assert.equal(v.erreurs.length, 1);
      assert.ok(v.erreurs[0]!.includes('regard.grace_s'), v.erreurs[0]);
      assert.ok(!JSON.stringify(v).includes(SECRET_REGARD), 'la valeur de la config est dans la trame');
      assert.ok(!('regard' in v), '`coeur.config` ne publie pas la clé');
    } finally {
      await c.arreter();
    }
  });

  it('`coeur.sources` ne porte que le booléen `rafraichit` en plus des champs d’avant', async () => {
    const f = await faux();
    const { c, port } = await lancer({ config: { modules: ['guetteur'], guetteur: { url: f.url } }, chemins: [FIXTURES], regardMs: 300 });
    try {
      const k = await client(port);
      k.envoyer({ t: 'abonner', sujet: 'coeur.sources' });
      const m = await k.attendre((x) => x.t === 'etat' && x.sujet === 'coeur.sources');
      const admis = new Set(['nom', 'libelle', 'etat', 'a', 'erreur', 'rafraichit']);
      const sources = (m.t === 'etat' ? m.valeur : []) as Record<string, unknown>[];
      assert.ok(sources.length > 0);
      for (const s of sources) {
        for (const [cle, val] of Object.entries(s)) {
          assert.ok(admis.has(cle), `champ inattendu : ${cle}`);
          if (cle === 'rafraichit') assert.strictEqual(val, true);
        }
      }
      k.ws.close();
    } finally {
      await c.arreter();
      await f.fermer();
    }
  });

  it('une socket sans `bonjour` ne réveille aucune source : le faux Gas City ne reçoit rien', async () => {
    const f = await faux();
    const { c, port } = await lancer({ config: { modules: ['guetteur'], guetteur: { url: f.url, cadence: 1 } }, chemins: [FIXTURES], regardMs: 300 });
    try {
      const muet = await client(port, { bonjour: false });
      const debut = c.registre.tours;
      await attendre(() => c.registre.tours >= debut + 3, '3 tours de tic');
      assert.equal(c.regarde(), false);
      assert.equal(f.vus(), 0);
      muet.ws.close();
    } finally {
      await c.arreter();
      await f.fermer();
    }
  });
});
