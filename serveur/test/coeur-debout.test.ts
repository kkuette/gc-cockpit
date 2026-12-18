// gc-cockpit#81 : le cœur ne tombe plus (H2, M1, B6 ; H1 est dans securite.test.ts).
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { after, before, describe, it } from 'node:test';
import type { ConfigVue } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';
import { client, lancer, RACINE } from './aide.ts';

const FIXTURES = join(import.meta.dirname, 'modules');
const vue = (m: { t: string; valeur?: unknown }) => m.valeur as ConfigVue;

describe('H2 : une valeur non sérialisable d’un module n’atteint ni le cœur ni les autres modules', () => {
  let c: Cockpit;
  let port: number;
  const lignes: string[] = [];
  before(async () => ({ c, port } = await lancer({ config: { modules: ['fragile', 'demo'] }, chemins: [FIXTURES, join(RACINE, 'modules')], journal: (m) => lignes.push(m) })));
  after(() => c.arreter());

  for (const [commande, motif] of [['publier_bigint', /publier sur etat refusé/], ['publier_cycle', /publier sur etat refusé/], ['ajouter_bigint', /ajouter sur journal refusé/]] as const) {
    it(`${commande} : refusé et journalisé, une page abonnée avant comme après reste servie`, async () => {
      const avant = await client(port);
      avant.envoyer({ t: 'abonner', sujet: 'fragile.etat' });
      avant.envoyer({ t: 'commande', id: 'x', nom: `fragile.${commande}`, args: {} });
      await avant.attendre((m) => m.t === 'reponse' && m.id === 'x');
      for (const fin = Date.now() + 30_000; !lignes.some((l) => motif.test(l)) && Date.now() < fin; ) await new Promise((r) => setTimeout(r, 25));
      assert.ok(lignes.some((l) => motif.test(l) && l.startsWith('fragile :')), lignes.join('\n'));
      // abonnée plus tard : le rejeu de l'état ne lève pas non plus
      const apres = await client(port);
      apres.envoyer({ t: 'abonner', sujet: 'fragile.etat' });
      apres.envoyer({ t: 'commande', id: 'y', nom: 'demo.incrementer', args: { pas: 1 } });
      const r = await apres.attendre((m) => m.t === 'reponse' && m.id === 'y');
      assert.ok(r.t === 'reponse' && r.ok, 'les autres modules répondent');
      avant.ws.close();
      apres.ws.close();
    });
  }

  it('résultat de commande non sérialisable : échec propre pour cet appel seul', async () => {
    const k = await client(port);
    k.envoyer({ t: 'commande', id: 'r', nom: 'fragile.resultat_bigint', args: {} });
    const r = await k.attendre((m) => m.t === 'reponse' && m.id === 'r');
    assert.ok(r.t === 'reponse' && !r.ok && /non sérialisable/.test(r.erreur.message));
    k.envoyer({ t: 'commande', id: 's', nom: 'fragile.publier_ok', args: {} });
    const s = await k.attendre((m) => m.t === 'reponse' && m.id === 's');
    assert.ok(s.t === 'reponse' && s.ok, 'le même module répond encore');
    assert.deepEqual(c.bus.lire('fragile.etat'), { ok: true });
    assert.equal(c.registre.modules.get('fragile')?.panne, undefined, 'le module n’est pas tombé');
    k.ws.close();
  });
});

