// Le coin de chaque maire, groupé par projet, et son filtre (#94, WI-6 ; BR-16, BR-18, BR-19 ; AC-14, AC-15). Fonctions pures
// extraites de web/projet-coin.ts, sans DOM. Noms factices seulement (projet-a, maire-1…).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import {
  comptesCoins,
  comptesDuCoin,
  decouperIdentite,
  etiquetteMaire,
  grouperCoins,
  lienConversationMaire,
  plusieursMaires,
  projetDuCoin,
} from '../web/projet-coin.ts';

const DEUX = [
  { id: 'projet-a', nom: 'Projet A', maires: ['maire-1', 'maire-2'] },
  { id: 'projet-b', nom: 'Projet B', maires: ['maire-3'] },
];
const IMPLICITE = [{ id: 'principal', nom: 'cockpit', maires: ['maire'] }];
const planche = { id: 'demo', titre: 'Essai', maj: 1, rev: 1 };
const note = { id: 'n1', texte: 'x', ts: 1 };

describe('projetDuCoin et comptesDuCoin : le coin d’un seul maire (comportement d’avant #94)', () => {
  it('le premier projet de la config ; `principal` sans projets', () => {
    assert.equal(projetDuCoin([{ id: 'projet-b' }, { id: 'projet-a' }]), 'projet-b');
    assert.equal(projetDuCoin([]), 'principal');
  });
  it('une planche épinglée compte 1 ; des notes seules, 0', () => {
    assert.deepEqual(comptesDuCoin(planche, 'projet-a'), ['projet-a']);
    for (const v of [null, undefined]) assert.deepEqual(comptesDuCoin(v, 'projet-a'), []);
  });
});

describe('identités et adresses', () => {
  it('plusieursMaires : au moins deux identités dans les projets de la page', () => {
    assert.equal(plusieursMaires(DEUX), true);
    assert.equal(plusieursMaires(IMPLICITE), false);
    assert.equal(plusieursMaires([{ id: 'projet-a', maires: ['maire-1'] }]), false);
    assert.equal(plusieursMaires([{ id: 'projet-a' }]), false);
  });
  it('l’étiquette `<maire> · <projet>` et l’adresse `#maire/<projet>/<maire>`, sans citation', () => {
    assert.equal(etiquetteMaire('projet-a/maire-2'), 'maire-2 · projet-a');
    assert.equal(lienConversationMaire('projet-a/maire-2'), '#maire/projet-a/maire-2');
    assert.deepEqual(decouperIdentite('projet-a/maire-2'), { identite: 'projet-a/maire-2', projet: 'projet-a', maire: 'maire-2' });
  });
  it('une identité douteuse ne donne ni étiquette ni lien', () => {
    for (const v of [undefined, null, 3, '', 'maire-1', 'a/b/c', 'Projet-A/maire-1', 'projet-a/maire-1/../x', 'citer/../x', '#maire/citer/x', 'projet-a/m\n', `a/${'b'.repeat(25)}`]) {
      assert.equal(etiquetteMaire(v), null, String(v));
      assert.equal(lienConversationMaire(v), null, String(v));
    }
  });
});

