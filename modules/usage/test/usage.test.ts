// Module usage : texte, ton, signe, « ancien », fenêtre passée, garde de 40 caractères, fichier invalide, titre, source. Données factices.
process.env.TZ = 'Europe/Paris'; // avant toute date : les heures du titre sont locales
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import usage, { vue } from '../serveur.ts';
import type { Etat, Fenetres } from '../releve.ts';

const MAINTENANT = Date.UTC(2026, 9, 23, 7, 50) / 1000; // vendredi 23 octobre 2026, 9 h 50 à Paris
const RELEVE = Date.UTC(2026, 9, 23, 7, 41) / 1000; // 9 h 41
const CINQ_H = Date.UTC(2026, 9, 23, 11, 5) / 1000; // 13 h 05
const SEMAINE = Date.UTC(2026, 9, 26, 13, 0) / 1000; // lundi 26 octobre, 14 h 00 (heure d'hiver)
const PASSE = MAINTENANT - 60;
const CONSIGNE = "Aucun relevé d'usage. Brancher la ligne d'état de Claude Code : voir le README, section « Usage de l'abonnement ».";

const etat = (rate_limits: Fenetres, releve = RELEVE): Etat => ({ version: 1, releve, rate_limits });
const fen = (used_percentage: number, resets_at: number) => ({ used_percentage, resets_at });
const deux = (cinq: number, sem: number, releve = RELEVE) => etat({ five_hour: fen(cinq, CINQ_H), seven_day: fen(sem, SEMAINE) }, releve);

test('EX-009 : deux fenêtres, relevé de 9 min', () => {
  const { indicateur } = vue(deux(42, 61), MAINTENANT);
  assert.equal(indicateur.texte, '5 h 42 % · sem. 61 %');
  assert.equal(indicateur.compte, 1);
  assert.equal('ton' in indicateur, false);
});

test('EX-010 : seuils sur le pourcentage arrondi', () => {
  const ton = (p: number) => vue(deux(p, 0), MAINTENANT).indicateur;
  assert.equal(ton(79.4).ton, undefined);
  assert.equal(ton(79.6).ton, 'attention'); // se lit « 80 % »
  assert.equal(ton(79.6).texte, '⚠ 5 h 80 % · sem. 0 %');
  assert.equal(ton(80).ton, 'attention');
  assert.equal(ton(94.6).ton, 'alerte'); // se lit « 95 % »
  assert.equal(ton(94.4).ton, 'attention');
  assert.equal(ton(95).ton, 'alerte');
});

test('EX-011 : la semaine à 97 % donne l\'alerte', () => {
  const { indicateur } = vue(deux(10, 97), MAINTENANT);
  assert.equal(indicateur.texte, '✗ 5 h 10 % · sem. 97 %');
  assert.equal(indicateur.ton, 'alerte');
});

test('EX-012 : une fenêtre passée est « remise à zéro » et ne compte pas pour le ton', () => {
  const { indicateur, detail } = vue(etat({ five_hour: fen(99, PASSE), seven_day: fen(61, SEMAINE) }), MAINTENANT);
  assert.equal(indicateur.texte, '5 h remise à zéro · sem. 61 %');
  assert.equal(indicateur.ton, undefined);
  assert.deepEqual(detail.fenetres.map((f) => [f.cle, f.pourcentage, f.passee]), [['five_hour', null, true], ['seven_day', 61, false]]);
  assert.match(indicateur.titre, /5 h : remise à zéro faite à /);
});

test('EX-012 : une seule fenêtre présente', () => {
  assert.equal(vue(etat({ seven_day: fen(61, SEMAINE) }), MAINTENANT).indicateur.texte, 'sem. 61 %');
  assert.equal(vue(etat({ five_hour: fen(61, CINQ_H) }), MAINTENANT).indicateur.texte, '5 h 61 %');
});

test('EX-013 : « ancien » après 30 min, ou plus de 5 min dans le futur', () => {
  const texte = (releve: number) => vue(deux(42, 61, releve), MAINTENANT).indicateur.texte;
  assert.equal(texte(MAINTENANT - 31 * 60), '5 h 42 % · sem. 61 % · ancien');
  assert.equal(texte(MAINTENANT - 29 * 60), '5 h 42 % · sem. 61 %');
  assert.equal(texte(MAINTENANT + 6 * 60), '5 h 42 % · sem. 61 % · ancien');
  assert.equal(texte(MAINTENANT + 4 * 60), '5 h 42 % · sem. 61 %');
  assert.match(vue(deux(42, 61, MAINTENANT - 31 * 60), MAINTENANT).indicateur.titre, /relevé à 9 h 19 \(ancien\)$/);
});

test('EX-014 : le pire cas des exigences tient en 40 caractères exactement', () => {
  const { indicateur } = vue(etat({ five_hour: fen(10, PASSE), seven_day: fen(85, SEMAINE) }, MAINTENANT - 3600), MAINTENANT);
  assert.equal(indicateur.texte, '⚠ 5 h remise à zéro · sem. 85 % · ancien');
  assert.equal(indicateur.texte.length, 40);
});

