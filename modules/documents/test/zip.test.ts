// Lecteur zip borné (modules/documents/zip.ts) sur des archives fabriquées par le test : la borne porte sur les octets
// RÉELS décompressés, pas sur les tailles annoncées.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_DECOMPRESSE, MAX_ENTREES_ZIP } from '../bornes.ts';
import { ErreurZip, Zip } from '../zip.ts';
import { zip } from './fixtures/fabrique.ts';

describe('zip borné', () => {
  it('lit des entrées stockées et compressées', () => {
    const z = new Zip(zip([{ nom: 'a.txt', data: 'bonjour' }, { nom: 'd/b.txt', data: 'monde', methode: 0 }]));
    assert.equal(z.extraire('a.txt').toString(), 'bonjour');
    assert.equal(z.extraire('d/b.txt').toString(), 'monde');
    assert.deepEqual([...z.entrees.keys()], ['a.txt', 'd/b.txt']);
  });

  it('archive piégée : taille annoncée minuscule, inflation de 150 Mo → refus sans dépasser le budget', () => {
    const zeros = Buffer.alloc(150 * 1024 * 1024);
    const piege = zip([{ nom: 'bombe.xml', data: zeros, declare: 10 }]);
    assert.ok(piege.length < 1024 * 1024, `archive de ${piege.length} octets`);
    const z = new Zip(piege);
    assert.throws(() => z.extraire('bombe.xml'), ErreurZip);
    assert.equal(z.restant, MAX_DECOMPRESSE, 'rien n’est compté d’une extraction refusée');
    assert.throws(() => new Zip(piege).tout(), ErreurZip);
  });

  it('le budget est partagé entre les entrées', () => {
    const z = new Zip(zip([{ nom: 'a', data: Buffer.alloc(600) }, { nom: 'b', data: Buffer.alloc(600) }]), 1000);
    z.extraire('a');
    assert.throws(() => z.extraire('b'), ErreurZip);
  });

  it('une taille annoncée fausse, même petite, est refusée', () => {
    assert.throws(() => new Zip(zip([{ nom: 'a', data: 'x'.repeat(50), declare: 3 }])).extraire('a'), ErreurZip);
    assert.throws(() => new Zip(zip([{ nom: 'a', data: 'x'.repeat(50), methode: 0, declare: 3 }])).extraire('a'), ErreurZip);
  });

  it('plus de 2 000 entrées', () => {
    const e = Array.from({ length: MAX_ENTREES_ZIP + 1 }, (_, i) => ({ nom: `f${i}`, data: '', methode: 0 as const }));
    assert.throws(() => new Zip(zip(e)), ErreurZip);
    assert.doesNotThrow(() => new Zip(zip(e.slice(0, MAX_ENTREES_ZIP))));
  });

  it('méthode inconnue, répertoire central tronqué, pas un zip, noms douteux', () => {
    const bon = zip([{ nom: 'a', data: 'x' }]);
    const autre = Buffer.from(bon);
    autre.writeUInt16LE(12, autre.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02])) + 10); // méthode 12 (bzip2) dans le répertoire central
    assert.throws(() => new Zip(autre), ErreurZip);
    assert.throws(() => new Zip(zip([{ nom: 'a', data: 'x' }], { tronquer: true })), ErreurZip);
    assert.throws(() => new Zip(Buffer.from('ceci n’est pas un zip')), ErreurZip);
    assert.throws(() => new Zip(Buffer.alloc(0)), ErreurZip);
    for (const nom of ['../x', '/abs', 'a/../b']) assert.throws(() => new Zip(zip([{ nom, data: 'x' }])), ErreurZip, nom);
    assert.throws(() => new Zip(zip([{ nom: 'a', data: '1' }, { nom: 'a', data: '2' }])), ErreurZip);
    assert.throws(() => new Zip(bon).extraire('absent'), ErreurZip);
  });

  it('le message d’erreur est fixe : rien de l’archive n’en sort', () => {
    try {
      new Zip(zip([{ nom: 'quasarsecretmot/../x', data: 'x' }]));
      assert.fail('devait refuser');
    } catch (e) {
      assert.equal((e as Error).message, 'archive refusée');
    }
  });
});
