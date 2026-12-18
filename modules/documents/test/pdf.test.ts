// Visionneuse PDF : la réécriture des deux fichiers réels de pdfjs-dist (sans `export`), et une page qui ne charge rien
// du réseau et dont notre propre script n'a ni fetch, ni XHR, ni import dynamique, ni eval.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { attrsTheme, pageVisionneuse, reecrireLib, reecrireWorker } from '../pdf.ts';

const racine = dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json'));
const lire = (f: string) => readFileSync(join(racine, 'build', f), 'utf8');
const SANS_EXPORT = /(^|[;}\s])export\s*\{/;

describe('visionneuse PDF', () => {
  it('pdf.min.mjs et pdf.worker.min.mjs réels : plus d’export, les globales sont posées', () => {
    const l = reecrireLib(lire('pdf.min.mjs'));
    const w = reecrireWorker(lire('pdf.worker.min.mjs'));
    assert.ok(l && w, 'forme du paquet inattendue : la visionneuse est à revoir à cette version de pdfjs-dist');
    assert.ok(!SANS_EXPORT.test(l) && !SANS_EXPORT.test(w));
    assert.match(l, /globalThis\.pdfjsLib=\{getDocument:[A-Za-z_$][\w$]*\};$/);
    assert.ok(w.includes('globalThis.pdfjsWorker='));
    assert.ok(!/^\s*import\s/m.test(l) && !/^\s*import\s/m.test(w), 'aucun import statique');
  });
  it('réécriture : un export inattendu donne null, un alias est suivi', () => {
    assert.equal(reecrireLib('x=1;export{a as b};'), null);
    assert.equal(reecrireLib('x=1'), null);
    assert.equal(reecrireLib('x=1;export{q as getDocument,z};'), 'x=1;globalThis.pdfjsLib={getDocument:q};');
    assert.equal(reecrireLib('x=1;export{getDocument};'), 'x=1;globalThis.pdfjsLib={getDocument:getDocument};');
    assert.equal(reecrireWorker('w=1;export{W};'), 'w=1;globalThis.pdfjsWorker={WorkerMessageHandler};');
    assert.equal(reecrireWorker('globalThis.pdfjsWorker={W};export{W};'), 'globalThis.pdfjsWorker={W};');
  });
  it('la page ne charge rien du réseau ; notre script n’a ni fetch, ni XHR, ni import dynamique, ni eval', () => {
    const p = pageVisionneuse(Buffer.from('%PDF-1.4 essai'), ':root{--sp-3:12px}');
    const morceaux = p.split('<script type="module">');
    assert.equal(morceaux.length, 4, 'worker, bibliothèque, rendu');
    const nous = (p.replace(morceaux[1] as string, '').replace(morceaux[2] as string, '')).replace(/<script id="donnees"[^>]*>[^<]*<\/script>/, '');
    assert.ok(!/https?:\/\//i.test(nous), 'URL externe dans notre part de la page');
    assert.ok(!/<(script|link|img|iframe|object|embed)\b[^>]*\b(src|href)=/i.test(nous), 'ressource externe');
    for (const interdit of ['fetch(', 'XMLHttpRequest', 'import(', 'eval(', 'new Function', 'WebSocket', 'sendBeacon']) assert.ok(!nous.includes(interdit), interdit);
    assert.match(nous, /isEvalSupported: false/);
    assert.match(nous, /useWorkerFetch: false/);
    assert.match(nous, /enableScripting: false/);
    assert.equal(Buffer.from((/<script id="donnees"[^>]*>([^<]*)<\/script>/.exec(p) as RegExpExecArray)[1] as string, 'base64').toString(), '%PDF-1.4 essai');
  });
  it('un `</script` du source embarqué ne ferme pas la balise', () => {
    const p = pageVisionneuse(Buffer.alloc(1), '');
    for (const m of p.split('<script type="module">').slice(1)) assert.equal((m.match(/<\/script>/g) ?? []).length, 1);
  });
  it('thème et palette : seulement des valeurs d’une liste fixe', () => {
    assert.equal(attrsTheme('dark', 'nord'), ' data-theme="dark" data-palette="nord"');
    assert.equal(attrsTheme('"><script>', 'x" onload="'), '');
    assert.equal(attrsTheme(), '');
  });
});
