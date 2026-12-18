// Identifiant de planche généré (#100, WI-1) : deux publications de la même seconde ne partagent plus d'identifiant, et une
// publication sans --id ne devient jamais la révision d'une planche existante. Noms factices seulement.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, beforeEach, describe, it, mock } from 'node:test';
import { lister, meta, principal, publier, RE_ID, RE_ID_GENERE, reserverId, TIRAGES_MAX, type Lieu } from '../planche.ts';

const TMP = mkdtempSync(join(tmpdir(), 'planches-id-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const HTML = Buffer.from('<!doctype html><title>x</title><p>x</p>');
const FICHIER = join(TMP, 'p.html');
writeFileSync(FICHIER, HTML);

const QUAND = new Date(2026, 11, 10, 15, 30, 12); // 2026-12-10 15:30:12, heure locale (comme horodatage)
const DEBUT = '20261210-153012-';

let n = 0;
let R = '';
beforeEach(() => {
  R = join(TMP, `r${++n}`, 'planches');
});
afterEach(() => mock.timers.reset());

// Une suite de tirages donnés d'avance ; le dernier se répète s'il en faut plus.
const suite = (valeurs: string[]) => {
  let i = 0;
  return () => valeurs[Math.min(i++, valeurs.length - 1)] as string;
};
const noms = (r: string): string[] => (existsSync(r) ? readdirSync(r).sort() : []);

describe('identifiant généré : AAAAMMJJ-HHMMSS-xxxxxx (BR-8, BR-9, AC-6)', () => {
  it('deux publications de la même seconde, sans --id : deux planches, chacune en révision 1', () => {
    mock.timers.enable({ apis: ['Date'], now: QUAND });
    const a = publier(R, HTML, 'A');
    const b = publier(R, HTML, 'B');
    assert.notEqual(a.id, b.id);
    for (const id of [a.id, b.id]) {
      assert.match(id, RE_ID_GENERE);
      assert.match(id, RE_ID);
      assert.ok(id.startsWith(DEBUT), id);
    }
    assert.equal(meta(R, a.id)?.titre, 'A');
    assert.equal(meta(R, b.id)?.titre, 'B');
    assert.equal(a.rev, 1);
    assert.equal(b.rev, 1);
    assert.equal(meta(R, a.id)?.rev, 1);
    assert.equal(meta(R, b.id)?.rev, 1);
    assert.ok(!existsSync(join(R, a.id, 'versions')));
    assert.ok(!existsSync(join(R, b.id, 'versions')));
    assert.equal(lister(R).length, 2);
  });
});

describe('réserver un identifiant (BR-9, BR-10)', () => {
  it('collision : le tirage qui tombe sur un dossier existant est perdu, le suivant est pris', () => {
    const premier = reserverId(R, QUAND, suite(['aaaaaa']));
    assert.equal(premier, `${DEBUT}aaaaaa`);
    const second = reserverId(R, QUAND, suite(['aaaaaa', 'aaaaaa', 'bbbbbb']));
    assert.equal(second, `${DEBUT}bbbbbb`);
    assert.deepEqual(noms(R), [`${DEBUT}aaaaaa`, `${DEBUT}bbbbbb`]);
  });

  it('tirages épuisés : la publication est refusée, la planche existante est intacte, aucun dossier de plus', () => {
    mock.timers.enable({ apis: ['Date'], now: QUAND });
    const html = Buffer.from('<p>première</p>');
    publier(R, html, 'Première', `${DEBUT}aaaaaa`, { maire: 'projet-a/maire-2' });
    const avant = noms(R);
    assert.throws(
      () => publier(R, Buffer.from('<p>seconde</p>'), 'Seconde', undefined, { tirer: () => 'aaaaaa', maire: 'projet-b/maire-3' }),
      (e: Error) => /publication refusée/.test(e.message) && !e.message.includes(R) && e.message.includes(`${TIRAGES_MAX} tirages`),
    );
    const m = meta(R, `${DEBUT}aaaaaa`);
    assert.equal(m?.titre, 'Première');
    assert.equal(m?.maire, 'projet-a/maire-2');
    assert.equal(m?.rev, 1);
    assert.deepEqual(readFileSync(join(R, `${DEBUT}aaaaaa`, 'planche.html')), html);
    assert.ok(!existsSync(join(R, `${DEBUT}aaaaaa`, 'versions')));
    assert.deepEqual(noms(R), avant);
  });

  it('un tirage hors forme (majuscules) est un tirage perdu : jamais un dossier hors RE_ID', () => {
    const pid = reserverId(R, QUAND, suite(['ZZ', 'ZZZZZZ', 'cccccc']));
    assert.equal(pid, `${DEBUT}cccccc`);
    assert.deepEqual(noms(R), [`${DEBUT}cccccc`]);
    // que des tirages hors forme : refus, rien créé
    assert.throws(() => reserverId(R, QUAND, () => 'ZZ'), /publication refusée/);
    assert.deepEqual(noms(R), [`${DEBUT}cccccc`]);
  });

  it('un refus avant la réservation ne crée aucun dossier (titre vide, style, maire, taille)', () => {
    assert.throws(() => publier(R, HTML, ''), /titre vide/);
    assert.throws(() => publier(R, HTML, 'T', undefined, { style: 'inconnu' }), /style inconnu/);
    assert.throws(() => publier(R, HTML, 'T', undefined, { maire: 'Projet-A/maire-1' }), /maire invalide/);
    assert.deepEqual(noms(R), []);
    assert.ok(!existsSync(R));
  });

  it('un dossier réservé sans meta.json (panne avant l’écriture) est ignoré par lister', () => {
    const pid = reserverId(R, QUAND, suite(['dddddd']));
    assert.deepEqual(noms(R), [pid]);
    assert.deepEqual(lister(R), []);
  });
});

describe('deux maires par la CLI, même seconde (AC-6)', () => {
  const maire = (id: string, modele: string) => ({ id, modele, socket: `/s/${id}.sock`, acces: [] as string[] });
  const CONFIG = {
    projets: [
      { id: 'projet-a', maires: [maire('maire-1', 'mayor-1'), maire('maire-2', 'mayor-2')] },
      { id: 'projet-b', maires: [maire('maire-3', 'mayor-3')] },
    ],
  };
  const lieu = (): Lieu => ({ racine: R, lien: 'http://x/#planches/{id}', epinglee: 'aujourdhui', config: CONFIG });
  const publierCli = (env: Record<string, string>) => {
    const err: string[] = [];
    const ecrire = process.stderr.write;
    process.stderr.write = ((s: string) => (err.push(String(s)), true)) as typeof process.stderr.write;
    try {
      return { code: principal(['publier', FICHIER, '--titre', 'T'], lieu(), () => undefined, env), err: err.join('') };
    } finally {
      process.stderr.write = ecrire;
    }
  };

  it('deux sessions publient sans --id : deux planches, chacune à son maire, en révision 1', () => {
    mock.timers.enable({ apis: ['Date'], now: QUAND });
    const a = publierCli({ GC_AGENT: 'mayor-2' });
    const b = publierCli({ GC_AGENT: 'mayor-3' });
    assert.equal(a.code, 0, a.err);
    assert.equal(b.code, 0, b.err);
    const ids = noms(R);
    assert.equal(ids.length, 2);
    for (const id of ids) {
      assert.match(id, RE_ID_GENERE);
      assert.equal(meta(R, id)?.rev, 1);
    }
    assert.deepEqual(ids.map((id) => meta(R, id)?.maire).sort(), ['projet-a/maire-2', 'projet-b/maire-3']);
  });
});

describe('identifiants d’avant (AC-7)', () => {
  it('un id AAAAMMJJ-HHMMSS donné par --id reste valide : republier = révision 2 du même id, lister et meta le lisent', () => {
    const id = '20261209-101500';
    assert.match(id, RE_ID);
    assert.doesNotMatch(id, RE_ID_GENERE);
    assert.equal(publier(R, HTML, 'Ancienne', id).rev, 1);
    assert.equal(publier(R, HTML, 'Ancienne', id).rev, 2);
    assert.deepEqual(lister(R).map((p) => [p.id, p.rev]), [[id, 2]]);
    assert.equal(meta(R, id)?.rev, 2);
    assert.deepEqual(noms(R), [id]);
  });
});
