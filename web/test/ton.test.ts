// Champ `ton` de l'indicateur du bandeau (EX-016, EX-019, BR-008, BR-013) : garde, classe, feuille de style.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { classeIndicateur, lireIndicateur } from '../src/indicateur.ts';

const maire = { compte: 2, texte: '⚙ 2 en fond', titre: '2 tâches de fond' };

describe('ton de l\'indicateur', () => {
  it('EX-016 : ton invalide ou absent, aucune clé ton et classe nue', () => {
    for (const ton of ['rouge', 3, null, '', 'Alerte']) {
      const v = lireIndicateur({ ...maire, ton });
      assert.ok(v);
      assert.equal('ton' in v, false);
      assert.equal(classeIndicateur(v), 'indicateur');
    }
    const sans = lireIndicateur(maire);
    assert.ok(sans);
    assert.equal('ton' in sans, false);
    assert.equal(classeIndicateur(sans), 'indicateur');
  });
  it('ton attention ou alerte : gardé, classe composée', () => {
    for (const ton of ['attention', 'alerte'] as const) {
      const v = lireIndicateur({ ...maire, ton });
      assert.deepEqual(v, { ...maire, ton });
      assert.equal(classeIndicateur(v!), `indicateur ${ton}`);
    }
  });
  it('EX-019 : la valeur du maire reste profondément égale, classe comprise', () => {
    const v = lireIndicateur(maire);
    assert.deepEqual(v, maire);
    assert.equal(classeIndicateur(v!), 'indicateur');
  });
  it('un texte de 40 caractères exactement reste accepté avec un ton', () => {
    const texte = 'x'.repeat(40);
    assert.deepEqual(lireIndicateur({ ...maire, texte, ton: 'alerte' }), { ...maire, texte, ton: 'alerte' });
    assert.equal(lireIndicateur({ ...maire, texte: texte + 'x', ton: 'alerte' }), null);
  });
  it('recette de feuille : seul le premier .indicateur pousse à droite (deux boutons restent côte à côte, le pouls ne se décale pas)', () => {
    const css = readFileSync(new URL('../src/coque.css', import.meta.url), 'utf8');
    assert.match(css, /\.bandeau \.indicateur \{ margin-left: auto; \}/);
    assert.match(css, /\.bandeau \.indicateur ~ \.indicateur,\s*\.bandeau \.indicateur ~ \.pouls \{ margin-left: 0; \}/);
  });
  it('recette de feuille : .indicateur.attention et .alerte n\'emploient que --warn et --danger', () => {
    const css = readFileSync(new URL('../src/coque.css', import.meta.url), 'utf8');
    for (const [classe, variable] of [['attention', '--warn'], ['alerte', '--danger']]) {
      const m = css.match(new RegExp(`\\.indicateur\\.${classe}\\s*\\{([^}]*)\\}`));
      assert.ok(m, `règle .indicateur.${classe} absente`);
      const decls = m[1]!.split(';').map((d) => d.trim()).filter(Boolean);
      const couleurs = decls.filter((d) => /^(color|border-color|background(-color)?|border)\s*:/.test(d));
      assert.ok(couleurs.length >= 1);
      for (const d of couleurs) assert.match(d, new RegExp(`:\\s*var\\(${variable}\\)$`), `couleur non variable : ${d}`);
    }
  });
});
