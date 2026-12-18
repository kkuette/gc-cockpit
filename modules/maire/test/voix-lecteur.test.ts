// Le choix de la voix et le lecteur du mode appel (gc-cockpit#121 étape 1, E-22 à E-24, REQ-016 à REQ-019, REQ-022), avec une fausse
// synthèse et une fausse horloge : aucune attente réelle. Noms factices seulement.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ATTENTE_VOIX_MS, borneEnonce, BORNE_MAX_MS, choisirVoix, creerLecteur, type VoixDispo } from '../web/voix.ts';
import { fausseHorloge, fausseSynthese, tour, voixFr } from './fixtures-voix.ts';

const v = (id: string, lang: string, local = true, defaut = false): VoixDispo => voixFr({ id, nom: id, lang, local, defaut });

describe('choix de la voix (E-22, REQ-017)', () => {
  it('une voix distante seule, une voix locale non française, une liste vide : aucune', () => {
    assert.equal(choisirVoix([v('a', 'fr-FR', false)]), null);
    assert.equal(choisirVoix([v('a', 'en-US'), v('b', 'de-DE')]), null);
    assert.equal(choisirVoix([]), null);
    assert.equal(choisirVoix([v('a', 'fr-FR', false), v('b', 'en-GB')]), null);
  });

  it('mélange : seule la voix française locale est prise, jamais la distante, même par défaut', () => {
    const liste = [v('distante', 'fr-FR', false, true), v('anglaise', 'en-US', true, true), v('locale', 'fr-CA')];
    assert.equal(choisirVoix(liste)!.id, 'locale');
  });

  it('préférence : fr-FR par défaut, puis fr-FR, puis une autre fr-* par défaut, puis la première', () => {
    assert.equal(choisirVoix([v('a', 'fr-CA'), v('b', 'fr-FR'), v('c', 'fr-FR', true, true)])!.id, 'c');
    assert.equal(choisirVoix([v('a', 'fr-CA', true, true), v('b', 'fr-FR')])!.id, 'b');
    assert.equal(choisirVoix([v('a', 'fr-CA'), v('b', 'fr-BE', true, true)])!.id, 'b');
    assert.equal(choisirVoix([v('a', 'fr-CA'), v('b', 'fr-BE')])!.id, 'a');
  });

  it('préfixe fr reconnu sans casse, avec - ou _ ; « frs » ou « fra » ne sont pas du français', () => {
    for (const lang of ['fr', 'FR', 'fr_CA', 'FR-be', 'fr-FR']) assert.ok(choisirVoix([v('a', lang)]), lang);
    for (const lang of ['frs', 'fra-FR', 'f', '']) assert.equal(choisirVoix([v('a', lang)]), null, lang);
  });

  it('un « local » qui n’est pas exactement vrai ne passe pas', () => {
    assert.equal(choisirVoix([{ ...v('a', 'fr-FR'), local: 1 as unknown as boolean }]), null);
  });
});

describe('état du lecteur (E-22, REQ-016)', () => {
  it('synthèse absente : sans-synthese', () => {
    const l = creerLecteur({ synthese: null, horloge: fausseHorloge() });
    assert.equal(l.etat(), 'sans-synthese');
  });

  it('liste tardive : attente, puis prete au voiceschanged à 1,2 s', () => {
    const h = fausseHorloge();
    const s = fausseSynthese([]);
    const l = creerLecteur({ synthese: s, horloge: h });
    let prevenu = 0;
    l.abonner(() => prevenu++);
    assert.equal(l.etat(), 'attente');
    h.avancer(1200);
    s.changerVoix([voixFr()]);
    assert.equal(l.etat(), 'prete');
    assert.equal(prevenu, 1);
  });

  it('pas de liste à 3 s : sans-voix-locale ; une liste encore plus tardive réactive', () => {
    const h = fausseHorloge();
    const s = fausseSynthese([]);
    const l = creerLecteur({ synthese: s, horloge: h });
    let prevenu = 0;
    l.abonner(() => prevenu++);
    h.avancer(ATTENTE_VOIX_MS - 1);
    assert.equal(l.etat(), 'attente');
    h.avancer(1);
    assert.equal(l.etat(), 'sans-voix-locale');
    assert.equal(prevenu, 1);
    s.changerVoix([voixFr()]);
    assert.equal(l.etat(), 'prete');
  });

  it('une liste de voix distantes seules : sans-voix-locale après la borne', () => {
    const h = fausseHorloge();
    const l = creerLecteur({ synthese: fausseSynthese([voixFr({ local: false })]), horloge: h });
    assert.equal(l.etat(), 'attente');
    h.avancer(ATTENTE_VOIX_MS);
    assert.equal(l.etat(), 'sans-voix-locale');
  });

  it('au chargement : la liste est lue et le changement suivi, aucun parler, couper ni reprendre', () => {
    const s = fausseSynthese();
    const l = creerLecteur({ synthese: s, horloge: fausseHorloge() });
    l.etat();
    l.abonner(() => {});
    assert.equal(s.journal.length, 0);
    assert.equal(s.abonnes(), 1);
  });
});

