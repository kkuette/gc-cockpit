// Les voix distantes du navigateur, réglage par maire (gc-cockpit#126, `maire` 0.23.1) : E-40 à E-46, sans Vite ni cœur. Une fausse synthèse et une
// fausse horloge ; aucune attente réelle. Noms factices seulement : `projet-a`, `maire-1`, `maire-2`, `voix-a`, `voix-b`, `/srv/maire-1/gabarit-vocal.md`.
// LIMITE dite : une fausse synthèse ne parle pas. Qu'une voix distante parle, sa qualité et sa latence se jugent à l'oreille, pas ici.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Maire, type ConfigMaire } from '../maire.ts';
import { lireVoix } from '../voix-cle.ts';
import { creerAppel, NOM_VOIX_MAX, nomVoix, texteVoix } from '../web/appel-etat.ts';
import { appelDistantes } from '../web/appel-vue.ts';
import { ATTENTE_VOIX_MS, choisirVoix, creerLecteur, estDistante, type VoixDispo } from '../web/voix.ts';
import { fausseHorloge, fausseSynthese, tour, voixFr } from './fixtures-voix.ts';

const CHEMIN = '/srv/maire-1/gabarit-vocal.md';
const NOM = '`voix` du maire projet-a/maire-1';
const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';

const v = (id: string, lang: string, local = true, defaut = false): VoixDispo => voixFr({ id, nom: id, lang, local, defaut });

describe('E-40 : `lireVoix` et le champ `distantes` (REQ-001)', () => {
  it('absent et `false` rendent exactement `{ gabarit }` ; `true` rend `{ gabarit, distantes: true }`', () => {
    assert.deepEqual(lireVoix({ gabarit: CHEMIN }), { gabarit: CHEMIN });
    const faux = lireVoix({ gabarit: CHEMIN, distantes: false })!;
    assert.deepEqual(faux, { gabarit: CHEMIN });
    assert.equal('distantes' in faux, false);
    assert.deepEqual(lireVoix({ gabarit: CHEMIN, distantes: true }), { gabarit: CHEMIN, distantes: true });
  });

  for (const [nom, valeur] of [['une chaîne', 'true'], ['un nombre 1', 1], ['un nombre 0', 0], ['null', null], ['un objet', {}], ['un tableau', [true]]] as const) {
    it(`refusé : distantes est ${nom}`, () => {
      assert.throws(
        () => lireVoix({ gabarit: CHEMIN, distantes: valeur }, NOM),
        (e: Error) => e.message === `${NOM} : distantes doit être un booléen`,
      );
    });
  }

  it('`distantes` seul : le champ gabarit reste requis ; un autre champ : refus qui nomme les deux champs admis', () => {
    assert.throws(() => lireVoix({ distantes: true }, NOM), (e: Error) => e.message.endsWith(': le champ gabarit est requis'));
    assert.throws(() => lireVoix({ gabarit: CHEMIN, autre: 1 }, NOM), (e: Error) => e.message.endsWith('ne porte que les champs gabarit, distantes et micro'));
  });

  it('le message ne recopie ni la valeur ni un champ reçu (témoin)', () => {
    for (const x of [{ gabarit: CHEMIN, distantes: 'temoin-valeur-secrete' }, { gabarit: CHEMIN, 'temoin-champ': 1 }]) {
      assert.throws(() => lireVoix(x, NOM), (e: Error) => !/temoin|\/srv/.test(e.message), JSON.stringify(x));
    }
  });

  it('le constructeur refuse un `distantes` fautif : le module ne démarre pas', () => {
    assert.throws(() => new Maire(cfg({ gabarit: CHEMIN, distantes: 'x' }), sortie, '', undefined, { identite: M1 }), (e: Error) => e.message === `${NOM} : distantes doit être un booléen`);
  });
});

const sortie = { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined };
const cfg = (voix: unknown): ConfigMaire => ({ api: 'http://127.0.0.1:1', city: 'essai', modele: 'mayor', tmux: '/nulle/part', crochets: '/nulle/part', transcripts: '/nulle/part', ...(voix === undefined ? {} : { voix }) });
const maire = (voix: unknown, identite = M1) => new Maire(cfg(voix), sortie, '', undefined, { identite });
// `now` (horloge du serveur) et `e` (clé de session tirée à la construction) diffèrent d'une instance à l'autre.
const sansHorloge = (e: Record<string, unknown>) => JSON.stringify({ ...e, now: 0, e: '' });

