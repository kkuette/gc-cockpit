// Chemins cités ouvrables dans le lecteur (gc-cockpit#65), côté maire : détection des candidats, liens et cartes ne
// paraissent que pour ce que `documents.resoudre` retient, un refus reste du texte sans erreur, 3 cartes au plus, un seul
// appel par message, dossier de travail publié par `etat`. Fixtures inventées.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { writeFileSync } from 'node:fs';
import type { ReactElement } from 'react';
import { Maire, type ConfigMaire, type Json, type Tour } from '../maire.ts';
import { ancreDoc, citer, MAX_CARTES, type CarteDoc, type Resoudre } from '../web/citations.ts';
import { cheminsCandidats, MAX_CANDIDATS } from '../web/fil.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-documents-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

describe('cheminsCandidats', () => {
  it('absolus, ~, ./, ../, relatifs avec `/` et un point, noms nus à extension connue, :ligne gardé', () => {
    assert.deepEqual(cheminsCandidats('Voir /srv/x/plan.md:12 puis ~/n.txt, ./a/b.ts:3:4 et ../c.json, docs/lisez.md et rapport.md.'), ['/srv/x/plan.md:12', '~/n.txt', './a/b.ts:3:4', '../c.json', 'docs/lisez.md', 'rapport.md']);
  });
  it('dans un codespan', () => {
    assert.deepEqual(cheminsCandidats('ouvre `src/index.ts:7` ou `/tmp/z.csv`'), ['src/index.ts:7', '/tmp/z.csv']);
  });
  it('une URL n’est pas prise, ni un mot ordinaire, ni un nombre à virgule', () => {
    assert.deepEqual(cheminsCandidats('https://exemple.test/a/b.md http://x.test/c.png et/ou v1.2 a/b 3.14 cd'), []);
  });
  it('dédoublonnés, 20 au plus, 1 024 caractères au plus', () => {
    assert.deepEqual(cheminsCandidats('/a/x.md /a/x.md'), ['/a/x.md']);
    const beaucoup = Array.from({ length: 40 }, (_, i) => `/d/f${i}.md`).join(' ');
    assert.equal(cheminsCandidats(beaucoup).length, MAX_CANDIDATS);
    assert.equal(MAX_CANDIDATS, 20);
    assert.deepEqual(cheminsCandidats(`/${'a'.repeat(1100)}.md`), []);
  });
  it('rien dans un texte vide', () => assert.deepEqual(cheminsCandidats(''), []));
});

describe('citer', () => {
  const carte = (brut: string, chemin: string, extra: Partial<CarteDoc> = {}): CarteDoc => ({ brut, chemin, nom: chemin.split('/').pop() as string, type: 'markdown', taille: 10, ...extra });
  const faux = (retenus: CarteDoc[]) => {
    const appels: unknown[] = [];
    const r: Resoudre = (a) => (appels.push(a), Promise.resolve(retenus));
    return { r, appels };
  };

  it('les liens ne paraissent que pour les chemins que le serveur a retenus', async () => {
    const { r, appels } = faux([carte('/s/plan.md', '/s/plan.md')]);
    const c = await citer(r, 'voir /s/plan.md et /etc/passwd et /s/secret.md', '/s');
    assert.deepEqual([...c.liens], [['/s/plan.md', ancreDoc('/s/plan.md')]]);
    assert.equal(c.cartes.length, 1);
    assert.deepEqual(appels, [{ chemins: ['/s/plan.md', '/etc/passwd', '/s/secret.md'], cwd: '/s' }]);
  });

  it('`fichier:ligne` : l’ancre porte la ligne', async () => {
    const c = await citer(faux([carte('a.md:12', '/s/a.md', { ligne: 12 })]).r, 'voir a.md:12', '/s');
    assert.equal(c.liens.get('a.md:12'), '#documents/%2Fs%2Fa.md:12');
  });

  it('un chemin refusé reste du texte : aucun lien, aucune carte, aucune erreur', async () => {
    const c = await citer(faux([]).r, 'voir /etc/passwd', '/s');
    assert.equal(c.liens.size, 0);
    assert.equal(c.cartes.length, 0);
  });

  it('module absent, délai, réponse invalide : aucune citation, rien ne lève', async () => {
    const leve: Resoudre = () => Promise.reject(new Error('404 module inconnu'));
    assert.equal((await citer(leve, 'voir /s/plan.md', '/s')).cartes.length, 0);
    const mal = (() => Promise.resolve('pas une liste')) as unknown as Resoudre;
    assert.equal((await citer(mal, 'voir /s/plan.md', '/s')).cartes.length, 0);
  });

  it('3 cartes au plus, un chemin une seule fois ; une chaîne qu’on n’a pas demandée est ignorée', async () => {
    const tous = ['/s/1.md', '/s/2.md', '/s/3.md', '/s/4.md'].map((p) => carte(p, p));
    const c = await citer(faux([...tous, carte('./1.md', '/s/1.md'), carte('/ailleurs.md', '/ailleurs.md')]).r, 'a /s/1.md /s/2.md /s/3.md /s/4.md ./1.md', '/s');
    assert.equal(MAX_CARTES, 3);
    assert.deepEqual(c.cartes.map((x) => x.chemin), ['/s/1.md', '/s/2.md', '/s/3.md']);
    assert.ok(c.liens.has('/s/4.md') && c.liens.has('./1.md'), 'les liens ne sont pas bornés à 3');
    assert.ok(!c.liens.has('/ailleurs.md'));
  });

  it('un texte sans chemin n’appelle rien', async () => {
    const { r, appels } = faux([]);
    await citer(r, 'bonjour, tout va bien', '/s');
    assert.equal(appels.length, 0);
  });

  it('le dossier de travail est omis quand il est inconnu', async () => {
    const { r, appels } = faux([]);
    await citer(r, 'voir /s/plan.md', undefined, { session: 's1', ts: '5' });
    assert.deepEqual(appels, [{ chemins: ['/s/plan.md'], session: 's1', ts: '5' }]);
  });
});