describe('lecture des seuls blocs nouveaux (E-23, REQ-018)', () => {
  const dix = Array.from({ length: 10 }, (_, i) => tour(i + 1, `Bloc ${i + 1}.`));

  it('ouverture sur 10 tours : rien ; le 11e est lu ; reconnexion 1 à 11 : rien de plus ; « charger plus » : rien', () => {
    const s = fausseSynthese();
    const l = creerLecteur({ synthese: s, horloge: fausseHorloge() });
    l.ouvrir(dix, 'e1');
    l.recevoir(dix);
    assert.equal(s.enonces.length, 0);
    assert.equal(s.journal.length, 0);
    const onze = [...dix, tour(11, 'Voici le onzième. Et la suite.')];
    l.recevoir(onze);
    assert.deepEqual(s.enonces.map((e) => e.phrase), ['Voici le onzième.']);
    s.dernier().e.fin();
    assert.deepEqual(s.enonces.map((e) => e.phrase), ['Voici le onzième.', 'Et la suite.']);
    s.dernier().e.fin();
    // reconnexion : le fil entier est renvoyé
    l.recevoir(onze);
    l.recevoir([tour(0, 'Plus ancien.'), ...onze]);
    assert.equal(s.enonces.length, 2);
  });

  it('un tour déjà lu n’est jamais relu, même après plusieurs mises à jour', () => {
    const s = fausseSynthese();
    const l = creerLecteur({ synthese: s, horloge: fausseHorloge() });
    l.ouvrir([], 'e1');
    const fil = [tour(1, 'Un.')];
    for (let i = 0; i < 5; i++) l.recevoir(fil);
    assert.equal(s.enonces.length, 1);
  });

  it('changement de e : rien sur le premier fil de la nouvelle clé, le suivant est lu', () => {
    const s = fausseSynthese();
    const l = creerLecteur({ synthese: s, horloge: fausseHorloge() });
    l.ouvrir([tour(1, 'Avant.')], 'e1');
    l.recevoir([tour(1, 'Avant.'), tour(2, 'Nouveau e1.')]);
    s.dernier().e.fin();
    assert.equal(s.enonces.length, 1);
    // la session est recréée : n repart de 1 sous une autre clé
    l.recevoir([tour(1, 'Reprise un.', { e: 'e2' }), tour(2, 'Reprise deux.', { e: 'e2' })]);
    assert.equal(s.enonces.length, 1, 'dans le doute, on se tait');
    l.recevoir([tour(1, 'Reprise un.', { e: 'e2' }), tour(2, 'Reprise deux.', { e: 'e2' }), tour(3, 'Reprise trois.', { e: 'e2' })]);
    assert.equal(s.dernier().phrase, 'Reprise trois.');
  });

  it('ouverture sur un fil vide : le premier tour qui arrive est lu', () => {
    const s = fausseSynthese();
    const l = creerLecteur({ synthese: s, horloge: fausseHorloge() });
    l.ouvrir([], 'e1');
    l.recevoir([tour(1, 'Salut.')]);
    assert.equal(s.dernier().phrase, 'Salut.');
  });

  it('outils, résultats, lignes système, tours user et textes vides ne sont jamais lus', () => {
    const s = fausseSynthese();
    const l = creerLecteur({ synthese: s, horloge: fausseHorloge() });
    l.ouvrir([], 'e1');
    l.recevoir([
      tour(1, 'Un outil.', { tool: true }),
      tour(2, 'Une ligne système.', { sys: 'compact' }),
      tour(3, 'Un message du user.', { role: 'user' }),
      tour(4, '   '),
      tour(5, 'Un résultat.', { tool: true, role: 'user' }),
    ]);
    assert.equal(s.enonces.length, 0);
    l.recevoir([tour(6, 'Enfin.')]);
    assert.equal(s.dernier().phrase, 'Enfin.');
  });

  it('un tour dont tout est d’affichage n’est pas dit, et les autres le sont dans l’ordre des tours', () => {
    const s = fausseSynthese();
    const l = creerLecteur({ synthese: s, horloge: fausseHorloge() });
    l.ouvrir([], 'e1');
    l.recevoir([tour(1, '<ecran>un tableau</ecran>'), tour(2, 'Je te l’affiche.')]);
    assert.deepEqual(s.enonces.map((e) => e.phrase), ['Je te l’affiche.']);
  });

  it('le lecteur ne retient que les 500 derniers blocs vus', () => {
    const s = fausseSynthese();
    const l = creerLecteur({ synthese: s, horloge: fausseHorloge() });
    l.ouvrir([], 'e1');
    const fil = Array.from({ length: 600 }, (_, i) => tour(i + 1, '<ecran>x</ecran>'));
    l.recevoir(fil);
    assert.equal(s.enonces.length, 0);
    l.recevoir(fil); // la marque haute garde la relecture silencieuse même au-delà des 500 couples retenus
    assert.equal(s.enonces.length, 0);
  });
});

