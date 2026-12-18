// Racines, résolution et arbre (modules/documents/racines.ts) sur des dossiers fabriqués : sorties de racine par
// `..`, lien symbolique, chemin absolu, `~`, `cwd` forgé, `\0` ; secrets ; FIFO ; liste vide sans accès disque.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { chargerRacines, type Disque, disqueReel, finUtf8, lireOctets, lister, ouvrirFichier, type Racine, racinesVoulues, sansLigne } from '../racines.ts';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'gc-documents-racines-')));
after(() => rmSync(TMP, { recursive: true, force: true }));
const R = join(TMP, 'doc');
const ecrire = (p: string, t = 'x') => (mkdirSync(join(p, '..'), { recursive: true }), writeFileSync(p, t));
// Une liste de chemins déclarés sous un seul projet (la forme d'avant les projets).
const voulues = (chemins: unknown[], projet = 'principal') => chemins.map((chemin) => ({ chemin, projet }));
let racines: Racine[] = [];
const journal: string[] = [];

before(async () => {
  ecrire(join(R, 'notes.md'), '# notes');
  ecrire(join(R, 'sous', 'dedans.txt'));
  ecrire(join(R, '.env'), 'A=1');
  ecrire(join(R, '.git', 'config'));
  ecrire(join(R, 'keynote.txt'));
  ecrire(join(TMP, 'docs', 'voisin.md')); // préfixe : /doc contre /docs
  ecrire(join(TMP, 'dehors', 'hors.md'));
  symlinkSync(join(TMP, 'dehors', 'hors.md'), join(R, 'lien-sortie.md'));
  symlinkSync(join(TMP, 'dehors'), join(R, 'lien-dossier'));
  symlinkSync(join(R, 'notes.md'), join(R, 'token-lien.md')); // nom secret, cible ordinaire
  symlinkSync(join(R, '.env'), join(R, 'lien-vers-env.md')); // nom ordinaire, cible secrète
  symlinkSync(join(R, 'notes.md'), join(R, 'lien-interne.md')); // lien qui reste sous la racine : permis
  execFileSync('mkfifo', [join(R, 'tuyau')]);
  racines = await chargerRacines(voulues([R]), disqueReel, (m) => journal.push(m));
});

const ouvre = async (p: string, cwd?: string) => {
  const o = await ouvrirFichier(racines, [], p, cwd, disqueReel);
  await o?.fh.close();
  return o;
};

