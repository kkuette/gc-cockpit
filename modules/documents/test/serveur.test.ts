// Le module documents sans le cœur, avec un faux contexte : `resoudre`, `ouvrir`, `arbre`, `racines`, les bornes,
// les récents, la liste vide, et « aucun chemin ni contenu dans le journal ni dans les erreurs » sur de VRAIS refus.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, type Stats, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import type { Commande, Contexte, ModuleServeur } from '../../../serveur/src/contrat.ts';
import { MAX_REPONSE, MAX_TEXTE } from '../bornes.ts';
import { type Disque, disqueReel } from '../racines.ts';
import { creer, plafonner } from '../serveur.ts';

const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'gc-documents-serveur-')));
after(() => rmSync(TMP, { recursive: true, force: true }));
const MOT = 'quasarsecretmot';
const ecrire = (p: string, t: string | Buffer = 'x') => (mkdirSync(join(p, '..'), { recursive: true }), writeFileSync(p, t));

// `projets` : ceux que le cœur donnerait ; par défaut le projet implicite (TS-7 : le contexte factice porte toujours `projets`).
const IMPLICITE = [{ id: 'principal', nom: 'principal', maires: [], rigs: [], sources: [], racines: [], implicite: true }];
function monde(config: unknown, disque: Disque = disqueReel, etat = '', projets: unknown[] = IMPLICITE) {
  const journal: string[] = [];
  const publies: [string, unknown][] = [];
  const ctx = { nom: 'documents', config: { racines: config }, projets, instance: { nom: 't', port: 0, etat, theme: '' }, journal: (m: string) => void journal.push(m), publier: (s: string, v: unknown) => void publies.push([s, v]), signal: new AbortController().signal, adresse: (c: string) => `/cadre/documents/${c}` } as unknown as Contexte;
  const mod: ModuleServeur = creer(disque);
  const cmd = (nom: string, args: unknown) => ((mod.commandes as Record<string, Commande>)[nom] as { traiter(a: never, c: Contexte): Promise<unknown> }).traiter(args as never, ctx);
  const doc = (chemin: string) => (mod.document as NonNullable<ModuleServeur['document']>)(chemin, ctx);
  const adresse = async (id: string, variante: string) => ((await cmd('adresse', { id, variante })) as { adresse: string }).adresse.replace('/cadre/documents/', '');
  return { journal, publies, cmd, mod, ctx, doc, adresse };
}

