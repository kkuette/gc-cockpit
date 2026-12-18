// Le contrôleur du micro (gc-cockpit#135, étape 2) : dictée, écoute du mode appel, suspension pendant la voix, relances, arrêts par cause, jeton relu après
// chaque attente (C-3), un tour = un envoi (M-7). Une fausse reconnaissance et une fausse horloge : aucun délai réel, chaque attente est un état observé.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { BORNE_ARRET_MS, GARDE_REPRISE_MS, joindre, Micro, RECUL_INITIAL_MS, RECUL_MAX_MS, RELANCES_MAX, type ModeMicro } from '../web/micro-etat.ts';
import { fausseReconnaissance, fin, part, vider, type FausseReconnaissance } from './fixtures-micro.ts';
import { fausseHorloge } from './fixtures-voix.ts';

const M1 = 'projet-a/maire-1';
const M3 = 'projet-b/maire-3';
const DELAI = 1500;

const monde = async (o: Parameters<typeof fausseReconnaissance>[0] = {}) => {
  const h = fausseHorloge();
  const r = fausseReconnaissance(o);
  const cachee: (() => void)[] = [];
  const m = new Micro({ reconnaissance: r, horloge: h, surCachee: (f) => (cachee.push(f), () => void cachee.splice(cachee.indexOf(f), 1)) });
  const s = {
    ajouts: [] as string[],
    envois: [] as [string, number][],
    ajouter: (t: string) => void s.ajouts.push(t),
    envoyer: (t: string, finParole: number) => void s.envois.push([t, finParole]),
  };
  await m.verifier();
  const ouvrir = async (mode: ModeMicro = 'appel', cle = M1) => {
    m.cliquer(cle, mode, DELAI, s);
    await vider();
  };
  return { h, r, m, s, cachee, ouvrir };
};
const demarrages = (r: FausseReconnaissance) => r.journal.filter((j) => j === 'demarrer').length;