describe('B6 : une valeur non clonable ne fait pas conclure à un cœur parti', () => {
  let c: Cockpit;
  let port: number;
  const lignes: string[] = [];
  before(async () => ({ c, port } = await lancer({ config: { modules: ['fragile'] }, chemins: [FIXTURES], journal: (m) => lignes.push(m) })));
  after(() => c.arreter());

  it('une fonction dans le résultat d’une commande : échec de cet appel, le module reste vivant et répond encore', async () => {
    const k = await client(port);
    k.envoyer({ t: 'commande', id: 'f', nom: 'fragile.resultat_fonction', args: {} });
    const r = await k.attendre((m) => m.t === 'reponse' && m.id === 'f');
    assert.ok(r.t === 'reponse' && !r.ok && /could not be cloned/.test(r.erreur.message), JSON.stringify(r));
    k.envoyer({ t: 'commande', id: 'g', nom: 'fragile.publier_ok', args: {} });
    const g = await k.attendre((m) => m.t === 'reponse' && m.id === 'g');
    assert.ok(g.t === 'reponse' && g.ok, 'le même module répond ensuite');
    assert.equal(c.registre.modules.get('fragile')?.panne, undefined, 'le module n’est pas tombé');
    assert.ok(!lignes.some((l) => /cœur parti|en panne/.test(l)), lignes.join('\n'));
    k.ws.close();
  });
});

describe('M1 : config au JSON valide mais mal typé', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-forme-'));
  const fichierConfig = join(tmp, 'config.json');
  let c: Cockpit;
  let port: number;
  before(async () => {
    writeFileSync(fichierConfig, JSON.stringify({ modules: ['demo'], titre: 'avant' }));
    ({ c, port } = await lancer({ config: { modules: ['demo'], titre: 'avant' }, fichierConfig, veille: true }));
  });
  after(async () => {
    await c.arreter();
    rmSync(tmp, { recursive: true, force: true });
  });
  const remplacer = (texte: string) => {
    writeFileSync(`${fichierConfig}.tmp`, texte);
    renameSync(`${fichierConfig}.tmp`, fichierConfig);
  };

  for (const mauvaise of ['{"modules":"demo"}', '{"modules":{}}', '{"modules":["demo",3]}', '{"titre":4}', '{"onglets":"x"}', '{"accueil":[]}', 'null', '[]', '"x"']) {
    it(`à chaud, ${mauvaise} : refusée, l’ancienne reste, un remplacement suivant est vu`, async () => {
      const k = await client(port);
      k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
      remplacer(mauvaise);
      const m = await k.attendre((x) => x.t === 'etat' && vue(x).erreurs.some((e) => e.startsWith('config illisible')), 5000);
      assert.equal(vue(m).titre, 'avant');
      assert.ok(vue(m).onglets.some((o) => o.module === 'demo'), 'demo toujours chargé');
      assert.match(vue(m).erreurs.join(' '), /doit être|racine/);
      remplacer(JSON.stringify({ modules: ['demo'], titre: 'avant' }));
      await k.attendre((x) => x.t === 'etat' && !vue(x).erreurs.some((e) => e.startsWith('config illisible')), 5000);
      k.ws.close();
    });
  }

  it('au démarrage, la clé fautive est ignorée, le cœur démarre sans module et l’erreur est affichée', async () => {
    for (const brute of [{ modules: 'demo' }, { modules: {} }, { titre: 4, onglets: 'x', accueil: 1 }] as const) {
      const { c: autre, port: p } = await lancer({ config: brute as never });
      try {
        const k = await client(p);
        k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
        const m = await k.attendre((x) => x.t === 'etat');
        assert.match(vue(m).erreurs.join(' '), /config invalide au démarrage/);
        if ('modules' in brute) assert.equal(vue(m).onglets.length, 0, 'aucun module chargé');
        else assert.equal(vue(m).titre, 'cockpit');
        k.ws.close();
      } finally {
        await autre.arreter();
      }
    }
  });
});