describe('racines', () => {
  it('une racine invalide est ignorée, journal sans chemin', async () => {
    const j: string[] = [];
    const r = await chargerRacines(voulues([join(TMP, 'absente'), 12, '', 'relatif', R, join(R, 'notes.md'), join(R, '.git')]), disqueReel, (m) => j.push(m));
    assert.deepEqual(r.map((x) => x.nom), ['doc']);
    assert.equal(j.length, 6);
    assert.ok(j.every((l) => !l.includes(TMP) && /^racine n°\d+ ignorée : /.test(l)), j.join('|'));
  });
  it('deux racines au même nom reçoivent un numéro', async () => {
    ecrire(join(TMP, 'a', 'x', 'f'));
    ecrire(join(TMP, 'b', 'x', 'f'));
    const r = await chargerRacines(voulues([join(TMP, 'a', 'x'), join(TMP, 'b', 'x')]), disqueReel, () => {});
    assert.deepEqual(r.map((x) => x.nom), ['x (1)', 'x (2)']);
  });
  it('racines de plusieurs projets : chacune porte son projet, la numérotation du journal court sur l’union, la première déclaration d’un même dossier l’emporte', async () => {
    ecrire(join(TMP, 'p1', 'x', 'f'));
    ecrire(join(TMP, 'p2', 'x', 'f'));
    ecrire(join(TMP, 'p2', 'y', 'f'));
    const j: string[] = [];
    const r = await chargerRacines(
      [
        { chemin: join(TMP, 'p1', 'x'), projet: 'projet-a' },
        { chemin: join(TMP, 'absente'), projet: 'projet-a' },
        { chemin: join(TMP, 'p2', 'x'), projet: 'projet-b' },
        { chemin: join(TMP, 'p1', 'x', '..', 'x'), projet: 'projet-b' }, // même dossier réel que la première : ignoré
        { chemin: 12, projet: 'projet-b' },
        { chemin: join(TMP, 'p2', 'y'), projet: 'projet-b' },
      ],
      disqueReel,
      (m) => j.push(m),
    );
    assert.deepEqual(r.map((x) => [x.nom, x.projet]), [['x (1)', 'projet-a'], ['x (2)', 'projet-b'], ['y', 'projet-b']]);
    assert.deepEqual(j, ['racine n°2 ignorée : introuvable', 'racine n°5 ignorée : invalide']);
  });
  it('racinesVoulues : projets explicites = union dans l’ordre de la config ; implicite ou sans projets = config.racines sous le projet implicite', () => {
    const p = (id: string, racines: string[], implicite?: true) => ({ id, racines, ...(implicite ? { implicite } : {}) });
    assert.deepEqual(racinesVoulues(['/ignoree'], [p('projet-a', ['/a1', '/a2']), p('projet-b', []), p('projet-c', ['/c1'])]), [
      { chemin: '/a1', projet: 'projet-a' },
      { chemin: '/a2', projet: 'projet-a' },
      { chemin: '/c1', projet: 'projet-c' },
    ]);
    assert.deepEqual(racinesVoulues(['/x', 3], [p('principal', [], true)]), [{ chemin: '/x', projet: 'principal' }, { chemin: 3, projet: 'principal' }]);
    assert.deepEqual(racinesVoulues(['/x'], undefined), [{ chemin: '/x', projet: 'principal' }]);
    assert.deepEqual(racinesVoulues(undefined, undefined), []);
    assert.deepEqual(racinesVoulues('pas une liste', [p('principal', [], true)]), []);
  });
  it('liste vide : aucun accès disque', async () => {
    const leve = (): never => {
      throw new Error('accès disque');
    };
    const piege: Disque = { realpath: leve, lstat: leve, readdir: leve, open: leve };
    assert.deepEqual(await chargerRacines(voulues([]), piege, leve), []);
    assert.deepEqual(await chargerRacines(racinesVoulues(undefined, undefined), piege, leve), []);
    assert.equal(await ouvrirFichier([], [], join(R, 'notes.md'), undefined, piege), null);
    assert.equal(await lister([], [], 0, [], piege), null);
  });
});

