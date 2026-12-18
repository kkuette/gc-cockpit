// La rangée de puces de projet (#95, AC-5) : un groupe nommé de boutons à état pressé, le compte en texte, le nom d'un projet
// rendu en texte (jamais en HTML). Node ne lit pas le JSX : le composant est réuni par Vite en un module ES (comme
// markdown.test.ts), puis rendu en HTML statique. Sauté si vite manque. Noms factices seulement.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ReactElement } from 'react';
import { SANS_PROJET, TOUS, type Groupe } from '../src/coeur/filtre-projet.ts';

const build = await import('vite').then((m) => m.build).catch(() => null);
const saute = { skip: !build };

type Rendu = {
  createElement: (type: unknown, props?: unknown) => ReactElement;
  renderToStaticMarkup: (e: ReactElement) => string;
  Puces: unknown;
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
    build: { write: false, minify: false, lib: { entry: ici('./fixtures/entree-puces.tsx'), formats: ['es'], fileName: () => 'rendu.js' } },
  });
  const res = Array.isArray(sortie) ? sortie[0] : sortie;
  assert.ok('output' in res, 'bundle de rendu');
  dossier = mkdtempSync(join(tmpdir(), 'puces-projet-'));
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

const rendre = (groupes: Groupe[], choix: string) => m.renderToStaticMarkup(m.createElement(m.Puces, { groupes, choix, choisir: () => {} }));
const G = (id: string, nom: string, compte: number): Groupe => ({ id, nom, compte });

describe('PucesProjet : la rangée', saute, () => {
  it('un groupe nommé « projets », un bouton par groupe, `aria-pressed` sur le choisi, le compte en texte', () => {
    const h = rendre([G(TOUS, 'tous', 5), G('projet-a', 'Projet A', 3), G('projet-b', 'Projet B', 2)], 'projet-a');
    assert.match(h, /^<div class="puces-projet" role="group" aria-label="projets">/);
    assert.equal((h.match(/<button /g) ?? []).length, 3);
    assert.match(h, /<button type="button" class="puce-projet" aria-pressed="false">tous \(5\)<\/button>/);
    assert.match(h, /<button type="button" class="puce-projet on" aria-pressed="true">Projet A \(3\)<\/button>/);
    assert.match(h, /<button type="button" class="puce-projet" aria-pressed="false">Projet B \(2\)<\/button>/);
    assert.equal((h.match(/aria-pressed="true"/g) ?? []).length, 1);
  });

  it('l’ordre des groupes est celui qu’on donne ; « sans projet » est un bouton comme un autre', () => {
    const h = rendre([G(TOUS, 'tous', 3), G('projet-a', 'Projet A', 2), G(SANS_PROJET, 'sans projet', 1)], TOUS);
    assert.ok(h.indexOf('tous (3)') < h.indexOf('Projet A (2)') && h.indexOf('Projet A (2)') < h.indexOf('sans projet (1)'), h);
    assert.match(h, /aria-pressed="true">tous \(3\)</);
  });

  it('le nom d’un projet contenant `<b>` ou `&` s’affiche en texte brut', () => {
    const h = rendre([G(TOUS, 'tous', 1), G('projet-a', '<b>Gras</b> & <script>x()</script>', 1)], TOUS);
    assert.ok(!/<b>|<script/.test(h), h);
    assert.match(h, /&lt;b&gt;Gras&lt;\/b&gt; &amp; &lt;script&gt;x\(\)&lt;\/script&gt; \(1\)/);
  });

  it('un compte à zéro est écrit (le chiffre ne dépend pas de la couleur)', () => {
    assert.match(rendre([G(TOUS, 'tous', 0), G('projet-a', 'Projet A', 0)], TOUS), />Projet A \(0\)</);
  });
});
