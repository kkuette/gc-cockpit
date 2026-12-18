// HTML d'un fichier servi dans le cadre isolé : meta CSP `script-src 'none'` en tête (variante `html`), rien d'ajouté
// pour `html-scripts`, et les octets du fichier jamais altérés.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { pageHtml } from '../html.ts';

const META = `<meta http-equiv="Content-Security-Policy" content="script-src 'none'">`;

describe('html du lecteur', () => {
  it('variante html : le meta vient avant tout contenu du fichier, après le doctype', () => {
    const f = Buffer.from('<!DOCTYPE html><html><head><script>alert(1)</script></head><body>é</body></html>');
    const p = pageHtml(f, false).toString('utf8');
    assert.ok(p.startsWith(`<!DOCTYPE html>${META}<html>`), p);
    assert.ok(p.indexOf(META) < p.indexOf('<script>'));
  });
  it('sans doctype : le meta est tout en tête', () => {
    assert.ok(pageHtml(Buffer.from('<p>x</p>'), false).toString().startsWith(`${META}<p>x</p>`));
    assert.ok(pageHtml(Buffer.alloc(0), false).toString().startsWith(META));
  });
  it('variante html-scripts : le fichier tel quel, sans meta', () => {
    const f = Buffer.from('<!doctype html><script>1</script>');
    assert.equal(pageHtml(f, true), f);
    assert.ok(!pageHtml(f, true).toString().includes('Content-Security-Policy'));
  });
  it('le texte du fichier n’est pas altéré (octets compris)', () => {
    const f = Buffer.concat([Buffer.from('<!doctype html><body>'), Buffer.from([0xff, 0xfe, 0x00, 0xe9]), Buffer.from('</body>')]);
    const p = pageHtml(f, false);
    assert.equal(p.length, f.length + Buffer.byteLength(META));
    const i = p.indexOf(META);
    assert.deepEqual(Buffer.concat([p.subarray(0, i), p.subarray(i + Buffer.byteLength(META))]), f);
  });
});