describe('E-41 : la vue publiée (REQ-003, REQ-014)', () => {
  it('clé absente, `{ gabarit }` et `distantes: false` : l’objet de 0.23.0, sans `appel_distantes`', () => {
    const sans = maire(undefined).etat();
    const avecGabarit = maire({ gabarit: CHEMIN }).etat();
    const faux = maire({ gabarit: CHEMIN, distantes: false }).etat();
    assert.equal(sansHorloge(avecGabarit), sansHorloge(faux));
    for (const e of [sans, avecGabarit, faux]) assert.equal('appel_distantes' in e, false);
    assert.equal(avecGabarit.appel_permis, true);
    assert.equal('appel_permis' in sans, false);
  });

  it('`distantes: true` : `appel_permis: true` puis `appel_distantes: true` juste après, le reste inchangé', () => {
    const avant = Object.keys(maire({ gabarit: CHEMIN }).etat());
    const allume = Object.keys(maire({ gabarit: CHEMIN, distantes: true }).etat());
    const i = allume.indexOf('appel_permis');
    assert.ok(i >= 0);
    assert.equal(allume[i + 1], 'appel_distantes');
    assert.deepEqual(allume.filter((k) => k !== 'appel_distantes'), avant);
    assert.equal(maire({ gabarit: CHEMIN, distantes: true }).etat().appel_distantes, true);
  });

  it('deux maires, puis la config inversée : seul le maire allumé porte le booléen', () => {
    const [a1, a2] = [maire({ gabarit: CHEMIN, distantes: true }, M1).etat(), maire({ gabarit: CHEMIN }, M2).etat()];
    assert.equal(a1.appel_distantes, true);
    assert.equal('appel_distantes' in a2, false);
    const [b1, b2] = [maire({ gabarit: CHEMIN }, M1).etat(), maire({ gabarit: CHEMIN, distantes: true }, M2).etat()];
    assert.equal('appel_distantes' in b1, false);
    assert.equal(b2.appel_distantes, true);
  });
});

describe('E-42 : `appelDistantes`, la lecture stricte de la page (REQ-004)', () => {
  it('vrai seulement pour `appel_permis: true` et `appel_distantes: true`', () => {
    assert.equal(appelDistantes({ appel_permis: true, appel_distantes: true }), true);
    for (const d of [1, 'true', {}, [true], null, undefined, false]) assert.equal(appelDistantes({ appel_permis: true, appel_distantes: d }), false, String(d));
    assert.equal(appelDistantes({ appel_permis: true }), false);
    assert.equal(appelDistantes({ appel_distantes: true }), false, 'sans `appel_permis`, jamais');
    assert.equal(appelDistantes({ appel_permis: 'true', appel_distantes: true }), false);
  });
});