describe('grouperCoins : un titre par projet, dans l’ordre de la config (BR-16)', () => {
  const valeur = {
    rev: 4,
    coins: [
      { maire: 'projet-b/maire-3', id: 'coin-8-projet-b-maire-3', planche, notes: [], pastilles: [], autres: 0 },
      { maire: 'projet-a/maire-1', id: 'aujourdhui', planche, notes: [], pastilles: [], autres: 0 },
      { maire: 'projet-a/maire-2', id: 'coin-x', planche: null, notes: [note], pastilles: [], autres: 0 },
    ],
  };

  it('deux projets, trois maires : l’ordre de la config, pas celui des coins reçus', () => {
    const g = grouperCoins(valeur, DEUX);
    assert.deepEqual(g.map((x) => [x.projet, x.nom, x.titre]), [['projet-a', 'Projet A', true], ['projet-b', 'Projet B', true]]);
    assert.deepEqual(g[0]?.coins.map((c) => c.etiquette), ['maire-1 · projet-a', 'maire-2 · projet-a']);
    assert.deepEqual(g[1]?.coins.map((c) => c.identite), ['projet-b/maire-3']);
  });

  it('un coin vide (ni planche ni note) et un projet sans coin non vide sont omis', () => {
    const v = { rev: 1, coins: [{ maire: 'projet-a/maire-1', planche: null, notes: [] }, { maire: 'projet-b/maire-3', planche }] };
    const g = grouperCoins(v, DEUX);
    assert.deepEqual(g.map((x) => x.projet), ['projet-b']);
    assert.deepEqual(grouperCoins({ rev: 1, coins: [] }, DEUX), []);
  });

  it('un coin à identité douteuse est écarté ; un projet inconnu de la config vient après les autres', () => {
    const v = { rev: 1, coins: [{ maire: 'x', planche }, { maire: 3, planche }, null, 'z', { maire: 'projet-c/maire-9', planche }, { maire: 'projet-b/maire-3', planche }] };
    const g = grouperCoins(v, DEUX);
    assert.deepEqual(g.map((x) => x.projet), ['projet-b', 'projet-c']);
    assert.equal(g[1]?.nom, 'projet-c');
  });

  it('comptes : 1 par coin non vide, dans la puce de son projet (BR-18)', () => {
    assert.deepEqual(comptesCoins(grouperCoins(valeur, DEUX)), ['projet-a', 'projet-a', 'projet-b']);
  });

  it('un seul maire (sans `coins`) : un groupe sans titre, au premier projet, qui porte la valeur telle quelle', () => {
    const v = { rev: 1, id: 'aujourdhui', planche, notes: [], pastilles: [], autres: 0 };
    const g = grouperCoins(v, IMPLICITE);
    assert.equal(g.length, 1);
    assert.deepEqual([g[0]?.projet, g[0]?.titre], ['principal', false]);
    assert.equal(g[0]?.coins[0]?.coin, v);
    assert.equal(g[0]?.coins[0]?.identite, null);
    assert.deepEqual(comptesCoins(g), ['principal'], 'règle d’avant : la planche épinglée compte 1');
    const seul = grouperCoins({ rev: 1, id: 'a', planche: null, notes: [note] }, IMPLICITE);
    assert.deepEqual(comptesCoins(seul), [], 'des notes seules ne comptent pas, comme avant');
  });

  it('une valeur d’erreur, absente ou non objet : pas de coin à plusieurs maires', () => {
    assert.deepEqual(grouperCoins(undefined, DEUX), []);
    assert.deepEqual(grouperCoins('x', DEUX), []);
    assert.deepEqual(grouperCoins([], DEUX), []);
    assert.equal(grouperCoins({ rev: 1, erreur: 'e' }, IMPLICITE)[0]?.coins[0]?.coin.planche, undefined);
  });

  it('filtre Projet B : seul le groupe de ce projet reste (le filtre du cœur juge `projet`)', () => {
    const g = grouperCoins(valeur, DEUX).filter((x) => x.projet === 'projet-b');
    assert.deepEqual(g.flatMap((x) => x.coins.map((c) => c.identite)), ['projet-b/maire-3']);
  });
});

describe('coin.tsx : branchement du filtre, sans changer l’ordre des hooks, et lien de « Répondre » (BR-19)', () => {
  const src = readFileSync(new URL('../web/coin.tsx', import.meta.url), 'utf8');

  it('le contributeur `planches.coin` est déclaré et le filtre lu avant le premier retour de `Coin`', () => {
    const coin = src.slice(src.indexOf('export function Coin'), src.indexOf('function CoinMaire'));
    const premierRetour = coin.indexOf('return null');
    assert.ok(premierRetour > 0);
    for (const appel of ["useComptesProjet('planches.coin'", 'useFiltreProjet()', 'useProjets()']) {
      const i = coin.indexOf(appel);
      assert.ok(i > 0 && i < premierRetour, `${appel} avant le premier retour`);
    }
  });

  it('chaque coin est un composant à crochets propres, avant son premier retour', () => {
    const maire = src.slice(src.indexOf('function CoinMaire'));
    const premierRetour = maire.indexOf('return null');
    for (const appel of ['useAccroche()', 'useLot(', 'useRef<', 'useEffect(']) {
      const i = maire.indexOf(appel);
      assert.ok(i > 0 && i < premierRetour, `${appel} avant le premier retour`);
    }
  });

  it('plusieurs maires : « Répondre » (citation) est retirée ; sinon la conversation du maire du coin, sans citation', () => {
    assert.match(src, /!plusieurs \? \(\s*<a href=\{lienRepondreNote\(n\)\}>Répondre<\/a>/);
    assert.match(src, /lienConversationMaire\(c\.identite\)/);
    assert.equal((src.match(/lienRepondreNote/g) ?? []).length, 2, 'import + un seul usage, réservé à un seul maire');
    assert.doesNotMatch(src, /maire\/citer/);
  });
});
