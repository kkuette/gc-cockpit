// La fin d'un tour de parole (gc-cockpit#135, règle E, REQ-016, REQ-017) : fonction pure, aucun temps réel, l'instant est celui des événements.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { avancer, echeance, texteAffiche, texteFinal, TOUR_VIDE, type Evenement, type Sortie, type Tour } from '../web/fin-de-tour.ts';
import type { Final } from '../web/reconnaissance.ts';

const D = 1500;
const f = (cle: string, texte: string): Final => ({ cle, texte });
const res = (t: number, partiel: string, ...finaux: Final[]): Evenement => ({ type: 'resultat', t, finaux, partiel });
const tic = (t: number): Evenement => ({ type: 'tic', t });

// Joue une suite d'événements ; rend le tour final et toutes les sorties qui ne sont pas `rien`.
function jouer(evs: Evenement[], depart: Tour = TOUR_VIDE): { tour: Tour; envois: Sortie[] } {
  let tour = depart;
  const envois: Sortie[] = [];
  for (const ev of evs) {
    const r = avancer(tour, ev, D);
    tour = r.tour;
    if (r.sortie.type !== 'rien') envois.push(r.sortie);
  }
  return { tour, envois };
}

const REGLE_E: Evenement[] = [
  res(0, 'je voudrais'),
  res(800, 'je voudrais savoir'),
  res(1200, '', f('1:0', 'je voudrais savoir')),
  res(2000, 'si'),
  res(2600, '', f('1:1', "si c'est fini")),
];

describe('fin de tour : la règle E des exigences, rejouée telle quelle', () => {
  it('rien avant t = 4 100, puis UN seul message « je voudrais savoir si c’est fini »', () => {
    const { tour } = jouer(REGLE_E);
    assert.equal(echeance(tour, D), 4100);
    for (const t of [2700, 3000, 4000, 4099]) assert.deepEqual(avancer(tour, tic(t), D).sortie, { type: 'rien' }, `t = ${t}`);
    const r = avancer(tour, tic(4100), D);
    assert.deepEqual(r.sortie, { type: 'fini', texte: "je voudrais savoir si c'est fini", finParole: 2600 });
    assert.equal(r.tour, TOUR_VIDE, 'un tour, un envoi : le suivant repart de zéro');
  });

  it('le délai repart sur un résultat partiel comme sur un final', () => {
    const { tour } = jouer([res(0, '', f('1:0', 'bonjour')), res(1000, 'je')]);
    assert.equal(echeance(tour, D), 2500);
    assert.deepEqual(avancer(tour, tic(2499), D).sortie, { type: 'rien' });
    assert.equal(avancer(tour, tic(2500), D).sortie.type, 'fini');
  });

  it('un final puis 1 500 ms sans rien : envoi à t + 1 500, pas avant', () => {
    const { tour } = jouer([res(100, '', f('1:0', 'où en est la ville ?'))]);
    assert.deepEqual(avancer(tour, tic(1599), D).sortie, { type: 'rien' });
    assert.deepEqual(avancer(tour, tic(1600), D).sortie, { type: 'fini', texte: 'où en est la ville ?', finParole: 100 });
  });

  it('jamais d’envoi avant d’avoir reçu un résultat', () => {
    assert.deepEqual(avancer(TOUR_VIDE, tic(99999), D).sortie, { type: 'rien' });
    assert.equal(echeance(TOUR_VIDE, D), null);
  });
});