describe('ouverture', () => {
  it('un fichier sous la racine, par chemin absolu, relatif au cwd et par lien interne', async () => {
    assert.equal((await ouvre(join(R, 'notes.md')))?.taille, 7);
    assert.ok(await ouvre('sous/dedans.txt', R));
    assert.ok(await ouvre('./notes.md', R));
    assert.ok(await ouvre(join(R, 'lien-interne.md')));
  });
  it('sorties de racine : `..`', async () => {
    assert.equal(await ouvre(join(R, '..', 'dehors', 'hors.md')), null);
    assert.equal(await ouvre('../dehors/hors.md', R), null);
    assert.equal(await ouvre('sous/../../dehors/hors.md', R), null);
  });
  it('sorties de racine : lien symbolique (fichier et dossier)', async () => {
    assert.equal(await ouvre(join(R, 'lien-sortie.md')), null);
    assert.equal(await ouvre(join(R, 'lien-dossier', 'hors.md')), null);
  });
  it('sorties de racine : chemin absolu, `~`, cwd forgé, `\\0`', async () => {
    assert.equal(await ouvre(join(TMP, 'dehors', 'hors.md')), null);
    assert.equal(await ouvre('/etc/hostname'), null);
    assert.equal(await ouvre('~/.bashrc'), null);
    assert.equal(await ouvre('hors.md', join(TMP, 'dehors')), null);
    assert.equal(await ouvre('hors.md', 'relatif/pas/absolu'), null);
    assert.equal(await ouvre('hors.md'), null); // relatif sans cwd
    assert.equal(await ouvre(join(R, 'notes.md\0.txt')), null);
    assert.equal(await ouvre('notes.md', `${R}\0`), null);
  });
  it('une racine préfixe d’une autre n’ouvre pas l’autre', async () => {
    assert.equal(await ouvre(join(TMP, 'docs', 'voisin.md')), null);
  });
  it('secrets : fichier, sous .git, lien au nom secret, lien vers un secret', async () => {
    assert.equal(await ouvre(join(R, '.env')), null);
    assert.equal(await ouvre(join(R, '.git', 'config')), null);
    assert.equal(await ouvre(join(R, 'token-lien.md')), null);
    assert.equal(await ouvre(join(R, 'lien-vers-env.md')), null);
    assert.ok(await ouvre(join(R, 'keynote.txt')), 'un nom voisin passe');
  });
  it('le dossier d’état de l’instance est refusé sous une racine qui le contient', async () => {
    ecrire(join(R, 'etat-instance', 'donnees.json'), '{}');
    const etat = join(R, 'etat-instance');
    const o = await ouvrirFichier(racines, [etat], join(etat, 'donnees.json'), undefined, disqueReel);
    assert.equal(o, null);
    assert.ok(await ouvrirFichier(racines, [], join(etat, 'donnees.json'), undefined, disqueReel).then(async (x) => (await x?.fh.close(), x)));
  });
  it('un dossier gc-cockpit ordinaire est ouvrable ; celui d’une instance (.config/gc-cockpit) ne l’est pas, même sous une racine qui le contient', async () => {
    ecrire(join(R, 'taches', 'gc-cockpit', '65', 'plan.md'));
    ecrire(join(R, '.config', 'gc-cockpit', 'essai', 'config.json'));
    assert.ok(await ouvre(join(R, 'taches', 'gc-cockpit', '65', 'plan.md')));
    assert.equal(await ouvre(join(R, '.config', 'gc-cockpit', 'essai', 'config.json')), null);
    const arbre = await lister(racines, [], 0, [], disqueReel);
    assert.ok(arbre?.entrees.some((e) => e.nom === 'taches'));
    assert.equal(await lister(racines, [], 0, ['.config', 'gc-cockpit'], disqueReel), null);
  });
  it('un dossier, la racine elle-même, un fichier absent, une FIFO (sans bloquer)', async () => {
    assert.equal(await ouvre(join(R, 'sous')), null);
    assert.equal(await ouvre(R), null);
    assert.equal(await ouvre(join(R, 'absent.md')), null);
    const t0 = Date.now();
    const r = await Promise.race([ouvre(join(R, 'tuyau')), new Promise((ok) => setTimeout(() => ok('bloque'), 30_000).unref())]); // une FIFO qui bloque ne répond jamais : 30 s la distinguent
    assert.equal(r, null);
    assert.ok(Date.now() - t0 < 20_000, 'garde-fou : la FIFO ne bloque pas');
  });
  it('`:ligne` : retiré par sansLigne, rendu', () => {
    assert.deepEqual(sansLigne('a/b.md:12'), { chemin: 'a/b.md', ligne: 12 });
    assert.deepEqual(sansLigne('a/b.md:12:3'), { chemin: 'a/b.md', ligne: 12 });
    assert.deepEqual(sansLigne('a/b.md'), { chemin: 'a/b.md' });
    assert.deepEqual(sansLigne('a:b'), { chemin: 'a:b' });
  });
});