describe('file des énoncés, bornes, coupure, état « entendu » (E-24, REQ-019, REQ-022)', () => {
  const mise = (texte = 'Un. Deux. Trois.') => {
    const h = fausseHorloge();
    const s = fausseSynthese();
    const debuts: number[] = [];
    const blocs: number[] = [];
    const l = creerLecteur({ synthese: s, horloge: h, surVoix: () => debuts.push(h.maintenant()), surBloc: (n) => blocs.push(n) });
    l.ouvrir([], 'e1');
    l.recevoir([tour(1, texte)]);
    return { h, s, l, debuts, blocs };
  };

  it('une phrase par énoncé, l’un après l’autre, le suivant à la fin du précédent ; reprendre avant chaque parler', () => {
    const { s, blocs } = mise();
    assert.deepEqual(blocs, [3]);
    assert.deepEqual(s.enonces.map((e) => e.phrase), ['Un.']);
    assert.deepEqual(s.journal, ['reprendre', 'parler']);
    s.dernier().e.fin();
    s.dernier().e.fin();
    s.dernier().e.fin();
    assert.deepEqual(s.enonces.map((e) => e.phrase), ['Un.', 'Deux.', 'Trois.']);
    assert.deepEqual(s.journal, ['reprendre', 'parler', 'reprendre', 'parler', 'reprendre', 'parler']);
    assert.equal(s.enonces[0]!.voix.id, 'v-fr');
  });

  it('fin jamais reçue : la borne passe à la phrase suivante, l’énoncé bloqué est coupé', () => {
    const { h, s } = mise();
    h.avancer(borneEnonce('Un.') - 1);
    assert.equal(s.enonces.length, 1);
    h.avancer(1);
    assert.deepEqual(s.enonces.map((e) => e.phrase), ['Un.', 'Deux.']);
    assert.deepEqual(s.journal.slice(0, 5), ['reprendre', 'parler', 'couper', 'reprendre', 'reprendre']);
    h.avancer(borneEnonce('Deux.'));
    h.avancer(borneEnonce('Trois.'));
    assert.equal(s.enonces.length, 3);
    h.avancer(BORNE_MAX_MS * 2);
    assert.equal(s.enonces.length, 3, 'la file est vide : rien de plus');
  });

  it('la borne est de 2 s plus 90 ms par caractère, au plus 40 s', () => {
    assert.equal(borneEnonce(''), 2000);
    assert.equal(borneEnonce('x'.repeat(200)), 2000 + 90 * 200);
    assert.equal(borneEnonce('x'.repeat(5000)), BORNE_MAX_MS);
  });

  it('un événement tardif d’un énoncé que la borne a passé est ignoré', () => {
    const { h, s } = mise();
    const premier = s.dernier();
    h.avancer(borneEnonce('Un.'));
    premier.e.fin();
    premier.e.erreur();
    assert.equal(s.enonces.length, 2, 'la fin tardive ne fait pas avancer la file une seconde fois');
  });

  it('erreur : on passe à la phrase suivante, sans reprise de l’énoncé', () => {
    const { s } = mise();
    s.dernier().e.erreur();
    assert.deepEqual(s.enonces.map((e) => e.phrase), ['Un.', 'Deux.']);
  });

  it('couper : file jetée, événements tardifs ignorés, reprendre après couper, un bloc nouveau ensuite est lu', () => {
    const { h, s, l } = mise();
    const vieux = s.dernier();
    s.journal.length = 0;
    l.couper();
    assert.deepEqual(s.journal, ['couper', 'reprendre']);
    vieux.e.debut();
    vieux.e.fin();
    vieux.e.erreur();
    h.avancer(BORNE_MAX_MS);
    assert.equal(s.enonces.length, 1, 'rien ne reprend seul');
    assert.equal(h.attendus(), 0, 'les bornes sont annulées');
    l.recevoir([tour(1, 'Un. Deux. Trois.'), tour(2, 'Après la coupure.')]);
    assert.equal(s.dernier().phrase, 'Après la coupure.');
  });

  it('un énoncé qui commence prévient la mesure ; un début d’énoncé coupé n’est pas compté', () => {
    const { h, s, l, debuts } = mise();
    h.avancer(700);
    s.dernier().e.debut();
    assert.deepEqual(debuts, [700]);
    const vieux = s.dernier();
    l.couper();
    vieux.e.debut();
    assert.deepEqual(debuts, [700]);
  });

  it('état « entendu » : pas commencée, commencée, finie ; une borne sans fin laisse commencée ; une coupure laisse les états', () => {
    const { h, s, l } = mise();
    const etats = () => l.entendu()[0]!.phrases.map((p) => p.etat);
    assert.deepEqual(etats(), ['pas commencée', 'pas commencée', 'pas commencée']);
    s.dernier().e.debut();
    assert.deepEqual(etats(), ['commencée', 'pas commencée', 'pas commencée']);
    s.dernier().e.fin();
    assert.deepEqual(etats(), ['finie', 'pas commencée', 'pas commencée']);
    s.dernier().e.debut();
    h.avancer(borneEnonce('Deux.'));
    assert.deepEqual(etats(), ['finie', 'commencée', 'pas commencée']);
    s.dernier().e.debut();
    l.couper();
    assert.deepEqual(etats(), ['finie', 'commencée', 'commencée']);
    assert.deepEqual(l.entendu()[0]!.phrases.map((p) => p.texte), ['Un.', 'Deux.', 'Trois.']);
    assert.deepEqual([l.entendu()[0]!.e, l.entendu()[0]!.n], ['e1', 1]);
  });

  it('seuls les 5 derniers blocs sont gardés', () => {
    const h = fausseHorloge();
    const s = fausseSynthese();
    const l = creerLecteur({ synthese: s, horloge: h });
    l.ouvrir([], 'e1');
    l.recevoir(Array.from({ length: 8 }, (_, i) => tour(i + 1, `Phrase ${i + 1}.`)));
    assert.deepEqual(l.entendu().map((b) => b.n), [4, 5, 6, 7, 8]);
  });

  it('plus de voix locale au moment de parler : la file est jetée, on se tait', () => {
    const { s, l } = mise();
    s.changerVoix([voixFr({ local: false })]);
    s.dernier().e.fin();
    assert.equal(s.enonces.length, 1);
    l.recevoir([tour(1, 'Un. Deux. Trois.'), tour(2, 'Suite.')]);
    assert.equal(s.enonces.length, 1);
  });

  it('un événement synchrone (fin dans parler) ne fait pas déborder la pile', () => {
    const h = fausseHorloge();
    const s = fausseSynthese();
    s.parler = function (phrase, voix, e) {
      s.enonces.push({ phrase, voix, e });
      e.debut();
      e.fin();
    };
    const l = creerLecteur({ synthese: s, horloge: h });
    l.ouvrir([], 'e1');
    l.recevoir([tour(1, Array.from({ length: 300 }, (_, i) => `P${i}.`).join(' '))]);
    assert.equal(s.enonces.length, 300);
  });

  it('sans synthèse : les marques avancent, rien n’est dit ni coupé', () => {
    const l = creerLecteur({ synthese: null, horloge: fausseHorloge() });
    l.ouvrir([], 'e1');
    l.recevoir([tour(1, 'Un.')]);
    l.couper();
    assert.deepEqual(l.entendu()[0]!.phrases, []);
  });
});
