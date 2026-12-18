// Relevé d'usage : garde, fusion, ligne, lecture bornée. Données factices ; le test n'importe que le fichier du module.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import { fichierParDefaut, fusionner, garderFenetres, ligne, lireEtat, lireFichier, type Etat } from '../releve.ts';

const dossier = mkdtempSync(join(tmpdir(), 'gc-releve-'));
after(() => rmSync(dossier, { recursive: true, force: true }));

const R = 2_000_000_000;
const N = R - 10_000; // « maintenant », avant R
const fen = (p: number, r = R) => ({ used_percentage: p, resets_at: r });
const etat = (rl: Etat['rate_limits'], releve = N): Etat => ({ version: 1, releve, rate_limits: rl });

describe('garderFenetres', () => {
  test('EX-004 : bornes, types et valeurs non finies écartent la fenêtre entière', () => {
    const faux = [
      fen(120), fen(-1), fen(Number.NaN), fen(Number.POSITIVE_INFINITY), { used_percentage: '42', resets_at: R }, { used_percentage: 42 },
      fen(42, 0), fen(42, -5), fen(42, 1.5), fen(42, Number.NaN), { used_percentage: 42, resets_at: 'x' }, null, 7, 'x', [], [fen(42)],
    ];
    for (const f of faux) assert.deepEqual(garderFenetres({ five_hour: f, seven_day: f }), {}, JSON.stringify(f));
    for (const rl of [undefined, null, 3, 'x', [], [fen(10)]]) assert.deepEqual(garderFenetres(rl), {});
  });

  test('EX-004 : les bornes 0 et 100 sont admises, une fenêtre fausse ne retire pas l’autre', () => {
    assert.deepEqual(garderFenetres({ five_hour: fen(0), seven_day: fen(100) }), { five_hour: fen(0), seven_day: fen(100) });
    assert.deepEqual(garderFenetres({ five_hour: fen(120), seven_day: fen(61) }), { seven_day: fen(61) });
  });

  test('EX-005 : les clés étrangères, dans la fenêtre comme autour, ne sortent pas', () => {
    const sortie = garderFenetres({ five_hour: { ...fen(42.3), session_id: 'S-1', cost: { usd: 3 } }, opus: fen(10), autre: 1 });
    assert.deepEqual(sortie, { five_hour: fen(42.3) });
    assert.deepEqual(Object.keys(sortie.five_hour ?? {}).sort(), ['resets_at', 'used_percentage']);
  });
});

describe('lireEtat', () => {
  test('rend l’état valide, et null pour version 2, JSON tronqué, relevé absent ou faux, non-objet', () => {
    const bon = etat({ five_hour: fen(42) });
    assert.deepEqual(lireEtat(JSON.stringify(bon)), bon);
    assert.equal(lireEtat(JSON.stringify({ ...bon, version: 2 })), null);
    assert.equal(lireEtat(JSON.stringify(bon).slice(0, -3)), null);
    assert.equal(lireEtat(JSON.stringify({ version: 1, rate_limits: {} })), null);
    assert.equal(lireEtat(JSON.stringify({ ...bon, releve: 1.5 })), null);
    assert.equal(lireEtat(JSON.stringify({ ...bon, releve: 0 })), null);
    for (const t of [null, '', 'null', '[]', '3']) assert.equal(lireEtat(t), null);
  });

  test('BR-005 : une fenêtre fausse du fichier est traitée comme absente', () => {
    const lu = lireEtat(JSON.stringify({ version: 1, releve: N, rate_limits: { five_hour: fen(300), seven_day: fen(61) } }));
    assert.deepEqual(lu?.rate_limits, { seven_day: fen(61) });
  });
});

