// Pièces jointes d'un maire en pod (#114, E-6) : `purger()` (au démarrage) et `menage()` (chaque minute) sur l'instance ET sur chaque rangement partagé.
// `purger` n'efface que les `.part` (jamais un fichier final), ne descend dans aucun lien, saute une racine absente sans arrêter les autres ; `menage` efface
// les pièces non envoyées de chaque maire dans SON dossier et garde les envoyées. Horloge injectée, jamais un délai à battre.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { Pieces } from '../pieces.ts';
import { ABANDON_MS, GARDE_RECUE_MS } from '../regles-pieces.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-pieces-purge-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
let n = 0;
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const NOTE = Buffer.from('contenu de la pièce factice\n');
const PART = '.0123456789abcdef.part';

function monde(horloge: { t: number }) {
  const base = join(TMP, `p${n++}`);
  const racine = (m: string) => join(base, 'partage', m);
  for (const m of ['maire-1', 'maire-2']) mkdirSync(racine(m), { recursive: true });
  const etat = join(base, 'etat', 'pieces');
  const p = new Pieces(etat, () => horloge.t);
  p.inscrire(M1, { dossier: racine('maire-1'), chezLeMaire: '/mnt/vu/maire-1', lecture: 'proprietaire' });
  p.inscrire(M2, { dossier: racine('maire-2'), chezLeMaire: '/mnt/vu/maire-2', lecture: 'proprietaire' });
  return { base, etat, racine, p };
}
const envoyer = (p: Pieces, maire: string | null, nom: string) => {
  const { id } = p.debut({ nom, type: 'text/plain', taille: NOTE.length }, { maire });
  p.morceau({ id, rang: 0, donnees: NOTE.toString('base64') });
  return p.fin({ id, sha256: sha(NOTE) });
};
const jours = (d: string) => readdirSync(d).filter((x) => /^\d{4}-/.test(x));
const poser = (dossier: string, nom: string, contenu = 'x') => {
  mkdirSync(dossier, { recursive: true });
  writeFileSync(join(dossier, nom), contenu);
};

describe('E-6 : `purger` (REQ-012, AC-13)', () => {
  it('efface les `.part` de l’instance et de chaque rangement partagé, jamais un fichier final', () => {
    const h = { t: Date.parse('2026-11-01T10:00:00') };
    const { p, etat, racine } = monde(h);
    const a = envoyer(p, M1, 'a.txt');
    const b = envoyer(p, M2, 'b.txt');
    const c = envoyer(p, null, 'c.txt');
    poser(join(etat, '2026-01-01'), PART);
    poser(join(racine('maire-1'), 'pieces', '2026-01-01'), PART);
    poser(join(racine('maire-2'), 'pieces', a.jour), PART);
    assert.equal(p.purger(), 3);
    for (const d of [join(etat, '2026-01-01'), join(racine('maire-1'), 'pieces', '2026-01-01'), join(racine('maire-2'), 'pieces', a.jour)]) assert.deepEqual(readdirSync(d).filter((f) => f.endsWith('.part')), [], d);
    assert.equal(readFileSync(join(racine('maire-1'), 'pieces', a.jour, `${a.id}-a.txt`), 'utf8'), NOTE.toString());
    assert.equal(existsSync(join(racine('maire-2'), 'pieces', b.jour, `${b.id}-b.txt`)), true);
    assert.equal(existsSync(join(etat, c.jour, `${c.id}-c.txt`)), true);
  });

  it('un `.part` qui est un lien : le lien est effacé, la cible reste', () => {
    const h = { t: Date.parse('2026-11-01T10:00:00') };
    const { p, racine, base } = monde(h);
    const r = envoyer(p, M1, 'a.txt');
    const cible = join(base, 'cible.txt');
    writeFileSync(cible, 'intact');
    symlinkSync(cible, join(racine('maire-1'), 'pieces', r.jour, PART));
    assert.equal(p.purger(), 1);
    assert.equal(existsSync(join(racine('maire-1'), 'pieces', r.jour, PART)), false);
    assert.equal(readFileSync(cible, 'utf8'), 'intact');
  });

  it('un jour qui est un lien n’est pas parcouru ; un `pieces/` qui est un lien non plus', () => {
    const h = { t: Date.parse('2026-11-01T10:00:00') };
    const { p, racine, base } = monde(h);
    const cible = join(base, 'ailleurs');
    poser(cible, PART, 'ne pas toucher');
    mkdirSync(join(racine('maire-1'), 'pieces'), { recursive: true });
    symlinkSync(cible, join(racine('maire-1'), 'pieces', '2026-01-01'));
    const cible2 = join(base, 'ailleurs2');
    poser(join(cible2, '2026-01-01'), PART, 'ne pas toucher');
    rmSync(join(racine('maire-2')), { recursive: true });
    mkdirSync(join(racine('maire-2')));
    symlinkSync(cible2, join(racine('maire-2'), 'pieces'));
    assert.equal(p.purger(), 0);
    assert.equal(readFileSync(join(cible, PART), 'utf8'), 'ne pas toucher');
    assert.equal(readFileSync(join(cible2, '2026-01-01', PART), 'utf8'), 'ne pas toucher');
    assert.equal(lstatSync(join(racine('maire-1'), 'pieces', '2026-01-01')).isSymbolicLink(), true);
  });

  it('une racine absente ou illisible est sautée sans arrêter les autres', () => {
    const h = { t: Date.parse('2026-11-01T10:00:00') };
    const { p, racine, etat } = monde(h);
    poser(join(racine('maire-2'), 'pieces', '2026-01-01'), PART);
    poser(join(etat, '2026-01-01'), PART);
    rmSync(racine('maire-1'), { recursive: true });
    assert.equal(p.purger(), 2, 'maire-1 sauté, maire-2 et l’instance purgés');
  });

  it('sans dossier d’état, les rangements partagés sont tout de même purgés', () => {
    const racine = join(TMP, `sans-etat-${n++}`);
    poser(join(racine, 'pieces', '2026-01-01'), PART);
    const p = new Pieces('');
    p.inscrire(M1, { dossier: racine, chezLeMaire: '/mnt/vu', lecture: 'proprietaire' });
    assert.equal(p.purger(), 1);
  });

  it('ne touche à aucun autre fichier caché ni à un nom qui ressemble à un `.part`', () => {
    const h = { t: Date.parse('2026-11-01T10:00:00') };
    const { p, racine } = monde(h);
    const d = join(racine('maire-1'), 'pieces', '2026-01-01');
    for (const f of ['.0123456789abcdef.part.bak', '.012345.part', '0123456789abcdef.part', '.0123456789ABCDEF.part', 'note.txt']) poser(d, f);
    assert.equal(p.purger(), 0);
    assert.equal(readdirSync(d).length, 5);
  });
});

