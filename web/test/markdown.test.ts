// Recette du rendu markdown du cœur (web/src/coeur/markdown.tsx), que les modules empruntent : le texte
// devient des nœuds React, jamais du HTML. Node ne lit pas le JSX : le composant est réuni par Vite en un
// module ES (comme modules/city/test/orders-web.test.ts), puis rendu en HTML statique. Sauté si vite manque.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ReactElement } from 'react';

const build = await import('vite').then((m) => m.build).catch(() => null);
const saute = { skip: !build };

type Rendu = {
  createElement: (type: unknown, props?: unknown) => ReactElement;
  renderToStaticMarkup: (e: ReactElement) => string;
  Markdown: unknown;
  poserLiens: (t: string, l: ReadonlyMap<string, string> | undefined) => (string | { texte: string; ancre: string })[];
};

const ici = (p: string) => fileURLToPath(new URL(p, import.meta.url));
let dossier = '';
let m: Rendu;

before(async () => {
  if (!build) return;
  const sortie = await build({
    configFile: false,
    logLevel: 'silent',
    root: ici('../..'),
    define: { 'process.env.NODE_ENV': '"production"' },
    build: { write: false, minify: false, lib: { entry: ici('./fixtures/entree-markdown.tsx'), formats: ['es'], fileName: () => 'rendu.js' } },
  });
  const res = Array.isArray(sortie) ? sortie[0] : sortie;
  assert.ok('output' in res, 'bundle de rendu');
  dossier = mkdtempSync(join(tmpdir(), 'markdown-web-'));
  for (const o of res.output) if (o.type === 'chunk') writeFileSync(join(dossier, o.fileName), o.code);
  // Le build navigateur de react-dom/server ouvre un MessageChannel à l'import : un port ouvert garderait le processus en vie.
  const vrai = globalThis.MessageChannel;
  globalThis.MessageChannel = class {
    port1 = {};
    port2 = {};
  } as unknown as typeof MessageChannel;
  try {
    m = (await import(pathToFileURL(join(dossier, 'rendu.js')).href)) as Rendu;
  } finally {
    globalThis.MessageChannel = vrai;
  }
});
after(() => dossier && rmSync(dossier, { recursive: true, force: true }));

const rendu = (texte: string, liens?: ReadonlyMap<string, string>) => m.renderToStaticMarkup(m.createElement(m.Markdown, { texte, liens }));

describe('Markdown du cœur', saute, () => {
  it('**gras**, paragraphes séparés par une ligne vide', () => {
    assert.equal(rendu('**Le contexte.** Un.\n\n**La question.** Deux ?'), '<div class="md"><p><strong>Le contexte.</strong> Un.</p><p><strong>La question.</strong> Deux ?</p></div>');
  });

  it('liste « - »', () => {
    assert.equal(rendu('- un\n- deux'), '<div class="md"><ul><li><span>un</span></li><li><span>deux</span></li></ul></div>');
  });

  it('un HTML du texte reste du texte échappé', () => {
    const h = rendu('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n<a href="http://x">y</a>');
    assert.ok(!/<script|<img|<a /.test(h), h);
    assert.match(h, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;/);
  });

  it('un lien javascript: est rendu en texte, pas en lien', () => {
    const h = rendu('[x](javascript:alert(1))');
    assert.ok(!h.includes('<a '), h);
    assert.ok(!h.includes('href'), h);
    assert.match(h, />x</);
  });

  it('une image reste du texte, aucune balise img', () => {
    const h = rendu('![img](http://exemple.test/a.png)');
    assert.ok(!h.includes('<img'), h);
    assert.match(h, /!\[img\]\(http:\/\/exemple\.test\/a\.png\)/);
  });

  it('un lien http(s) reste actif, rel noopener noreferrer', () => {
    const h = rendu('[x](https://exemple.test/)');
    assert.match(h, /<a href="https:\/\/exemple\.test\/" target="_blank" rel="noopener noreferrer">x<\/a>/);
  });
});

