// La sous-clé `voix.micro` par maire (gc-cockpit#135, `maire` 0.24.0) : REQ-001, REQ-002, REQ-003, OQ-001, OQ-002. Tout est factice : `projet-a`, `maire-1`, `maire-2`,
// chemin d'exemple `/srv/maire-1/gabarit-vocal.md`. Aucune valeur de config ne doit figurer dans un message de refus. Aucun délai : rien ne s'attend ici.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Maire, type ConfigMaire } from '../maire.ts';
import { FIN_TOUR_DEFAUT_MS, FIN_TOUR_MAX_MS, FIN_TOUR_MIN_MS, finTourAdmis } from '../regles-micro.ts';
import { lireVoix } from '../voix-cle.ts';

const CHEMIN = '/srv/maire-1/gabarit-vocal.md';
const NOM = '`voix` du maire projet-a/maire-1';
const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';

// L'erreur de chargement d'un `micro` fautif ; échoue si la valeur est acceptée.
const refus = (v: unknown): Error => {
  try {
    lireVoix({ gabarit: CHEMIN, micro: v }, NOM);
  } catch (e) {
    return e as Error;
  }
  throw new Error(`accepté : ${JSON.stringify(v)}`);
};

describe('regles-micro : les bornes (OQ-001)', () => {
  it('500 à 5000 inclus, défaut 1500 dans les bornes', () => {
    assert.equal(FIN_TOUR_MIN_MS, 500);
    assert.equal(FIN_TOUR_MAX_MS, 5000);
    assert.equal(FIN_TOUR_DEFAUT_MS, 1500);
    assert.equal(finTourAdmis(FIN_TOUR_DEFAUT_MS), true);
  });

  it('`finTourAdmis` : les deux bornes admises, un cran dehors refusé, jamais un non-entier ni un non-nombre', () => {
    assert.equal(finTourAdmis(500), true);
    assert.equal(finTourAdmis(5000), true);
    for (const v of [499, 5001, 0, -1, 1500.5, NaN, Infinity, '1500', null, undefined, true, [1500], {}]) assert.equal(finTourAdmis(v), false, String(v));
  });
});

describe('lireVoix : la sous-clé `micro` (REQ-001, OQ-001)', () => {
  it('absente et `false` : aucun champ `micro`, l’objet de 0.23.2 ; `false` vaut absent', () => {
    assert.deepEqual(lireVoix({ gabarit: CHEMIN }), { gabarit: CHEMIN });
    const faux = lireVoix({ gabarit: CHEMIN, micro: false })!;
    assert.deepEqual(faux, { gabarit: CHEMIN });
    assert.equal('micro' in faux, false);
  });

  it('`true` : le délai par défaut ; `{ fin_tour_ms }` : cette valeur, aux deux bornes comprises', () => {
    assert.deepEqual(lireVoix({ gabarit: CHEMIN, micro: true }), { gabarit: CHEMIN, micro: FIN_TOUR_DEFAUT_MS });
    assert.equal(lireVoix({ gabarit: CHEMIN, micro: { fin_tour_ms: 2000 } })!.micro, 2000);
    assert.equal(lireVoix({ gabarit: CHEMIN, micro: { fin_tour_ms: FIN_TOUR_MIN_MS } })!.micro, FIN_TOUR_MIN_MS);
    assert.equal(lireVoix({ gabarit: CHEMIN, micro: { fin_tour_ms: FIN_TOUR_MAX_MS } })!.micro, FIN_TOUR_MAX_MS);
  });

  // [nom du cas, valeur de `micro`, message exact après le nom de la clé]
  const cas: [string, unknown, string][] = [
    ['un texte', 'temoin-micro', ': micro doit valoir true, false ou { fin_tour_ms }'],
    ['un nombre', 1500, ': micro doit valoir true, false ou { fin_tour_ms }'],
    ['null', null, ': micro doit valoir true, false ou { fin_tour_ms }'],
    ['un tableau', [1500], ': micro doit valoir true, false ou { fin_tour_ms }'],
    ['un champ en trop', { fin_tour_ms: 1500, temoin: 1 }, ': micro ne porte que le champ fin_tour_ms'],
    ['un seul champ, mais pas le bon', { temoin: 1500 }, ': micro ne porte que le champ fin_tour_ms'],
    ['un objet vide', {}, ': fin_tour_ms doit être un entier de 500 à 5000 millisecondes'],
    ['sous la borne', { fin_tour_ms: 499 }, ': fin_tour_ms doit être un entier de 500 à 5000 millisecondes'],
    ['au-dessus de la borne', { fin_tour_ms: 5001 }, ': fin_tour_ms doit être un entier de 500 à 5000 millisecondes'],
    ['zéro', { fin_tour_ms: 0 }, ': fin_tour_ms doit être un entier de 500 à 5000 millisecondes'],
    ['un non-entier', { fin_tour_ms: 1500.5 }, ': fin_tour_ms doit être un entier de 500 à 5000 millisecondes'],
    ['une chaîne', { fin_tour_ms: '1500' }, ': fin_tour_ms doit être un entier de 500 à 5000 millisecondes'],
    ['NaN', { fin_tour_ms: NaN }, ': fin_tour_ms doit être un entier de 500 à 5000 millisecondes'],
  ];
  for (const [nom, v, fin] of cas) {
    it(`refusé : ${nom}, au chargement, par le texte exact, sans la valeur`, () => {
      const e = refus(v);
      assert.equal(e.message, `${NOM} ${fin}`);
      assert.doesNotMatch(e.message, /temoin|1500|499|5001/);
    });
  }

  it('hors bornes : refusé, jamais ramené aux bornes en silence', () => {
    for (const ms of [0, 1, 499, 5001, 60_000]) assert.throws(() => lireVoix({ gabarit: CHEMIN, micro: { fin_tour_ms: ms } }, NOM), /fin_tour_ms doit être un entier de 500 à 5000 millisecondes$/, String(ms));
  });

  it('`micro` sans `gabarit` : la règle « le champ gabarit est requis » passe avant toute lecture de `micro`', () => {
    for (const micro of [true, { fin_tour_ms: 1500 }, 'temoin-micro', { fin_tour_ms: 7 }]) {
      assert.throws(() => lireVoix({ micro }, NOM), (e: Error) => e.message === `${NOM} : le champ gabarit est requis`, JSON.stringify(micro));
    }
  });

  it('`micro` et `distantes` sont indépendantes : chacune sans l’autre, puis ensemble', () => {
    assert.deepEqual(lireVoix({ gabarit: CHEMIN, distantes: true }), { gabarit: CHEMIN, distantes: true });
    assert.deepEqual(lireVoix({ gabarit: CHEMIN, micro: true }), { gabarit: CHEMIN, micro: FIN_TOUR_DEFAUT_MS });
    assert.deepEqual(lireVoix({ gabarit: CHEMIN, distantes: true, micro: { fin_tour_ms: 800 } }), { gabarit: CHEMIN, distantes: true, micro: 800 });
    assert.throws(() => lireVoix({ gabarit: CHEMIN, distantes: true, micro: 7 }, NOM), (e: Error) => e.message === `${NOM} : micro doit valoir true, false ou { fin_tour_ms }`);
  });

  it('le texte d’un refus ne porte jamais la valeur reçue (témoin dans chaque forme refusée)', () => {
    for (const v of ['temoin-micro', { temoin: 'temoin-micro' }, { fin_tour_ms: 'temoin-micro' }, ['temoin-micro']]) {
      const e = refus(v);
      assert.doesNotMatch(e.message, /temoin/, JSON.stringify(v));
    }
  });
});

