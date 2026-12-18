// Partie web du lecteur : l'ancre (sans DOM) et les rendus (React sans DOM, rendu statique). Le bundle de rendu est
// construit par vite, dépendance du dépôt : la copie installée du module n'a que ses fichiers, le rendu y est sauté.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ReactElement } from 'react';
import { readFileSync } from 'node:fs';
import { runInContext, createContext } from 'node:vm';
import { MAX_COLORATION_LIGNE, MAX_COLORATION_LIGNES, MAX_COLORATION_OCTETS } from '../bornes.ts';
import { ancreDocument, lireAncre, taille } from '../web/ancre.ts';
import { colorer, langueDe, MENTIONS, raisonDeBorne } from '../web/coloration.ts';
import { copier } from '../web/copie.ts';
import { dimensions, estNombre, formater, lettre, libelleDimensions } from '../web/tableur.ts';
import { chercherReadme, dateCourte, dossierParent, type Entree, filtrer, trier, typeIcone } from '../web/dossier.ts';
import { grouperRacines, SANS_PROJET, TOUS } from '../web/racines.ts';
import { ecrireRepli, lireRepli } from '../web/repli.ts';
import { titresDuDom } from '../web/titres.ts';
import { sandbox, type Variante } from '../web/sandbox.ts';

describe('ancre #documents/…', () => {
  it('aller-retour, avec et sans ligne, chemins difficiles', () => {
    for (const c of ['/a/b.md', '/a b/é€.md', '/a/b:c.md', '/a/b.md:3', '/x#y/z?w=1&v']) {
      assert.deepEqual(lireAncre(ancreDocument(c)), { chemin: c }, c);
      assert.deepEqual(lireAncre(ancreDocument(c, 42)), { chemin: c, ligne: 42 }, c);
    }
  });
  it('rien d’autre ne passe pour une ancre de document', () => {
    for (const h of ['', '#documents', '#documents/', '#planches/x', '#documents/a/b', '#documents/%E0%A4%A', '#documents/:12']) assert.equal(lireAncre(h), null, h);
  });
  it('taille lisible', () => {
    assert.equal(taille(12), '12 o');
    assert.equal(taille(2048), '2.0 Kio');
    assert.equal(taille(5 * 1024 * 1024), '5.0 Mio');
  });
});

