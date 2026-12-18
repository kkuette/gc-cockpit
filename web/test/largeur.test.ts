// Largeur du panneau latéral (web/src/largeur.ts) : défaut, bornes, choix retenu, retour au
// défaut, absence de stockage ou stockage qui refuse (EX-007, AC-005).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { borner, CLE_LARGEUR, defaut, ecrire, effacer, largeurMax, lire, panneauFixe, type Stockage } from '../src/largeur.ts';

const memoire = (): Stockage & { m: Map<string, string> } => {
  const m = new Map<string, string>();
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
};
const casse = (): Stockage => ({
  getItem: () => {
    throw new Error('stockage refusé');
  },
  setItem: () => {
    throw new Error('stockage refusé');
  },
  removeItem: () => {
    throw new Error('stockage refusé');
  },
});

describe('largeur du panneau', () => {
  it('défaut : 36 % de la fenêtre, entre 460 et 760 px', () => {
    assert.equal(defaut(1920), 691);
    assert.equal(defaut(1000), 460);
    assert.equal(defaut(1200), 460);
    assert.equal(defaut(3000), 760);
  });

  it('bornes : au moins 360 px, au plus 70 % de la fenêtre', () => {
    assert.equal(borner(100, 1920), 360);
    assert.equal(borner(900, 1920), 900);
    assert.equal(borner(5000, 1920), largeurMax(1920));
    assert.equal(largeurMax(1920), 1344);
    assert.equal(largeurMax(1400), 980); // 0.7 * 1400 = 979.99… en flottant
    assert.equal(borner(900, 1000), 700);
  });

  it('EX-007 : 1920 sans choix → 691 ; tirée à 900 puis rechargée → 900 ; fenêtre de 1000 → 700 au plus', () => {
    const s = memoire();
    assert.equal(lire(s, 1920), 691);
    ecrire(s, 900);
    assert.equal(s.m.get(CLE_LARGEUR), '900');
    assert.equal(lire(s, 1920), 900);
    assert.equal(lire(s, 1000), 700);
  });

  it('retour au défaut : le choix est effacé', () => {
    const s = memoire();
    ecrire(s, 900);
    effacer(s);
    assert.equal(s.m.has(CLE_LARGEUR), false);
    assert.equal(lire(s, 1920), defaut(1920));
  });

  it('valeur retenue illisible ou hors bornes : défaut ou bornée, jamais d’erreur', () => {
    for (const brut of ['abc', '', '  ', 'NaN', 'Infinity']) {
      const s = memoire();
      s.m.set(CLE_LARGEUR, brut);
      assert.equal(lire(s, 1920), defaut(1920), JSON.stringify(brut));
    }
    const s = memoire();
    s.m.set(CLE_LARGEUR, '10');
    assert.equal(lire(s, 1920), 360);
    s.m.set(CLE_LARGEUR, '99999');
    assert.equal(lire(s, 1920), 1344);
  });

  it('sans stockage, ou stockage qui lève : défaut ; écrire et effacer ne lèvent pas', () => {
    assert.equal(lire(undefined, 1920), 691);
    assert.equal(lire(casse(), 1920), 691);
    assert.doesNotThrow(() => ecrire(undefined, 900));
    assert.doesNotThrow(() => ecrire(casse(), 900));
    assert.doesNotThrow(() => effacer(undefined));
    assert.doesNotThrow(() => effacer(casse()));
  });
});

describe('onglet fixe et largeur de la fenêtre (gc-cockpit#65)', () => {
  it('fixe seulement au-dessus de 900 px, repliable à 900 px et moins', () => {
    assert.equal(panneauFixe('fixe', 1400), true);
    assert.equal(panneauFixe('fixe', 901), true);
    assert.equal(panneauFixe('fixe', 900), false);
    assert.equal(panneauFixe('fixe', 360), false);
  });
  it('un onglet qui n’est pas fixe ne l’est jamais', () => {
    assert.equal(panneauFixe(undefined, 1400), false);
    assert.equal(panneauFixe('aucun', 1400), false);
  });
});
