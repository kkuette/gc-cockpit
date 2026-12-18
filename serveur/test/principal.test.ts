// `principal.ts` en processus principal (gc-cockpit#76) : premier plan, journal sur la sortie standard, arrêt propre sur SIGTERM
// (modules arrêtés, aucun orphelin, même un module qui bloque sa boucle à l'arrêt), config refusée = sortie 1 sans extrait du
// fichier, `--ecoute` avec les règles de la clé `ecoute`. Vrais processus : HOME temporaire, sans les variables XDG ni
// NODE_TEST_CONTEXT ; chaque attente vise un état observé, avec une borne ; aucun processus ne survit au test.
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { installerModule } from '../../outils/installation.ts';

const racine = mkdtempSync(join(tmpdir(), 'gc-principal-'));
const PRINCIPAL = join(import.meta.dirname, '..', 'src', 'principal.ts');
const DEMO = join(import.meta.dirname, '..', '..', 'modules', 'demo');
const BORNE_MS = 20_000;
const ARRET_TERMINE = 'arrêt terminé';
const RETENU = 'bloquant : arrêt retenu';
const vivants = new Set<ChildProcess>();
after(() => {
  for (const p of vivants) p.kill('SIGKILL');
  rmSync(racine, { recursive: true, force: true });
});

// Environnement d'un processus de test : HOME à part, aucune variable XDG ni NODE_TEST_CONTEXT, rien d'autre de la machine.
function env(home: string): Record<string, string> {
  return { PATH: process.env.PATH ?? '', HOME: home, LANG: 'C.UTF-8' };
}
const dossierConfig = (home: string, instance: string) => join(home, '.config', 'gc-cockpit', instance);
const dossierModules = (home: string, instance: string) => join(home, '.local', 'share', 'gc-cockpit', instance, 'modules');

function instance(nom: string, config: object | string): string {
  const home = join(racine, nom);
  const conf = dossierConfig(home, 'essai');
  mkdirSync(conf, { recursive: true });
  writeFileSync(join(conf, 'config.json'), typeof config === 'string' ? config : JSON.stringify(config));
  return home;
}

// Lance principal.ts et attend la ligne « écoute sur … » (ou la sortie) ; rend le processus, sa sortie et l'adresse annoncée.
async function demarrer(home: string, args: string[] = []) {
  const p = spawn(process.execPath, [PRINCIPAL, '--instance', 'essai', '--port', '0', ...args], { env: env(home), stdio: ['ignore', 'pipe', 'pipe'] });
  vivants.add(p);
  let out = '';
  let err = '';
  p.stdout.on('data', (d: Buffer) => (out += d));
  p.stderr.on('data', (d: Buffer) => (err += d));
  const fin = new Promise<{ code: number | null; signal: string | null }>((ok) => p.on('exit', (code, signal) => (vivants.delete(p), ok({ code, signal }))));
  const adresse = await new Promise<string | null>((ok, ko) => {
    const t = setTimeout(() => ko(new Error(`pas de ligne d'écoute en ${BORNE_MS} ms : ${out} ${err}`)), BORNE_MS);
    const voir = () => {
      const m = /écoute sur http:\/\/(.+?):(\d+)\//.exec(out);
      if (!m) return;
      clearTimeout(t);
      ok(`${m[1]}:${m[2]}`);
    };
    p.stdout.on('data', voir);
    void fin.then(() => (clearTimeout(t), ok(null)));
  });
  return { p, fin, adresse, sortie: () => out, erreurs: () => err };
}

function get(adresse: string, host: string, entetes: Record<string, string> = {}): Promise<number> {
  const [hote, port] = [adresse.slice(0, adresse.lastIndexOf(':')).replace(/^\[|\]$/g, ''), Number(adresse.slice(adresse.lastIndexOf(':') + 1))];
  return new Promise((ok, ko) => {
    const r = request({ host: hote, port, path: '/', headers: { Host: host, ...entetes } }, (res) => (res.resume(), ok(res.statusCode ?? 0)));
    r.on('error', ko);
    r.end();
  });
}

