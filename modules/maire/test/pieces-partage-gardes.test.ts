// Pièces jointes d'un maire en pod (#114, E-5) : les gardes de `pieces.test.ts` rejouées sur un rangement PARTAGÉ, et les bornes d'instance comptées sur
// TOUS les maires (10 pièces, 200 Mio). Une pièce est liée à son maire : `prendre` d'un autre maire donne la même 404 qu'une pièce inconnue, jugée pour
// tout le lot avant de réserver quoi que ce soit. Noms factices, faux volume dans un dossier temporaire.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { Pieces } from '../pieces.ts';
import { MAX_EN_COURS, MAX_PIECE, MAX_PIECES, MORCEAU } from '../regles-pieces.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-pieces-gardes-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
let n = 0;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const LOCAL = 'projet-b/maire-3'; // un maire sans clé : le rangement d'instance
const NOTE = Buffer.from('contenu de la pièce factice\n');
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]);

// Deux maires à clé (chacun son volume) et un état d'instance pour le troisième, sans clé.
function monde(maintenant = () => Date.now()) {
  const base = join(TMP, `m${n++}`);
  const racine = (m: string) => join(base, 'partage', m);
  for (const m of ['maire-1', 'maire-2']) mkdirSync(racine(m), { recursive: true });
  const etat = join(base, 'etat', 'pieces');
  const p = new Pieces(etat, maintenant);
  p.inscrire(M1, { dossier: racine('maire-1'), chezLeMaire: '/mnt/vu/maire-1', lecture: 'proprietaire' });
  p.inscrire(M2, { dossier: racine('maire-2'), chezLeMaire: '/mnt/vu/maire-2', lecture: 'groupe' });
  return { p, etat, racine };
}
const envoyer = (p: Pieces, maire: string | null, nom: string, contenu: Buffer, type = 'text/plain') => {
  const { id } = p.debut({ nom, type, taille: contenu.length }, { maire });
  for (let r = 0; r * MORCEAU < contenu.length; r++) p.morceau({ id, rang: r, donnees: contenu.subarray(r * MORCEAU, (r + 1) * MORCEAU).toString('base64') });
  return p.fin({ id, sha256: sha(contenu) });
};
const refuse = (f: () => unknown, code: number, motif?: RegExp) => assert.throws(f, (e: Error) => e.message.startsWith(`${code} `) && (!motif || motif.test(e.message)), `attendu ${code}`);
const fichiers = (d: string): string[] => (existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : []);