describe('E-43 : `choisirVoix` à deux réglages (REQ-005, REQ-006)', () => {
  it('éteint : la liste d’aujourd’hui, jamais une voix distante, même par défaut', () => {
    const liste = [v('a', 'fr-CA', false), v('b', 'fr-FR', true), v('c', 'fr-FR', false, true)];
    assert.equal(choisirVoix(liste)!.id, 'b');
    assert.equal(choisirVoix(liste, false)!.id, 'b');
    assert.equal(choisirVoix([v('c', 'fr-FR', false, true)]), null);
  });

  it('allumé, ligne 1 : la voix française par défaut gagne, locale ou non', () => {
    assert.equal(choisirVoix([v('b', 'fr-FR', true), v('d', 'fr-CA', false, true), v('c', 'fr-FR', false)], true)!.id, 'd');
    assert.equal(choisirVoix([v('b', 'fr-FR', true, true), v('c', 'fr-FR', false)], true)!.id, 'b');
  });

  it('allumé, ligne 2 : sans défaut, `fr-FR` distante avant `fr-FR` locale', () => {
    assert.equal(choisirVoix([v('b', 'fr-FR', true), v('c', 'fr-FR', false)], true)!.id, 'c');
  });

  it('allumé, ligne 3 : sans `fr-FR` distante, `fr-FR` locale avant une autre langue française', () => {
    assert.equal(choisirVoix([v('a', 'fr-CA', false), v('b', 'fr-FR', true)], true)!.id, 'b');
  });

  it('allumé, ligne 4 : sinon la première voix française de la liste, dans l’ordre du navigateur', () => {
    assert.equal(choisirVoix([v('a', 'fr-CA', false), v('b', 'fr-BE', true)], true)!.id, 'a');
  });

  it('allumé : une voix par défaut qui n’est pas française ne compte pas ; aucune voix française : null', () => {
    assert.equal(choisirVoix([v('x', 'en-US', true, true), v('b', 'fr-CA', false)], true)!.id, 'b');
    assert.equal(choisirVoix([v('x', 'en-US', true, true), v('y', 'de-DE', false)], true), null);
    assert.equal(choisirVoix([], true), null);
  });

  it('allumé : un `defaut` qui n’est pas exactement vrai n’est pas un défaut', () => {
    const presque = { ...v('a', 'fr-CA', false), defaut: 'oui' as unknown as boolean };
    assert.equal(choisirVoix([presque, v('b', 'fr-FR', false)], true)!.id, 'b');
  });

  it('un second argument qui n’est pas exactement `true` vaut éteint', () => {
    const liste = [v('distante', 'fr-FR', false)];
    for (const x of [1, 'true', {}, [true]]) assert.equal(choisirVoix(liste, x as unknown as boolean), null, String(x));
    assert.equal(choisirVoix(liste, true)!.id, 'distante');
  });

  it('`estDistante` : seul `local === true` est local', () => {
    assert.equal(estDistante(v('a', 'fr-FR', true)), false);
    assert.equal(estDistante(v('a', 'fr-FR', false)), true);
    assert.equal(estDistante({ ...v('a', 'fr-FR'), local: 1 as unknown as boolean }), true);
    assert.equal(estDistante({ ...v('a', 'fr-FR'), local: undefined as unknown as boolean }), true);
  });
});

describe('E-44 : l’état des voix pour un réglage donné, sur un même lecteur (REQ-007)', () => {
  it('une seule voix distante : éteint `sans-voix-locale`, allumé `prete`, en même temps', () => {
    const h = fausseHorloge();
    const l = creerLecteur({ synthese: fausseSynthese([v('voix-b', 'fr-FR', false)]), horloge: h });
    assert.equal(l.etat(), 'attente');
    assert.equal(l.etat(true), 'prete', 'une voix admise n’attend pas');
    h.avancer(ATTENTE_VOIX_MS);
    assert.equal(l.etat(), 'sans-voix-locale');
    assert.equal(l.etat(false), 'sans-voix-locale');
    assert.equal(l.etat(true), 'prete');
    assert.equal(l.etat(), 'sans-voix-locale', 'demander l’état allumé ne change rien pour le suivant');
  });

  it('aucune voix française : `sans-voix-francaise` allumé, `sans-voix-locale` éteint, `attente` des deux avant 3 s', () => {
    const h = fausseHorloge();
    const l = creerLecteur({ synthese: fausseSynthese([v('x', 'en-US')]), horloge: h });
    h.avancer(ATTENTE_VOIX_MS - 1);
    assert.deepEqual([l.etat(false), l.etat(true)], ['attente', 'attente']);
    h.avancer(1);
    assert.equal(l.etat(false), 'sans-voix-locale');
    assert.equal(l.etat(true), 'sans-voix-francaise');
  });

  it('sans synthèse : `sans-synthese` pour les deux réglages', () => {
    const l = creerLecteur({ synthese: null, horloge: fausseHorloge() });
    assert.deepEqual([l.etat(false), l.etat(true)], ['sans-synthese', 'sans-synthese']);
  });
});