test('EX-014 / PD-1 : au-delà de 40, « remise à zéro » s\'abrège', () => {
  const vieux = MAINTENANT - 3600;
  const cent = vue(etat({ five_hour: fen(10, PASSE), seven_day: fen(100, SEMAINE) }, vieux), MAINTENANT).indicateur;
  assert.equal(cent.texte, '✗ 5 h à zéro · sem. 100 % · ancien'); // 41 en forme longue
  const inverse = vue(etat({ five_hour: fen(100, CINQ_H), seven_day: fen(10, PASSE) }, vieux), MAINTENANT).indicateur;
  assert.equal(inverse.texte, '✗ 5 h 100 % · sem. à zéro · ancien');
  const deuxPassees = vue(etat({ five_hour: fen(10, PASSE), seven_day: fen(10, PASSE) }, vieux), MAINTENANT).indicateur;
  assert.equal(deuxPassees.texte, '5 h à zéro · sem. à zéro · ancien'); // 47 en forme longue
  assert.ok(cent.titre.includes('remise à zéro'), 'le titre garde la forme longue');
});

test('EX-014 / PD-1 : aucune combinaison ne dépasse 40 caractères (texte) ni 200 (titre)', () => {
  const valeurs: (number | 'passee' | null)[] = [null, 'passee', ...Array.from({ length: 101 }, (_, i) => i), 79.6, 94.6, 99.5];
  const fenetre = (v: number | 'passee', futur: number) => (v === 'passee' ? fen(50, PASSE) : fen(v, futur));
  let n = 0;
  for (const a of valeurs) {
    for (const b of valeurs) {
      if (a === null && b === null) continue;
      for (const releve of [RELEVE, MAINTENANT - 3600]) {
        const rl: Fenetres = {};
        if (a !== null) rl.five_hour = fenetre(a, CINQ_H);
        if (b !== null) rl.seven_day = fenetre(b, SEMAINE);
        const { indicateur } = vue(etat(rl, releve), MAINTENANT);
        assert.ok(indicateur.texte.length <= 40, `${a}/${b} : « ${indicateur.texte} » (${indicateur.texte.length})`);
        assert.ok(indicateur.titre.length <= 200, `${a}/${b} : titre de ${indicateur.titre.length}`);
        n++;
      }
    }
  }
  assert.ok(n > 20000);
});

test('EX-015 : fichier absent, vide, tronqué ou de version 2 : « usage inconnu » et la consigne', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'usage-'));
  const cas: Record<string, string | null> = { absent: null, vide: '', tronque: '{', version2: JSON.stringify({ version: 2, releve: RELEVE, rate_limits: {} }), sansfenetre: JSON.stringify({ version: 1, releve: RELEVE, rate_limits: {} }) };
  for (const [nom, contenu] of Object.entries(cas)) {
    const fichier = join(dossier, `${nom}.json`);
    if (contenu !== null) writeFileSync(fichier, contenu);
    const publie = new Map<string, unknown>();
    const ctx = { config: { fichier }, publier: (s: string, v: unknown) => void publie.set(s, v) };
    const retour = await usage.sources[0].lire(ctx as never);
    assert.deepEqual(retour, { releve: false }, nom);
    assert.deepEqual(publie.get('indicateur'), { compte: 1, texte: 'usage inconnu', titre: CONSIGNE }, nom);
    assert.equal((publie.get('detail') as { consigne: string }).consigne, CONSIGNE, nom);
  }
  assert.deepEqual(vue(null, MAINTENANT).indicateur, { compte: 1, texte: 'usage inconnu', titre: CONSIGNE });
  assert.ok(CONSIGNE.length <= 200);
});

test('EX-017 : le titre donne les heures locales, le relevé, au plus 200 caractères et aucun chemin', () => {
  const { indicateur, detail } = vue(deux(42, 61), MAINTENANT);
  assert.equal(indicateur.titre, '5 h : 42 %, remise à zéro à 13 h 05 · sem. : 61 %, remise à zéro lundi 14 h 00 · relevé à 9 h 41');
  assert.ok(indicateur.titre.length <= 200);
  assert.ok(!indicateur.titre.includes('/'));
  assert.deepEqual(detail, {
    fenetres: [
      { cle: 'five_hour', libelle: '5 heures', pourcentage: 42, remise: '13 h 05', passee: false },
      { cle: 'seven_day', libelle: 'Semaine', pourcentage: 61, remise: 'lundi 14 h 00', passee: false },
    ],
    releve: '9 h 41',
    ancien: false,
    consigne: null,
  });
});

test('la source lit le fichier configuré, publie indicateur et detail, et ne lève pas sur un dossier', async () => {
  const dossier = mkdtempSync(join(tmpdir(), 'usage-'));
  const maintenant = Math.floor(Date.now() / 1000);
  const fichier = join(dossier, 'usage-claude.json');
  writeFileSync(fichier, JSON.stringify({ version: 1, releve: maintenant, rate_limits: { five_hour: fen(42, maintenant + 3600), seven_day: fen(61, maintenant + 86400) } }));
  const publie = new Map<string, unknown>();
  const ctx = { config: { fichier }, publier: (s: string, v: unknown) => void publie.set(s, v) };
  assert.deepEqual(await usage.sources[0].lire(ctx as never), { releve: true });
  assert.equal((publie.get('indicateur') as { texte: string }).texte, '5 h 42 % · sem. 61 %');
  assert.equal((publie.get('detail') as { fenetres: unknown[] }).fenetres.length, 2);
  mkdirSync(join(dossier, 'dossier'));
  const autre = new Map<string, unknown>();
  await usage.sources[0].lire({ config: { fichier: join(dossier, 'dossier') }, publier: (s: string, v: unknown) => void autre.set(s, v) } as never);
  assert.equal((autre.get('indicateur') as { texte: string }).texte, 'usage inconnu');
});