describe('dictée : le final s’ajoute, le partiel reste à part, jamais d’envoi', () => {
  it('« comment » puis « ça va » : ajoutés dans l’ordre ; le partiel va à la ligne « en cours » et disparaît au final', async () => {
    const { m, r, s, ouvrir } = await monde();
    await ouvrir('dictee');
    assert.deepEqual(m.lire().etat, { nom: 'ecoute', raison: null });
    r.derniere().resultat(0, [part('comment ça')]);
    assert.equal(m.lire().enCours, 'comment ça');
    assert.deepEqual(s.ajouts, [], 'le partiel n’est jamais dans le champ');
    r.derniere().resultat(0, [fin('comment')]);
    assert.equal(m.lire().enCours, '');
    r.derniere().resultat(1, [fin('comment'), fin('ça va')]);
    assert.deepEqual(s.ajouts, ['comment', 'ça va'], 'les finaux depuis `debut` s’ajoutent dans l’ordre ; un final d’avant `debut` n’est pas relu');
  });

  it('le même final rendu deux fois pour la même clé (même événement rejoué) n’est ajouté qu’une fois', async () => {
    const { r, s, ouvrir } = await monde();
    await ouvrir('dictee');
    r.derniere().resultat(0, [fin('a')]);
    r.derniere().resultat(0, [fin('a')]);
    assert.deepEqual(s.ajouts, ['a']);
  });

  it('jamais d’envoi en dictée : ni sur la durée, ni à l’échéance, ni à la suspension', async () => {
    const { h, m, r, s, ouvrir } = await monde();
    await ouvrir('dictee');
    r.derniere().resultat(0, [fin('bonjour')]);
    h.avancer(60_000);
    m.occupe(true);
    m.occupe(false);
    h.avancer(GARDE_REPRISE_MS);
    await vider();
    assert.deepEqual(s.envois, []);
  });

  it('second clic : stop ; les finaux d’avant end s’ajoutent, rien après end ; l’état revient à prêt', async () => {
    const { m, r, s, ouvrir } = await monde();
    await ouvrir('dictee');
    m.cliquer(M1, 'dictee', DELAI, s);
    const ses = r.derniere();
    assert.equal(ses.arrets, 1);
    assert.equal(ses.abandons, 0);
    assert.equal(m.lire().etat.nom, 'pret');
    ses.resultat(0, [fin('dernier mot')]);
    ses.finir();
    ses.resultat(1, [fin('dernier mot'), fin('après end')]);
    assert.deepEqual(s.ajouts, ['dernier mot']);
    assert.equal(demarrages(r), 1, 'aucune relance après un arrêt voulu');
  });

  it('second clic sans end dans BORNE_ARRET_MS : abort, plus rien ne s’ajoute', async () => {
    const { h, m, r, s, ouvrir } = await monde();
    await ouvrir('dictee');
    m.cliquer(M1, 'dictee', DELAI, s);
    h.avancer(BORNE_ARRET_MS - 1);
    assert.equal(r.derniere().abandons, 0);
    h.avancer(1);
    assert.equal(r.derniere().abandons, 1);
    r.derniere().resultat(0, [fin('trop tard')]);
    assert.deepEqual(s.ajouts, []);
  });

  it('Entrée pendant la dictée (arreter) : abort, partiel jeté, rien ne s’ajoute ensuite', async () => {
    const { m, r, s, ouvrir } = await monde();
    await ouvrir('dictee');
    r.derniere().resultat(0, [part('en train')]);
    m.arreter(M1);
    assert.equal(r.derniere().abandons, 1);
    assert.equal(m.lire().enCours, '');
    r.derniere().resultat(0, [fin('en train de dire')]);
    assert.deepEqual(s.ajouts, []);
  });

  it('joindre : à la fin du contenu courant, une espace si besoin, jamais d’écrasement', () => {
    assert.equal(joindre('bonjour', 'comment'), 'bonjour comment');
    assert.equal(joindre('bonjour ', 'comment'), 'bonjour comment');
    assert.equal(joindre('bonjour svp', 'merci'), 'bonjour svp merci');
    assert.equal(joindre('', 'comment'), 'comment');
    assert.equal(joindre('bonjour', ''), 'bonjour');
  });
});

