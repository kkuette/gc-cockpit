// Tests de la section « Lots » (gc-cockpit#36) : la lecture du fichier d'état (valide, entrée invalide, absent, trop
// gros, illisible, non configuré) et la logique pure de la section (ordre, fenêtre de 24 h, âges, fichier périmé).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { lotsDe, MAX_LOTS, MAX_OCTETS, type Lot, type VueLots } from '../lots.ts';
import { lireEtatLots as lireLots } from '../serveur.ts';
import { age, lotsVisibles, perime, PERIME_MS, RECENT_MS } from '../web/lots.ts';

const dossier = mkdtempSync(join(tmpdir(), 'lots-'));
after(() => rmSync(dossier, { recursive: true, force: true }));
const fichier = (nom: string, contenu: string) => {
  const f = join(dossier, nom);
  writeFileSync(f, contenu);
  return f;
};

describe('lecture du fichier des lots', () => {
  it('garde les entrées valides, écarte et compte les autres', () => {
    const v = lotsDe({
      maj: '2026-10-23T10:00:00Z',
      lots: [
        { id: 'a', etat: 'en_cours', titre: '  Un lot  ', debut: '2026-10-23T09:00:00Z', modele: 'm' },
        { id: 'b', etat: 'fini', fin: 'pas une date' },
        { id: '', etat: 'fini' },
        { id: 'c', etat: 'perdu' },
        'texte',
        null,
      ],
    });
    assert.deepEqual(
      v.lots.map((l) => [l.id, l.etat, l.titre, l.fin]),
      [
        ['a', 'en_cours', 'Un lot', null],
        ['b', 'fini', null, null],
      ],
    );
    assert.equal(v.lots[0].debut, Date.parse('2026-10-23T09:00:00Z'));
    assert.equal(v.ecartes, 4);
    assert.equal(v.maj, Date.parse('2026-10-23T10:00:00Z'));
  });

  it('borne les textes et le nombre de lots', () => {
    const lots = Array.from({ length: MAX_LOTS + 3 }, (_, i) => ({ id: `l${i}`, etat: 'fini', resume: 'x'.repeat(1000) }));
    const v = lotsDe({ lots });
    assert.equal(v.lots.length, MAX_LOTS);
    assert.equal(v.ecartes, 3);
    assert.equal(v.lots[0].resume?.length, 300);
  });

  it("refuse ce qui n'est pas un objet { lots: [] }", () => {
    assert.throws(() => lotsDe([]), /un objet/);
    assert.throws(() => lotsDe({ lots: 'non' }), /un objet/);
  });

  it('sans lots_fichier, la section ne paraît pas', async () => {
    const v = await lireLots({ lots_fichier: '  ' });
    assert.equal(v.configure, false);
    assert.deepEqual(v.lots, []);
  });

  it('lit un fichier valide ; sans maj, prend sa date de modification', async () => {
    const f = fichier('ok.json', JSON.stringify({ lots: [{ id: 'a', etat: 'tombe' }] }));
    const v = await lireLots({ lots_fichier: f }, 123);
    assert.equal(v.configure, true);
    assert.equal(v.now, 123);
    assert.equal(v.lots[0].etat, 'tombe');
    assert.ok(v.maj != null && v.maj > 0);
  });

  it('absent, illisible ou trop gros : une erreur qui ne nomme pas le fichier', async () => {
    const absent = join(dossier, 'absent.json');
    await assert.rejects(lireLots({ lots_fichier: absent }), (e: Error) => /introuvable/.test(e.message) && !e.message.includes(dossier));
    const casse = fichier('casse.json', '{ pas du json');
    await assert.rejects(lireLots({ lots_fichier: casse }), (e: Error) => /illisible/.test(e.message) && !e.message.includes(dossier));
    const gros = fichier('gros.json', ' '.repeat(MAX_OCTETS + 1));
    await assert.rejects(lireLots({ lots_fichier: gros }), (e: Error) => /trop gros/.test(e.message) && !e.message.includes(dossier));
  });
});

describe('section Lots : logique pure', () => {
  const T = Date.parse('2026-10-23T12:00:00Z');
  const lot = (id: string, etat: Lot['etat'], debut: number | null, fin: number | null = null): Lot => ({ id, etat, debut, fin, titre: null, ticket: null, modele: null, resume: null, rig: null, projet: null });
  const vue = (lots: Lot[], maj: number | null = T): VueLots => ({ configure: true, now: T, maj, lots, ecartes: 0 });

  it('les lots en cours du plus ancien au plus récent, puis les finis et tombés des 24 h, du plus récent', () => {
    const v = vue([
      lot('cours-recent', 'en_cours', T - 60_000),
      lot('fini-vieux', 'fini', T - 30 * 3600_000, T - RECENT_MS - 1),
      lot('fini', 'fini', T - 3 * 3600_000, T - 2 * 3600_000),
      lot('tombe', 'tombe', T - 3600_000, T - 600_000),
      lot('cours-ancien', 'en_cours', T - 3600_000),
    ]);
    const { enCours, finis } = lotsVisibles(v, T);
    assert.deepEqual(
      enCours.map((l) => l.id),
      ['cours-ancien', 'cours-recent'],
    );
    assert.deepEqual(
      finis.map((l) => l.id),
      ['tombe', 'fini'],
    );
  });

  it("dit l'âge d'un lot en cours, et la durée et l'heure de fin d'un lot fini", () => {
    assert.equal(age(lot('a', 'en_cours', T - 12 * 60_000), T), 'depuis 12 min');
    assert.match(age(lot('b', 'fini', T - 7 * 60_000, T), T) ?? '', /^en 7 min, fin \d+ h \d{2}$/);
    assert.equal(age(lot('c', 'fini', null, null), T), null);
  });

  it('le fichier est périmé au-delà de PERIME_MS sans mise à jour', () => {
    assert.equal(perime(vue([], T - PERIME_MS - 1), T), true);
    assert.equal(perime(vue([], T - 60_000), T), false);
    assert.equal(perime(vue([], null), T), false);
  });
});