const sortie = { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined };
const cfg = (voix: unknown): ConfigMaire => ({ api: 'http://127.0.0.1:1', city: 'essai', modele: 'mayor', tmux: '/nulle/part', crochets: '/nulle/part', transcripts: '/nulle/part', ...(voix === undefined ? {} : { voix }) });
const maire = (voix: unknown, identite = M1) => new Maire(cfg(voix), sortie, '', undefined, { identite });
// `now` (horloge du serveur) et `e` (clé de session tirée à la construction) diffèrent d'une instance à l'autre.
const sansHorloge = (e: Record<string, unknown>) => JSON.stringify({ ...e, now: 0, e: '' });

describe('la vue publiée : `appel_micro` (REQ-003, OQ-002)', () => {
  it('clé absente, `{ gabarit }` et `micro: false` : l’objet de 0.23.2, sans `appel_micro`', () => {
    const [sans, avecGabarit, faux] = [maire(undefined).etat(), maire({ gabarit: CHEMIN }).etat(), maire({ gabarit: CHEMIN, micro: false }).etat()];
    assert.equal(sansHorloge(avecGabarit), sansHorloge(faux));
    for (const e of [sans, avecGabarit, faux]) assert.equal('appel_micro' in e, false);
    assert.equal('appel_permis' in sans, false);
  });

  it('`micro: true` : le délai par défaut, entier ; `{ fin_tour_ms }` : ce délai ; le reste de la vue inchangé', () => {
    const avant = Object.keys(maire({ gabarit: CHEMIN }).etat());
    const allume = maire({ gabarit: CHEMIN, micro: true }).etat();
    assert.equal(allume.appel_micro, FIN_TOUR_DEFAUT_MS);
    assert.equal(maire({ gabarit: CHEMIN, micro: { fin_tour_ms: 2500 } }).etat().appel_micro, 2500);
    assert.deepEqual(Object.keys(allume).filter((k) => k !== 'appel_micro'), avant);
    assert.equal(allume.appel_permis, true);
  });

  it('`appel_micro` est indépendant d’`appel_distantes`', () => {
    const [a, b] = [maire({ gabarit: CHEMIN, distantes: true }).etat(), maire({ gabarit: CHEMIN, micro: true }).etat()];
    assert.equal(a.appel_distantes, true);
    assert.equal('appel_micro' in a, false);
    assert.equal(b.appel_micro, FIN_TOUR_DEFAUT_MS);
    assert.equal('appel_distantes' in b, false);
  });

  it('deux maires, puis la config inversée : seul le maire allumé porte le délai', () => {
    const [a1, a2] = [maire({ gabarit: CHEMIN, micro: { fin_tour_ms: 900 } }, M1).etat(), maire({ gabarit: CHEMIN }, M2).etat()];
    assert.equal(a1.appel_micro, 900);
    assert.equal('appel_micro' in a2, false);
    const [b1, b2] = [maire({ gabarit: CHEMIN }, M1).etat(), maire({ gabarit: CHEMIN, micro: true }, M2).etat()];
    assert.equal('appel_micro' in b1, false);
    assert.equal(b2.appel_micro, FIN_TOUR_DEFAUT_MS);
  });

  it('le constructeur refuse un `micro` fautif : le module ne démarre pas, le message nomme le maire et jamais la valeur', () => {
    assert.throws(() => maire({ gabarit: CHEMIN, micro: 'temoin-micro' }), (e: Error) => e.message === `${NOM} : micro doit valoir true, false ou { fin_tour_ms }`);
  });
});