describe('écoute du mode appel : un tour fini part une fois, par la seule sortie envoyer', () => {
  it('la règle E rejouée par le contrôleur : rien avant t = 4 100, puis UN message', async () => {
    const { h, m, r, s, ouvrir } = await monde();
    await ouvrir();
    const ses = r.derniere();
    ses.resultat(0, [part('je voudrais')]);
    h.avancer(800);
    ses.resultat(0, [part('je voudrais savoir')]);
    h.avancer(400);
    ses.resultat(0, [fin('je voudrais savoir')]);
    h.avancer(800);
    ses.resultat(1, [fin('je voudrais savoir'), part('si')]);
    h.avancer(600);
    ses.resultat(1, [fin('je voudrais savoir'), fin("si c'est fini")]);
    h.avancer(1499);
    assert.deepEqual(s.envois, []);
    assert.equal(m.lire().enCours, "je voudrais savoir si c'est fini");
    h.avancer(1);
    assert.deepEqual(s.envois, [["je voudrais savoir si c'est fini", 2600]]);
    assert.equal(m.lire().enCours, '');
  });

  it('après l’envoi l’écoute se suspend (abort) et ne reprend pas seule : l’hôte lève la suspension à la fin de l’envoi', async () => {
    const { h, m, r, s, ouvrir } = await monde();
    await ouvrir();
    r.derniere().resultat(0, [fin('bonjour')]);
    h.avancer(DELAI);
    assert.equal(r.derniere().abandons, 1);
    h.avancer(60_000);
    await vider();
    assert.equal(demarrages(r), 1, 'rien ne repart pendant l’envoi');
    m.occupe(false);
    h.avancer(GARDE_REPRISE_MS);
    await vider();
    assert.equal(demarrages(r), 2);
    assert.equal(s.envois.length, 1, 'jamais deux envois pour un tour');
  });

  it('un refus immédiat de l’hôte (texte rendu au champ, occupe(false) dans envoyer) : la suspension était déjà posée, l’écoute reprend, pas de renvoi', async () => {
    const { h, m, r, s } = await monde();
    const refuse = { ...s, envoyer: (t: string, f: number) => (s.envoyer(t, f), s.ajouter(t), m.occupe(false)) };
    m.cliquer(M1, 'appel', DELAI, refuse);
    await vider();
    r.derniere().resultat(0, [fin('où en est la ville ?')]);
    h.avancer(DELAI + GARDE_REPRISE_MS);
    await vider();
    assert.deepEqual(s.ajouts, ['où en est la ville ?'], 'le texte est dans le champ, jamais nulle part');
    assert.equal(s.envois.length, 1, 'pas de renvoi d’office');
    assert.equal(demarrages(r), 2, 'l’écoute reprend');
  });

  it('un envoi en vol (occupe) : la voix et l’envoi suspendent l’écoute ; deux occupe(true) de suite n’en font qu’un', async () => {
    const { m, r, ouvrir } = await monde();
    await ouvrir();
    m.occupe(true);
    m.occupe(true);
    assert.equal(r.derniere().abandons, 1);
    assert.equal(m.lire().etat.nom, 'ecoute', 'l’écoute reste voulue : seul un clic la ferme');
  });

  it('second clic : abort, tour jeté, rien d’envoyé ; la voix n’est pas touchée (aucune sortie ne la concerne)', async () => {
    const { h, m, r, s, ouvrir } = await monde();
    await ouvrir();
    r.derniere().resultat(0, [fin('bonjour')]);
    m.cliquer(M1, 'appel', DELAI, s);
    assert.equal(r.derniere().abandons, 1);
    h.avancer(60_000);
    assert.deepEqual(s.envois, []);
    assert.deepEqual(s.ajouts, [], 'un tour jeté n’est rendu à personne');
    assert.equal(m.lire().etat.nom, 'pret');
  });

  it('un seul maire écouté par onglet : cliquer ailleurs arrête la première écoute, tour jeté', async () => {
    const { h, m, r, s, ouvrir } = await monde();
    await ouvrir();
    r.derniere().resultat(0, [fin('pour le premier maire')]);
    const premiere = r.derniere();
    await ouvrir('appel', M3);
    assert.equal(premiere.abandons, 1);
    assert.equal(m.lire().cle, M3);
    h.avancer(60_000);
    assert.deepEqual(s.envois, []);
  });
});

describe('un tour, un envoi (M-7) : blancs, double final, relance au milieu du tour', () => {
  it('des blancs seuls : aucun envoi', async () => {
    const { h, r, s, ouvrir } = await monde();
    await ouvrir();
    r.derniere().resultat(0, [fin('   ')]);
    h.avancer(60_000);
    assert.deepEqual(s.envois, []);
  });

  it('le même final rejoué deux fois : un seul envoi', async () => {
    const { h, r, s, ouvrir } = await monde();
    await ouvrir();
    r.derniere().resultat(0, [fin('bonjour')]);
    r.derniere().resultat(0, [fin('bonjour')]);
    h.avancer(DELAI);
    assert.deepEqual(s.envois, [['bonjour', 0]]);
  });

  it('un arrêt du navigateur au milieu du tour puis la reprise : le tour continue, un seul message à la fin', async () => {
    const { h, r, s, ouvrir } = await monde();
    await ouvrir();
    r.derniere().resultat(0, [fin('je voudrais')]);
    r.derniere().finir();
    h.avancer(RECUL_INITIAL_MS);
    await vider();
    assert.equal(demarrages(r), 2);
    r.derniere().resultat(0, [fin('savoir')]);
    h.avancer(DELAI);
    assert.deepEqual(s.envois, [['je voudrais savoir', RECUL_INITIAL_MS]]);
  });

  it('le délai du tour tombe pendant le recul d’une relance : un envoi, et la relance annulée par la suspension', async () => {
    const { h, m, r, s, ouvrir } = await monde();
    await ouvrir();
    r.derniere().resultat(0, [fin('bonjour')]);
    h.avancer(100);
    r.derniere().finir(); // relance prévue à +250
    h.avancer(DELAI - 100);
    assert.equal(s.envois.length, 1);
    h.avancer(60_000);
    await vider();
    assert.equal(demarrages(r), 1, 'la relance du tour envoyé ne repart pas pendant l’envoi');
    m.occupe(false);
    h.avancer(GARDE_REPRISE_MS);
    await vider();
    assert.equal(s.envois.length, 1);
  });
});

