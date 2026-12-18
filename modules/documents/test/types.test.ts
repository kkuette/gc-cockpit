import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { estTexte, extension, rendu, signature } from '../types.ts';

describe('types', () => {
  it('par extension, casse ignorée', () => {
    const cas: [string, string][] = [['a.md', 'markdown'], ['A.JSON', 'json'], ['a.yml', 'yaml'], ['a.csv', 'tableau'], ['a.svg', 'image'], ['a.pdf', 'pdf'], ['a.htm', 'html'], ['a.docx', 'word'], ['a.xlsx', 'excel'], ['a.pptx', 'powerpoint'], ['a.py', 'texte']];
    for (const [n, r] of cas) assert.equal(rendu(n), r, n);
  });
  it('extension inconnue : le contenu tranche', () => {
    assert.equal(rendu('LICENCE', Buffer.from('MIT\n')), 'texte');
    assert.equal(rendu('vide', Buffer.alloc(0)), 'texte');
    assert.equal(rendu('x.bin', Buffer.from([0x50, 0x4b, 0, 3])), 'autre');
    assert.equal(rendu('x.bin', Buffer.from([0xff, 0xfe, 0xfd])), 'autre');
    assert.equal(rendu('x.bin'), 'autre');
  });
  it('anciens formats Office : autre', () => assert.equal(rendu('a.doc', Buffer.from([0xd0, 0xcf, 0x11, 0xe0])), 'autre'));
  it('signature, extension, estTexte', () => {
    assert.equal(signature(Buffer.from('%PDF-1.4')), 'PDF');
    assert.equal(signature(Buffer.from([0x50, 0x4b, 3, 4])), 'archive zip');
    assert.equal(signature(Buffer.from([1, 2, 3])), 'binaire');
    assert.equal(extension('.bashrc'), '');
    assert.equal(extension('a.b.TXT'), 'txt');
    assert.equal(estTexte(Buffer.from('é€')), true);
    assert.equal(estTexte(Buffer.from('a\0b')), false);
  });
});
