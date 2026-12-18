// La part « fin de parole → envoi » de la mesure (gc-cockpit#135, étape 2, REQ-022, OQ-010) : présente SEULEMENT pour un tour parlé, en mémoire de la page, sans
// rien changer aux messages tapés (texte, copie et mesures identiques à l'octet). Horloge injectée. `appel-etat.test.ts` reste inchangé.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { creerAppel, creerMesures, texteMesure } from '../web/appel-etat.ts';
import { fausseHorloge, fausseSynthese, tour } from './fixtures-voix.ts';

const M1 = 'projet-a/maire-1';

// Un cycle d'étape 1 : envoi à t0, remise à +200, premier bloc à +1 500, début de la voix à +1 800.
const cycle = (h: ReturnType<typeof fausseHorloge>, m: ReturnType<typeof creerMesures>, finParole?: number) => {
  m.debuterMesure(false, finParole);
  h.avancer(200);
  m.remis();
  h.avancer(1300);
  m.bloc(2);
  h.avancer(300);
  m.voix();
};

describe('mesure d’un tour parlé', () => {
  it('paroleEnvoi = instant de l’envoi moins la fin de parole ; le texte l’ajoute APRÈS la parenthèse', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    h.avancer(1000);
    cycle(h, m, 0); // la parole a fini à 0 ; l'envoi part à 1 000
    assert.equal(m.derniere()!.paroleEnvoi, 1000);
    assert.equal(texteMesure(m.derniere()!), '1,8 s (envoi → remise 0,2 · remise → bloc 1,3 · bloc → voix 0,3) · parole → envoi 1,0');
  });

  it('un tour parlé qui ne dit rien : « pas de voix (…) » puis la part', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    h.avancer(1600);
    m.debuterMesure(false, 100);
    h.avancer(300);
    m.remis();
    h.avancer(700);
    m.bloc(0);
    m.repos();
    assert.equal(texteMesure(m.derniere()!), 'pas de voix (envoi → remise 0,3 · remise → bloc 0,7 · bloc → voix ?) · parole → envoi 1,5');
  });

  it('la copie : cinq colonnes pour le tour parlé, les quatre de l’étape 1 inchangées en tête, quatre pour le message tapé', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    cycle(h, m); // tapé
    h.avancer(500);
    cycle(h, m, h.maintenant() - 2400); // parlé : fin de parole 2,4 s avant l'envoi
    assert.deepEqual(m.texteCopie().split('\n').map((l) => l.split('\t').length), [4, 5]);
    assert.equal(m.texteCopie(), '1,8\t0,2\t1,3\t0,3\n1,8\t0,2\t1,3\t0,3\t2,4');
  });

  it('un tour parlé pris maire occupé reste « non mesuré » et hors de la copie', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    m.debuterMesure(true, 0);
    h.avancer(10);
    m.bloc(1);
    m.voix();
    assert.equal(texteMesure(m.derniere()!), 'non mesuré : le maire travaillait encore à l’envoi');
    assert.equal(m.texteCopie(), '');
  });

  it('une fin de parole après l’envoi (horloges désaccordées) ne donne jamais une durée négative', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    cycle(h, m, 5000);
    assert.equal(m.derniere()!.paroleEnvoi, 0);
  });

  it('un envoi refusé n’est pas une mesure, parlé ou non', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    m.debuterMesure(false, 0);
    m.refuse();
    assert.equal(m.derniere(), null);
  });
});

describe('sans micro : rien ne change, à l’octet', () => {
  it('un message tapé : la mesure n’a pas de champ paroleEnvoi, ni texte ni copie de plus', () => {
    const h = fausseHorloge();
    const m = creerMesures(h);
    cycle(h, m);
    assert.deepEqual(m.derniere(), { total: 1800, envoiRemise: 200, remiseBloc: 1300, blocVoix: 300, sansVoix: false });
    assert.ok(!('paroleEnvoi' in m.derniere()!));
    assert.equal(texteMesure(m.derniere()!), '1,8 s (envoi → remise 0,2 · remise → bloc 1,3 · bloc → voix 0,3)');
    assert.equal(m.texteCopie(), '1,8\t0,2\t1,3\t0,3');
  });

  it('par l’état de l’appel : envoi() sans fin de parole = étape 1 ; envoi(occupe, fin) transmet à la mesure', () => {
    const h = fausseHorloge();
    const s = fausseSynthese();
    const appel = creerAppel({ synthese: s, horloge: h });
    appel.ouvrir(M1);
    appel.lecteur.ouvrir([], 'e1');
    h.avancer(900);
    appel.envoi(false, 0);
    appel.lecteur.recevoir([tour(1, 'Bonjour.')]);
    s.dernier().e.debut();
    assert.equal(appel.mesures.derniere()!.paroleEnvoi, 900);
    appel.envoi();
    appel.lecteur.recevoir([tour(2, 'Encore.')]);
    s.dernier().e.debut();
    assert.ok(!('paroleEnvoi' in appel.mesures.derniere()!));
  });

  it('abonnerParole : bascule du lecteur, retrait, rien d’envoyé au serveur', () => {
    const h = fausseHorloge();
    const s = fausseSynthese();
    const appel = creerAppel({ synthese: s, horloge: h });
    const vus: boolean[] = [];
    const retirer = appel.abonnerParole((p) => vus.push(p));
    appel.lecteur.ouvrir([], 'e1');
    appel.lecteur.recevoir([tour(1, 'Bonjour.')]);
    s.dernier().e.fin();
    assert.deepEqual(vus, [true, false]);
    retirer();
    appel.lecteur.recevoir([tour(2, 'Encore.')]);
    assert.deepEqual(vus, [true, false]);
    const source = readFileSync(new URL('../web/appel-etat.ts', import.meta.url), 'utf8');
    assert.doesNotMatch(source, /commande|fetch\(|WebSocket|XMLHttpRequest/);
  });
});