describe('feuille de style du lecteur (gc-cockpit#75)', () => {
  // la copie d'étape de l'installation ne contient que le dossier du module : sans la feuille de la coque, le test est sauté
  const FEUILLE_COQUE = new URL('../../../web/src/coque.css', import.meta.url);
  it('aucune classe du lecteur ne reprend celles de la coque (`.defile` y porte max-height: 480px : la grille du tableur s’en est trouvée coupée à l’essai)', { skip: !existsSync(FEUILLE_COQUE) && 'sources du cœur absentes : essai joué par `npm test` du dépôt' }, () => {
    const coque = readFileSync(FEUILLE_COQUE, 'utf8');
    const pris = new Set([...coque.matchAll(/(?:^|[\s,>+~])\.([a-z][\w-]*)/gm)].map((x) => x[1]));
    const src = ['rendus.tsx', 'dossier.tsx', 'colonne.tsx', 'entete.tsx', 'sommaire.tsx', 'index.tsx'].map((f) => readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8')).join('\n');
    const utilisees = [...src.matchAll(/className=(?:"([^"]+)"|\{`([^`$]+)[`$])/g)].flatMap((x) => (x[1] ?? x[2] ?? '').split(/\s+/)).filter(Boolean);
    const collisions = [...new Set(utilisees)].filter((c) => pris.has(c) && !['muted', 'pas', 'principal', 'md'].includes(c));
    assert.deepEqual(collisions, [], 'classes déjà définies par coque.css');
  });
  const css = readFileSync(new URL('../web/documents.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
  it('jetons de theme.css seulement : aucune couleur en dur ; plus de boîte à hauteur fixe de 75 % ; polices du thème', () => {
    assert.ok(!/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/.test(css), 'couleur en dur');
    assert.ok(!/75vh/.test(css));
    assert.ok(!/@import|url\(/.test(css), 'aucune ressource externe');
  });
  it('en-tête et colonne collés sous la barre de la coque ; sommaire masqué sous 900 px de zone par une container query', () => {
    assert.match(css, /\.doc-entete \{ position: sticky; top: var\(--bar-h\)/);
    assert.match(css, /\.doc-colonne \{[^}]*position: sticky; top: calc\(var\(--bar-h\)/);
    assert.match(css, /\.doc-centre \{[^}]*container: doc \/ inline-size/);
    assert.match(css, /@container doc \(max-width: 900px\) \{[\s\S]*?\.doc-sommaire \{ display: none; \}/);
    assert.match(css, /\.doc-lecture \{ display: grid; grid-template-columns: minmax\(0, 80ch\)/);
  });
});

describe('cadres isolés du lecteur', () => {
  it('sandbox="" pour HTML (scripts coupés), Word ; allow-scripts pour PDF et pour HTML après la bascule ; jamais allow-same-origin', () => {
    const cas: [Variante, string][] = [['html', ''], ['html-scripts', 'allow-scripts'], ['pdf', 'allow-scripts'], ['brut', ''], ['word', '']];
    for (const [v, attendu] of cas) {
      assert.equal(sandbox(v), attendu, v);
      assert.ok(!sandbox(v).includes('allow-same-origin'));
    }
  });
  it('le lecteur n’écoute aucun message de ses cadres et ne pose jamais allow-same-origin', () => {
    for (const f of ['cadre.tsx', 'index.tsx', 'rendus.tsx', 'sandbox.ts', 'entete.tsx', 'colonne.tsx', 'dossier.tsx', 'dossier.ts', 'sommaire.tsx', 'titres.ts', 'icones.tsx', 'repli.ts', 'copie.ts', 'coloration.ts']) {
      const src = readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
      assert.ok(!/addEventListener\(\s*['"]message['"]|onmessage|postMessage/.test(src), `${f} : message de cadre`);
      assert.ok(!src.includes('allow-same-origin'), f);
    }
  });
});

const build = await import('vite').then((m) => m.build).catch(() => null);
const saute = { skip: !build };
type Doc = Record<string, unknown>;
interface Rendu {
  createElement: (type: unknown, props?: unknown) => ReactElement;
  renderToStaticMarkup: (e: ReactElement) => string;
  Rendre: unknown;
  ouvreEnSource: (d: Doc, ligne: number | undefined) => boolean;
  Texte: unknown;
  Colonne: unknown;
  comptesDeclares: { contributeur: string; valeurs: readonly unknown[] }[];
  fixerRacines: (r: unknown[] | null) => void;
  reglerFiltre: (f: Record<string, unknown>) => void;
  Ligne: unknown;
  Ariane: unknown;
  VueDossier: unknown;
  Entete: unknown;
  Sommaire: unknown;
  createRoot: (c: unknown, o: { onUncaughtError: (e: unknown) => void }) => { render: (e: ReactElement) => void; unmount: () => void };
  flushSync: (f: () => void) => void;
}
const ici = (p: string) => fileURLToPath(new URL(p, import.meta.url));
let dossier = '';
let m: Rendu;

before(async () => {
  if (!build) return;
  const sortie = await build({
    configFile: false,
    logLevel: 'silent',
    root: ici('../../..'),
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: { alias: { '@gc-cockpit/coeur': ici('./fixtures/coeur-factice.tsx') } },
    build: { write: false, minify: false, lib: { entry: ici('./fixtures/entree-web.tsx'), formats: ['es'], fileName: () => 'rendu.js' } },
  });
  const res = Array.isArray(sortie) ? sortie[0] : sortie;
  assert.ok('output' in res, 'bundle de rendu');
  dossier = mkdtempSync(join(tmpdir(), 'documents-web-'));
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

const doc = (o: Doc): Doc => ({ chemin: '/r/x', nom: 'x', dossier: 'r', taille: 10, mtime: 0, type: 'texte', ...o });
const rendu = (d: Doc, source = false) => m.renderToStaticMarkup(m.createElement(m.Rendre, { d, source }));

describe('rendus du lecteur', saute, () => {
  it('Markdown : nœuds React, jamais de HTML tiré du fichier', () => {
    const h = rendu(doc({ type: 'markdown', texte: '# Titre\n\n<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n[x](javascript:alert(1))' }));
    assert.match(h, /<h3>Titre<\/h3>/);
    assert.ok(!/<script|<img|href=/.test(h), h);
    assert.match(h, /&lt;script&gt;/);
  });
  it('`fichier:ligne` ouvre en source tout type qui a la bascule (JSON, YAML, CSV, HTML), pas sans ligne ni sans texte', () => {
    for (const type of ['markdown', 'json', 'yaml', 'tableau', 'html']) assert.equal(m.ouvreEnSource(doc({ type, texte: '{}' }), 30), true, type);
    assert.equal(m.ouvreEnSource(doc({ type: 'json', texte: '{}' }), undefined), false);
    assert.equal(m.ouvreEnSource(doc({ type: 'json' }), 30), false, 'sans texte, pas de source à montrer');
    assert.equal(m.ouvreEnSource(doc({ type: 'image' }), 3), false);
    assert.match(rendu(doc({ type: 'json', texte: 'a\nb\nc', valeur: { a: 1 }, ligne: 2 }), true), /class="ligne visee"/);
  });
  it('Markdown : « source » rend le texte numéroté, ligne visée marquée', () => {
    const h = rendu(doc({ type: 'markdown', texte: 'a\nb\nc', ligne: 2 }), true);
    assert.match(h, /class="ligne visee"[^>]*><button type="button" class="num" aria-label="ligne 2">2<\/button><span class="txt">b</);
    assert.match(h, /<button type="button" class="num" aria-label="ligne 3">3<\/button>/);
  });
  it('texte et code : chasse fixe, numéros de ligne, HTML échappé', () => {
    const h = rendu(doc({ type: 'texte', texte: '<b>x</b>\nfin' }));
    assert.match(h, /class="num" aria-label="ligne 1">1<\/button><span class="txt">&lt;b&gt;x&lt;\/b&gt;</);
    assert.ok(!h.includes('<b>'));
  });
  it('JSON : arbre repliable ; sans valeur (trop gros, invalide) : la source', () => {
    const h = rendu(doc({ type: 'json', valeur: { a: [1, 'x'], b: null } }));
    assert.match(h, /<details open="">/);
    assert.match(h, /a : <\/span><span class="resume">\[2\]/);
    assert.match(h, /&quot;x&quot;/);
    assert.match(rendu(doc({ type: 'json', texte: '{"a":' })), /class="num" aria-label="ligne 1">1</);
  });
  it('arbre : au plus 200 enfants par nœud', () => {
    const h = rendu(doc({ type: 'json', valeur: Array.from({ length: 250 }, (_, i) => i) }));
    assert.match(h, /… et 50 autres/);
  });
  it('tableau (CSV) : le rendu du tableur, une feuille ; mention de coupe', () => {
    const h = rendu(doc({ nom: 'v.csv', type: 'tableau', lignes: [['a', '<b>'], ['1', '2']], coupe: true }));
    assert.match(h, /<tr class="ligne-tete"><th scope="row">1<\/th><td data-r="0" data-c="0">a<\/td><td data-r="0" data-c="1">&lt;b&gt;<\/td><\/tr>/);
    assert.match(h, /<td data-r="1" data-c="0" class="n">1<\/td>/);
    assert.match(h, /tableau coupé/);
    assert.match(h, /role="tab" aria-selected="true"[^>]*>v\.csv /);
  });
  it('fichier coupé : la taille totale est dite', () => {
    assert.match(rendu(doc({ type: 'texte', texte: 'a', coupe: true, taille: 3 * 1024 * 1024 })), /fichier coupé : 3\.0 Mio/);
  });
  it('Excel : un onglet par feuille avec ses dimensions, première feuille montrée', () => {
    const h = rendu(doc({ type: 'excel', feuilles: [{ nom: 'Un', lignes: [['x']], coupe: false }, { nom: 'Deux & co', lignes: [['y', 'z'], ['1']], coupe: false }] }));
    assert.match(h, /role="tab" aria-selected="true" tabindex="0">Un <span class="dim">1 ligne × 1 colonne<\/span>/);
    assert.match(h, /role="tab" aria-selected="false" tabindex="-1">Deux &amp; co <span class="dim">2 lignes × 2 colonnes<\/span>/);
    assert.match(h, /<td data-r="0" data-c="0">x<\/td>/);
  });
  it('conversion échouée : le message fixe, sans cadre', () => {
    const h = rendu(doc({ type: 'word', erreur: 'conversion impossible' }));
    assert.match(h, /Conversion impossible : ce fichier ne peut pas être affiché ici\./);
    assert.ok(!h.includes('<iframe'));
  });
  it('trop gros et type non pris en charge : un message avec la taille et le type détecté', () => {
    assert.match(rendu(doc({ type: 'pdf', trop_gros: true, taille: 30 * 1024 * 1024 })), /trop gros .*30\.0 Mio/);
    const html = doc({ type: 'html', trop_gros: true, taille: 21 * 1024 * 1024, texte: '<p>x</p>' });
    assert.match(rendu(html), /trop gros .*21\.0 Mio/, 'HTML trop gros : le panneau le dit, pas « type non pris en charge »');
    assert.match(rendu(html, true).replace(/<[^>]+>/g, ''), /&lt;p&gt;x/, 'la source coupée reste lisible');
    assert.match(rendu(doc({ type: 'autre', detecte: 'archive zip', taille: 2048 })), /Type non pris en charge \(archive zip\), 2\.0 Kio/);
  });
});

// Juste assez de DOM pour que la racine cliente de React monte et démonte un `Texte` (effets compris).
class Noeud {
  nodeType = 1;
  childNodes: Noeud[] = [];
  parentNode: Noeud | null = null;
  attributs: Record<string, string> = {};
  nodeValue = '';
  #texte = '';
  // comme le DOM : le texte des descendants ; l'écrire remplace les enfants (React écrit ainsi un enfant unique en texte)
  get textContent(): string {
    return this.nodeType === 3 ? this.nodeValue : this.#texte + this.childNodes.map((c) => c.textContent).join('');
  }
  set textContent(v: string) {
    this.#texte = v;
    this.childNodes = [];
  }
  vus = 0;
  ownerDocument: unknown;
  nodeName: string;
  constructor(doc: unknown, nom = 'DIV') {
    this.ownerDocument = doc;
    this.nodeName = nom;
  }
  get tagName() {
    return this.nodeName;
  }
  get firstChild(): Noeud | null {
    return this.childNodes[0] ?? null;
  }
  get lastChild(): Noeud | null {
    return this.childNodes.at(-1) ?? null;
  }
  appendChild(n: Noeud) {
    n.parentNode?.removeChild(n); // déplacer un nœud le retire d'abord de sa place
    this.childNodes.push(n);
    n.parentNode = this;
    return n;
  }
  insertBefore(n: Noeud, ref: Noeud) {
    n.parentNode?.removeChild(n);
    this.childNodes.splice(this.childNodes.indexOf(ref), 0, n);
    n.parentNode = this;
    return n;
  }
  removeChild(n: Noeud) {
    this.childNodes.splice(this.childNodes.indexOf(n), 1);
    n.parentNode = null;
    return n;
  }
  setAttribute(k: string, v: string) {
    this.attributs[k] = v;
  }
  removeAttribute(k: string) {
    delete this.attributs[k];
  }
  getAttribute(k: string) {
    return this.attributs[k] ?? null;
  }
  focus() {
    this.focuses = (this.focuses ?? 0) + 1;
  }
  focuses?: number;
  ecouteurs: [string, (e: unknown) => void, boolean][] = [];
  addEventListener(type: string, fn: (e: unknown) => void, capture?: unknown) {
    this.ecouteurs.push([type, fn, Boolean(capture === true || (capture as { capture?: boolean } | undefined)?.capture)]);
  }
  removeEventListener(type: string, fn: unknown) {
    this.ecouteurs = this.ecouteurs.filter(([t, f]) => !(t === type && f === fn));
  }
  // `querySelectorAll('h3, h4, h5')` : des noms de balises séparés par des virgules, seulement
  querySelectorAll(sel: string): Noeud[] {
    const noms = sel.split(',').map((x) => x.trim().toUpperCase());
    return tous(this).filter((n) => n !== this && noms.includes(n.nodeName));
  }
  // Le Chrome du ticket renvoie un objet : React l'appelait comme nettoyage au démontage (« l is not a function »).
  scrollIntoView() {
    this.vus++;
    return {};
  }
}
function domFactice() {
  const doc = {
    nodeType: 9,
    defaultView: { HTMLIFrameElement: class {} },
    activeElement: null,
    createElement: (t: string) => new Noeud(doc, t.toUpperCase()),
    createElementNS: (_ns: string, t: string) => new Noeud(doc, t), // les icônes SVG du lecteur
    createTextNode: (t: string) => Object.assign(new Noeud(doc, '#text'), { nodeType: 3, nodeValue: t }),
    addEventListener() {},
    removeEventListener() {},
  };
  (doc.defaultView as Record<string, unknown>).document = doc;
  return new Noeud(doc);
}
function tous(n: Noeud): Noeud[] {
  return [n, ...n.childNodes.flatMap(tous)];
}
const texteDe = (n: Noeud): string => n.textContent;
const par = (racine: Noeud, f: (n: Noeud) => boolean) => tous(racine).filter(f);
// Les mises à jour lancées par un effet (la lecture des titres du DOM rendu) passent par l'ordonnanceur de React, pas par flushSync.
const attendre = () => new Promise<void>((ok) => setImmediate(ok));
// Un événement natif envoyé à la racine de React, qui le distribue comme dans un navigateur (cible → gestionnaires).
function declencher(r: { flushSync: Rendu['flushSync'] }, racine: Noeud, cible: Noeud, type: string, init: Record<string, unknown> = {}) {
  const ev = { type, target: cible, srcElement: cible, currentTarget: racine, bubbles: true, cancelable: true, defaultPrevented: false, isTrusted: true, timeStamp: Date.now(), preventDefault() { this.defaultPrevented = true; }, stopPropagation() {}, ...init };
  r.flushSync(() => {
    for (const capture of [true, false]) for (const [t, fn, c] of racine.ecouteurs) if (t === type && c === capture) fn(ev);
  });
}
// React lit `window.event` pour la priorité d'une mise à jour lancée hors d'un événement (un effet, une promesse) : un
// `window` et un `document` minimaux, retirés en fin de fichier (le rendu statique des autres tests ne doit pas en voir).
after(() => {
  Reflect.deleteProperty(globalThis, 'window');
  Reflect.deleteProperty(globalThis, 'document');
});
function monter(element: ReactElement) {
  Object.defineProperty(globalThis, 'window', { value: { event: undefined }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: { documentElement: { dataset: {} } }, configurable: true, writable: true }); // le thème de l'adresse d'un cadre
  const racine = domFactice();
  const erreurs: unknown[] = [];
  const r = m.createRoot(racine, { onUncaughtError: (e) => erreurs.push(e) });
  m.flushSync(() => r.render(element));
  return { racine, erreurs, demonter: () => r.unmount(), render: (e: ReactElement) => m.flushSync(() => r.render(e)), clic: (n: Noeud) => declencher(m, racine, n, 'click'), touche: (n: Noeud, key: string) => declencher(m, racine, n, 'keydown', { key, code: key }) };
}

describe('Texte monté puis démonté', saute, () => {
  it('ouvert à une ligne : la ligne est amenée à l’écran, et le démontage ne casse rien (gc-cockpit#67)', () => {
    const racine = domFactice();
    const erreurs: unknown[] = [];
    const r = m.createRoot(racine, { onUncaughtError: (e) => erreurs.push(e) });
    m.flushSync(() => r.render(m.createElement(m.Texte, { texte: 'a\nb\nc', ligne: 2 })));
    const visee = tous(racine).find((n) => n.attributs.class === 'ligne visee');
    assert.equal(visee?.vus, 1, 'scrollIntoView appelé sur la ligne visée');
    m.flushSync(() => r.render(m.createElement(m.Texte, { texte: 'x\ny', ligne: 1 })));
    r.unmount();
    assert.deepEqual(erreurs, []);
    assert.equal(racine.childNodes.length, 0);
  });
});

describe('coloration syntaxique (gc-cockpit#75)', () => {
  it('langage d’après l’extension, casse ignorée ; inconnu : rien', () => {
    assert.equal(langueDe('a.PY'), 'python');
    assert.equal(langueDe('x.tsx'), 'tsx');
    assert.equal(langueDe('x.mjs'), 'javascript');
    assert.equal(langueDe('run.sh'), 'bash');
    assert.equal(langueDe('page.html'), 'markup');
    assert.equal(langueDe('Makefile'), undefined);
    assert.equal(langueDe('.bashrc'), undefined);
    assert.equal(langueDe('x.rs'), undefined);
  });

  it('colorer : jetons en segments, coupés aux fins de ligne', () => {
    const l = colorer('def f():\n  return 1', 'python');
    assert.ok(l);
    assert.equal(l.length, 2);
    assert.deepEqual(l[0]?.[0], { cat: 'keyword', texte: 'def' });
    assert.deepEqual(l[1]?.find((sg) => sg.cat === 'keyword'), { cat: 'keyword', texte: 'return' });
    assert.deepEqual(l[1]?.find((sg) => sg.cat === 'number'), { cat: 'number', texte: '1' });
    assert.equal(l.map((x) => x.map((sg) => sg.texte).join('')).join('\n'), 'def f():\n  return 1', 'rien ne se perd');
  });

  it('chaque langage annoncé a sa grammaire et colore un exemple', () => {
    const exemples: Record<string, string> = {
      python: 'def f(): pass', typescript: 'const x: number = 1;', javascript: 'const x = 1;', tsx: 'const A = () => <div>{1}</div>;', jsx: 'const A = <div/>;',
      bash: 'echo "$HOME" # c', yaml: 'a: [1, "x"] # c', json: '{"a": [1, true, null]}', toml: 'a = "x" # c', markdown: '# Titre\n**gras** `code`', css: 'a { color: #fff }', markup: '<a href="x">t</a>', sql: 'SELECT 1 FROM t',
    };
    for (const [langue, texte] of Object.entries(exemples)) {
      const l = colorer(texte, langue);
      assert.ok(l, langue);
      assert.ok(l.flat().some((sg) => sg.cat !== null), `${langue} : au moins un jeton coloré`);
    }
    assert.equal(colorer('x', 'rust'), null);
    assert.equal(colorer('x', undefined), null);
  });

  it('bornes : taille, nombre de lignes, longueur d’une ligne — aucune coloration, la raison dite', () => {
    assert.equal(raisonDeBorne('x'), null);
    assert.equal(raisonDeBorne('a\n'.repeat(MAX_COLORATION_LIGNES - 1)), null);
    assert.equal(raisonDeBorne('a\n'.repeat(MAX_COLORATION_LIGNES)), 'lignes', '5 001 lignes');
    assert.equal(raisonDeBorne(`${'x'.repeat(MAX_COLORATION_LIGNE)}\nfin`), null);
    assert.equal(raisonDeBorne('x'.repeat(MAX_COLORATION_LIGNE + 1)), 'ligne', 'ligne de 2 001 caractères');
    assert.equal(raisonDeBorne(`${'ligne de texte\n'.repeat(MAX_COLORATION_OCTETS / 15 + 5)}`), 'taille');
    assert.equal(raisonDeBorne('é\n'.repeat(MAX_COLORATION_OCTETS / 2)), 'taille', 'les octets, pas les caractères');
    assert.equal(colorer('x = 1\n'.repeat(MAX_COLORATION_LIGNES + 1), 'python'), null);
    assert.equal(colorer('x'.repeat(3000), 'python'), null);
    assert.equal(MENTIONS.taille, 'coloration coupée au-delà de 256 Kio');
  });

  it('prismjs pur : aucun HTML (ni innerHTML ni dangerouslySetInnerHTML) dans le code de la coloration et des rendus', () => {
    for (const f of ['coloration.ts', 'rendus.tsx', 'prism-manuel.ts']) {
      const src = readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
      assert.ok(!/innerHTML|dangerouslySetInnerHTML|outerHTML|insertAdjacentHTML|Prism\.highlight/.test(src), f);
    }
  });

  it('prism-manuel.ts est importé avant prismjs et avant ses composants', () => {
    const src = readFileSync(new URL('../web/coloration.ts', import.meta.url), 'utf8').split('\n').filter((l) => /^import /.test(l));
    const iManuel = src.findIndex((l) => l.includes('prism-manuel.ts'));
    const iPrism = src.findIndex((l) => /from 'prismjs'/.test(l));
    assert.ok(iManuel >= 0 && iPrism > iManuel, src.join('\n'));
    for (const [i, l] of src.entries()) if (l.includes('prismjs/components/')) assert.ok(i > iPrism, l);
    // l'ordre des dépendances de grammaires : typescript avant jsx et tsx, markdown (étend markup, dans le cœur de prismjs)
    const ordre = (n: string) => src.findIndex((l) => l.includes(`prism-${n}.js`));
    assert.ok(ordre('typescript') < ordre('tsx') && ordre('jsx') < ordre('tsx') && ordre('typescript') >= 0);
  });
});

// Le mode manuel dans le BUNDLE construit (l'ordre d'évaluation compte, pas seulement celui des imports) : exécuté dans
// un contexte vm où `window` et `document` existent, comme dans un navigateur. Témoin : sans prism-manuel.ts, prismjs
// s'inscrit à DOMContentLoaded pour surligner la page entière.
describe('prismjs en mode manuel dans le bundle', saute, () => {
  const executer = async (entree: string) => {
    const sortie = await build?.({
      configFile: false,
      logLevel: 'silent',
      root: ici('../../..'),
      define: { 'process.env.NODE_ENV': '"production"' },
      build: { write: false, minify: false, lib: { entry: ici(entree), formats: ['iife'], name: 'P', fileName: () => 'p.js' } },
    });
    const res = Array.isArray(sortie) ? sortie[0] : sortie;
    assert.ok(res && 'output' in res);
    const code = res.output.filter((o) => o.type === 'chunk').map((o) => o.code).join('\n');
    const appels: string[] = [];
    const sandbox: Record<string, unknown> = {
      TextEncoder,
      Element: class {}, // le greffon « file-highlight » du cœur de prismjs touche `Element.prototype` (un navigateur l'a)
      document: {
        readyState: 'loading',
        currentScript: null,
        addEventListener: (t: string) => appels.push(`document.addEventListener(${t})`),
        querySelectorAll: () => (appels.push('querySelectorAll'), []),
        getElementsByTagName: () => [], // `Prism.util.currentScript()` cherche son <script> au chargement : lecture seule, sans effet
      },
      requestAnimationFrame: () => (appels.push('requestAnimationFrame'), 0),
      setTimeout: () => (appels.push('setTimeout'), 0),
    };
    sandbox['window'] = sandbox;
    sandbox['self'] = sandbox;
    createContext(sandbox);
    runInContext(code, sandbox);
    return { appels, Prism: sandbox['Prism'] as { manual?: boolean; languages: Record<string, unknown> } | undefined };
  };

  it('avec la coloration du lecteur : `Prism.manual` est vrai, aucun écouteur ni rafraîchissement posé par l’import', async () => {
    const r = await executer('./fixtures/entree-prism.ts');
    assert.deepEqual(r.appels, []);
    assert.equal(r.Prism?.manual, true);
    assert.ok(r.Prism?.languages['python'] && r.Prism.languages['tsx'] && r.Prism.languages['markdown'], 'les grammaires sont chargées');
  });

  it('témoin : prismjs seul s’inscrit à DOMContentLoaded (le test voit donc bien ce qu’il garde)', async () => {
    const r = await executer('./fixtures/entree-prism-sans.ts');
    assert.ok(r.appels.includes('document.addEventListener(DOMContentLoaded)'), r.appels.join(','));
    assert.notEqual(r.Prism?.manual, true);
  });
});

describe('Texte coloré, rendu en nœuds', saute, () => {
  it('un mot-clé : <span class="tok tok-keyword">, texte du fichier échappé, jamais de HTML tiré du fichier', () => {
    const h = rendu(doc({ nom: 'a.py', type: 'texte', texte: 'def f():\n  return "<script>alert(1)</script>"' }));
    assert.match(h, /<span class="tok tok-keyword">def<\/span>/);
    assert.match(h, /<span class="tok tok-string">&quot;&lt;script&gt;alert\(1\)&lt;\/script&gt;&quot;<\/span>/);
    assert.ok(!h.includes('<script'), h);
    const html = rendu(doc({ nom: 'p.html', type: 'html', texte: '<script>alert(1)</script>', id: 'a'.repeat(24) }), true);
    assert.ok(!html.includes('<script'), html);
    assert.match(html, /&lt;/);
  });
  it('langage inconnu : numéros, texte brut, aucune mention', () => {
    const h = rendu(doc({ nom: 'a.rs', type: 'texte', texte: 'fn main() {}' }));
    assert.ok(!h.includes('tok'), h);
    assert.ok(!h.includes('coloration coupée'));
    assert.match(h, />fn main\(\) \{\}</);
  });
  it('au-delà de la borne : aucun `tok`, numéros présents, mention avec la raison', () => {
    const nom = 'gros.py';
    const lignes = rendu(doc({ nom, type: 'texte', texte: 'x = 1\n'.repeat(MAX_COLORATION_LIGNES + 1) }));
    assert.ok(!lignes.includes('class="tok'), 'cinq mille et une lignes');
    assert.match(lignes, /class="num" aria-label="ligne 1">1</);
    assert.match(lignes, /coloration coupée au-delà de 5 000 lignes/);
    const grosse = rendu(doc({ nom, type: 'texte', texte: `x = "${'a'.repeat(3000)}"` }));
    assert.ok(!grosse.includes('class="tok'));
    assert.match(grosse, /une ligne dépasse 2 000 caractères/);
    const octets = rendu(doc({ nom, type: 'texte', texte: `${'# commentaire assez long pour peser\n'.repeat(8000)}` }));
    assert.ok(!octets.includes('class="tok'));
    assert.match(octets, /coloration coupée au-delà de 256 Kio/);
  });
  it('un numéro de ligne est un bouton nommé', () => {
    assert.match(rendu(doc({ nom: 'a.py', type: 'texte', texte: 'x' })), /<button type="button" class="num" aria-label="ligne 1">1<\/button>/);
  });
});

const entrees: Entree[] = [
  { nom: 'zeta.md', dossier: false, taille: 2048, mtime: 3000, chemin: '/r/zeta.md' },
  { nom: 'alpha.py', dossier: false, taille: 10, mtime: 1000, chemin: '/r/alpha.py' },
  { nom: 'Bêta', dossier: true, mtime: 2000, chemin: '/r/Bêta' },
  { nom: 'archives', dossier: true, mtime: 500, chemin: '/r/archives' },
  { nom: 'sans-date.txt', dossier: false, taille: 99, chemin: '/r/sans-date.txt' },
  { nom: 'gros.bin', dossier: false, taille: 99999, mtime: 100, chemin: '/r/gros.bin' },
];
const noms = (l: Entree[]) => l.map((e) => e.nom);

describe('vue de dossier : tri, filtre, README, icônes (gc-cockpit#75)', () => {
  it('tri par nom : dossiers d’abord, dans les deux sens, ordre naturel et sans casse', () => {
    assert.deepEqual(noms(trier(entrees, 'nom', 'asc')), ['archives', 'Bêta', 'alpha.py', 'gros.bin', 'sans-date.txt', 'zeta.md']);
    assert.deepEqual(noms(trier(entrees, 'nom', 'desc')), ['Bêta', 'archives', 'zeta.md', 'sans-date.txt', 'gros.bin', 'alpha.py']);
    assert.deepEqual(noms(trier([{ nom: 'f10', dossier: false }, { nom: 'f9', dossier: false }, { nom: 'F2', dossier: false }], 'nom', 'asc')), ['F2', 'f9', 'f10']);
  });
  it('tri par taille : dossiers d’abord (par nom), puis les fichiers dans le sens demandé', () => {
    assert.deepEqual(noms(trier(entrees, 'taille', 'asc')), ['archives', 'Bêta', 'alpha.py', 'sans-date.txt', 'zeta.md', 'gros.bin']);
    assert.deepEqual(noms(trier(entrees, 'taille', 'desc')), ['archives', 'Bêta', 'gros.bin', 'zeta.md', 'sans-date.txt', 'alpha.py']);
  });
  it('tri par date : une date absente passe après les autres, quel que soit le sens', () => {
    assert.deepEqual(noms(trier(entrees, 'mtime', 'asc')), ['archives', 'Bêta', 'gros.bin', 'alpha.py', 'zeta.md', 'sans-date.txt']);
    assert.deepEqual(noms(trier(entrees, 'mtime', 'desc')), ['Bêta', 'archives', 'zeta.md', 'alpha.py', 'gros.bin', 'sans-date.txt']);
  });
  it('le tri rend une copie ; le filtre ignore casse et espaces de bord', () => {
    const avant = noms(entrees);
    trier(entrees, 'taille', 'desc');
    assert.deepEqual(noms(entrees), avant);
    assert.deepEqual(noms(filtrer(entrees, '  ALPHA ')), ['alpha.py']);
    assert.deepEqual(noms(filtrer(entrees, 'a.p')), ['alpha.py']);
    assert.equal(filtrer(entrees, '').length, entrees.length);
    assert.deepEqual(filtrer(entrees, 'rien'), []);
  });
  it('README : README.md avant home.md avant index.md, casse ignorée, jamais un dossier', () => {
    const f = (nom: string): Entree => ({ nom, dossier: false, chemin: `/r/${nom}` });
    assert.equal(chercherReadme([f('index.md'), f('Home.MD'), f('readme.md')])?.nom, 'readme.md');
    assert.equal(chercherReadme([f('index.md'), f('Home.MD')])?.nom, 'Home.MD');
    assert.equal(chercherReadme([f('x.md'), f('INDEX.md')])?.nom, 'INDEX.md');
    assert.equal(chercherReadme([{ nom: 'README.md', dossier: true, chemin: '/r/README.md' }]), undefined);
    assert.equal(chercherReadme([f('notes.md')]), undefined);
  });
  it('type d’icône d’après le nom ; dossier parent ; date', () => {
    for (const [nom, t] of [['a.md', 'markdown'], ['a.CSV', 'tableau'], ['a.xlsx', 'tableau'], ['a.png', 'image'], ['a.pdf', 'pdf'], ['a.py', 'code'], ['a.docx', 'office'], ['a.pptx', 'office'], ['.bashrc', 'fichier'], ['LISEZ', 'fichier']] as const) assert.equal(typeIcone(nom, false), t, nom);
    assert.equal(typeIcone('a.md', true), 'dossier');
    assert.equal(dossierParent('/home/x/projet/notes.md'), 'projet');
    assert.equal(dossierParent('/notes.md'), '');
    assert.equal(dateCourte(undefined), '—');
    assert.equal(dateCourte(Number.NaN), '—');
    assert.match(dateCourte(Date.UTC(2026, 10, 11, 12, 0)), /\d{2}\/\d{2}\/\d{2,4}/);
  });
});

const donnees = (o: Record<string, unknown> = {}) => ({ chemin: '/r/a', nom: 'a', racine: 0, fil: [{ nom: 'r', chemin: '/r' }, { nom: 'a', chemin: '/r/a' }], entrees, total: entrees.length, coupe: false, ...o });
const vue = (d: unknown, readme?: unknown) => m.renderToStaticMarkup(m.createElement(m.VueDossier, { d, readme }));

describe('vue de dossier : rendus', saute, () => {
  it('fil d’Ariane cliquable, nombre d’entrées, filtre nommé, colonnes Nom / Taille / Modifié, aria-sort sur la colonne triée', () => {
    const h = vue(donnees());
    assert.match(h, /<nav class="ariane" aria-label="chemin"><a href="#documents\/%2Fr">r<\/a><span class="sep" aria-hidden="true">›<\/span><span aria-current="page">a<\/span><\/nav>/);
    assert.match(h, /6 entrées/);
    assert.match(h, /<input type="search" class="filtre" aria-label="filtrer par nom"/);
    assert.match(h, /<th scope="col" class="nom" aria-sort="ascending"><button type="button" class="tri">Nom/);
    assert.match(h, /<th scope="col" class="num" aria-sort="none">/);
    assert.match(h, /<th scope="col" class="date" aria-sort="none">/);
  });
  it('dossiers d’abord, chacun avec son lien et son icône ; taille lisible ; date absente : tiret', () => {
    const h = vue(donnees());
    assert.ok(h.indexOf('archives') < h.indexOf('alpha.py') && h.indexOf('Bêta') < h.indexOf('alpha.py'));
    assert.match(h, /<a href="#documents\/%2Fr%2Fzeta\.md"><svg class="icone icone-markdown"/);
    assert.match(h, /<td class="num">2\.0 Kio<\/td>/);
    assert.match(h, /sans-date\.txt<\/a><\/td><td class="num">99 o<\/td><td class="date">—<\/td>/);
    assert.match(h, /<tr class="dos"><td class="nom"><a href="#documents\/%2Fr%2Farchives"><svg class="icone icone-dossier"/);
  });
  it('un dossier coupé le dit : « 500 premières entrées sur 742 » ; un dossier vide aussi', () => {
    assert.match(vue(donnees({ coupe: true, total: 742, entrees: Array.from({ length: 500 }, (_, i) => ({ nom: `f${i}`, dossier: false, taille: 1, chemin: `/r/f${i}` })) })), /500 premières entrées sur 742/);
    assert.match(vue(donnees({ entrees: [], total: 0 })), /dossier vide/);
    assert.match(vue(donnees({ entrees: [{ nom: 'a', dossier: false, taille: 1, chemin: '/r/a' }], total: 1 })), /1 entrée</);
  });
  it('le README est rendu sous la liste, en nœuds (aucun HTML tiré du fichier)', () => {
    const h = vue(donnees(), { nom: 'README.md', texte: '# Bonjour\n\n<script>alert(1)</script>' });
    assert.match(h, /<section class="readme" aria-label="lisez-moi : README\.md"><div class="tete">README\.md<\/div><div class="corps"><div class="md"><h3>Bonjour<\/h3>/);
    assert.ok(h.indexOf('</table>') < h.indexOf('class="readme"'));
    assert.ok(!h.includes('<script'));
    assert.ok(!vue(donnees()).includes('class="readme"'));
  });
});

describe('vue de dossier : interactions', saute, () => {
  const ordre = (racine: Noeud) => par(racine, (n) => n.attributs.class === 'nom' || n.attributs.class === 'dos').length;
  const lignesDe = (racine: Noeud) => par(racine, (n) => n.nodeName === 'TBODY')[0]?.childNodes.map((tr) => texteDe(tr.childNodes[0] as Noeud).trim());
  const entete = (racine: Noeud, titre: string) => par(racine, (n) => n.nodeName === 'BUTTON' && texteDe(n).startsWith(titre))[0] as Noeud;
  const sortDe = (racine: Noeud, titre: string) => (entete(racine, titre).parentNode as Noeud).attributs['aria-sort'];

  it('un clic sur « Taille » trie par taille, un second renverse ; « Modifié » commence par le plus récent', () => {
    const t = monter(m.createElement(m.VueDossier, { d: donnees() }));
    assert.ok(ordre(t.racine) >= 0);
    assert.deepEqual(lignesDe(t.racine), ['archives', 'Bêta', 'alpha.py', 'gros.bin', 'sans-date.txt', 'zeta.md']);
    t.clic(entete(t.racine, 'Taille'));
    assert.equal(sortDe(t.racine, 'Taille'), 'ascending');
    assert.equal(sortDe(t.racine, 'Nom'), 'none');
    assert.deepEqual(lignesDe(t.racine), ['archives', 'Bêta', 'alpha.py', 'sans-date.txt', 'zeta.md', 'gros.bin']);
    t.clic(entete(t.racine, 'Taille'));
    assert.equal(sortDe(t.racine, 'Taille'), 'descending');
    assert.deepEqual(lignesDe(t.racine), ['archives', 'Bêta', 'gros.bin', 'zeta.md', 'sans-date.txt', 'alpha.py']);
    t.clic(entete(t.racine, 'Modifié'));
    assert.equal(sortDe(t.racine, 'Modifié'), 'descending');
    assert.deepEqual(lignesDe(t.racine), ['Bêta', 'archives', 'zeta.md', 'alpha.py', 'gros.bin', 'sans-date.txt']);
    t.demonter();
    assert.deepEqual(t.erreurs, []);
  });
});

describe('sommaire, en-tête, colonne : rendus', saute, () => {
  const el = (tag: string, texte: string) => ({ tagName: tag, textContent: texte });
  const sommaire = (titres: unknown[], courant?: string) => m.renderToStaticMarkup(m.createElement(m.Sommaire, { titres, courant, choisir() {} }));
  it('titresDuDom : h3, h4, h5 du Markdown du cœur = niveaux 1 à 3, titres vides ignorés', () => {
    const racine = { querySelectorAll: () => [el('H3', 'Un'), el('H4', ' Deux\n bis '), el('H5', ''), el('H5', 'Trois')] };
    const t = titresDuDom(racine as unknown as ParentNode);
    assert.deepEqual(t.map((x) => [x.cle, x.niveau, x.texte]), [['0', 1, 'Un'], ['1', 2, 'Deux bis'], ['2', 3, 'Trois']]);
  });
  it('deux titres ou plus : un sommaire aux bons niveaux, le titre courant marqué ; un seul : rien', () => {
    const titres = [{ cle: 'a', niveau: 1, texte: 'Un' }, { cle: 'b', niveau: 2, texte: 'Deux' }, { cle: 'c', niveau: 3, texte: 'Trois' }];
    const h = sommaire(titres, 'b');
    assert.match(h, /<nav class="doc-sommaire" aria-label="sommaire">/);
    assert.match(h, /<li class="n1"><button type="button">Un<\/button><\/li><li class="n2"><button type="button" class="ici" aria-current="location">Deux<\/button><\/li><li class="n3">/);
    assert.equal(sommaire(titres.slice(0, 1)), '');
    assert.equal(sommaire([]), '');
  });
  it('l’en-tête : fil d’Ariane, nom, type, taille ; chaque bouton a un nom accessible (aria-label)', () => {
    const d = doc({ nom: 'notes.md', type: 'markdown', dossier: 'r/a', taille: 2048, fil: [{ nom: 'r', chemin: '/r' }, { nom: 'a', chemin: '/r/a' }] });
    const h = m.renderToStaticMarkup(m.createElement(m.Entete, { d, source: false, basculer() {}, recharger() {} }));
    assert.match(h, /<header class="doc-entete"><nav class="ariane" aria-label="chemin"><a href="#documents\/%2Fr">r<\/a>/);
    assert.match(h, /<strong>notes\.md<\/strong>/);
    for (const nom of ['afficher la source', 'copier le chemin', 'copier le lien', 'recharger', 'fermer']) assert.match(h, new RegExp(`aria-label="${nom}"`), nom);
    assert.match(h, /aria-pressed="false"/);
    assert.match(m.renderToStaticMarkup(m.createElement(m.Entete, { d: { ...d, ligne: 12 }, source: true, basculer() {}, recharger() {} })), /aria-label="copier le lien vers la ligne"/);
    assert.ok(!/aria-label="afficher la source"/.test(m.renderToStaticMarkup(m.createElement(m.Entete, { d: doc({ type: 'image' }), source: false, basculer() {}, recharger() {} }))), 'pas de bascule sans source');
  });
  it('garde : aucun <button> sans texte ni aria-label (en-tête, colonne, vue de dossier)', () => {
    const colonne = (replie: boolean) => m.renderToStaticMarkup(m.createElement(m.Colonne, { recents: [], ouvert: null, replie, basculer() {} }));
    const pages = [
      m.renderToStaticMarkup(m.createElement(m.Entete, { d: doc({ type: 'markdown', fil: [] }), source: false, basculer() {}, recharger() {} })),
      colonne(true),
      colonne(false),
      vue(donnees()),
    ];
    for (const h of pages) for (const b of h.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)) assert.ok(/aria-label="[^"]+"/.test(b[1] as string) || (b[2] as string).replace(/<[^>]+>/g, '').trim() !== '', b[0]);
  });
  it('colonne repliée : seul le bouton, nommé ; dépliée : récents avec dossier parent, icône et heure relative', () => {
    const replie = m.renderToStaticMarkup(m.createElement(m.Colonne, { recents: [], ouvert: null, replie: true, basculer() {} }));
    assert.match(replie, /class="doc-colonne replie"/);
    assert.match(replie, /aria-expanded="false" aria-label="déplier la colonne des documents"/);
    assert.ok(!replie.includes('Cités'));
    const recents = [{ chemin: '/r/projet/plan.md', nom: 'plan.md', type: 'markdown', taille: 10, ts: Date.now() - 3 * 60_000 }];
    const ouverte = m.renderToStaticMarkup(m.createElement(m.Colonne, { recents, ouvert: { chemin: '/r/projet/plan.md', dossier: false, racine: 0, fil: [] }, replie: false, basculer() {} }));
    assert.match(ouverte, /aria-label="replier la colonne des documents"/);
    assert.match(ouverte, /<li class="ici"><a href="#documents\/%2Fr%2Fprojet%2Fplan\.md" title="\/r\/projet\/plan\.md" aria-current="page"><svg class="icone icone-markdown"/);
    assert.match(ouverte, /projet · <time/);
  });
});

describe('racines groupées par projet (#95)', () => {
  const projets = [{ id: 'projet-a', nom: 'Projet A' }, { id: 'projet-vide', nom: 'Projet vide' }, { id: 'projet-b', nom: 'Projet B' }];
  const r = (indice: number, projet: unknown) => ({ indice, nom: `dossier-${indice}`, chemin: `/r/${indice}`, ...(projet === undefined ? {} : { projet }) });
  const lesRacines = [r(0, 'projet-a'), r(1, 'projet-b'), r(2, 'projet-a'), r(3, 'inconnu'), r(4, undefined), r(5, null)];
  const forme = (a: ReturnType<typeof grouperRacines>) => ({ vide: a.vide, groupes: a.groupes.map((g) => [g.id, g.racines.map((x) => x.indice)]) });
  it('tous : un groupe par projet qui a des racines (ordre de la config), puis « sans projet » ; l’ordre du serveur est gardé dans un groupe', () => {
    assert.deepEqual(forme(grouperRacines(lesRacines, projets, TOUS)), { vide: false, groupes: [['projet-a', [0, 2]], ['projet-b', [1]], [SANS_PROJET, [3, 4, 5]]] });
  });
  it('un projet choisi : ses racines seulement ; un projet sans racine : vide ; « sans projet » : celles dont le projet est absent, nul ou inconnu', () => {
    assert.deepEqual(forme(grouperRacines(lesRacines, projets, 'projet-b')), { vide: false, groupes: [['projet-b', [1]]] });
    assert.deepEqual(forme(grouperRacines(lesRacines, projets, 'projet-vide')), { vide: true, groupes: [] });
    assert.deepEqual(forme(grouperRacines(lesRacines, projets, SANS_PROJET)), { vide: false, groupes: [[SANS_PROJET, [3, 4, 5]]] });
    assert.deepEqual(forme(grouperRacines([], projets, 'projet-a')), { vide: true, groupes: [] });
  });
  it('aucune racine et « tous » : rien à grouper, pas de message ; groupes d’un seul projet implicite : un seul groupe', () => {
    assert.deepEqual(forme(grouperRacines([], projets, TOUS)), { vide: false, groupes: [] });
    assert.deepEqual(forme(grouperRacines([r(0, 'principal'), r(1, 'principal')], [{ id: 'principal', nom: 'principal' }], TOUS)), { vide: false, groupes: [['principal', [0, 1]]] });
  });
  it('un id qui ressemble à une propriété de l’objet n’en est pas une ; aucune mutation de l’entrée', () => {
    const entree = [r(0, '__proto__'), r(1, 'constructor')];
    const avant = JSON.stringify(entree);
    assert.deepEqual(forme(grouperRacines(entree, projets, TOUS)), { vide: false, groupes: [[SANS_PROJET, [0, 1]]] });
    assert.equal(JSON.stringify(entree), avant);
  });
  const COEUR = new URL('../../../web/src/coeur/filtre-projet.ts', import.meta.url);
  it('les deux jetons sont ceux du filtre commun', { skip: !existsSync(COEUR) && 'sources du cœur absentes : essai joué par `npm test` du dépôt' }, async () => {
    const c = (await import(COEUR.href)) as { TOUS: string; SANS_PROJET: string };
    assert.equal(TOUS, c.TOUS);
    assert.equal(SANS_PROJET, c.SANS_PROJET);
  });
});

describe('colonne : racines par projet, montée', saute, () => {
  const racines = [
    { indice: 0, nom: 'docs (1)', chemin: '/a/docs', projet: 'projet-a' },
    { indice: 1, nom: 'docs (2)', chemin: '/b/docs', projet: 'projet-b' },
    { indice: 2, nom: 'orphelin', chemin: '/c/orphelin', projet: 'projet-inconnu' },
  ];
  const deux = [{ id: 'projet-a', nom: 'Projet A', rigs: [], maires: [] }, { id: 'projet-b', nom: 'Projet B', rigs: [], maires: [] }, { id: 'projet-c', nom: 'Projet C', rigs: [], maires: [] }];
  const colonne = async (filtre: Record<string, unknown>, liste: unknown[] = racines) => {
    m.fixerRacines(liste);
    m.reglerFiltre(filtre);
    m.comptesDeclares.length = 0;
    const t = monter(m.createElement(m.Colonne, { recents: [], ouvert: null, replie: false, basculer() {} }));
    await attendre();
    await attendre();
    return t;
  };
  const titres = (t: ReturnType<typeof monter>) => par(t.racine, (n) => n.nodeName === 'H4').map(texteDe);
  const noms = (t: ReturnType<typeof monter>) => par(t.racine, (n) => n.attributs.class === 'dossier').map(texteDe).map((x) => x.trim());
  after(() => {
    m.fixerRacines(null);
    m.reglerFiltre({});
  });
  it('rangée active, « tous » : un titre par projet qui a des racines, puis « sans projet » ; les comptes déclarés sont le projet de chaque racine', async () => {
    const t = await colonne({ projets: deux, actif: true, choix: '*' });
    assert.deepEqual(titres(t), ['Projet A', 'Projet B', 'sans projet']);
    assert.deepEqual(noms(t), ['docs (1)', 'docs (2)', 'orphelin']);
    assert.deepEqual(m.comptesDeclares.at(-1), { contributeur: 'documents.racines', valeurs: ['projet-a', 'projet-b', 'projet-inconnu'] });
    t.demonter();
    assert.deepEqual(t.erreurs, []);
  });
  it('rangée active, un projet choisi : ses racines seulement ; un projet sans racine : « aucune racine pour ce projet »', async () => {
    const b = await colonne({ projets: deux, actif: true, choix: 'projet-b' });
    assert.deepEqual(titres(b), ['Projet B']);
    assert.deepEqual(noms(b), ['docs (2)']);
    b.demonter();
    const c = await colonne({ projets: deux, actif: true, choix: 'projet-c' });
    assert.deepEqual(noms(c), []);
    assert.ok(par(c.racine, (n) => n.nodeName === 'P').map(texteDe).includes('aucune racine pour ce projet'));
    c.demonter();
  });
  it('rangée inactive : aucun titre, toutes les racines, même si un choix est resté en mémoire', async () => {
    const t = await colonne({ projets: deux, actif: false, choix: 'projet-b' });
    assert.deepEqual(titres(t), []);
    assert.deepEqual(noms(t), ['docs (1)', 'docs (2)', 'orphelin']);
    t.demonter();
  });
  it('projet implicite, serveur d’avant #95 (racines sans projet) : rien d’ajouté, aucune racine perdue', async () => {
    const t = await colonne({}, [{ indice: 0, nom: 'zorglub', chemin: '/z' }, { indice: 1, nom: 'autre', chemin: '/y' }]);
    assert.deepEqual(titres(t), []);
    assert.deepEqual(noms(t), ['zorglub', 'autre']);
    t.demonter();
  });
  it('aucun contributeur déclaré tant que la liste n’est pas connue', () => {
    m.fixerRacines(null);
    m.reglerFiltre({ projets: deux, actif: true });
    m.comptesDeclares.length = 0;
    const html = m.renderToStaticMarkup(m.createElement(m.Colonne, { recents: [], ouvert: null, replie: false, basculer() {} }));
    assert.match(html, /<p class="muted pas">…<\/p>/);
    assert.deepEqual(m.comptesDeclares, []);
  });
});

describe('sommaire et colonne montés', saute, () => {
  it('un Markdown à deux titres : sommaire tiré du DOM rendu ; un seul titre : pas de sommaire', async () => {
    const t = monter(m.createElement(m.Rendre, { d: doc({ type: 'markdown', texte: '# Un\n\ntexte\n\n## Deux\n\n### Trois' }), source: false }));
    await attendre();
    const nav = par(t.racine, (n) => n.attributs.class === 'doc-sommaire')[0];
    assert.ok(nav, 'le sommaire est monté');
    assert.deepEqual(par(nav, (n) => n.nodeName === 'BUTTON').map(texteDe), ['Un', 'Deux', 'Trois']);
    assert.deepEqual(par(nav, (n) => n.nodeName === 'LI').map((n) => n.attributs.class), ['n1', 'n2', 'n3']);
    t.demonter();
    const seul = monter(m.createElement(m.Rendre, { d: doc({ type: 'markdown', texte: '# Un\n\ntexte' }), source: false }));
    await attendre();
    assert.equal(par(seul.racine, (n) => n.attributs.class === 'doc-sommaire').length, 0);
    seul.demonter();
    assert.deepEqual([...t.erreurs, ...seul.erreurs], []);
  });
  it('un Word : le sommaire vient des titres du serveur ; un clic change le fragment de l’adresse du cadre (jamais autre chose que t<n>)', async () => {
    // l'adresse du cadre vient de `commande`, factice ici : on vérifie le sommaire et le garde-fou sur la forme de l'id
    const titres = [{ id: 't1', niveau: 1, texte: 'Un' }, { id: 't2', niveau: 2, texte: 'Deux' }, { id: '"><script>', niveau: 1, texte: 'Piège' }];
    const t = monter(m.createElement(m.Rendre, { d: doc({ type: 'word', id: 'a'.repeat(24), titres }), source: false }));
    const nav = par(t.racine, (n) => n.attributs.class === 'doc-sommaire')[0];
    assert.deepEqual(nav && par(nav, (n) => n.nodeName === 'BUTTON').map(texteDe), ['Un', 'Deux'], 'un id qui n’a pas la forme t<n> n’entre pas dans le sommaire');
    t.demonter();
  });
  it('la colonne : un clic sur le bouton demande le repli', () => {
    let appels = 0;
    const t = monter(m.createElement(m.Colonne, { recents: [], ouvert: null, replie: false, basculer: () => appels++ }));
    const bouton = par(t.racine, (n) => n.attributs.class === 'replier')[0] as Noeud;
    t.clic(bouton);
    assert.equal(appels, 1);
    t.demonter();
    assert.deepEqual(t.erreurs, []);
  });
  it('un dossier sur le chemin du document ouvert est déplié, se replie au clic (aria-expanded false), se redéplie, et suit de nouveau le chemin quand un autre document s’ouvre', async () => {
    const e = { nom: 'src', dossier: true, chemin: '/r/src' };
    const ouvert = (chemin: string) => ({ chemin, dossier: false, racine: 0, fil: [{ nom: 'r', chemin: '/r' }, { nom: 'src', chemin: '/r/src' }] });
    const ligne = (o: ReturnType<typeof ouvert>) => m.createElement(m.Ligne, { racine: 0, chemin: ['src'], e, profondeur: 1, ouvert: o });
    const t = monter(ligne(ouvert('/r/src/a.ts')));
    const triangle = () => par(t.racine, (n) => String(n.attributs.class).includes('triangle'))[0] as Noeud;
    assert.equal(String(triangle().attributs['aria-expanded']), 'true');
    t.clic(triangle());
    assert.equal(String(triangle().attributs['aria-expanded']), 'false', 'un dossier du chemin se replie');
    t.clic(triangle());
    assert.equal(String(triangle().attributs['aria-expanded']), 'true');
    t.clic(triangle());
    assert.equal(String(triangle().attributs['aria-expanded']), 'false');
    t.render(ligne(ouvert('/r/src/b.ts')));
    await attendre();
    assert.equal(String(triangle().attributs['aria-expanded']), 'true', 'un autre document ouvert : le chemin reprend la main');
    t.demonter();
    assert.deepEqual(t.erreurs, []);
  });
});

describe('repli de la colonne et copie (gc-cockpit#75)', () => {
  it('lireRepli / ecrireRepli : la valeur est relue ; un stockage qui lève ne casse rien', () => {
    const mem = new Map<string, string>();
    const stock = () => ({ getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) });
    assert.equal(lireRepli(stock), false);
    assert.equal(ecrireRepli(true, stock), true);
    assert.equal(lireRepli(stock), true);
    assert.equal(ecrireRepli(false, stock), true);
    assert.equal(lireRepli(stock), false);
    const leve = (): never => {
      throw new Error('SecurityError');
    };
    assert.equal(lireRepli(leve), false, 'l’accès à localStorage lui-même lève');
    assert.equal(ecrireRepli(true, leve), false);
    const casse = () => ({ getItem: leve, setItem: leve });
    assert.equal(lireRepli(casse), false);
    assert.equal(ecrireRepli(true, casse), false);
  });
  it('copier : vrai si le presse-papiers accepte ; faux hors contexte sûr (absent) ou refusé', async () => {
    const reçus: string[] = [];
    assert.equal(await copier('x', () => ({ writeText: async (t: string) => void reçus.push(t) })), true);
    assert.deepEqual(reçus, ['x']);
    assert.equal(await copier('x', () => undefined), false, 'navigator.clipboard absent (http du réseau local)');
    assert.equal(await copier('x', () => ({ writeText: () => Promise.reject(new Error('NotAllowedError')) })), false);
    assert.equal(await copier('x', () => { throw new Error('boom'); }), false);
  });
});

describe('tableur : logique pure (gc-cockpit#75)', () => {
  it('lettres de colonnes : A…Z, AA, AZ, BA, ZZ, AAA', () => {
    assert.equal(lettre(0), 'A');
    assert.equal(lettre(25), 'Z');
    assert.equal(lettre(26), 'AA');
    assert.equal(lettre(51), 'AZ');
    assert.equal(lettre(52), 'BA');
    assert.equal(lettre(701), 'ZZ');
    assert.equal(lettre(702), 'AAA');
    assert.equal(lettre(199), 'GR', 'la 200e colonne, la borne');
  });
  it('estNombre : décimal strict, entier de 15 chiffres au plus ; le reste reste du texte', () => {
    for (const v of ['0', '0.5', '-3', '42', '1895.598435546875', '123456789012345', '-0.25', '1234567890123.45']) assert.equal(estNombre(v), true, v);
    for (const v of ['999999999999999.99', '12345678901234.5', '007', '075001', '1e5', '1E5', '1234567890123456', '12345678901234567890', '+3', '.5', '1.', '3,14', '', '-', '1 000', '0x10', 'NaN', 'Infinity', '1.5.2', ' 4']) assert.equal(estNombre(v), false, JSON.stringify(v));
  });
  it('formater : fr-FR, 2 décimales au plus, regroupement du runtime (pas de séparateur écrit en dur)', () => {
    const attendu = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
    assert.equal(formater('1895.598435546875'), attendu.format(1895.598435546875));
    assert.match(formater('1895.598435546875'), /^1\s?895,6$/u);
    assert.equal(formater('42'), '42');
    assert.equal(formater('0.5'), '0,5');
    assert.equal(formater('-3'), attendu.format(-3));
    assert.equal(formater('1234567.891'), attendu.format(1234567.891));
  });
  it('dimensions : lignes × colonnes (la plus longue ligne), accord au singulier', () => {
    assert.deepEqual(dimensions({ nom: 'a', lignes: [['1'], ['1', '2', '3'], []] }), { lignes: 3, colonnes: 3 });
    assert.equal(libelleDimensions({ nom: 'a', lignes: [['1'], ['1', '2', '3'], []] }), '3 lignes × 3 colonnes');
    assert.equal(libelleDimensions({ nom: 'a', lignes: [['1']] }), '1 ligne × 1 colonne');
    assert.equal(libelleDimensions({ nom: 'a', lignes: [] }), '0 ligne × 0 colonne');
  });
});

const classeur = [
  { nom: 'Premier', lignes: [['Nom', 'Valeur', 'Code'], ['a', '1895.598435546875', '007'], ['b', '-3', '75001']], coupe: false },
  { nom: 'Second', lignes: [['x']], coupe: false },
];

describe('tableur : rendus et interactions', saute, () => {
  it('lettres, numéros, en-têtes de ligne, nombres arrondis et alignés à droite, texte et zéros de tête tels quels, onglets avec dimensions', () => {
    const h = rendu(doc({ type: 'excel', feuilles: classeur }));
    assert.match(h, /<th class="coin" scope="col" aria-label="lignes et colonnes"><\/th><th scope="col">A<\/th><th scope="col">B<\/th><th scope="col">C<\/th>/);
    assert.match(h, /<tr><th scope="row">2<\/th>/);
    const arrondi = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(1895.598435546875);
    assert.ok(h.includes(`<td data-r="1" data-c="1" class="n">${arrondi}</td>`), h);
    assert.ok(!h.includes('1895.598435546875'), 'la valeur exacte n’est pas dans la grille');
    assert.match(h, /<td data-r="1" data-c="2">007<\/td>/, 'un zéro de tête n’est pas un nombre');
    assert.match(h, /<td data-r="2" data-c="2" class="n">75 001<\/td>|<td data-r="2" data-c="2" class="n">75\s001<\/td>/u);
    assert.match(h, /Premier <span class="dim">3 lignes × 3 colonnes<\/span>/);
    assert.match(h, /Clique une cellule/);
    assert.match(h, /<tbody>/);
  });
  it('un clic sur une cellule : sa référence et sa valeur exacte dans la barre, la cellule marquée', () => {
    const t = monter(m.createElement(m.Rendre, { d: doc({ type: 'excel', feuilles: classeur }), source: false }));
    const cellule = par(t.racine, (n) => String(n.attributs['data-r']) === '1' && String(n.attributs['data-c']) === '1')[0] as Noeud;
    t.clic(cellule);
    const barre = par(t.racine, (n) => n.attributs.class === 'formule')[0] as Noeud;
    assert.equal(texteDe(par(barre, (n) => n.attributs.class === 'ref')[0] as Noeud), 'B2');
    assert.equal(texteDe(par(barre, (n) => n.attributs.class === 'valeur')[0] as Noeud), '1895.598435546875');
    assert.equal((par(t.racine, (n) => String(n.attributs['data-r']) === '1' && String(n.attributs['data-c']) === '1')[0] as Noeud).attributs.class, 'n sel');
    // une autre : la première se démarque
    t.clic(par(t.racine, (n) => String(n.attributs['data-r']) === '2' && String(n.attributs['data-c']) === '2')[0] as Noeud);
    assert.equal(texteDe(par(barre, (n) => n.attributs.class === 'ref')[0] as Noeud), 'C3');
    assert.equal(texteDe(par(barre, (n) => n.attributs.class === 'valeur')[0] as Noeud), '75001');
    assert.equal((par(t.racine, (n) => String(n.attributs['data-r']) === '1' && String(n.attributs['data-c']) === '1')[0] as Noeud).attributs.class, 'n');
    t.demonter();
    assert.deepEqual(t.erreurs, []);
  });
  it('les onglets : un clic ou ← → change de feuille (et efface la sélection)', () => {
    const t = monter(m.createElement(m.Rendre, { d: doc({ type: 'excel', feuilles: classeur }), source: false }));
    const onglets = () => par(t.racine, (n) => n.attributs.role === 'tab');
    assert.deepEqual(onglets().map((n) => String(n.attributs['aria-selected'])), ['true', 'false']);
    t.clic(par(t.racine, (n) => String(n.attributs['data-r']) === '0' && String(n.attributs['data-c']) === '0')[0] as Noeud);
    t.clic(onglets()[1] as Noeud);
    assert.deepEqual(onglets().map((n) => String(n.attributs['aria-selected'])), ['false', 'true']);
    assert.equal(par(t.racine, (n) => n.attributs['data-r'] !== undefined).length, 1, 'la feuille Second n’a qu’une cellule');
    assert.equal(texteDe(par(t.racine, (n) => n.attributs.class === 'ref')[0] as Noeud), '', 'la sélection est effacée');
    const liste = par(t.racine, (n) => n.attributs.role === 'tablist')[0] as Noeud;
    t.touche(liste, 'ArrowLeft');
    assert.deepEqual(onglets().map((n) => String(n.attributs['aria-selected'])), ['true', 'false']);
    assert.equal(onglets()[0]?.focuses, 1, 'le focus suit');
    t.touche(liste, 'ArrowLeft');
    assert.deepEqual(onglets().map((n) => String(n.attributs['aria-selected'])), ['true', 'false'], 'borné à gauche');
    t.demonter();
    assert.deepEqual(t.erreurs, []);
  });
  it('un seul gestionnaire de clic pour toute la grille (le <tbody>), jamais un par cellule', () => {
    const src = readFileSync(new URL('../web/rendus.tsx', import.meta.url), 'utf8');
    assert.equal(src.match(/<td\b[^>]*onClick/g)?.length ?? 0, 0);
    assert.match(src, /<tbody onClick=\{clic\}>/);
    const t = monter(m.createElement(m.Rendre, { d: doc({ type: 'excel', feuilles: [{ nom: 'g', lignes: Array.from({ length: 50 }, (_, i) => Array.from({ length: 20 }, (_, j) => `${i}${j}`)), coupe: false }] }), source: false }));
    assert.equal(par(t.racine, (n) => n.nodeName === 'TD').length, 1000);
    assert.equal(par(t.racine, (n) => n.ecouteurs.some(([x]) => x === 'click') && n !== t.racine).length, 0, 'aucun écouteur natif posé sur une cellule');
    t.demonter();
  });
});

const diapos = [
  { titre: 'Un', elements: [{ t: 'premier texte <b>' }, { img: 'data:image/png;base64,AAAA' }] },
  { titre: 'Deux', elements: [{ img: null }, { t: 'suite' }] },
  { titre: '', elements: [] },
];

describe('diapositives : rail, une diapo, flèches (gc-cockpit#75)', saute, () => {
  it('rail de miniatures nommées (contenu masqué aux lecteurs d’écran, sans les images), une diapo 16:9, texte échappé, image non montrée', () => {
    const h = rendu(doc({ type: 'powerpoint', diapos }));
    assert.match(h, /<div class="rail"><button type="button" class="mini" aria-current="true" aria-label="diapositive 1 : Un"><span class="contenu" aria-hidden="true"><span class="num">1<\/span><strong>Un<\/strong><small>premier texte &lt;b&gt;<\/small>/);
    assert.match(h, /aria-label="diapositive 2 : Deux"/);
    assert.match(h, /aria-label="diapositive 3 : sans titre"/);
    assert.match(h, /<article class="diapo" aria-label="diapositive 1 sur 3"><h4>Un<\/h4><p>premier texte &lt;b&gt;<\/p><img src="data:image\/png;base64,AAAA" alt=""\/>/);
    assert.ok(!h.includes('<b>'), 'aucun HTML tiré du fichier');
    assert.equal(h.match(/<img /g)?.length, 1, 'l’image n’est pas rendue deux fois (rail et diapo)');
    assert.match(h, /aria-label="diapositive précédente" disabled=""/);
    assert.match(h, /1 \/ 3/);
    const deux = m.renderToStaticMarkup(m.createElement(m.Rendre, { d: doc({ type: 'powerpoint', diapos: [diapos[1]] }), source: false }));
    assert.match(deux, /image non montrée/);
  });
  it('← → sur la région : diapo suivante puis précédente, bornes respectées ; le rail et les flèches aussi', () => {
    const t = monter(m.createElement(m.Rendre, { d: doc({ type: 'powerpoint', diapos }), source: false }));
    const region = par(t.racine, (n) => n.attributs.role === 'region')[0] as Noeud;
    const courant = () => texteDe(par(t.racine, (n) => n.nodeName === 'H4')[0] as Noeud);
    const compte = () => texteDe(par(t.racine, (n) => n.attributs.class === 'nav')[0] as Noeud);
    assert.equal(courant(), 'Un');
    t.touche(region, 'ArrowRight');
    assert.equal(courant(), 'Deux');
    assert.match(compte(), /2 \/ 3/);
    t.touche(region, 'ArrowLeft');
    assert.equal(courant(), 'Un');
    t.touche(region, 'ArrowLeft');
    assert.equal(courant(), 'Un', 'borné au début');
    t.touche(region, 'ArrowRight');
    t.touche(region, 'ArrowRight');
    t.touche(region, 'ArrowRight');
    assert.match(compte(), /3 \/ 3/, 'borné à la fin');
    t.touche(region, 'a');
    assert.match(compte(), /3 \/ 3/, 'une autre touche ne fait rien');
    t.clic(par(t.racine, (n) => n.attributs['aria-label'] === 'diapositive 1 : Un')[0] as Noeud);
    assert.equal(courant(), 'Un');
    t.clic(par(t.racine, (n) => n.attributs['aria-label'] === 'diapositive suivante')[0] as Noeud);
    assert.equal(courant(), 'Deux');
    t.demonter();
    assert.deepEqual(t.erreurs, []);
  });
  it('aucune écoute globale des touches : le lecteur n’écoute pas document ni window pour ← →', () => {
    for (const f of ['rendus.tsx', 'index.tsx']) {
      const src = readFileSync(new URL(`../web/${f}`, import.meta.url), 'utf8').replace(/\/\/.*$/gm, '');
      assert.ok(!/(document|window)\.addEventListener\(\s*['"]key/.test(src) && !/addEventListener\(\s*['"]key/.test(src), f);
    }
  });
});