describe('E-45 : le réglage suit l’appel ouvert (REQ-008)', () => {
  const monde = () => {
    const h = fausseHorloge();
    const s = fausseSynthese([v('voix-b', 'fr-FR', false)]);
    const appel = creerAppel({ synthese: s, horloge: h });
    return { s, appel };
  };

  it('bascule entre un maire allumé et un maire éteint, aller et retour, fermeture, envoi vocal', () => {
    const { s, appel } = monde();
    appel.ouvrir(M1, true);
    assert.equal(appel.distantes(), true);
    appel.lecteur.ouvrir([], 'e1');
    appel.lecteur.recevoir([tour(1, 'Bonjour.')]);
    assert.equal(s.enonces.length, 1);
    assert.equal(s.dernier().voix.id, 'voix-b');
    s.dernier().e.fin();

    // Un énoncé de maire-1 encore en cours quand maire-2 s'ouvre : la voix est coupée, ses événements tardifs ne font plus rien.
    appel.lecteur.recevoir([tour(2, 'Encore une phrase.')]);
    assert.equal(s.enonces.length, 2);
    const tardif = s.dernier();
    const avantBascule = s.enonces.length;
    appel.ouvrir(M2);
    assert.equal(s.journal.at(-2), 'couper');
    assert.equal(appel.distantes(), false);
    tardif.e.fin();
    tardif.e.erreur();
    appel.lecteur.ouvrir([], 'e2');
    appel.lecteur.recevoir([tour(1, 'Salut.', { e: 'e2' })]);
    assert.equal(s.enonces.length, avantBascule, 'aucun énoncé après la bascule : maire-2 n’admet pas la voix distante');
    assert.equal(appel.lecteur.voix(), null);

    appel.ouvrir(M1, true);
    assert.equal(appel.distantes(), true);
    appel.lecteur.ouvrir([], 'e1');
    appel.lecteur.recevoir([tour(3, 'Retour.')]);
    assert.equal(s.enonces.length, avantBascule + 1);
    assert.equal(s.dernier().voix.id, 'voix-b');
    s.dernier().e.fin();

    // Un envoi vocal coupe le lecteur à chaque message : le réglage de l'appel ouvert survit.
    appel.envoi();
    assert.equal(appel.distantes(), true);
    appel.lecteur.recevoir([tour(4, 'Après envoi.')]);
    assert.equal(s.dernier().voix.id, 'voix-b');
    assert.equal(s.enonces.length, avantBascule + 2);

    appel.fermer();
    assert.equal(appel.distantes(), false);
    assert.equal(appel.lecteur.voix(), null);
  });

  it('un réglage qui n’est pas exactement `true` ouvre l’appel éteint', () => {
    const { s, appel } = monde();
    for (const x of [1, 'true']) {
      appel.fermer();
      appel.ouvrir(M1, x as unknown as boolean);
      assert.equal(appel.distantes(), false, String(x));
    }
    appel.lecteur.ouvrir([], 'e1');
    appel.lecteur.recevoir([tour(1, 'Bonjour.')]);
    assert.equal(s.enonces.length, 0);
  });

  it('ouvrir deux fois le même maire ne change pas le réglage ; fermer un autre maire non plus', () => {
    const { appel } = monde();
    appel.ouvrir(M1, true);
    appel.ouvrir(M1, false);
    assert.equal(appel.distantes(), true, 'même clé : rien n’a changé');
    appel.fermer(M2);
    assert.equal(appel.distantes(), true);
  });
});

describe('E-46 : le nom et le texte de la voix (REQ-010)', () => {
  it('une voix locale : « voix : voix-a », sans « distante »', () => {
    assert.equal(texteVoix(v('voix-a', 'fr-FR', true)), 'voix : voix-a');
  });

  it('une voix distante : dit ce qui part et chez qui', () => {
    assert.equal(texteVoix(v('voix-b', 'fr-FR', false)), 'voix : voix-b (distante : le texte des réponses part chez l’éditeur du navigateur)');
  });

  it('aucune voix : « aucune voix »', () => assert.equal(texteVoix(null), 'aucune voix'));

  it('un nom de 500 caractères : 60 points de code et « … »', () => {
    const n = nomVoix('a'.repeat(500));
    assert.equal(n, `${'a'.repeat(NOM_VOIX_MAX)}…`);
    assert.equal(Array.from(nomVoix('😀'.repeat(500))).length, NOM_VOIX_MAX + 1, 'compté en points de code, jamais coupé au milieu d’une paire');
  });

  it('contrôle, format, séparateurs de ligne et de paragraphe sont retirés ; les blancs sont réduits', () => {
    assert.equal(nomVoix('voix‮-a​\x07  '), 'voix-a');
    assert.equal(nomVoix('  voix   a  '), 'voix a');
  });

  it('un nom fait seulement de ces caractères : « sans nom »', () => {
    assert.equal(nomVoix('‮​\x07 '), 'sans nom');
    assert.equal(nomVoix('   '), 'sans nom');
    assert.equal(texteVoix(v('', 'fr-FR', true)), 'voix : sans nom');
  });
});