describe('lecture bornée', () => {
  it('ne lit que les N premiers octets, coupés sur une frontière UTF-8', async () => {
    ecrire(join(R, 'long.txt'), 'é'.repeat(1000)); // 2 000 octets
    const o = await ouvrirFichier(racines, [], join(R, 'long.txt'), undefined, disqueReel);
    assert.ok(o);
    const b = await lireOctets(o.fh, o.taille, 101, true);
    await o.fh.close();
    assert.equal(b.length, 100); // pas de moitié de « é »
    assert.equal(b.toString('utf8'), 'é'.repeat(50));
  });
  it('finUtf8', () => {
    assert.equal(finUtf8(Buffer.from('abc')), 3);
    assert.equal(finUtf8(Buffer.from('ab€').subarray(0, 4)), 2);
    assert.equal(finUtf8(Buffer.from('ab€')), 5);
    assert.equal(finUtf8(Buffer.from([0x80, 0x80])), 2);
  });
});

describe('arbre', () => {
  it('ne liste aucun secret, aucun lien qui sort, ni FIFO ; dossiers d’abord, par nom', async () => {
    const l = await lister(racines, [], 0, [], disqueReel);
    assert.ok(l);
    const noms = l.entrees.map((e) => e.nom);
    for (const interdit of ['.env', '.git', 'token-lien.md', 'lien-sortie.md', 'lien-dossier', 'lien-vers-env.md', 'tuyau']) assert.ok(!noms.includes(interdit), `${interdit} ne doit pas paraître : ${noms.join(',')}`);
    for (const permis of ['notes.md', 'keynote.txt', 'lien-interne.md', 'sous']) assert.ok(noms.includes(permis), permis);
    assert.equal(l.entrees[0]?.dossier, true);
    const fichiers = l.entrees.filter((e) => !e.dossier).map((e) => e.nom);
    assert.deepEqual(fichiers, [...fichiers].sort());
  });
  it('un sous-dossier ; `..`, un secret et un segment étranger sont refusés', async () => {
    assert.deepEqual((await lister(racines, [], 0, ['sous'], disqueReel))?.entrees.map((e) => e.nom), ['dedans.txt']);
    assert.equal(await lister(racines, [], 0, ['..'], disqueReel), null);
    assert.equal(await lister(racines, [], 0, ['.git'], disqueReel), null);
    assert.equal(await lister(racines, [], 0, ['lien-dossier'], disqueReel), null);
    assert.equal(await lister(racines, [], 5, [], disqueReel), null);
  });
  it('ne liste pas ce que l’ouverture refuse comme dossier d’instance : entrée gc-cockpit, lien vers son contenu', async () => {
    const cfg = join(TMP, 'perso');
    const autre = join(TMP, 'autre');
    ecrire(join(cfg, '.config', 'gc-cockpit', 'poste', 'config.json'), '{}');
    ecrire(join(autre, 'ok.txt'));
    symlinkSync(join(cfg, '.config', 'gc-cockpit', 'poste', 'config.json'), join(autre, 'cfg.json'));
    const r = await chargerRacines(voulues([cfg, autre]), disqueReel, () => {});
    assert.deepEqual((await lister(r, [], 0, ['.config'], disqueReel))?.entrees, [], 'le dossier gc-cockpit de .config ne paraît pas');
    assert.deepEqual((await lister(r, [], 1, [], disqueReel))?.entrees.map((e) => e.nom), ['ok.txt'], 'le lien vers un fichier d’instance ne paraît pas');
    assert.equal(await ouvrirFichier(r, [], join(autre, 'cfg.json'), undefined, disqueReel), null);
  });
  it('borne de 500 entrées, avec coupe et le total', async () => {
    const gros = join(TMP, 'gros');
    for (let i = 0; i < 510; i++) ecrire(join(gros, `f${String(i).padStart(4, '0')}.txt`));
    const r = await chargerRacines(voulues([gros]), disqueReel, () => {});
    const l = await lister(r, [], 0, [], disqueReel);
    assert.equal(l?.entrees.length, 500);
    assert.equal(l?.total, 510);
    assert.equal(l?.coupe, true);
  });
});