describe('E-5 : les gardes de réception, rejouées sur un rangement partagé (REQ-008, AC-9)', () => {
  it('le nom est nettoyé : séparateurs, `..` et caractères de contrôle ne sortent pas du dossier du jour', () => {
    const { p, racine } = monde();
    const r = envoyer(p, M1, '../../x.txt', NOTE);
    assert.equal(r.nom, 'x.txt');
    const f = fichiers(racine('maire-1'));
    assert.equal(f.length, 1);
    assert.ok(f[0]!.startsWith(join(racine('maire-1'), 'pieces', r.jour)), f[0]);
    const s = envoyer(p, M1, 'a\nb·c[d].txt', NOTE);
    assert.ok(!/[\n·[\]]/.test(s.nom), s.nom);
  });

  it('le type se juge par le nom ET les premiers octets ; un SVG est refusé, un faux PNG aussi', () => {
    const { p, racine } = monde();
    refuse(() => p.debut({ nom: 'a.svg', type: 'image/svg+xml', taille: 10 }, { maire: M1 }), 415, /SVG refusé/);
    refuse(() => p.debut({ nom: 'a.exe', type: 'application/octet-stream', taille: 10 }, { maire: M1 }), 415, /non admis/);
    refuse(() => p.debut({ nom: 'a.png', type: 'text/plain', taille: 10 }, { maire: M1 }), 415, /différent/);
    const { id } = p.debut({ nom: 'faux.png', type: 'image/png', taille: 20 }, { maire: M1 });
    refuse(() => p.morceau({ id, rang: 0, donnees: Buffer.from('ceci n’est pas un png').subarray(0, 20).toString('base64') }), 415, /ne correspond pas/);
    assert.deepEqual(fichiers(racine('maire-1')), [], 'un refus efface l’envoi');
    assert.equal(envoyer(p, M1, 'a.png', PNG, 'image/png').type, 'image/png');
  });

  it('taille : vide, négative, plus de 25 Mio refusées avant toute écriture', () => {
    const { p, racine } = monde();
    refuse(() => p.debut({ nom: 'a.txt', type: 'text/plain', taille: 0 }, { maire: M1 }), 400);
    refuse(() => p.debut({ nom: 'a.txt', type: 'text/plain', taille: -3 }, { maire: M1 }), 400);
    refuse(() => p.debut({ nom: 'a.txt', type: 'text/plain', taille: MAX_PIECE + 1 }, { maire: M1 }), 413);
    assert.equal(existsSync(join(racine('maire-1'), 'pieces')), false, 'rien n’a été créé dans le volume');
  });

  it('morceaux : hors ordre, base64 invalide, plus d’octets que la taille annoncée : refusés et envoi effacé', () => {
    const { p, racine } = monde();
    const gros = Buffer.alloc(MORCEAU * 2, 65);
    const a = p.debut({ nom: 'a.txt', type: 'text/plain', taille: gros.length }, { maire: M1 });
    refuse(() => p.morceau({ id: a.id, rang: 1, donnees: gros.subarray(0, MORCEAU).toString('base64') }), 409, /hors ordre/);
    refuse(() => p.morceau({ id: a.id, rang: 0, donnees: gros.subarray(0, MORCEAU).toString('base64') }), 404, /inconnue/);
    const b = p.debut({ nom: 'b.txt', type: 'text/plain', taille: 5 }, { maire: M1 });
    refuse(() => p.morceau({ id: b.id, rang: 0, donnees: '!!!' }), 400, /base64/);
    const c = p.debut({ nom: 'c.txt', type: 'text/plain', taille: 5 }, { maire: M1 });
    refuse(() => p.morceau({ id: c.id, rang: 0, donnees: Buffer.alloc(6, 65).toString('base64') }), 413, /plus d’octets/);
    assert.deepEqual(fichiers(racine('maire-1')), []);
  });

  it('empreinte fausse : refusée, envoi effacé, rien ne reste dans le volume', () => {
    const { p, racine } = monde();
    const { id } = p.debut({ nom: 'a.txt', type: 'text/plain', taille: NOTE.length }, { maire: M1 });
    p.morceau({ id, rang: 0, donnees: NOTE.toString('base64') });
    refuse(() => p.fin({ id, sha256: '0'.repeat(64) }), 400, /empreinte fausse/);
    assert.deepEqual(fichiers(racine('maire-1')), []);
  });

  it('réservation : deux envois de la même pièce ne partent pas ; libérée, elle repart ; envoyée, elle est « déjà envoyée »', () => {
    const { p } = monde();
    const r = envoyer(p, M1, 'a.txt', NOTE);
    assert.equal(p.prendre([r.id], M1).length, 1);
    refuse(() => p.prendre([r.id], M1), 409, /envoi en cours/);
    p.liberer([r.id]);
    assert.equal(p.prendre([r.id], M1).length, 1);
    p.marquer([r.id]);
    refuse(() => p.prendre([r.id], M1), 409, /déjà envoyée/);
    refuse(() => p.prendre([r.id, r.id], M1), 400, /deux fois/);
  });

  it('annulation : efface la pièce du volume ; une pièce réservée ne s’annule pas', () => {
    const { p, racine } = monde();
    const r = envoyer(p, M1, 'a.txt', NOTE);
    assert.equal(fichiers(racine('maire-1')).length, 1);
    p.annuler(r.id);
    assert.deepEqual(fichiers(racine('maire-1')), []);
    const s = envoyer(p, M1, 'b.txt', NOTE);
    p.prendre([s.id], M1);
    refuse(() => p.annuler(s.id), 409, /en cours d’envoi/);
  });

  it('vignette : retrouvée par son identifiant dans le dossier du maire, jamais par un nom reçu', () => {
    const { p } = monde();
    const r = envoyer(p, M1, 'a.png', PNG, 'image/png');
    assert.equal(p.existe(r.jour, r.id, M1), true);
    assert.equal(p.existe(r.jour, '0'.repeat(16), M1), false);
    assert.equal(p.existe('../..', r.id, M1), false, 'un jour traversant n’est pas un jour');
    assert.equal(p.document(`pieces/projet-a.maire-1/${r.jour}/${r.id}`)?.type, 'image/png');
    assert.equal(p.document(`pieces/projet-a.maire-1/${r.jour}/../../${r.id}`), null);
  });
});