describe('Markdown du cœur : liens posés par l’appelant (gc-cockpit#65)', saute, () => {
  const L = (...kv: [string, string][]) => new Map(kv);
  const ancre = (c: string) => `#documents/${encodeURIComponent(c)}`;

  it('un chemin du texte et un chemin d’un codespan deviennent des liens d’ancre', () => {
    const h = rendu('Voir /x/plan.md et `/x/rapport.md:12`.', L(['/x/plan.md', ancre('/x/plan.md')], ['/x/rapport.md:12', ancre('/x/rapport.md:12')]));
    assert.match(h, /<a href="#documents\/%2Fx%2Fplan\.md">\/x\/plan\.md<\/a> et/);
    assert.match(h, /<code><a href="#documents\/%2Fx%2Frapport\.md%3A12">\/x\/rapport\.md:12<\/a><\/code>\./);
  });

  it('sans table ou table vide : rendu inchangé', () => {
    assert.equal(rendu('/x/plan.md'), rendu('/x/plan.md', L()));
  });

  it('une ancre qui ne commence pas par # est ignorée', () => {
    const h = rendu('/x/plan.md', L(['/x/plan.md', 'javascript:alert(1)'], ['/x/plan.md', 'https://exemple.test/']));
    assert.ok(!h.includes('<a '), h);
  });

  it('un [x](#documents/…) écrit dans le texte reste inactif', () => {
    const h = rendu('[x](#documents/%2Fetc%2Fpasswd)');
    assert.ok(!h.includes('<a '), h);
    assert.ok(!h.includes('href'), h);
  });

  it('pas de lien dans un lien http(s)', () => {
    const h = rendu('[/x/plan.md](https://exemple.test/)', L(['/x/plan.md', '#a']));
    assert.equal(h.match(/<a /g)?.length, 1, h);
  });

  it('poserLiens : règle de frontière', () => {
    const t = (txt: string, ...cles: string[]) => m.poserLiens(txt, new Map(cles.map((c) => [c, `#${c}`])));
    // `plan.md` ne se lie pas dans /x/plan.md ni dans mondocs/plan.md, ni dans a.md.bak
    assert.deepEqual(t('/x/plan.md', 'plan.md'), ['/x/plan.md']);
    assert.deepEqual(t('a.md.bak', 'a.md'), ['a.md.bak']);
    assert.deepEqual(t('mondocs/plan.md', 'docs/plan.md'), ['mondocs/plan.md']);
    assert.deepEqual(t('a.md.', 'a.md'), [{ texte: 'a.md', ancre: '#a.md' }, '.']);
    assert.deepEqual(t('(a.md), b', 'a.md'), ['(', { texte: 'a.md', ancre: '#a.md' }, '), b']);
    // `:ligne` : la clé sans suffixe ne se lie pas dans `a.md:12`, la clé avec suffixe oui
    assert.deepEqual(t('a.md:12', 'a.md'), ['a.md:12']);
    assert.deepEqual(t('a.md:12', 'a.md'.concat(':12')), [{ texte: 'a.md:12', ancre: '#a.md:12' }]);
    assert.deepEqual(t('a.md: suite', 'a.md'), [{ texte: 'a.md', ancre: '#a.md' }, ': suite']);
    // chemin avec _ , deux clés imbriquées : la plus longue gagne
    assert.deepEqual(t('x mon_fichier_1.md y', 'mon_fichier_1.md'), ['x ', { texte: 'mon_fichier_1.md', ancre: '#mon_fichier_1.md' }, ' y']);
    assert.deepEqual(t('/a/plan.md', 'plan.md', '/a/plan.md'), [{ texte: '/a/plan.md', ancre: '#/a/plan.md' }]);
    assert.deepEqual(t('rien', ''), ['rien']);
  });
});