describe('suspension pendant la voix (REQ-018, OQ-003)', () => {
  it('occupe(true) : abort ET le texte final du tour entamé est rendu au champ (jamais envoyé), le partiel jeté', async () => {
    const { h, m, r, s, ouvrir } = await monde();
    await ouvrir();
    r.derniere().resultat(0, [fin('euh je'), part('voudrais')]);
    m.occupe(true);
    assert.equal(r.derniere().abandons, 1, 'l’écoute s’arrête');
    assert.deepEqual(s.ajouts, ['euh je'], 'le texte final du tour est rendu au champ');
    assert.equal(m.lire().enCours, '');
    h.avancer(60_000);
    assert.deepEqual(s.envois, []);
  });

  it('occupe(false) : reprise après GARDE_REPRISE_MS, pas avant ; le tour repart de zéro', async () => {
    const { h, m, r, s, ouvrir } = await monde();
    await ouvrir();
    r.derniere().resultat(0, [fin('euh je')]);
    m.occupe(true);
    m.occupe(false);
    h.avancer(GARDE_REPRISE_MS - 1);
    await vider();
    assert.equal(demarrages(r), 1);
    h.avancer(1);
    await vider();
    assert.equal(demarrages(r), 2);
    r.derniere().resultat(0, [fin('où en est la ville ?')]);
    h.avancer(DELAI);
    assert.deepEqual(s.envois.map((e) => e[0]), ['où en est la ville ?'], 'rien du tour rendu ne revient');
  });

  it('un occupe(true) pendant la garde annule la reprise', async () => {
    const { h, m, r, ouvrir } = await monde();
    await ouvrir();
    m.occupe(true);
    m.occupe(false);
    h.avancer(GARDE_REPRISE_MS - 1);
    m.occupe(true);
    h.avancer(10_000);
    await vider();
    assert.equal(demarrages(r), 1);
  });

  it('écoute fermée (non voulue) : la voix et l’envoi ne démarrent rien, un clic pendant la voix attend sa fin', async () => {
    const { h, m, r, s, ouvrir } = await monde();
    m.occupe(true);
    h.avancer(10_000);
    assert.equal(demarrages(r), 0);
    await ouvrir();
    assert.equal(demarrages(r), 0, 'le maire parle : l’écoute attend');
    m.occupe(false);
    h.avancer(GARDE_REPRISE_MS);
    await vider();
    assert.equal(demarrages(r), 1);
    assert.deepEqual(s.envois, []);
  });
});