describe('E-5 : une pièce est liée à son maire (REQ-010, TS-3, AC-6)', () => {
  it('une pièce de maire-1 n’est prise ni par maire-2, ni par un maire sans clé : la MÊME 404 qu’une pièce inconnue', () => {
    const { p } = monde();
    const r = envoyer(p, M1, 'a.txt', NOTE);
    const inconnue = (() => {
      try {
        p.prendre(['0123456789abcdef'], M2);
      } catch (e) {
        return (e as Error).message;
      }
      return '';
    })();
    assert.match(inconnue, /^404 pièce inconnue ou inachevée$/);
    for (const autre of [M2, LOCAL]) assert.throws(() => p.prendre([r.id], autre), (e: Error) => e.message === inconnue, autre);
    assert.equal(p.prendre([r.id], M1).length, 1, 'le bon maire la prend toujours : le refus n’a rien réservé');
  });

  it('le lot est jugé EN ENTIER avant de réserver : une pièce étrangère dans le lot refuse tout, rien n’est réservé', () => {
    const { p } = monde();
    const a = envoyer(p, M1, 'a.txt', NOTE);
    const b = envoyer(p, M2, 'b.txt', NOTE);
    refuse(() => p.prendre([a.id, b.id], M1), 404, /pièce inconnue ou inachevée/);
    assert.equal(p.prendre([a.id], M1).length, 1, 'la pièce de M1 du lot refusé n’avait pas été réservée');
  });

  it('une pièce « déjà envoyée » d’un autre maire donne la même 404, pas un 409 qui révélerait son existence', () => {
    const { p } = monde();
    const a = envoyer(p, M1, 'a.txt', NOTE);
    p.prendre([a.id], M1);
    p.marquer([a.id]);
    refuse(() => p.prendre([a.id], M2), 404, /pièce inconnue ou inachevée/);
    refuse(() => p.prendre([a.id], M1), 409, /déjà envoyée/);
  });

  it('pièce sans maire (appels d’avant) : prise sans identité ou par un maire sans clé, jamais par un maire à clé', () => {
    const { p } = monde();
    const r = envoyer(p, null, 'a.txt', NOTE);
    refuse(() => p.prendre([r.id], M1), 404);
    assert.equal(p.prendre([r.id], LOCAL).length, 1);
    p.liberer([r.id]);
    assert.equal(p.prendre([r.id]).length, 1, 'sans identité : le rangement d’instance, pièce sans maire');
  });

  it('une pièce liée à un maire sans clé (instance non locale) n’est prise que par lui', () => {
    const { p, etat } = monde();
    const r = envoyer(p, LOCAL, 'a.txt', NOTE);
    assert.equal(fichiers(etat).length, 1, 'rangée dans `<état>/pieces`');
    for (const autre of [M1, M2, 'projet-b/maire-4']) assert.throws(() => p.prendre([r.id], autre), /^Error: 404 pièce inconnue/);
    refuse(() => p.prendre([r.id], 'projet-b/maire-4'), 404);
    assert.equal(p.prendre([r.id], LOCAL).length, 1);
    p.liberer([r.id]);
    refuse(() => p.prendre([r.id]), 404, /pièce inconnue/); // sans identité : seules les pièces sans maire se prennent
  });
});

describe('E-5 : les bornes d’instance comptent TOUS les maires (REQ-008, AC-9)', () => {
  it('10 pièces non envoyées au plus, deux maires et l’instance confondus', () => {
    const { p } = monde();
    for (let i = 0; i < 4; i++) p.debut({ nom: `a${i}.txt`, type: 'text/plain', taille: 3 }, { maire: M1 });
    for (let i = 0; i < 4; i++) p.debut({ nom: `b${i}.txt`, type: 'text/plain', taille: 3 }, { maire: M2 });
    for (let i = 0; i < 2; i++) p.debut({ nom: `c${i}.txt`, type: 'text/plain', taille: 3 }, { maire: LOCAL });
    for (const m of [M1, M2, LOCAL, null]) refuse(() => p.debut({ nom: 'une-de-trop.txt', type: 'text/plain', taille: 3 }, { maire: m }), 429, new RegExp(`${MAX_PIECES} au plus`));
  });

  it('200 Mio d’octets non envoyés au plus, comptés sur deux maires', () => {
    const { p, racine } = monde();
    const huit = MAX_EN_COURS / MAX_PIECE; // 8 pièces de 25 Mio
    for (let i = 0; i < huit / 2; i++) p.debut({ nom: `a${i}.txt`, type: 'text/plain', taille: MAX_PIECE }, { maire: M1 });
    for (let i = 0; i < huit / 2; i++) p.debut({ nom: `b${i}.txt`, type: 'text/plain', taille: MAX_PIECE }, { maire: M2 });
    refuse(() => p.debut({ nom: 'un-octet.txt', type: 'text/plain', taille: 1 }, { maire: M1 }), 429, /200 Mio/);
    refuse(() => p.debut({ nom: 'un-octet.txt', type: 'text/plain', taille: 1 }, { maire: M2 }), 429, /200 Mio/);
    assert.deepEqual(fichiers(racine('maire-1')), [], 'un début n’écrit aucun fichier');
  });

  it('une pièce envoyée ne compte plus : la place revient aux deux maires', () => {
    const { p } = monde();
    const r = envoyer(p, M1, 'a.txt', NOTE);
    for (let i = 0; i < MAX_PIECES - 1; i++) p.debut({ nom: `b${i}.txt`, type: 'text/plain', taille: 3 }, { maire: M2 });
    refuse(() => p.debut({ nom: 'x.txt', type: 'text/plain', taille: 3 }, { maire: M1 }), 429);
    p.prendre([r.id], M1);
    p.marquer([r.id]);
    p.debut({ nom: 'x.txt', type: 'text/plain', taille: 3 }, { maire: M1 });
  });

  it('le refus des bornes précède toute écriture dans le volume du maire', () => {
    const { p, racine } = monde();
    for (let i = 0; i < MAX_PIECES; i++) p.debut({ nom: `a${i}.txt`, type: 'text/plain', taille: 3 }, { maire: M1 });
    rmSync(join(racine('maire-2')), { recursive: true });
    refuse(() => p.debut({ nom: 'x.txt', type: 'text/plain', taille: 3 }, { maire: M2 }), 429);
    assert.equal(existsSync(racine('maire-2')), false, '429 avant toute tentative de créer quoi que ce soit chez maire-2');
  });
});