describe('documents : serveur', () => {
  const R = join(TMP, 'zorglub');
  ecrire(join(R, 'notes.md'), `# Titre\n${MOT}\n`);
  ecrire(join(R, 'donnees.json'), '{"a":[1,2,{"b":null}]}');
  ecrire(join(R, 'casse.json'), '{"a":');
  ecrire(join(R, 'tableau.csv'), 'a,b\n1,2\n');
  ecrire(join(R, 'LISENS'), 'MIT\n');
  ecrire(join(R, 'archive.bin'), Buffer.from([0x50, 0x4b, 3, 4, 0, 0]));
  ecrire(join(R, '.env'), `CLE=${MOT}`);
  ecrire(join(R, 'jeton'), MOT);
  ecrire(join(TMP, 'dehors', 'hors.md'), MOT);
  symlinkSync(join(TMP, 'dehors', 'hors.md'), join(R, 'lien.md'));

  it('racines vides : chaque commande rend vide ou null, sans toucher au disque', async () => {
    const leve = (): never => {
      throw new Error('accès disque');
    };
    const w = monde([], { realpath: leve, lstat: leve, readdir: leve, open: leve }, TMP);
    assert.deepEqual(await w.cmd('resoudre', { chemins: [join(R, 'notes.md')] }), []);
    assert.equal(await w.cmd('ouvrir', { chemin: join(R, 'notes.md') }), null);
    assert.equal(await w.cmd('arbre', { racine: 0 }), null);
    assert.deepEqual(await w.cmd('racines', {}), []);
    await w.mod.demarrer?.(w.ctx);
    const w2 = monde(undefined, { realpath: leve, lstat: leve, readdir: leve, open: leve });
    assert.equal(await w2.cmd('ouvrir', { chemin: join(R, 'notes.md') }), null);
  });

  it('ouvrir : Markdown, JSON (valeur et source), CSV, texte sans extension, autre', async () => {
    const w = monde([R]);
    const md = (await w.cmd('ouvrir', { chemin: join(R, 'notes.md') })) as Record<string, unknown>;
    assert.equal(md['type'], 'markdown');
    assert.equal(md['nom'], 'notes.md');
    assert.equal(md['dossier'], 'zorglub');
    assert.match(String(md['texte']), /# Titre/);
    assert.equal(md['coupe'], false);
    const js = (await w.cmd('ouvrir', { chemin: join(R, 'donnees.json') })) as Record<string, unknown>;
    assert.deepEqual(js['valeur'], { a: [1, 2, { b: null }] });
    assert.equal(js['texte'], '{"a":[1,2,{"b":null}]}');
    const casse = (await w.cmd('ouvrir', { chemin: join(R, 'casse.json') })) as Record<string, unknown>;
    assert.equal(casse['valeur'], undefined);
    assert.equal(casse['texte'], '{"a":');
    const csv = (await w.cmd('ouvrir', { chemin: join(R, 'tableau.csv') })) as Record<string, unknown>;
    assert.deepEqual(csv['lignes'], [['a', 'b'], ['1', '2']]);
    assert.equal(((await w.cmd('ouvrir', { chemin: join(R, 'LISENS') })) as Record<string, unknown>)['type'], 'texte');
    const bin = (await w.cmd('ouvrir', { chemin: join(R, 'archive.bin') })) as Record<string, unknown>;
    assert.equal(bin['type'], 'autre');
    assert.equal(bin['detecte'], 'archive zip');
    assert.equal(bin['taille'], 6);
  });

  it('ouvrir : relatif au cwd, `:ligne` rendue, secrets et sorties refusés', async () => {
    const w = monde([R]);
    const o = (await w.cmd('ouvrir', { chemin: 'notes.md:2', cwd: R })) as Record<string, unknown>;
    assert.equal(o['ligne'], 2);
    assert.equal(o['nom'], 'notes.md');
    for (const c of [join(R, '.env'), join(R, 'jeton'), join(R, 'lien.md'), join(TMP, 'dehors', 'hors.md'), '../dehors/hors.md', join(R, 'absent.md')]) {
      assert.equal(await w.cmd('ouvrir', { chemin: c, cwd: R }), null, c);
    }
  });

  it('texte coupé à 1 Mio sur une frontière UTF-8, avec `coupe` ; la lecture ne dépasse pas la borne', async () => {
    ecrire(join(R, 'gros.txt'), 'é'.repeat(MAX_TEXTE)); // 2 Mio
    const w = monde([R]);
    const o = (await w.cmd('ouvrir', { chemin: join(R, 'gros.txt') })) as { texte: string; coupe: boolean; taille: number };
    assert.equal(o.coupe, true);
    assert.equal(o.taille, 2 * MAX_TEXTE);
    assert.equal(Buffer.byteLength(o.texte), MAX_TEXTE);
    assert.ok(!o.texte.includes('�'));
  });

  it('un CSV aux bornes maximales donne une réponse sous le plafond sérialisé', async () => {
    const cel = 'z'.repeat(480);
    const lignes = Array.from({ length: 2500 }, () => Array.from({ length: 50 }, () => cel).join(',')).join('\n'); // ~60 Mo, lu à 1 Mio
    ecrire(join(R, 'enorme.csv'), lignes.slice(0, 5 * MAX_TEXTE));
    const w = monde([R]);
    const o = await w.cmd('ouvrir', { chemin: join(R, 'enorme.csv') });
    assert.ok(JSON.stringify(o).length <= MAX_REPONSE, String(JSON.stringify(o).length));
    // et le plafond lui-même, sur des lignes qui dépassent tout
    const gros = plafonner({ lignes: Array.from({ length: 2000 }, () => Array.from({ length: 200 }, () => 'y'.repeat(500))), texte: 'a'.repeat(MAX_TEXTE), coupe: false, valeur: { x: 'v'.repeat(MAX_REPONSE) } });
    assert.ok(JSON.stringify(gros).length <= MAX_REPONSE);
    assert.equal(gros.coupe, true);
    assert.equal('valeur' in gros, false);
  });

  it('resoudre : ne retient que l’ouvrable, rend le chemin réel, `:ligne`, 20 chemins au plus, récents', async () => {
    const w = monde([R]);
    const r = (await w.cmd('resoudre', { chemins: [join(R, 'notes.md') + ':7', join(R, '.env'), '/etc/hostname', join(R, 'tableau.csv'), '~/x'], session: 's1', ts: '100' })) as { chemin: string; nom: string; type: string; ligne?: number }[];
    assert.deepEqual(r.map((c) => [c.nom, c.type, c.ligne]), [['notes.md', 'markdown', 7], ['tableau.csv', 'tableau', undefined]]);
    assert.equal(r[0]?.chemin, join(R, 'notes.md'));
    assert.equal((r[0] as { brut?: string }).brut, `${join(R, 'notes.md')}:7`, 'la chaîne demandée est rendue : l’appelant sait laquelle est devenue ce document');
    const schema = (w.mod.commandes?.['resoudre'] as Commande).schema as { properties: { chemins: { maxItems: number } } };
    assert.equal(schema.properties.chemins.maxItems, 20); // le cœur valide l'appel contre ce schéma
    assert.equal(w.publies.length, 1);
    assert.equal(w.publies[0]?.[0], 'recents');
  });

  it('récents : au plus 20, plus récents d’abord, remis à zéro au changement de session', async () => {
    for (let i = 0; i < 25; i++) ecrire(join(R, 'r', `f${i}.txt`));
    const w = monde([R]);
    for (let i = 0; i < 25; i++) await w.cmd('resoudre', { chemins: [join(R, 'r', `f${i}.txt`)], session: 'a', ts: String(1000 + i) });
    const v = w.publies.at(-1)?.[1] as { session: string; recents: { nom: string }[] };
    assert.equal(v.recents.length, 20);
    assert.equal(v.recents[0]?.nom, 'f24.txt');
    await w.cmd('resoudre', { chemins: [join(R, 'notes.md')], session: 'b', ts: '5000' });
    const v2 = w.publies.at(-1)?.[1] as { session: string; recents: { nom: string }[] };
    assert.deepEqual(v2.recents.map((x) => x.nom), ['notes.md']);
  });

  it('arbre et racines', async () => {
    const w = monde([R]);
    assert.deepEqual(await w.cmd('racines', {}), [{ indice: 0, nom: 'zorglub', chemin: R, projet: 'principal' }]);
    const l = (await w.cmd('arbre', { racine: 0 })) as { entrees: { nom: string }[] };
    assert.ok(l.entrees.some((e) => e.nom === 'notes.md'));
    assert.ok(!l.entrees.some((e) => e.nom === '.env' || e.nom === 'jeton'));
  });

  it('projets explicites : l’union de leurs racines, chacune avec son projet ; les commandes jugent sur l’union ; sans filtre côté serveur', async () => {
    const A = join(TMP, 'proj-a', 'docs');
    const B = join(TMP, 'proj-b', 'docs');
    ecrire(join(A, 'a.md'), '# a');
    ecrire(join(B, 'b.md'), '# b');
    const projets = [
      { id: 'projet-a', nom: 'Projet A', maires: [], rigs: [], sources: [], racines: [A] },
      { id: 'projet-vide', nom: 'Projet vide', maires: [], rigs: [], sources: [], racines: [] },
      { id: 'projet-b', nom: 'Projet B', maires: [], rigs: [], sources: [], racines: [join(TMP, 'proj-absent'), B, A] },
    ];
    const w = monde(['/ignoree-par-le-coeur'], disqueReel, '', projets);
    assert.deepEqual(await w.cmd('racines', {}), [
      { indice: 0, nom: 'docs (1)', chemin: A, projet: 'projet-a' },
      { indice: 1, nom: 'docs (2)', chemin: B, projet: 'projet-b' },
    ]);
    assert.ok(w.journal.includes('racine n°2 ignorée : introuvable'), w.journal.join('|'));
    assert.ok(w.journal.includes('documents : 2 racine(s) active(s)'));
    assert.ok(w.journal.every((l) => !l.includes(TMP)));
    assert.equal(((await w.cmd('ouvrir', { chemin: join(A, 'a.md') })) as { nom: string }).nom, 'a.md');
    assert.equal(((await w.cmd('ouvrir', { chemin: join(B, 'b.md') })) as { nom: string }).nom, 'b.md');
    assert.ok(((await w.cmd('arbre', { racine: 1 })) as { entrees: { nom: string }[] }).entrees.some((e) => e.nom === 'b.md'));
    assert.equal(await w.cmd('ouvrir', { chemin: join(TMP, 'dehors', 'hors.md') }), null);
    assert.equal(((await w.cmd('dossier', { chemin: B })) as { racine: number }).racine, 1);
  });

  it('projet implicite ou contexte sans projets : documents.racines comme avant, sous le projet implicite', async () => {
    assert.deepEqual(await monde([R]).cmd('racines', {}), [{ indice: 0, nom: 'zorglub', chemin: R, projet: 'principal' }]);
    const w = monde([R]);
    delete (w.ctx as { projets?: unknown }).projets; // module d'avant #96 : pas de `projets` dans le contexte
    assert.deepEqual(await w.cmd('racines', {}), [{ indice: 0, nom: 'zorglub', chemin: R, projet: 'principal' }]);
  });

  it('projets explicites sans aucune racine : inactif, aucun accès disque', async () => {
    const leve = (): never => {
      throw new Error('accès disque');
    };
    const projets = [{ id: 'projet-a', nom: 'A', maires: [], rigs: [], sources: [], racines: [] }];
    const w = monde([], { realpath: leve, lstat: leve, readdir: leve, open: leve }, TMP, projets);
    assert.deepEqual(await w.cmd('racines', {}), []);
    assert.equal(await w.cmd('arbre', { racine: 0 }), null);
  });

  it('le dossier d’état de l’instance est refusé même sous une racine déclarée', async () => {
    const etat = join(R, 'etat');
    ecrire(join(etat, 'donnees.json'), '{}');
    const w = monde([R], disqueReel, etat);
    assert.equal(await w.cmd('ouvrir', { chemin: join(etat, 'donnees.json') }), null);
    assert.ok(!((await w.cmd('arbre', { racine: 0 })) as { entrees: { nom: string }[] }).entrees.some((e) => e.nom === 'etat'));
  });

  it('aucun chemin ni contenu dans le journal ni dans les erreurs, sur de vrais refus', async () => {
    const w = monde([R, join(TMP, 'absente')]);
    const vus: string[] = [];
    const essai = async (nom: string, args: unknown) => {
      try {
        vus.push(JSON.stringify(await w.cmd(nom, args)).slice(0, 0)); // le résultat n'est pas un message d'erreur
      } catch (e) {
        vus.push(String((e as Error).message));
      }
    };
    for (const c of [join(R, '.env'), join(R, 'absent.md'), '/etc/hostname', join(R, 'lien.md'), join(R, 'jeton'), join(R, 'notes.md'), join(R, 'archive.bin')]) {
      await essai('ouvrir', { chemin: c });
      await essai('resoudre', { chemins: [c] });
    }
    await essai('arbre', { racine: 0, chemin: '.git' });
    await essai('arbre', { racine: 9 });
    const tout = [...w.journal, ...vus].join('\n');
    for (const interdit of ['zorglub', 'notes.md', '.env', 'jeton', MOT, TMP, 'absente', 'hors.md']) assert.ok(!tout.includes(interdit), `« ${interdit} » dans le journal ou une erreur :\n${tout}`);
    assert.ok(w.journal.some((l) => /racine n°2 ignorée/.test(l)));
  });
});

describe('documents : date de modification, dossier, fil d’Ariane (gc-cockpit#75)', () => {
  const R = join(TMP, 'vue');
  const dehors = join(TMP, 'vue-dehors');
  ecrire(join(R, 'a', 'b', 'profond.md'), '# profond');
  ecrire(join(R, 'a', 'lisez.txt'), 'x');
  ecrire(join(R, 'a', '.git', 'config'), 'x');
  ecrire(join(R, '.ssh', 'cle'), MOT);
  ecrire(join(R, 'fichier.md'), '# f');
  ecrire(join(dehors, 'hors.md'), MOT);
  symlinkSync(dehors, join(R, 'sortie'));
  type Liste = { chemin: string; nom: string; racine: number; fil: { nom: string; chemin: string }[]; entrees: { nom: string; dossier: boolean; taille?: number; mtime?: number; chemin?: string }[]; total: number; coupe: boolean };

  it('arbre : chaque entrée porte sa date de modification, un dossier son chemin réel ; tri et secrets inchangés', async () => {
    const w = monde([R]);
    const l = (await w.cmd('arbre', { racine: 0 })) as Liste;
    assert.deepEqual(l.entrees.map((e) => e.nom), ['a', 'fichier.md']);
    for (const e of l.entrees) {
      assert.ok(Number.isInteger(e.mtime), e.nom);
      assert.equal(e.mtime, Math.round(statSync(join(R, e.nom)).mtimeMs));
    }
    assert.equal(l.entrees[0]?.chemin, join(R, 'a'));
    assert.equal(l.entrees[1]?.chemin, join(R, 'fichier.md'));
    assert.equal(l.entrees[1]?.taille, 3);
    const a = (await w.cmd('arbre', { racine: 0, chemin: 'a' })) as Liste;
    assert.deepEqual(a.entrees.map((e) => e.nom), ['b', 'lisez.txt']);
  });

  it('arbre : une date illisible laisse à l’entrée son nom et sa taille, sans `mtime`', async () => {
    const lstat = (p: string) => disqueReel.lstat(p).then((st) => Object.create(st, { mtimeMs: { value: Number.NaN } }) as Stats);
    const w = monde([R], { ...disqueReel, lstat });
    const l = (await w.cmd('arbre', { racine: 0 })) as Liste;
    const f = l.entrees.find((e) => e.nom === 'fichier.md');
    assert.deepEqual(f, { nom: 'fichier.md', dossier: false, taille: 3, chemin: join(R, 'fichier.md') });
  });

  it('dossier : un sous-dossier rend sa liste, son fil de la racine au dossier, l’indice de la racine', async () => {
    const w = monde([R]);
    const d = (await w.cmd('dossier', { chemin: join(R, 'a', 'b') })) as Liste;
    assert.equal(d.chemin, join(R, 'a', 'b'));
    assert.equal(d.nom, 'b');
    assert.equal(d.racine, 0);
    assert.deepEqual(d.fil, [{ nom: 'vue', chemin: R }, { nom: 'a', chemin: join(R, 'a') }, { nom: 'b', chemin: join(R, 'a', 'b') }]);
    assert.deepEqual(d.entrees.map((e) => e.nom), ['profond.md']);
    assert.equal(d.total, 1);
    assert.equal(d.coupe, false);
    // relatif au cwd, comme `ouvrir`
    assert.equal(((await w.cmd('dossier', { chemin: 'b', cwd: join(R, 'a') })) as Liste).chemin, join(R, 'a', 'b'));
  });

  it('dossier : la racine elle-même, un fil d’un seul segment', async () => {
    const w = monde([R]);
    const d = (await w.cmd('dossier', { chemin: R })) as Liste;
    assert.deepEqual(d.fil, [{ nom: 'vue', chemin: R }]);
    assert.equal(d.nom, 'vue');
    assert.deepEqual(d.entrees.map((e) => e.nom), ['a', 'fichier.md']);
  });

  it('dossier : secret, hors racine, lien qui sort, fichier, absent, dossier d’état : null, sans motif', async () => {
    const etat = join(R, 'etat-instance');
    ecrire(join(etat, 'x.json'), '{}');
    const w = monde([R], disqueReel, etat);
    for (const chemin of [join(R, '.ssh'), join(R, 'a', '.git'), join(R, '..'), TMP, '/etc', '/', dehors, join(R, 'sortie'), join(R, 'fichier.md'), join(R, 'absent'), etat, '~', '..', join(R, 'a', '..', '..')]) {
      assert.equal(await w.cmd('dossier', { chemin }), null, chemin);
    }
    assert.equal(await w.cmd('dossier', { chemin: '../vue-dehors', cwd: R }), null, 'cwd + `..`');
    assert.equal(await w.cmd('dossier', { chemin: 'a' }), null, 'relatif sans cwd');
    assert.equal(await w.cmd('dossier', { chemin: 'a', cwd: 'relatif' }), null, 'cwd non absolu');
    const tout = w.journal.join('\n');
    for (const interdit of ['vue', '.ssh', MOT, TMP]) assert.ok(!tout.includes(interdit), `« ${interdit} » dans le journal`);
  });

  it('dossier : aucune racine, aucun accès au disque', async () => {
    const leve = (): never => {
      throw new Error('accès disque');
    };
    const w = monde([], { realpath: leve, lstat: leve, readdir: leve, open: leve }, TMP);
    assert.equal(await w.cmd('dossier', { chemin: R }), null);
  });

  it('ouvrir : `racine` et `fil` (de la racine au dossier parent) dans l’en-tête', async () => {
    const w = monde([R]);
    const o = (await w.cmd('ouvrir', { chemin: join(R, 'a', 'b', 'profond.md') })) as Record<string, unknown>;
    assert.equal(o['racine'], 0);
    assert.deepEqual(o['fil'], [{ nom: 'vue', chemin: R }, { nom: 'a', chemin: join(R, 'a') }, { nom: 'b', chemin: join(R, 'a', 'b') }]);
    assert.equal(o['dossier'], 'vue/a/b');
    const f = (await w.cmd('ouvrir', { chemin: join(R, 'fichier.md') })) as Record<string, unknown>;
    assert.deepEqual(f['fil'], [{ nom: 'vue', chemin: R }]);
    assert.equal(await w.cmd('ouvrir', { chemin: join(R, 'a') }), null, 'un dossier : `ouvrir` garde son contrat');
  });
});

describe('documents : YAML, images, HTML, PDF par le cadre isolé', () => {
  const R = join(TMP, 'cadres');
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
  ecrire(join(R, 'c.yaml'), 'a: 1\nb: [x, y]\n');
  ecrire(join(R, 'casse.yml'), 'a: [1, 2\n b: }');
  ecrire(join(R, 'image.png'), PNG);
  ecrire(join(R, 'dessin.svg'), SVG);
  ecrire(join(R, 'page.html'), '<!doctype html><p>salut</p><script>1</script>');
  ecrire(join(R, 'doc.pdf'), '%PDF-1.4\n%essai');
  const ouvrir = async (w: ReturnType<typeof monde>, f: string) => (await w.cmd('ouvrir', { chemin: join(R, f) })) as Record<string, unknown>;

  it('YAML : valeur analysée et source ; invalide : source seule ; alias en cascade : refusé vite', async () => {
    const w = monde([R]);
    const y = await ouvrir(w, 'c.yaml');
    assert.deepEqual(y['valeur'], { a: 1, b: ['x', 'y'] });
    assert.equal(y['texte'], 'a: 1\nb: [x, y]\n');
    assert.equal((await ouvrir(w, 'casse.yml'))['valeur'], undefined);
    let bombe = 'a0: &a0 [x, x]\n';
    for (let i = 1; i < 12; i++) bombe += `a${i}: &a${i} [${Array.from({ length: 10 }, () => `*a${i - 1}`).join(', ')}]\n`;
    ecrire(join(R, 'bombe.yaml'), bombe);
    const t0 = Date.now();
    const b = await ouvrir(w, 'bombe.yaml');
    assert.equal(b['valeur'], undefined);
    assert.equal(b['type'], 'yaml');
    // Les alias en cascade valent 10^11 expansions : une analyse qui les suivrait ne finirait pas. 30 s les distinguent d'un nœud lent.
    assert.ok(Date.now() - t0 < 30_000, 'refusé vite');
  });

  it('image, HTML, PDF : un id, une adresse signée par variante, les bons octets et le bon type', async () => {
    const w = monde([R]);
    const img = await ouvrir(w, 'image.png');
    assert.equal(img['type'], 'image');
    const d = await w.doc(await w.adresse(img['id'] as string, 'brut'));
    assert.equal(d?.type, 'image/png');
    assert.deepEqual(Buffer.from(d?.corps as Uint8Array), PNG);
    const svg = await ouvrir(w, 'dessin.svg');
    assert.equal((await w.doc(await w.adresse(svg['id'] as string, 'brut')))?.type, 'image/svg+xml');
    const h = await ouvrir(w, 'page.html');
    assert.equal(h['texte'], '<!doctype html><p>salut</p><script>1</script>');
    const sans = await w.doc(await w.adresse(h['id'] as string, 'html'));
    assert.match(String(Buffer.from(sans?.corps as Uint8Array)), /^<!doctype html><meta http-equiv="Content-Security-Policy" content="script-src 'none'">/);
    const avec = await w.doc(await w.adresse(h['id'] as string, 'html-scripts'));
    assert.equal(String(Buffer.from(avec?.corps as Uint8Array)), '<!doctype html><p>salut</p><script>1</script>');
    const p = await ouvrir(w, 'doc.pdf');
    const page = await w.doc(await w.adresse(p['id'] as string, 'pdf'));
    assert.equal(page?.type, 'text/html; charset=utf-8');
    assert.match(String(page?.corps), /id="pages"/);
  });

  it('un HTML de plus de 20 Mio : pas de cadre, « trop_gros » avec la taille, le début reste lisible', async () => {
    ecrire(join(R, 'enorme.html'), '<p>debut</p>');
    const annonce = 21 * 1024 * 1024; // disque factice : le descripteur annonce 21 Mio
    const disque: Disque = { ...disqueReel, open: async (p, f) => { const fh = await disqueReel.open(p, f); return { read: (b, o, l, pos) => fh.read(b, o, l, pos), close: () => fh.close(), stat: async () => Object.create(await fh.stat(), { size: { value: annonce } }) as Stats }; } };
    const o = await ouvrir(monde([R], disque), 'enorme.html');
    assert.equal(o['trop_gros'], true);
    assert.equal(o['taille'], annonce);
    assert.equal(o['id'], undefined);
    assert.equal(o['texte'], '<p>debut</p>');
  });

  it('une variante qui ne va pas avec le type, un id inconnu ou un chemin mal formé : refusés', async () => {
    const w = monde([R]);
    const img = await ouvrir(w, 'image.png');
    await assert.rejects(w.cmd('adresse', { id: 'a'.repeat(24), variante: 'brut' }), /404/);
    assert.equal(await w.doc(await w.adresse(img['id'] as string, 'pdf')), null);
    assert.equal(await w.doc(await w.adresse(img['id'] as string, 'html')), null);
    for (const c of ['', 'v', `v/${img['id']}`, `x/${img['id']}/brut`, `v/${img['id']}/brut/a/b/c`, 'v/inconnu/brut', `v/${img['id']}/../brut`]) assert.equal(await w.doc(c), null, c);
  });

  it('document revalide à chaque service : fichier déplacé, remplacé par un lien, rendu secret, racine retirée', async () => {
    const w = monde([R]);
    ecrire(join(R, 'mobile.png'), PNG);
    const id = (await ouvrir(w, 'mobile.png'))['id'] as string;
    const a = await w.adresse(id, 'brut');
    assert.ok(await w.doc(a));
    renameSync(join(R, 'mobile.png'), join(R, 'token-mobile.png')); // le fichier a changé de nom : plus rien à l'ancien chemin
    assert.equal(await w.doc(a), null);
    symlinkSync(join(R, 'token-mobile.png'), join(R, 'mobile.png')); // un lien prend la place : nom ordinaire, cible secrète
    assert.equal(await w.doc(a), null);
    rmSync(join(R, 'mobile.png'));
    ecrire(join(TMP, 'dehors', 'x.png'), PNG);
    symlinkSync(join(TMP, 'dehors', 'x.png'), join(R, 'mobile.png')); // un lien qui sort de la racine
    assert.equal(await w.doc(a), null);
    const w2 = monde([join(TMP, 'autre-racine')]); // module relancé sans la racine : plus d'accès
    assert.equal(await w2.doc(a), null);
  });

  it('au plus 256 adresses mémorisées', async () => {
    const w = monde([R]);
    const premier = (await ouvrir(w, 'image.png'))['id'] as string;
    for (let i = 0; i < 260; i++) await ouvrir(w, 'image.png');
    await assert.rejects(w.cmd('adresse', { id: premier, variante: 'brut' }), /404/);
  });

  it('aucun chemin dans le journal ni dans les erreurs après ces rendus', async () => {
    const w = monde([R]);
    for (const f of ['image.png', 'page.html', 'doc.pdf', 'c.yaml']) await ouvrir(w, f);
    assert.ok(!w.journal.join('\n').includes('cadres'));
  });
});
