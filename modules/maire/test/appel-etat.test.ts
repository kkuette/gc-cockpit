// L'état du mode appel de l'onglet et la mesure du délai avant la voix (gc-cockpit#121 étape 1, E-25 et E-26, REQ-015, REQ-019, REQ-024),
// avec une fausse synthèse et une fausse horloge. Aucune commande n'existe ici : l'état ne peut rien envoyer au serveur. Noms factices seulement.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { creerAppel, creerMesures, MESURES_GARDEES, texteMesure } from '../web/appel-etat.ts';
import { fausseHorloge, fausseSynthese, tour } from './fixtures-voix.ts';

const M1 = 'projet-a/maire-1';
const M3 = 'projet-b/maire-3';

const monde = () => {
  const h = fausseHorloge();
  const s = fausseSynthese();
  const pagehide: (() => void)[] = [];
  let poses = 0;
  const appel = creerAppel({
    synthese: s,
    horloge: h,
    surPageHide: (f) => {
      poses++;
      pagehide.push(f);
      return () => void pagehide.splice(pagehide.indexOf(f), 1);
    },
  });
  return { h, s, appel, pagehide, poses: () => poses };
};

describe('état du mode appel (E-25, REQ-015, REQ-019)', () => {
  it('au départ fermé ; ouvrir pose la clé du maire et prévient ; ouvrir deux fois ne change rien', () => {
    const { appel } = monde();
    assert.deepEqual(appel.lire(), { ouvert: null });
    let n = 0;
    appel.abonner(() => n++);
    appel.ouvrir(M1);
    assert.deepEqual(appel.lire(), { ouvert: M1 });
    const instantane = appel.lire();
    appel.ouvrir(M1);
    assert.equal(appel.lire(), instantane, 'même référence : rien n’a changé');
    assert.equal(n, 1);
  });

  it('un seul maire à la fois : en ouvrir un second ferme le premier et coupe sa voix', () => {
    const { appel, s } = monde();
    appel.ouvrir(M1);
    assert.deepEqual(s.journal, [], 'ouvrir ne touche pas à la synthèse');
    appel.ouvrir(M3);
    assert.deepEqual(appel.lire(), { ouvert: M3 });
    assert.deepEqual(s.journal, ['couper', 'reprendre']);
  });

  it('fermer coupe la voix ; fermer un autre maire ou un mode fermé ne coupe rien', () => {
    const { appel, s } = monde();
    appel.fermer();
    appel.ouvrir(M1);
    appel.fermer(M3);
    assert.deepEqual(appel.lire(), { ouvert: M1 });
    assert.equal(s.journal.length, 0);
    appel.fermer(M1);
    assert.deepEqual(appel.lire(), { ouvert: null });
    assert.deepEqual(s.journal, ['couper', 'reprendre']);
    s.journal.length = 0;
    appel.fermer();
    assert.equal(s.journal.length, 0);
  });

  it('fermer sans clé ferme le maire ouvert (démontage de la vue)', () => {
    const { appel } = monde();
    appel.ouvrir(M1);
    appel.fermer();
    assert.deepEqual(appel.lire(), { ouvert: null });
  });

  it('pagehide coupe la voix ; l’écouteur est posé à la première ouverture, une seule fois', () => {
    const { appel, s, pagehide, poses } = monde();
    assert.equal(poses(), 0);
    appel.ouvrir(M1);
    appel.ouvrir(M3);
    assert.equal(poses(), 1);
    s.journal.length = 0;
    pagehide[0]!();
    assert.deepEqual(s.journal, ['couper', 'reprendre']);
  });

  it('envoyer un nouveau message en mode appel coupe la voix et ouvre une mesure', () => {
    const { appel, s, h } = monde();
    appel.ouvrir(M1);
    appel.lecteur.ouvrir([], 'e1');
    appel.lecteur.recevoir([tour(1, 'Une. Deux.')]);
    assert.equal(s.enonces.length, 1);
    s.journal.length = 0;
    appel.envoi();
    assert.deepEqual(s.journal, ['couper', 'reprendre']);
    h.avancer(10);
    s.enonces[0]!.e.fin(); // tardif : ignoré
    assert.equal(s.enonces.length, 1);
  });

  it('un cycle complet n’appelle aucune commande : le module n’en reçoit aucune et n’en connaît aucune', () => {
    const { appel } = monde();
    appel.ouvrir(M1);
    appel.envoi();
    appel.mesures.remis();
    appel.fermer(M1);
    const source = readFileSync(new URL('../web/appel-etat.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /commande|fetch\(|WebSocket|XMLHttpRequest/);
  });

  it('rien n’est écrit dans le stockage du navigateur, ni lu', () => {
    const source = readFileSync(new URL('../web/appel-etat.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /localStorage|sessionStorage|indexedDB|document\.cookie/);
    const g = globalThis as Record<string, unknown>;
    const avant = ['localStorage', 'sessionStorage'].map((k) => k in g);
    const { appel } = monde();
    appel.ouvrir(M1);
    appel.fermer();
    assert.deepEqual(['localStorage', 'sessionStorage'].map((k) => k in g), avant);
  });
});

describe('mesure du délai avant la voix (E-26, REQ-024)', () => {
  // Un cycle : envoi à 0, remise à 0,2 s, premier bloc à 1,5 s, début de la voix à 1,8 s.
  const cycle = (h: ReturnType<typeof fausseHorloge>, m: ReturnType<typeof creerMesures>, t = [200, 1300, 300]) => {
    m.debuterMesure();
    h.avancer(t[0]!);
    m.remis();
    h.avancer(t[1]!);
    m.bloc(2);
    h.avancer(t[2]!);
    m.voix();
  };

  it('0 ; 0,2 ; 1,5 ; 1,8 s : « 1,8 s (envoi → remise 0,2 · remise → bloc 1,3 · bloc → voix 0,3) »', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    cycle(h, m);
    assert.equal(texteMesure(m.derniere()!), '1,8 s (envoi → remise 0,2 · remise → bloc 1,3 · bloc → voix 0,3)');
    assert.deepEqual(m.derniere(), { total: 1800, envoiRemise: 200, remiseBloc: 1300, blocVoix: 300, sansVoix: false });
  });

  it('le cycle réel : lecteur et mesures reliés, la voix commence au début du premier énoncé', () => {
    const h = fausseHorloge();
    const s = fausseSynthese();
    const appel = creerAppel({ synthese: s, horloge: h });
    appel.ouvrir(M1);
    appel.lecteur.ouvrir([], 'e1');
    appel.envoi();
    h.avancer(200);
    appel.mesures.remis();
    h.avancer(1300);
    appel.lecteur.recevoir([tour(1, 'Bonjour. À toi.')]);
    assert.equal(appel.mesures.derniere(), null, 'la voix n’a pas commencé');
    h.avancer(300);
    s.dernier().e.debut();
    assert.equal(texteMesure(appel.mesures.derniere()!), '1,8 s (envoi → remise 0,2 · remise → bloc 1,3 · bloc → voix 0,3)');
    s.dernier().e.fin();
    s.dernier().e.debut(); // le deuxième énoncé : aucune seconde mesure
    assert.equal(appel.mesures.liste().length, 1);
  });

  it('25 mesures : 20 gardées, les plus récentes ; la liste change de référence à chaque mesure', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    let n = 0;
    m.abonner(() => n++);
    const avant = m.liste();
    for (let i = 0; i < 25; i++) cycle(h, m, [100, 100 * (i + 1), 100]);
    assert.equal(MESURES_GARDEES, 20);
    assert.equal(m.liste().length, 20);
    assert.notEqual(m.liste(), avant);
    assert.equal(n, 25);
    assert.equal(m.liste()[0]!.remiseBloc, 600, 'la sixième mesure est la plus ancienne gardée');
  });

  it('texteCopie : vingt lignes de nombres seulement, quatre champs, virgule décimale, sans en-tête', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    for (let i = 0; i < 25; i++) cycle(h, m);
    const texte = m.texteCopie();
    assert.match(texte, /^[0-9,\t\n]+$/);
    const lignes = texte.split('\n');
    assert.equal(lignes.length, 20);
    for (const l of lignes) assert.equal(l, '1,8\t0,2\t1,3\t0,3');
    assert.equal(creerMesures(h).texteCopie(), '');
  });

  it('une réponse tout d’écran : « pas de voix », et la mesure suivante est normale', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    m.debuterMesure();
    h.avancer(300);
    m.remis();
    h.avancer(700);
    m.bloc(0);
    m.repos();
    assert.equal(texteMesure(m.derniere()!), 'pas de voix (envoi → remise 0,3 · remise → bloc 0,7 · bloc → voix ?)');
    assert.equal(m.derniere()!.total, null);
    cycle(h, m);
    assert.equal(m.liste().length, 2);
    assert.equal(texteMesure(m.derniere()!), '1,8 s (envoi → remise 0,2 · remise → bloc 1,3 · bloc → voix 0,3)');
    assert.match(m.texteCopie(), /^\t0,3\t0,7\t\n1,8\t0,2\t1,3\t0,3$/, 'une part inconnue est un champ vide');
  });

  it('repos après un bloc qui a des phrases : on attend la voix, la mesure reste ouverte', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    m.debuterMesure();
    m.remis();
    m.bloc(1);
    m.repos();
    assert.equal(m.liste().length, 0);
    h.avancer(400);
    m.voix();
    assert.equal(m.liste().length, 1);
  });

  it('repos avant tout bloc : rien ; un bloc sans phrase puis un bloc parlé : la voix compte', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    m.debuterMesure();
    m.repos();
    assert.equal(m.liste().length, 0);
    m.bloc(0);
    m.bloc(2);
    m.repos();
    assert.equal(m.liste().length, 0);
    m.voix();
    assert.equal(m.liste().length, 1);
  });

  it('un nouvel envoi clôt la mesure précédente sans voix ; fermer le mode aussi', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    m.debuterMesure();
    h.avancer(100);
    m.remis();
    m.debuterMesure();
    assert.equal(m.liste().length, 1);
    assert.equal(m.derniere()!.sansVoix, true);
    m.fermer();
    assert.equal(m.liste().length, 2);
    m.fermer();
    assert.equal(m.liste().length, 2, 'rien d’ouvert : rien de plus');
  });

  it('maire occupé à l’envoi : la mesure est gardée mais dite non mesurée, et tenue hors de la copie', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    // Le maire répond encore au message d'avant : son bloc suivant arrive 0,1 s après l'envoi, la voix 0,1 s plus tard.
    m.debuterMesure(true);
    h.avancer(100);
    m.bloc(1);
    h.avancer(100);
    m.voix();
    assert.equal(m.derniere()!.occupe, true);
    assert.equal(texteMesure(m.derniere()!), 'non mesuré : le maire travaillait encore à l’envoi');
    assert.equal(m.texteCopie(), '', 'un délai de 0,2 s qui n’est pas celui d’une réponse ne sort pas dans les nombres copiés');
    cycle(h, m); // le maire au repos : la mesure suivante est normale et ne porte pas le champ
    assert.deepEqual(m.derniere(), { total: 1800, envoiRemise: 200, remiseBloc: 1300, blocVoix: 300, sansVoix: false });
    assert.equal(m.texteCopie(), '1,8\t0,2\t1,3\t0,3');
    assert.equal(m.liste().length, 2, 'les deux restent dans la liste : la page montre la dernière');
  });

  it('maire occupé à l’envoi, tour sans voix ou mesure close par l’envoi suivant : toujours dite non mesurée', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    m.debuterMesure(true);
    m.debuterMesure(); // l'envoi suivant clôt la première
    assert.equal(m.liste()[0]!.occupe, true);
    assert.equal(texteMesure(m.liste()[0]!), 'non mesuré : le maire travaillait encore à l’envoi');
    m.fermer();
    assert.equal(m.liste()[1]!.occupe, undefined);
    assert.equal(texteMesure(m.liste()[1]!), 'pas de voix (envoi → remise ? · remise → bloc ? · bloc → voix ?)');
  });

  it('l’état du mode appel passe « occupé » à la mesure : envoi(true) puis envoi()', () => {
    const h = fausseHorloge();
    const appel = creerAppel({ synthese: fausseSynthese(), horloge: h });
    appel.ouvrir(M1);
    appel.envoi(true);
    appel.envoi();
    appel.mesures.fermer();
    assert.deepEqual(appel.mesures.liste().map((x) => x.occupe), [true, undefined]);
  });

  it('un envoi refusé avant « remis » n’est pas une mesure', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    m.debuterMesure();
    m.refuse();
    m.bloc(1);
    m.voix();
    m.fermer();
    assert.equal(m.liste().length, 0);
  });

  it('la voix sans bloc d’abord n’est pas une mesure (un énoncé d’avant l’envoi)', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    m.debuterMesure();
    m.voix();
    assert.equal(m.liste().length, 0);
  });

  it('une remise qui suit déjà le premier bloc : part inconnue, jamais négative', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    m.debuterMesure();
    h.avancer(500);
    m.bloc(1);
    h.avancer(100);
    m.remis();
    m.voix();
    const r = m.derniere()!;
    assert.deepEqual([r.total, r.envoiRemise, r.remiseBloc, r.blocVoix], [600, null, null, 100]);
    assert.equal(texteMesure(r), '0,6 s (envoi → remise ? · remise → bloc ? · bloc → voix 0,1)');
  });

  it('sans mesure ouverte, remis, bloc, voix et repos ne font rien', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    m.remis();
    m.bloc(3);
    m.voix();
    m.repos();
    assert.equal(m.liste().length, 0);
    assert.equal(m.derniere(), null);
  });

  it('l’horloge est celle qu’on injecte, jamais l’horloge murale', () => {
    const source = readFileSync(new URL('../web/appel-etat.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /Date\.now|new Date|performance\./);
  });
});