describe('relances (REQ-019, OQ-007)', () => {
  it('le navigateur s’arrête seul : relance avec recul doublé, plafonné ; à RELANCES_MAX l’arrêt est dit en mots, plus de relance', async () => {
    const { h, m, r, ouvrir } = await monde();
    await ouvrir();
    const reculs = [250, 500, 1000, 2000, 4000];
    assert.equal(RELANCES_MAX, reculs.length);
    assert.equal(RECUL_MAX_MS, reculs[reculs.length - 1]);
    for (const [k, recul] of reculs.entries()) {
      r.derniere().finir();
      h.avancer(recul - 1);
      await vider();
      assert.equal(demarrages(r), 1 + k, `pas avant ${recul} ms`);
      h.avancer(1);
      await vider();
      assert.equal(demarrages(r), 2 + k);
    }
    r.derniere().finir();
    h.avancer(60_000);
    await vider();
    assert.equal(demarrages(r), 1 + RELANCES_MAX);
    assert.deepEqual(m.lire().etat, { nom: 'arrete', raison: 'relances' });
  });

  it('un résultat remet le compte à zéro : la relance suivante repart à 250 ms', async () => {
    const { h, r, ouvrir } = await monde();
    await ouvrir();
    r.derniere().finir();
    h.avancer(RECUL_INITIAL_MS);
    await vider();
    r.derniere().finir();
    h.avancer(500);
    await vider();
    r.derniere().resultat(0, [part('je')]);
    r.derniere().finir();
    h.avancer(RECUL_INITIAL_MS);
    await vider();
    assert.equal(demarrages(r), 4);
  });

  it('no-speech et aborted non voulus valent une fin : UNE relance, même si end suit l’erreur', async () => {
    for (const code of ['no-speech', 'aborted']) {
      const { h, r, ouvrir } = await monde();
      await ouvrir();
      const ses = r.derniere();
      ses.echouer(code);
      ses.finir();
      h.avancer(RECUL_INITIAL_MS);
      await vider();
      assert.equal(demarrages(r), 2, code);
    }
  });

  it('end et error tardifs d’une session coupée ne sont jamais pris pour un arrêt spontané', async () => {
    const { h, m, r, ouvrir } = await monde();
    await ouvrir();
    const ses = r.derniere();
    m.arreter(M1);
    ses.finir();
    ses.echouer('no-speech');
    ses.echouer('network');
    h.avancer(60_000);
    await vider();
    assert.equal(demarrages(r), 1);
    assert.equal(m.lire().etat.nom, 'pret', 'l’erreur tardive ne change pas l’état');
  });
});

type Monde = Awaited<ReturnType<typeof monde>>;

describe('arrêts immédiats, une suite par cause (REQ-020) : tour jeté, aucun envoi, pas de reprise seule', () => {
  const causes: [string, (c: Monde) => void][] = [
    ['fermeture de l’appel', (c) => c.m.arreter(M1)],
    ['démontage de la vue', (c) => c.m.arreter(M1)],
    ['réglage retiré de la vue', (c) => c.m.arreter(M1)],
    ['page cachée ou fermée', (c) => c.cachee[0]!()],
    ['ouverture ou fermeture de l’appel (changement de mode)', (c) => c.m.changerMode(M1, 'dictee')],
  ];
  for (const [nom, cause] of causes) {
    it(`${nom} : abort immédiat, tour jeté, aucun envoi, l’écoute ne reprend pas`, async () => {
      const c = await monde();
      await c.ouvrir();
      c.r.derniere().resultat(0, [fin('un ordre à moitié dit'), part('et la suite')]);
      cause(c);
      assert.equal(c.r.derniere().abandons, 1);
      c.h.avancer(60_000);
      await vider();
      c.m.occupe(true);
      c.m.occupe(false); // « retour de la page » : la voix finit, rien ne rouvre le micro
      c.h.avancer(60_000);
      await vider();
      assert.deepEqual(c.s.envois, [], 'jamais d’ordre parti');
      assert.deepEqual(c.s.ajouts, [], 'tour jeté : rien n’est rendu au champ');
      assert.equal(demarrages(c.r), 1);
      assert.equal(c.m.lire().etat.nom, 'pret');
    });
  }

  it('arreter pour un autre maire ne touche pas l’écoute en cours', async () => {
    const c = await monde();
    await c.ouvrir();
    c.m.arreter(M3);
    assert.equal(c.r.derniere().abandons, 0);
    assert.equal(c.m.lire().cle, M1);
  });

  it('un changement de mode qui ne change rien (même mode) n’arrête rien', async () => {
    const c = await monde();
    await c.ouvrir();
    c.m.changerMode(M1, 'appel');
    assert.equal(c.r.derniere().abandons, 0);
  });

  it('l’écouteur de page cachée n’est posé qu’au premier clic, une seule fois', async () => {
    const c = await monde();
    assert.equal(c.cachee.length, 0);
    await c.ouvrir();
    await c.ouvrir('appel', M3);
    assert.equal(c.cachee.length, 1);
  });
});