describe('fin de tour : un tour, un envoi', () => {
  it('un tic de plus après l’envoi n’en refait pas un : le tour est reparti de zéro', () => {
    const { tour, envois } = jouer([res(0, '', f('1:0', 'bonjour')), tic(1500), tic(1600), tic(9000)]);
    assert.equal(envois.length, 1);
    assert.equal(tour, TOUR_VIDE);
  });

  it('un même final rejoué (même clé) ne fait qu’un morceau', () => {
    const { tour } = jouer([res(0, '', f('1:0', 'oui')), res(10, '', f('1:0', 'oui'))]);
    assert.equal(tour.morceaux.length, 1);
    assert.equal(texteFinal(tour), 'oui');
  });

  it('le final rejoué pour la même clé REMPLACE le précédent (le texte se corrige)', () => {
    const { tour } = jouer([res(0, '', f('1:0', 'ou en est')), res(50, '', f('1:0', 'où en est'))]);
    assert.equal(texteFinal(tour), 'où en est');
  });

  it('« oui » puis « oui » (deux résultats distincts) : deux morceaux, UN envoi', () => {
    const { tour, envois } = jouer([res(0, '', f('1:0', 'oui')), res(400, '', f('1:1', 'oui')), tic(1900)]);
    assert.deepEqual(envois, [{ type: 'fini', texte: 'oui oui', finParole: 400 }]);
    assert.equal(tour, TOUR_VIDE);
  });

  it('les morceaux se joignent par une espace, les blancs de bord réduits', () => {
    const { tour } = jouer([res(0, '', f('1:0', ' bonjour '), f('1:1', '  le maire '))]);
    assert.equal(texteFinal(tour), 'bonjour le maire');
  });
});

describe('fin de tour : les blancs et le partiel', () => {
  it('un final de blancs seuls : aucun envoi, le tour repart de zéro', () => {
    const { tour, envois } = jouer([res(0, '', f('1:0', '   ')), tic(1500)]);
    assert.deepEqual(envois, []);
    assert.equal(tour, TOUR_VIDE);
  });

  it('un partiel seul, même ancien, n’est jamais envoyé ni effacé', () => {
    const { tour, envois } = jouer([res(0, 'je voudrais'), tic(5000)]);
    assert.deepEqual(envois, []);
    assert.equal(tour.partiel, 'je voudrais');
  });

  it('le final qui suit un partiel resté sans final rejoint le même tour', () => {
    const { tour, envois } = jouer([res(0, 'je voudrais'), tic(5000), res(5100, '', f('1:0', 'je voudrais savoir')), tic(6600)]);
    assert.deepEqual(envois, [{ type: 'fini', texte: 'je voudrais savoir', finParole: 5100 }]);
    assert.equal(tour, TOUR_VIDE);
  });

  it('texteAffiche : les finaux puis le partiel', () => {
    const { tour } = jouer([res(0, 'si', f('1:0', 'je voudrais'))]);
    assert.equal(texteAffiche(tour), 'je voudrais si');
    assert.equal(texteAffiche(TOUR_VIDE), '');
  });
});

describe('fin de tour : l’arrêt d’une session au milieu d’un tour', () => {
  it('fin-session perd le partiel, garde les finaux et le délai ; la reprise (nouvelles clés) continue le MÊME tour : un seul message', () => {
    let { tour } = jouer([res(0, '', f('1:0', 'je voudrais')), res(200, 'savoir')]);
    tour = avancer(tour, { type: 'fin-session' }, D).tour;
    assert.equal(tour.partiel, '');
    assert.equal(texteFinal(tour), 'je voudrais');
    assert.equal(tour.dernier, 200);
    const suite = jouer([res(500, '', f('2:0', 'savoir si')), tic(2000)], tour);
    assert.deepEqual(suite.envois, [{ type: 'fini', texte: 'je voudrais savoir si', finParole: 500 }]);
  });
});

describe('fin de tour : la fonction est pure', () => {
  it('aucune lecture de Date, de performance ni de minuterie dans le fichier', () => {
    const source = readFileSync(new URL('../web/fin-de-tour.ts', import.meta.url), 'utf8')
      .split('\n')
      .filter((l) => !l.trim().startsWith('//'))
      .join('\n');
    assert.doesNotMatch(source, /\bDate\b|performance|setTimeout|setInterval|requestAnimationFrame/u);
  });

  it('avancer ne modifie pas le tour reçu', () => {
    const { tour } = jouer([res(0, 'x', f('1:0', 'a'))]);
    const copie = JSON.stringify(tour);
    avancer(tour, res(10, '', f('1:1', 'b')), D);
    avancer(tour, tic(9999), D);
    assert.equal(JSON.stringify(tour), copie);
  });
});
