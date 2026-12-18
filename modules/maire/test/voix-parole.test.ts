// Le signal « le maire parle » du lecteur (gc-cockpit#135, étape 2, REQ-018, P-6) : `surParole` annonce chaque bascule de la FILE des phrases (arrivée,
// début, fin, erreur, borne, coupure), jamais deux fois la même valeur, jamais un événement du navigateur seul. Fausse synthèse, fausse horloge.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { borneEnonce, creerLecteur } from '../web/voix.ts';
import { fausseHorloge, fausseSynthese, tour } from './fixtures-voix.ts';

const monde = () => {
  const h = fausseHorloge();
  const s = fausseSynthese();
  const signaux: boolean[] = [];
  const l = creerLecteur({ synthese: s, horloge: h, surParole: (p) => signaux.push(p) });
  l.ouvrir([], 'e1');
  return { h, s, l, signaux };
};

describe('« le maire parle » : bascules de la file des phrases', () => {
  it('une phrase qui arrive : vrai ; sa fin : faux ; une seule annonce de chaque', () => {
    const { s, l, signaux } = monde();
    assert.equal(l.parle(), false);
    l.recevoir([tour(1, 'Bonjour.')]);
    assert.deepEqual(signaux, [true]);
    assert.equal(l.parle(), true);
    s.dernier().e.debut();
    assert.deepEqual(signaux, [true], 'le début de l’énoncé n’est pas une bascule');
    s.dernier().e.fin();
    assert.deepEqual(signaux, [true, false]);
    assert.equal(l.parle(), false);
  });

  it('deux phrases : vrai une fois, faux seulement après la dernière', () => {
    const { s, l, signaux } = monde();
    l.recevoir([tour(1, 'Un. Deux.')]);
    s.dernier().e.fin();
    assert.deepEqual(signaux, [true]);
    assert.equal(l.parle(), true, 'la seconde phrase est en cours');
    s.dernier().e.fin();
    assert.deepEqual(signaux, [true, false]);
  });

  it('un bloc qui n’a rien à dire (code, adresse, affichage seul) ne bascule pas', () => {
    const { l, signaux } = monde();
    l.recevoir([tour(1, '```\nnpm test\n```')]);
    assert.deepEqual(signaux, []);
    assert.equal(l.parle(), false);
  });

  it('un énoncé en erreur passe à la suivante sans bascule, puis la dernière erreur donne faux', () => {
    const { s, l, signaux } = monde();
    l.recevoir([tour(1, 'Un. Deux.')]);
    s.dernier().e.erreur();
    assert.deepEqual(signaux, [true]);
    s.dernier().e.erreur();
    assert.deepEqual(signaux, [true, false]);
  });

  it('la borne de temps d’un énoncé bloqué : la file avance, faux quand elle est vide', () => {
    const { h, l, signaux } = monde();
    l.recevoir([tour(1, 'Un.')]);
    h.avancer(borneEnonce('Un.') - 1);
    assert.deepEqual(signaux, [true]);
    h.avancer(1);
    assert.deepEqual(signaux, [true, false]);
    assert.equal(l.parle(), false);
  });

  it('couper() : faux tout de suite, jeté ; couper sans rien en file n’annonce rien', () => {
    const { l, signaux } = monde();
    l.couper();
    assert.deepEqual(signaux, []);
    l.recevoir([tour(1, 'Un. Deux.')]);
    l.couper();
    assert.deepEqual(signaux, [true, false]);
    assert.equal(l.parle(), false);
  });

  it('un nouveau message pendant la voix : la file se vide puis se remplit sans « faux » entre deux', () => {
    const { s, l, signaux } = monde();
    l.recevoir([tour(1, 'Un.')]);
    l.recevoir([tour(2, 'Deux.')]);
    assert.deepEqual(signaux, [true]);
    s.dernier().e.fin();
    assert.deepEqual(signaux, [true], 'la phrase suivante est déjà en file : la voix ne s’est pas tue');
    s.dernier().e.fin();
    assert.deepEqual(signaux, [true, false]);
  });

  it('sans voix admise : la file est jetée dans la même passe, aucune bascule n’est annoncée', () => {
    const h = fausseHorloge();
    const s = fausseSynthese([]);
    const signaux: boolean[] = [];
    const l = creerLecteur({ synthese: s, horloge: h, surParole: (p) => signaux.push(p) });
    l.ouvrir([], 'e1');
    l.recevoir([tour(1, 'Bonjour.')]);
    assert.equal(l.parle(), false);
    assert.deepEqual(signaux, []);
  });

  it('sans surParole, le lecteur se comporte comme à l’étape 1', () => {
    const h = fausseHorloge();
    const s = fausseSynthese();
    const l = creerLecteur({ synthese: s, horloge: h });
    l.ouvrir([], 'e1');
    l.recevoir([tour(1, 'Bonjour.')]);
    assert.equal(l.parle(), true);
    s.dernier().e.fin();
    assert.equal(l.parle(), false);
  });
});