describe('C-3 : un arrêt voulu pendant l’attente de la garde n’est jamais suivi d’un démarrage', () => {
  const causes: [string, (c: Monde) => void][] = [
    ['arrêt (fermeture, démontage, réglage retiré)', (c) => c.m.arreter(M1)],
    ['page cachée', (c) => c.cachee[0]!()],
    ['occupe(true) (la voix ou un envoi)', (c) => c.m.occupe(true)],
    ['second clic', (c) => c.m.cliquer(M1, 'appel', DELAI, c.s)],
    ['changement de mode', (c) => c.m.changerMode(M1, 'dictee')],
  ];
  for (const [nom, cause] of causes) {
    it(`${nom} : garde en attente → arrêt → la garde répond « available » → aucun démarrage`, async () => {
      const c = await monde();
      c.r.tenir = true;
      await c.ouvrir();
      assert.equal(c.r.attentes.length, 1, 'la garde attend sa réponse');
      cause(c);
      c.r.attentes[0]!.resoudre('available');
      await vider();
      c.h.avancer(60_000);
      await vider();
      assert.equal(demarrages(c.r), 0);
    });
  }

  it('cliquer ailleurs pendant l’attente : la première garde ne démarre rien, la seconde démarre pour le nouveau maire seulement', async () => {
    const c = await monde();
    c.r.tenir = true;
    await c.ouvrir();
    await c.ouvrir('appel', M3);
    c.r.attentes[0]!.resoudre('available');
    await vider();
    assert.equal(demarrages(c.r), 0);
    c.r.attentes[1]!.resoudre('available');
    await vider();
    assert.equal(demarrages(c.r), 1);
    assert.equal(c.m.lire().cle, M3);
  });

  it('la reprise après la voix : arrêt voulu pendant la garde de reprise, ou pendant GARDE_REPRISE_MS, aucun démarrage', async () => {
    const c = await monde();
    await c.ouvrir();
    c.m.occupe(true);
    c.m.occupe(false);
    c.h.avancer(GARDE_REPRISE_MS - 1);
    c.m.arreter(M1); // pendant la garde de reprise
    c.h.avancer(GARDE_REPRISE_MS);
    await vider();
    assert.equal(demarrages(c.r), 1);
    await c.ouvrir();
    c.r.tenir = true;
    c.m.occupe(true);
    c.m.occupe(false);
    c.h.avancer(GARDE_REPRISE_MS); // la minuterie part, la garde attend
    await vider();
    c.m.arreter(M1);
    c.r.attentes.at(-1)!.resoudre('available');
    await vider();
    assert.equal(demarrages(c.r), 2, 'celle du second ouvrir seulement');
  });

  it('un recul périmé (arrêt voulu puis nouveau clic) ne rouvre pas une seconde garde', async () => {
    const c = await monde();
    await c.ouvrir();
    c.r.derniere().finir(); // recul de 250 ms en attente
    c.m.arreter(M1);
    await c.ouvrir(); // une nouvelle écoute : sa garde et son démarrage
    const gardes = c.r.journal.filter((j) => j === 'disponible').length;
    c.h.avancer(RECUL_INITIAL_MS);
    await vider();
    assert.equal(c.r.journal.filter((j) => j === 'disponible').length, gardes, 'le recul d’avant ne juge plus rien');
    assert.equal(demarrages(c.r), 2);
  });

  it('le recul d’une relance : arrêt voulu pendant le recul, aucun démarrage', async () => {
    const c = await monde();
    await c.ouvrir();
    c.r.derniere().finir();
    c.h.avancer(RECUL_INITIAL_MS - 1);
    c.m.arreter(M1);
    c.h.avancer(60_000);
    await vider();
    assert.equal(demarrages(c.r), 1);
  });
});