// Pids des enfants directs d'un processus (Linux : /proc/<pid>/task/*/children).
function enfants(pid: number): number[] {
  try {
    return readdirSync(`/proc/${pid}/task`).flatMap((t) => readFileSync(`/proc/${pid}/task/${t}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number));
  } catch {
    return [];
  }
}
function existe(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code !== 'ESRCH';
  }
}
async function attendre(ok: () => boolean, quoi: string, ms = BORNE_MS): Promise<void> {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > fin) throw new Error(`attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

// Un port libre de la boucle locale, puis rendu : sert à vérifier que rien n'y écoute après un refus.
async function portLibre(): Promise<number> {
  const s = createServer();
  await new Promise<void>((ok) => s.listen(0, '127.0.0.1', ok));
  const port = (s.address() as { port: number }).port;
  await new Promise((ok) => s.close(ok));
  return port;
}

// Installe un module dans l'instance par le seul chemin admis (installerModule : tests, contrat, construction).
async function installer(home: string, source: string): Promise<void> {
  await installerModule(source, { modules: dossierModules(home, 'essai'), autorises: [racine, join(import.meta.dirname, '..', '..', 'modules')], construction: join(home, 'construction') });
}

// Module qui bloque sa boucle d'événements quand l'arrêt arrive : ni son minuteur de sortie (1 s), ni la fermeture du canal
// ne peuvent le faire sortir. Seul un SIGKILL l'arrête.
function moduleBloquant(): string {
  const src = join(racine, 'sources', 'bloquant');
  mkdirSync(src, { recursive: true });
  writeFileSync(join(src, 'module.json'), JSON.stringify({ nom: 'bloquant', version: '0.0.1', description: 'module de test qui bloque à l’arrêt', coeur: 1, onglets: [] }));
  writeFileSync(
    join(src, 'serveur.ts'),
    [
      "import { writeSync } from 'node:fs';",
      `export default { nom: 'bloquant', demarrer(ctx) { ctx.signal.addEventListener('abort', () => { writeSync(1, ${JSON.stringify(RETENU + '\n')}); for (;;) {} }); } };`,
      '',
    ].join('\n'),
  );
  return src;
}

describe('principal.ts au premier plan (gc-cockpit#76)', () => {
  it('démarre au premier plan : la ligne d’écoute sur la sortie standard, la page servie à localhost', async () => {
    const home = instance('premier-plan', { modules: [] });
    const s = await demarrer(home);
    try {
      const adresse = s.adresse ?? '';
      assert.ok(adresse.startsWith('127.0.0.1:'), s.sortie());
      assert.equal(await get(adresse, `localhost:${adresse.split(':')[1]}`), 200);
    } finally {
      s.p.kill('SIGTERM');
      await s.fin;
    }
  });

  it('#88 aucun jeton : le démarrage ne crée pas de fichier de jeton ; un fichier d\'avant est signalé au journal, jamais lu ni supprimé', async () => {
    const neuf = instance('sans-jeton', { modules: [] });
    const s = await demarrer(neuf);
    try {
      assert.equal(existsSync(join(dossierConfig(neuf, 'essai'), 'jeton')), false);
      assert.ok(!/jeton/.test(s.sortie()), s.sortie());
    } finally {
      s.p.kill('SIGTERM');
      await s.fin;
    }
    const ancien = instance('jeton-d-avant', { modules: [] });
    const fichier = join(dossierConfig(ancien, 'essai'), 'jeton');
    writeFileSync(fichier, 'ancien-jeton-0123456789\n');
    const t = await demarrer(ancien);
    try {
      await attendre(() => /ne sert plus/.test(t.sortie()), 'l\'avis du fichier de jeton devenu inutile');
      assert.equal(t.sortie().split('\n').filter((l) => /ne sert plus/.test(l)).length, 1);
      assert.ok(!t.sortie().includes('ancien-jeton') && !t.erreurs().includes('ancien-jeton'));
      assert.equal(readFileSync(fichier, 'utf8'), 'ancien-jeton-0123456789\n');
    } finally {
      t.p.kill('SIGTERM');
      await t.fin;
    }
  });

  it('SIGTERM : arrêt terminé (ligne sur la sortie standard), sortie 0, tous les modules arrêtés, aucun orphelin — même un module qui bloque à l’arrêt', async () => {
    const home = instance('arret', { modules: ['demo', 'bloquant'], sources_modules: [racine] });
    await installer(home, DEMO);
    await installer(home, moduleBloquant());
    const s = await demarrer(home);
    assert.ok(s.adresse, s.erreurs());
    await attendre(() => /demo : chargé/.test(s.sortie()) && /bloquant : chargé/.test(s.sortie()), 'deux modules chargés');
    const pids = enfants(s.p.pid ?? 0);
    try {
      assert.equal(pids.length, 2, `deux processus de module : ${pids.join(' ')}`);
      s.p.kill('SIGTERM');
      // Le module bloquant écrit RETENU sur le tube partagé (descripteur 1) de façon synchrone avant de boucler ; le cœur n'écrit
      // ARRET_TERMINE qu'après la mort de tous les modules, donc toujours après : l'ordre se juge dans le même tube, sans fenêtre
      // de temps. Limite : un tube plein (non bloquant) rendrait EAGAIN ; sans effet ici, l'essai lit en continu et la ligne est courte.
      const { code, signal } = await s.fin;
      assert.deepEqual({ code, signal }, { code: 0, signal: null });
      await attendre(() => s.sortie().split('\n').includes(ARRET_TERMINE), 'la ligne d\'arrêt terminé dans la sortie', BORNE_MS);
      const l = s.sortie().split('\n');
      assert.ok(l.includes(RETENU) && l.indexOf(RETENU) < l.indexOf(ARRET_TERMINE), `ordre : ${s.sortie()}`);
      for (const pid of pids) assert.equal(existe(pid), false, `le module ${pid} ne survit pas au cœur`);
    } finally {
      for (const pid of pids) if (existe(pid)) process.kill(pid, 'SIGKILL'); // un échec ne laisse pas tourner le module bloqué
    }
  });

  it('SIGTERM pendant le chargement des modules : le cœur attend la fin du démarrage, juge la ligne d’arrêt terminé et sort 0, aucun orphelin', async () => {
    const src = join(racine, 'sources', 'lent');
    const actif = join(racine, 'lent-barriere');
    const marqueur = join(racine, 'lent-entree');
    const liberer = join(racine, 'lent-liberer');
    mkdirSync(src, { recursive: true });
    writeFileSync(join(src, 'module.json'), JSON.stringify({ nom: 'lent', version: '0.0.1', description: 'module de test lent à démarrer', coeur: 1, onglets: [] }));
    // La barrière est au chargement du module (`demarrer` est appelé après `decrit`, qui précède la ligne d'écoute ; le test de
    // contrat de l'installation importe aussi le module sans le démarrer, d'où le fichier `actif` posé après l'installation).
    writeFileSync(
      join(src, 'serveur.ts'),
      [
        "import { existsSync, writeFileSync } from 'node:fs';",
        `if (existsSync(${JSON.stringify(actif)})) {`,
        `  writeFileSync(${JSON.stringify(marqueur)}, '');`,
        `  while (!existsSync(${JSON.stringify(liberer)})) await new Promise((ok) => setTimeout(ok, 10));`,
        '}',
        "export default { nom: 'lent', demarrer() {} };",
        '',
      ].join('\n'),
    );
    const home = instance('arret-tot', { modules: ['lent'], sources_modules: [racine] });
    await installer(home, src);
    writeFileSync(actif, '');
    const p = spawn(process.execPath, [PRINCIPAL, '--instance', 'essai', '--port', '0'], { env: env(home), stdio: ['ignore', 'pipe', 'pipe'] });
    vivants.add(p);
    let out = '';
    p.stdout.on('data', (d: Buffer) => (out += d));
    const fin = new Promise<{ code: number | null; signal: string | null }>((ok) => p.on('exit', (code, signal) => (vivants.delete(p), ok({ code, signal }))));
    // la barrière tient le chargement du module (top-level await avant `decrit`, que `demarrer` suit) : la ligne d'écoute n'est pas encore écrite
    await attendre(() => existsSync(marqueur) && enfants(p.pid ?? 0).length === 1, 'le module lent entré dans son chargement');
    const pids = enfants(p.pid ?? 0);
    try {
      assert.ok(!/écoute sur/.test(out), `le signal part avant la ligne d'écoute : ${out}`);
      p.kill('SIGTERM');
      writeFileSync(liberer, '');
      assert.deepEqual(await fin, { code: 0, signal: null });
      await attendre(() => out.split('\n').includes(ARRET_TERMINE), 'la ligne d\'arrêt terminé dans la sortie', BORNE_MS);
      for (const pid of pids) assert.equal(existe(pid), false, `le module ${pid} ne survit pas au cœur`);
    } finally {
      for (const pid of pids) if (existe(pid)) process.kill(pid, 'SIGKILL');
    }
  });

  it('config.json qui n’est pas du JSON : sortie 1, une ligne, sans extrait du fichier ni pile', async () => {
    const TEMOIN = 'chaine-temoin-de-config-7f3a';
    const home = instance('json', `{ "titre": "${TEMOIN}", `);
    const s = await demarrer(home);
    assert.equal(s.adresse, null);
    assert.deepEqual(await s.fin, { code: 1, signal: null });
    assert.equal(s.erreurs(), 'config.json : JSON invalide\n');
    assert.ok(!s.sortie().includes(TEMOIN));
  });

  // gc-cockpit#81 (M1) : un JSON valide mais mal typé ne tue pas le cœur et ne le fait pas boucler au redémarrage du service.
  for (const brute of ['{"modules":"demo"}', '{"modules":{}}', 'null', '[]']) {
    it(`config ${brute} : le cœur démarre quand même (pas de sortie 1), la clé fautive est dite dans le journal`, async () => {
      const home = instance(`forme-${Buffer.from(brute).toString('hex').slice(0, 12)}`, brute);
      const s = await demarrer(home);
      try {
        assert.ok(s.adresse, `pas de démarrage : ${s.sortie()} ${s.erreurs()}`);
        assert.match(s.sortie(), /config invalide au démarrage/);
        assert.equal(await get(s.adresse, `localhost:${s.adresse.split(':')[1]}`), 200);
      } finally {
        s.p.kill('SIGTERM');
        await s.fin;
      }
    });
  }

  it('config d’écoute refusée (0.0.0.0) : sortie 1, une ligne config.json, rien n’écoute sur le port demandé', async () => {
    const port = await portLibre();
    const home = instance('refus', { modules: [], ecoute: '0.0.0.0', port });
    const p = spawnSync(process.execPath, [PRINCIPAL, '--instance', 'essai'], { env: env(home), encoding: 'utf8', timeout: BORNE_MS });
    assert.equal(p.status, 1);
    assert.match(p.stderr, /^config\.json : `ecoute` : écouter sur toutes les interfaces n'est pas permis/);
    assert.equal(p.stdout, '');
    const libre = createServer();
    await new Promise<void>((ok, ko) => (libre.once('error', ko), libre.listen(port, '127.0.0.1', ok)));
    await new Promise((ok) => libre.close(ok));
  });
});

describe('--ecoute : l’adresse donnée au lancement (gc-cockpit#76)', () => {
  it('sans clé `ecoute` : démarre sur l’adresse donnée ; elle l’emporte sur une clé différente', async () => {
    for (const [nom, config] of [['sans-cle', { modules: [] }], ['autre-cle', { modules: [], ecoute: '127.0.0.3' }]] as const) {
      const s = await demarrer(instance(`ecoute-${nom}`, config), ['--ecoute', '127.0.0.2']);
      try {
        const adresse = s.adresse ?? '';
        assert.ok(adresse.startsWith('127.0.0.2:'), `${nom} : ${s.sortie()} ${s.erreurs()}`);
        assert.equal(await get(adresse, `127.0.0.2:${adresse.split(':')[1]}`), 200);
      } finally {
        s.p.kill('SIGTERM');
        await s.fin;
      }
    }
  });

  it('les règles de la clé : 0.0.0.0, ::, vide, nom, adresse non bouclée hors bouclage sans relais → sortie 1, même message que la clé', () => {
    const cas: [string, RegExp][] = [
      ['0.0.0.0', /écouter sur toutes les interfaces n'est pas permis/],
      ['::', /écouter sur toutes les interfaces n'est pas permis/],
      ['', /`ecoute` doit être une adresse IP littérale/],
      ['nom.example', /`ecoute` doit être une adresse IP littérale/],
      ['192.0.2.10', /n'est pas une adresse de bouclage : sans jeton de navigateur, seul un relais inverse de confiance qui authentifie/],
    ];
    for (const [valeur, attendu] of cas) {
      const home = instance(`regle-${valeur || 'vide'}`.replace(/[^a-z0-9.-]/g, '_'), { modules: [] });
      const p = spawnSync(process.execPath, [PRINCIPAL, '--instance', 'essai', '--port', '0', '--ecoute', valeur], { env: env(home), encoding: 'utf8', timeout: BORNE_MS });
      assert.equal(p.status, 1, `--ecoute ${JSON.stringify(valeur)} : ${p.stderr}`);
      assert.match(p.stderr, new RegExp(`^config\\.json : .*${attendu.source}`), valeur);
      assert.equal(p.stdout, '');
      // la même valeur dans la clé donne le même message
      const k = instance(`regle-cle-${valeur || 'vide'}`.replace(/[^a-z0-9.-]/g, '_'), { modules: [], ecoute: valeur });
      const q = spawnSync(process.execPath, [PRINCIPAL, '--instance', 'essai', '--port', '0'], { env: env(k), encoding: 'utf8', timeout: BORNE_MS });
      assert.equal(q.stderr, p.stderr, `même message pour ${JSON.stringify(valeur)}`);
    }
  });
});