describe('fusionner', () => {
  test('EX-006 : même fenêtre, plus grand usage ; nouvelle fenêtre, remplacement ; fenêtre plus ancienne, écartée', () => {
    let e: Etat | null = etat({ five_hour: fen(70) });
    e = fusionner(e, { five_hour: fen(55) }, N + 1);
    assert.equal(e, null, 'même R, usage plus bas : rien à écrire');
    e = fusionner(etat({ five_hour: fen(70) }), { five_hour: fen(55, R + 18000) }, N + 1);
    assert.deepEqual(e?.rate_limits.five_hour, fen(55, R + 18000));
    e = fusionner(e, { five_hour: fen(90, R - 1) }, N + 2);
    assert.equal(e, null, 'R plus ancien : écarté');
    const h = fusionner(etat({ five_hour: fen(70) }), { five_hour: fen(80) }, N + 1);
    assert.deepEqual(h?.rate_limits.five_hour, fen(80), 'même R, usage plus haut : remplacé');
    assert.equal(h?.releve, N + 1);
  });

  test('EX-007 : une fenêtre absente de l’entrée reste dans le fichier', () => {
    const e = fusionner(etat({ five_hour: fen(10), seven_day: fen(61) }), { five_hour: fen(20) }, N + 1);
    assert.deepEqual(e?.rate_limits, { five_hour: fen(20), seven_day: fen(61) });
  });

  test('BR-003 : une entrée sans fenêtre n’écrit jamais ; fichier absent, la première fenêtre écrit', () => {
    assert.equal(fusionner(null, {}, N), null);
    assert.equal(fusionner(etat({ five_hour: fen(10) }, 1), {}, N + 1000), null, 'même un fichier ancien');
    assert.deepEqual(fusionner(null, { five_hour: fen(42) }, N), etat({ five_hour: fen(42) }));
  });

  test('BR-003 : sans changement, réécrit seulement à partir de 60 s', () => {
    const avant = etat({ five_hour: fen(42) });
    assert.equal(fusionner(avant, { five_hour: fen(42) }, N + 59), null);
    assert.deepEqual(fusionner(avant, { five_hour: fen(42) }, N + 60), { ...avant, releve: N + 60 });
  });
});

describe('ligne', () => {
  const rl = { five_hour: fen(42.3), seven_day: fen(61) };
  test('EX-001 : deux fenêtres, pourcentages arrondis', () => {
    assert.equal(ligne(etat(rl), N), '5 h 42 % · sem. 61 %');
    assert.equal(ligne(etat({ five_hour: fen(42.5), seven_day: fen(61.49) }), N), '5 h 43 % · sem. 61 %');
  });
  test('EX-002 : une seule fenêtre', () => {
    assert.equal(ligne(etat({ five_hour: fen(42) }), N), '5 h 42 %');
    assert.equal(ligne(etat({ seven_day: fen(61) }), N), 'sem. 61 %');
  });
  test('EX-003 : rien d’exploitable', () => {
    assert.equal(ligne(null, N), 'usage ?');
    assert.equal(ligne(etat({}), N), 'usage ?');
  });
  test('BR-004 : une fenêtre dont resets_at est passé (ou égal) est omise', () => {
    assert.equal(ligne(etat({ five_hour: fen(42, N - 1), seven_day: fen(61) }), N), 'sem. 61 %');
    assert.equal(ligne(etat({ five_hour: fen(42, N) }), N), 'usage ?');
  });
});

describe('lireFichier', () => {
  test('rend le contenu, null pour un fichier absent', () => {
    const f = join(dossier, 'ok.json');
    writeFileSync(f, '{"a":1}');
    assert.equal(lireFichier(f), '{"a":1}');
    assert.equal(lireFichier(join(dossier, 'absent.json')), null);
  });
  test('BR-005 : un lien symbolique est refusé, même vers un fichier valide', () => {
    const cible = join(dossier, 'cible.json');
    writeFileSync(cible, '{"a":1}');
    const lien = join(dossier, 'lien.json');
    symlinkSync(cible, lien);
    assert.equal(lireFichier(lien), null);
  });
  test('BR-005 : 16 Kio sont lus, 16 Kio + 1 refusés ; un dossier n’est pas un fichier', () => {
    const f = join(dossier, 'borne.json');
    writeFileSync(f, 'x'.repeat(16 * 1024));
    assert.equal(lireFichier(f)?.length, 16 * 1024);
    writeFileSync(f, 'x'.repeat(16 * 1024 + 1));
    assert.equal(lireFichier(f), null);
    assert.equal(lireFichier(dossier), null);
  });
});

test('EX-018 : le défaut ignore XDG_CACHE_HOME', () => {
  const ancien = process.env.XDG_CACHE_HOME;
  process.env.XDG_CACHE_HOME = join(dossier, 'autre-cache');
  try {
    assert.equal(fichierParDefaut(), join(homedir(), '.cache/gc-cockpit/usage-claude.json'));
  } finally {
    if (ancien === undefined) delete process.env.XDG_CACHE_HOME;
    else process.env.XDG_CACHE_HOME = ancien;
  }
});
