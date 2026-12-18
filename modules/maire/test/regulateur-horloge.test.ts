// Horloge du régulateur de `maire.maires` (#103, F1, BR-1 à BR-4). On teste l'injection RÉELLE (`optionsRegulateur` de serveur.ts) :
// `Date.now` et `performance.now` sont simulés séparément (deux horloges indépendantes), `setTimeout` / `clearTimeout` par les
// minuteries factices de `node:test`. Aucun délai réel, aucune minuterie laissée en vie. Noms factices seulement.
import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it, mock } from 'node:test';
import { creerRegulateur, DELAI_PUBLICATION_MS } from '../regulateur.ts';
import { optionsRegulateur } from '../serveur.ts';

const MUR_DEPART = 1_800_000_000_000;
const MONO_DEPART = 5_000;

type Valeur = { v: string };

let mur = MUR_DEPART;
let mono = MONO_DEPART;
let lecturesMur: ReturnType<typeof mock.method>;

beforeEach(() => {
  mur = MUR_DEPART;
  mono = MONO_DEPART;
  mock.timers.enable({ apis: ['setTimeout'] });
  lecturesMur = mock.method(Date, 'now', () => mur);
  mock.method(performance, 'now', () => mono);
});
afterEach(() => {
  mock.timers.reset();
  mock.restoreAll();
});

function banc() {
  const publie: Valeur[] = [];
  const r = creerRegulateur<Valeur>(optionsRegulateur<Valeur>((x) => void publie.push(x)));
  return { r, publie };
}

describe('régulateur : horloge monotone injectée (#103)', () => {
  it('le délai par défaut reste une seconde', () => {
    assert.equal(DELAI_PUBLICATION_MS, 1000);
  });

  it('recul de l\'horloge murale, puis plus d\'une seconde monotone : la proposition ordinaire part aussitôt', () => {
    const { r, publie } = banc();
    r.proposer({ v: 'a' }, '');
    assert.deepEqual(publie, [{ v: 'a' }]);
    mur -= 60_000; // l'horloge murale recule d'une minute
    mono += 1_100; // l'horloge monotone avance de 1,1 s
    r.proposer({ v: 'b' }, '');
    assert.deepEqual(publie, [{ v: 'a' }, { v: 'b' }], 'publiée synchrone, sans minuterie');
    r.arreter();
  });

  it('recul de l\'horloge murale, puis 300 ms monotones : gardée, publiée à la seconde monotone avec la dernière valeur', () => {
    const { r, publie } = banc();
    r.proposer({ v: 'a' }, '');
    mur -= 60_000;
    mono += 300;
    r.proposer({ v: 'b' }, '');
    r.proposer({ v: 'c' }, '');
    assert.deepEqual(publie, [{ v: 'a' }], 'gardée');
    mock.timers.tick(699);
    assert.deepEqual(publie, [{ v: 'a' }], 'rien avant 700 ms');
    mock.timers.tick(1);
    assert.deepEqual(publie, [{ v: 'a' }, { v: 'c' }], 'la dernière valeur proposée part à 1 s monotone');
    r.arreter();
  });

  it('recul de l\'horloge murale et changement de l\'ensemble qui attend : publié aussitôt', () => {
    const { r, publie } = banc();
    r.proposer({ v: 'a' }, '');
    mur -= 60_000;
    mono += 100;
    r.proposer({ v: 'b' }, 'projet-a/maire-1');
    assert.deepEqual(publie, [{ v: 'a' }, { v: 'b' }]);
    r.arreter();
  });

  it('sans recul : deux propositions ordinaires à 300 ms d\'écart donnent une seule publication, à 1 s, avec la dernière valeur', () => {
    const { r, publie } = banc();
    r.proposer({ v: 'a' }, '');
    mono += 300;
    mur += 300;
    r.proposer({ v: 'b' }, '');
    mono += 300;
    mur += 300;
    r.proposer({ v: 'c' }, '');
    assert.deepEqual(publie, [{ v: 'a' }]);
    mock.timers.tick(DELAI_PUBLICATION_MS);
    assert.deepEqual(publie, [{ v: 'a' }, { v: 'c' }]);
    r.arreter();
  });

  it('l\'horloge murale n\'est jamais lue et les valeurs publiées sont exactement les valeurs proposées', () => {
    const { r, publie } = banc();
    const proposees: Valeur[] = [{ v: 'a' }, { v: 'b' }, { v: 'c' }, { v: 'd' }];
    r.proposer(proposees[0]!, '');
    mur -= 60_000;
    mono += 1_100;
    r.proposer(proposees[1]!, '');
    mono += 300;
    r.proposer(proposees[2]!, '');
    r.proposer(proposees[3]!, '');
    mock.timers.tick(DELAI_PUBLICATION_MS);
    assert.deepEqual(publie, [proposees[0], proposees[1], proposees[3]]);
    assert.equal(lecturesMur.mock.callCount(), 0, '`Date.now` simulé jamais appelé');
    r.arreter();
  });

  it('arreter() ne laisse aucune minuterie : rien ne part ensuite', () => {
    const { r, publie } = banc();
    r.proposer({ v: 'a' }, '');
    mono += 100;
    r.proposer({ v: 'b' }, '');
    r.arreter();
    mock.timers.tick(5_000);
    assert.deepEqual(publie, [{ v: 'a' }]);
  });
});
