// Script de ligne d'état : lancé pour de vrai (`node outils/ligne-etat-usage.ts`), dans un HOME temporaire, sans XDG_* ni NODE_TEST_CONTEXT, sans NODE_OPTIONS (spawn d'un exécutable : aucun execArgv du test parent n'est hérité).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, test } from 'node:test';
import { fichierParDefaut, lireEtat } from '../../modules/usage/releve.ts';

const SCRIPT = join(import.meta.dirname, '..', '..', 'outils', 'ligne-etat-usage.ts');
const racine = mkdtempSync(join(tmpdir(), 'gc-ligne-etat-'));
after(() => rmSync(racine, { recursive: true, force: true }));

let home = '';
let n = 0;
beforeEach(() => {
  home = join(racine, `home-${n++}`);
});
const fichier = () => join(home, '.cache', 'gc-cockpit', 'usage-claude.json');
const futur = () => Math.floor(Date.now() / 1000) + 3600;
const fen = (p: number, r = futur()) => ({ used_percentage: p, resets_at: r });

interface Sortie {
  code: number | null;
  out: string;
  err: string;
}
function lancer(entree: string | Buffer, opt: { args?: string[]; env?: Record<string, string> } = {}): Promise<Sortie> {
  const env = { PATH: process.env.PATH ?? '', HOME: home, LANG: 'C.UTF-8', ...opt.env }; // aucun XDG_*, aucun NODE_TEST_CONTEXT
  return new Promise((resolve, reject) => {
    const p = spawn(process.execPath, [SCRIPT, ...(opt.args ?? [])], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    p.stdout.on('data', (d: Buffer) => (out += d));
    p.stderr.on('data', (d: Buffer) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => resolve({ code, out, err }));
    p.stdin.on('error', () => {}); // l'enfant peut fermer avant la fin de l'écriture
    p.stdin.end(entree);
  });
}
const corps = (rl: unknown, extra: object = {}) => JSON.stringify({ ...extra, rate_limits: rl });

describe('lancement réel', () => {
  test('EX-001 : fichier 600 dans un dossier 700, ligne exacte, code 0', async () => {
    const r = await lancer(corps({ five_hour: fen(42.3), seven_day: fen(61) }));
    assert.deepEqual(r, { code: 0, out: '5 h 42 % · sem. 61 %\n', err: '' });
    assert.equal(statSync(fichier()).mode & 0o777, 0o600);
    assert.equal(statSync(join(home, '.cache', 'gc-cockpit')).mode & 0o777, 0o700);
    const e = lireEtat(readFileSync(fichier(), 'utf8'));
    assert.deepEqual(Object.keys(e?.rate_limits ?? {}).sort(), ['five_hour', 'seven_day']);
    assert.ok(e && Math.abs(e.releve - Date.now() / 1000) < 60);
  });

  test('EX-002 : une seule fenêtre, fichier absent', async () => {
    const r = await lancer(corps({ five_hour: fen(42) }));
    assert.equal(r.out, '5 h 42 %\n');
    assert.deepEqual(Object.keys(lireEtat(readFileSync(fichier(), 'utf8'))?.rate_limits ?? {}), ['five_hour']);
  });

  test('EX-003 : sans rate_limits, aucun fichier créé ; puis le fichier garni reste intact et sa ligne est imprimée', async () => {
    for (const entree of ['{}', JSON.stringify({ model: 'x' })]) {
      const r = await lancer(entree);
      assert.deepEqual(r, { code: 0, out: 'usage ?\n', err: '' });
      assert.equal(existsSync(join(home, '.cache')), false);
    }
    await lancer(corps({ five_hour: fen(42), seven_day: fen(61) }));
    const avant = readFileSync(fichier(), 'utf8');
    const r = await lancer('{}');
    assert.deepEqual(r, { code: 0, out: '5 h 42 % · sem. 61 %\n', err: '' });
    assert.equal(readFileSync(fichier(), 'utf8'), avant);
  });

  test('EX-004 : entrées vides, mal formées, hors bornes ou trop grosses : code 0, stderr vide, rien d’écrit', async () => {
    const r1 = futur();
    const cas: (string | Buffer)[] = [
      '', '{', 'null', '[]', '"x"', '3',
      Buffer.alloc(2 * 1024 * 1024, 'x'),
      JSON.stringify({ pad: 'a'.repeat(2 * 1024 * 1024), rate_limits: { five_hour: fen(42) } }), // valide, mais au-delà de 1 Mio
      corps({ five_hour: fen(120) }), corps({ five_hour: fen(-1) }), corps({ five_hour: { used_percentage: '42', resets_at: r1 } }),
      corps({ five_hour: { used_percentage: null, resets_at: r1 } }), // NaN sérialisé
      corps({ five_hour: fen(42, 0) }), corps({ five_hour: fen(42, 1.5) }), corps({ five_hour: { used_percentage: 42, resets_at: 'x' } }),
      corps([fen(42)]),
    ];
    for (const [i, entree] of cas.entries()) {
      const r = await lancer(entree);
      assert.deepEqual(r, { code: 0, out: 'usage ?\n', err: '' }, `cas ${i}`);
      assert.equal(existsSync(join(home, '.cache')), false, `cas ${i}`);
    }
  });

  test('EX-005 : le fichier ne porte que version, releve et rate_limits ; rien d’autre n’est écrit ni imprimé', async () => {
    const intrus = ['SESSION-FACTICE-1', '/chemin/factice/projet', '/chemin/factice/transcript.jsonl', 'MODELE-FACTICE', 'COUT-FACTICE'];
    const r = await lancer(
      corps(
        { five_hour: { ...fen(42), note: intrus[0] }, seven_day: fen(61), autre_fenetre: fen(5) },
        { session_id: intrus[0], cwd: intrus[1], transcript_path: intrus[2], model: { id: intrus[3] }, cost: { total: intrus[4] } },
      ),
    );
    assert.equal(r.out, '5 h 42 % · sem. 61 %\n');
    const texte = readFileSync(fichier(), 'utf8');
    const e = JSON.parse(texte) as Record<string, Record<string, Record<string, unknown>>>;
    assert.deepEqual(Object.keys(e).sort(), ['rate_limits', 'releve', 'version']);
    assert.deepEqual(Object.keys(e.rate_limits).sort(), ['five_hour', 'seven_day']);
    for (const f of Object.values(e.rate_limits)) assert.deepEqual(Object.keys(f).sort(), ['resets_at', 'used_percentage']);
    for (const s of intrus) assert.ok(!texte.includes(s) && !r.out.includes(s) && !r.err.includes(s), s);
  });

  test('EX-018 : XDG_CACHE_HOME ne détourne pas le fichier', async () => {
    const autre = join(racine, `xdg-${n}`);
    const r = await lancer(corps({ five_hour: fen(42) }), { env: { XDG_CACHE_HOME: autre } });
    assert.equal(r.code, 0);
    assert.ok(existsSync(fichier()));
    assert.equal(existsSync(autre), false);
  });

  test('BR-002 : le défaut du script est celui du module ; un premier argument le remplace', async () => {
    const ancien = process.env.HOME;
    process.env.HOME = home;
    try {
      assert.equal(fichierParDefaut(), fichier());
    } finally {
      if (ancien === undefined) delete process.env.HOME;
      else process.env.HOME = ancien;
    }
    await lancer(corps({ five_hour: fen(42) }));
    assert.ok(existsSync(fichier()), 'sans argument : le défaut');
    const autre = join(home, 'ailleurs', 'etat.json');
    const r = await lancer(corps({ seven_day: fen(61) }), { args: [autre] });
    assert.equal(r.out, 'sem. 61 %\n');
    assert.ok(existsSync(autre));
    assert.deepEqual(Object.keys(lireEtat(readFileSync(fichier(), 'utf8'))?.rate_limits ?? {}), ['five_hour'], 'le défaut n’a pas bougé');
  });

  test('BR-003 : une session en retrait ne fait pas reculer l’usage de la fenêtre', async () => {
    const r = futur();
    await lancer(corps({ five_hour: fen(70, r) }));
    const sortie = await lancer(corps({ five_hour: fen(55, r) }));
    assert.equal(sortie.out, '5 h 70 %\n');
  });

  test('EX-008 : 20 lancements concurrents, trois valeurs : le fichier se relit toujours, aucun .tmp ne reste', async () => {
    const r = futur();
    const valeurs = [10, 20, 30];
    // le premier lancement crée le dossier (mkdir récursif sans course visible) ; les 20 suivants s'écrasent
    await lancer(corps({ five_hour: fen(1, r) }));
    let fini = false;
    let lectures = 0;
    const lecteur = (async () => {
      while (!fini) {
        let texte: string;
        try {
          texte = readFileSync(fichier(), 'utf8');
        } catch (e) {
          assert.equal((e as NodeJS.ErrnoException).code, 'ENOENT');
          continue;
        }
        assert.ok(lireEtat(texte), `lecture ${lectures} invalide : ${texte}`);
        lectures++;
        await new Promise((ok) => setImmediate(ok));
      }
    })();
    const sorties = await Promise.all(Array.from({ length: 20 }, (_, i) => lancer(corps({ five_hour: fen(valeurs[i % 3], r), seven_day: fen(valeurs[(i + 1) % 3], r + 1) }))));
    fini = true;
    await lecteur;
    assert.ok(lectures > 0);
    for (const s of sorties) assert.deepEqual([s.code, s.err], [0, '']);
    const e = lireEtat(readFileSync(fichier(), 'utf8'));
    assert.ok(e && valeurs.includes(e.rate_limits.five_hour?.used_percentage ?? -1));
    assert.deepEqual(readdirSync(join(home, '.cache', 'gc-cockpit')), ['usage-claude.json']);
  });
});