describe('erreurs du navigateur : en mots, sans relance, sans repli (REQ-007, REQ-008)', () => {
  const cas: [string, string][] = [
    ['not-allowed', 'micro-refuse'],
    ['service-not-allowed', 'service-refuse'],
    ['audio-capture', 'micro-introuvable'],
    ['network', 'reseau'],
    ['x-nouveau', 'arret'],
  ];
  for (const [code, raison] of cas) {
    it(`${code} : arrêt « ${raison} », aucune relance ; un clic redemande (geste du user)`, async () => {
      const c = await monde();
      await c.ouvrir();
      c.r.derniere().echouer(code);
      assert.deepEqual(c.m.lire().etat, { nom: 'arrete', raison });
      c.h.avancer(60_000);
      await vider();
      assert.equal(demarrages(c.r), 1, 'ni relance ni repli');
      await c.ouvrir();
      assert.equal(demarrages(c.r), 2);
    });
  }

  it('une erreur rend au champ ce qui était final plutôt que de le perdre, et n’envoie rien', async () => {
    const c = await monde();
    await c.ouvrir();
    c.r.derniere().resultat(0, [fin('un début')]);
    c.r.derniere().echouer('network');
    c.h.avancer(60_000);
    assert.deepEqual(c.s.ajouts, ['un début']);
    assert.deepEqual(c.s.envois, []);
  });

  it('language-not-supported : indisponible, un clic ne démarre rien', async () => {
    const c = await monde();
    await c.ouvrir();
    c.r.derniere().echouer('language-not-supported');
    assert.equal(c.m.lire().etat.nom, 'indisponible');
    await c.ouvrir();
    assert.equal(demarrages(c.r), 1);
  });

  it('un démarrage qui lève : arrêt dit en mots, pas de relance', async () => {
    const c = await monde();
    c.r.quandDemarre = () => {
      throw new Error('InvalidStateError');
    };
    await c.ouvrir();
    assert.deepEqual(c.m.lire().etat, { nom: 'arrete', raison: 'arret' });
    c.h.avancer(60_000);
    await vider();
    assert.equal(demarrages(c.r), 1);
  });

  it('la garde refuse au clic (available dit « unavailable » entre-temps) : aucun démarrage, la raison s’affiche', async () => {
    const c = await monde();
    c.r.reponse = 'unavailable';
    await c.ouvrir();
    assert.equal(demarrages(c.r), 0);
    assert.deepEqual(c.m.lire().etat, { nom: 'indisponible', raison: 'sans-paquet' });
  });
});

describe('la lecture du contrôleur', () => {
  it('une nouvelle référence seulement quand quelque chose change ; les abonnés ne sont réveillés que pour cela', async () => {
    const c = await monde();
    let n = 0;
    const retirer = c.m.abonner(() => n++);
    const avant = c.m.lire();
    c.m.occupe(true);
    c.m.occupe(false);
    assert.equal(c.m.lire(), avant);
    assert.equal(n, 0);
    await c.ouvrir();
    assert.notEqual(c.m.lire(), avant);
    assert.ok(n > 0);
    retirer();
    const apres = n;
    c.m.arreter(M1);
    assert.equal(n, apres);
  });

  it('sans reconnaissance (null) : le bouton dit « ce navigateur ne sait pas reconnaître sur l’appareil », un clic ne fait rien', async () => {
    const h = fausseHorloge();
    const m = new Micro({ reconnaissance: null, horloge: h });
    await m.verifier();
    assert.deepEqual(m.lire().etat, { nom: 'indisponible', raison: 'sans-api' });
    m.cliquer(M1, 'appel', DELAI, { ajouter: () => assert.fail(), envoyer: () => assert.fail() });
    assert.equal(m.lire().etat.nom, 'indisponible');
  });
});