describe('dossier de travail du maire publié dans etat', () => {
  const config: ConfigMaire = { api: 'http://127.0.0.1:9', city: 'essai', modele: 'mayor', tmux: '/nulle/part', crochets: join(TMP, 'crochets'), transcripts: join(TMP, 'projects') };
  const nouveau = () => {
    const m = new Maire(config, { publier() {}, ajouter(..._t: Tour[]) {}, vider() {}, journal() {} });
    m.reset('s1', 'mayor');
    return m;
  };
  const ligne = (uuid: string, kw: Json = {}): Json => ({ uuid, type: 'assistant', message: { id: `m${uuid}`, model: 'm', content: [{ type: 'text', text: 'ok' }] }, ...kw });

  it('pris sur le champ `cwd` d’une ligne du transcript, effacé par reset()', () => {
    const m = nouveau();
    assert.equal(m.etat().cwd, undefined);
    m.merge([ligne('1', { cwd: '/srv/travail' })]);
    assert.equal(m.etat().cwd, '/srv/travail');
    m.merge([ligne('2')]); // pas de cwd sur cette ligne : le dernier connu reste
    assert.equal(m.etat().cwd, '/srv/travail');
    m.reset('s2', 'mayor');
    assert.equal(m.etat().cwd, undefined);
  });

  it('une valeur trop longue ou qui n’est pas une chaîne est ignorée', () => {
    const m = nouveau();
    m.merge([ligne('1', { cwd: 'x'.repeat(5000) }), ligne('2', { cwd: 42 }), ligne('3', { cwd: '/a\0b' })]);
    assert.equal(m.etat().cwd, undefined);
  });
});

// Rendu des cartes et des liens : vite est une dépendance du dépôt ; la copie installée du module n'a que ses fichiers, le rendu y est sauté.
const build = await import('vite').then((m) => m.build).catch(() => null);
type Rendu = { createElement: (t: unknown, p?: unknown) => ReactElement; renderToStaticMarkup: (e: ReactElement) => string; CarteDocument: unknown; TexteLie: unknown };
let rendu: Rendu;
let dossierRendu = '';
const ici = (p: string) => fileURLToPath(new URL(p, import.meta.url));
before(async () => {
  if (!build) return;
  const sortie = await build({
    configFile: false,
    logLevel: 'silent',
    root: ici('../../..'),
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: { alias: { '@gc-cockpit/coeur': ici('./fixtures/coeur-factice.tsx') } },
    build: { write: false, minify: false, lib: { entry: ici('./fixtures/entree-documents.tsx'), formats: ['es'], fileName: () => 'rendu.js' } },
  });
  const res = Array.isArray(sortie) ? sortie[0] : sortie;
  assert.ok('output' in res);
  dossierRendu = mkdtempSync(join(tmpdir(), 'maire-documents-web-'));
  for (const o of res.output) if (o.type === 'chunk') writeFileSync(join(dossierRendu, o.fileName), o.code);
  const vrai = globalThis.MessageChannel;
  globalThis.MessageChannel = class {
    port1 = {};
    port2 = {};
  } as unknown as typeof MessageChannel;
  try {
    rendu = (await import(pathToFileURL(join(dossierRendu, 'rendu.js')).href)) as Rendu;
  } finally {
    globalThis.MessageChannel = vrai;
  }
});
after(() => dossierRendu && rmSync(dossierRendu, { recursive: true, force: true }));

describe('rendu des chemins cités', { skip: !build }, () => {
  it('la carte : type, nom, taille, lien d’ouverture, chemin résolu en infobulle, échappé', () => {
    const h = rendu.renderToStaticMarkup(rendu.createElement(rendu.CarteDocument, { c: { brut: 'p.md', chemin: '/s/d"<x>/plan.md', nom: 'plan.md', type: 'markdown', taille: 2048, ligne: 7 } }));
    assert.match(h, /^<a class="carte-doc" href="#documents\/%2Fs%2Fd%22%3Cx%3E%2Fplan\.md:7" title="\/s\/d&quot;&lt;x&gt;\/plan\.md">/);
    assert.match(h, /<span class="type-doc">markdown<\/span><span class="nom-doc">plan\.md<\/span><span class="taille-doc">2 Kio<\/span>/);
  });
  it('le desc d’une action devient un lien pour le chemin retenu, le reste reste du texte', () => {
    const liens = new Map([['/s/a.ts', '#documents/%2Fs%2Fa.ts']]);
    const h = rendu.renderToStaticMarkup(rendu.createElement(rendu.TexteLie, { texte: '/s/a.ts (modifié)', liens }));
    assert.equal(h, '<a href="#documents/%2Fs%2Fa.ts">/s/a.ts</a> (modifié)');
    assert.equal(rendu.renderToStaticMarkup(rendu.createElement(rendu.TexteLie, { texte: '/etc/passwd', liens })), '/etc/passwd');
  });
});