describe('B6 : l’hôte de module et un cœur parti', () => {
  // Déterministe : la souche fait échouer `process.send` comme un EPIPE. Sans le rappel de `envoyer`, l'erreur serait émise
  // sur `process` : sortie 1 et pile complète.
  it('envoi en EPIPE : sortie 0 et une seule ligne courte, sans pile', { timeout: 20_000 }, async () => {
    const hote = fork(join(RACINE, 'serveur', 'src', 'hote-module.ts'), [], {
      execArgv: ['--import', pathToFileURL(join(import.meta.dirname, 'souche-epipe.ts')).href],
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT')),
    });
    let err = '';
    hote.stderr?.on('data', (d) => (err += d));
    const sortie = new Promise<number | null>((ok) => hote.once('exit', (code) => ok(code)));
    hote.send({ t: 'init', fichier: join(FIXTURES, 'bavard', 'serveur.ts'), config: {}, instance: { nom: 'essai', port: 0, etat: '', theme: '' }, cle: Buffer.alloc(32) });
    await new Promise<void>((ok, ko) => {
      const t = setTimeout(() => ko(new Error('pas de description')), 10_000);
      hote.once('message', () => (clearTimeout(t), ok()));
    });
    hote.send({ t: 'demarrer' });
    assert.equal(await sortie, 0, err);
    assert.match(err, /cœur parti, sortie/);
    assert.ok(!/EPIPE|\n\s+at /.test(err), `pile dans le journal :\n${err}`);
    assert.equal(err.split('\n').filter(Boolean).length, 1, err);
  });

  it('canal fermé juste avant un envoi : sortie 0 et une seule ligne courte, sans pile', { timeout: 20_000 }, async () => {
    const hote = fork(join(RACINE, 'serveur', 'src', 'hote-module.ts'), [], {
      execArgv: [],
      serialization: 'advanced',
      stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
      env: { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT')), BAVARD_COUPE: '1' },
    });
    let err = '';
    hote.stderr?.on('data', (d) => (err += d));
    const sortie = new Promise<number | null>((ok) => hote.once('exit', (code) => ok(code)));
    hote.send({ t: 'init', fichier: join(FIXTURES, 'bavard', 'serveur.ts'), config: {}, instance: { nom: 'essai', port: 0, etat: '', theme: '' }, cle: Buffer.alloc(32) });
    await new Promise<void>((ok, ko) => {
      const t = setTimeout(() => ko(new Error('pas de description')), 10_000);
      hote.once('message', () => (clearTimeout(t), ok()));
    });
    hote.send({ t: 'demarrer' });
    assert.equal(await sortie, 0);
    assert.ok(!/EPIPE|ERR_IPC_CHANNEL_CLOSED|\n\s+at /.test(err), `pile dans le journal :\n${err}`);
    assert.ok(err.split('\n').filter(Boolean).length <= 1, `plus d'une ligne :\n${err}`);
  });

  for (let tour = 1; tour <= 3; tour++) {
    it(`tour ${tour} : canal fermé en pleine publication, sortie 0 et aucune pile dans le journal`, { timeout: 20_000 }, async () => {
      const hote = fork(join(RACINE, 'serveur', 'src', 'hote-module.ts'), [], {
        execArgv: [],
        serialization: 'advanced',
        stdio: ['ignore', 'ignore', 'pipe', 'ipc'],
        env: Object.fromEntries(Object.entries(process.env).filter(([k]) => k !== 'NODE_TEST_CONTEXT')),
      });
      let err = '';
      hote.stderr?.on('data', (d) => (err += d));
      const sortie = new Promise<number | null>((ok) => hote.once('exit', (code) => ok(code)));
      hote.send({ t: 'init', fichier: join(FIXTURES, 'bavard', 'serveur.ts'), config: {}, instance: { nom: 'essai', port: 0, etat: '', theme: '' }, cle: Buffer.alloc(32) });
      await new Promise<void>((ok, ko) => {
        const t = setTimeout(() => ko(new Error('pas de description')), 10_000);
        hote.once('message', () => (clearTimeout(t), ok()));
      });
      let publications = 0;
      hote.on('message', () => (publications += 1));
      hote.send({ t: 'demarrer' });
      for (const fin = Date.now() + 30_000; publications < 20 && Date.now() < fin; ) await new Promise((r) => setTimeout(r, 5));
      assert.ok(publications >= 20, 'le module publie');
      hote.disconnect();
      assert.equal(await sortie, 0);
      assert.ok(!/EPIPE|ERR_IPC_CHANNEL_CLOSED|\n\s+at /.test(err), `pile dans le journal :\n${err}`);
      assert.ok(err.split('\n').filter(Boolean).length <= 1, `plus d'une ligne :\n${err}`);
    });
  }
});