describe('E-6 : `menage` (REQ-012, AC-13)', () => {
  it('efface les pièces non envoyées de chaque maire dans son dossier, garde les envoyées', () => {
    const h = { t: Date.parse('2026-11-01T10:00:00') };
    const { p, racine, etat } = monde(h);
    const a = envoyer(p, M1, 'a.txt');
    const b = envoyer(p, M2, 'b.txt');
    const c = envoyer(p, null, 'c.txt');
    const d = envoyer(p, M1, 'd.txt');
    p.prendre([d.id], M1);
    p.marquer([d.id]); // envoyée : reste sur le disque
    h.t += GARDE_RECUE_MS + 1;
    assert.equal(p.menage(h.t), 3);
    for (const [dossier, r, nom] of [[racine('maire-1'), a, 'a.txt'], [racine('maire-2'), b, 'b.txt']] as const) assert.equal(existsSync(join(dossier, 'pieces', r.jour, `${r.id}-${nom}`)), false, nom);
    assert.equal(existsSync(join(etat, c.jour, `${c.id}-c.txt`)), false);
    assert.equal(existsSync(join(racine('maire-1'), 'pieces', d.jour, `${d.id}-d.txt`)), true, 'la pièce envoyée reste');
    assert.deepEqual(jours(join(racine('maire-1'), 'pieces')).length, 1);
  });

  it('un envoi muet depuis ABANDON_MS est effacé (`.part` compris) ; une pièce réservée ne l’est pas', () => {
    const h = { t: Date.parse('2026-11-01T10:00:00') };
    const { p, racine } = monde(h);
    const { id } = p.debut({ nom: 'e.txt', type: 'text/plain', taille: NOTE.length }, { maire: M2 });
    p.morceau({ id, rang: 0, donnees: NOTE.toString('base64') });
    const reservee = envoyer(p, M1, 'r.txt');
    p.prendre([reservee.id], M1);
    h.t += ABANDON_MS + 1;
    assert.equal(p.menage(h.t), 1, 'seul l’envoi inachevé');
    assert.deepEqual(readdirSync(join(racine('maire-2'), 'pieces', readdirSync(join(racine('maire-2'), 'pieces'))[0]!)), []);
    assert.equal(existsSync(join(racine('maire-1'), 'pieces', reservee.jour, `${reservee.id}-r.txt`)), true);
  });
});
