// La garde « sur l'appareil » et la table des états du micro (gc-cockpit#135, REQ-004 à REQ-008, AC-4, AC-6, AC-7), avec une fausse reconnaissance et une
// fausse horloge : aucune attente réelle. Les recettes d'ordre et de sources sont dans `serveur/test/securite-micro.test.ts` (M-1, M-2, M-3).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { Micro, motsEtat, type SortiesMicro } from '../web/micro-etat.ts';
import { BORNE_DISPONIBLE_MS, etatDeCode, garder, lireResultats, RAISONS_MICRO, type Garde, type RaisonMicro } from '../web/reconnaissance.ts';
import { fausseReconnaissance, fin, part, vider } from './fixtures-micro.ts';
import { fausseHorloge } from './fixtures-voix.ts';

const sorties = (): SortiesMicro & { ajouts: string[]; envois: string[] } => {
  const s = { ajouts: [] as string[], envois: [] as string[], ajouter: (t: string) => void s.ajouts.push(t), envoyer: (t: string) => void s.envois.push(t) };
  return s;
};
const refus = (raison: RaisonMicro, nom = 'indisponible'): Garde => ({ pret: false, etat: { nom: nom as 'indisponible', raison } });

describe('garder : l’ordre exigé et chaque refus', () => {
  it('pas de constructeur, pas de processLocally au prototype, pas d’available : indisponible, available jamais interrogé', async () => {
    const h = fausseHorloge();
    assert.deepEqual(await garder(null, h), refus('sans-api'));
    const sansProto = fausseReconnaissance({ prototype: false });
    assert.deepEqual(await garder(sansProto, h), refus('sans-api'));
    const sansAvailable = fausseReconnaissance({ avecDisponible: false });
    assert.deepEqual(await garder(sansAvailable, h), refus('sans-api'));
    assert.ok(!sansProto.journal.includes('disponible') && !sansAvailable.journal.includes('disponible'));
  });

  it('les quatre mots d’available : seul « available » est prêt', async () => {
    const h = fausseHorloge();
    const jouer = (reponse: unknown) => garder(fausseReconnaissance({ reponse }), h);
    assert.deepEqual(await jouer('available'), { pret: true });
    assert.deepEqual(await jouer('downloadable'), { pret: false, etat: { nom: 'a-telecharger', raison: null } });
    assert.deepEqual(await jouer('downloading'), { pret: false, etat: { nom: 'telechargement', raison: null } });
    assert.deepEqual(await jouer('unavailable'), refus('sans-paquet'));
  });

  it('un mot inconnu, une valeur d’un autre type, undefined : « pas de réponse du navigateur »', async () => {
    const h = fausseHorloge();
    for (const reponse of ['nouveau-mot', 'Available', '', 1, true, null, undefined, { etat: 'available' }]) {
      assert.deepEqual(await garder(fausseReconnaissance({ reponse }), h), refus('sans-reponse'), String(reponse));
    }
  });

  it('un rejet et un available qui lève : « pas de réponse du navigateur »', async () => {
    const h = fausseHorloge();
    const rejet = fausseReconnaissance({ tenir: true });
    const p = garder(rejet, h);
    await vider();
    rejet.attentes[0]!.rejeter(new Error('x'));
    assert.deepEqual(await p, refus('sans-reponse'));
    const leve = fausseReconnaissance();
    leve.disponible = () => {
      throw new Error('x');
    };
    assert.deepEqual(await garder(leve, h), refus('sans-reponse'));
  });

  it('pas de réponse dans la borne : refus à BORNE_DISPONIBLE_MS exactement, ni avant ni de réponse tardive prise pour une garde levée', async () => {
    const h = fausseHorloge();
    const r = fausseReconnaissance({ tenir: true });
    let rendu: Garde | null = null;
    void garder(r, h).then((g) => (rendu = g));
    await vider();
    h.avancer(BORNE_DISPONIBLE_MS - 1);
    await vider();
    assert.equal(rendu, null, 'avant la borne : on attend');
    h.avancer(1);
    await vider();
    assert.deepEqual(rendu, refus('sans-reponse'));
    r.attentes[0]!.resoudre('available'); // la réponse tardive ne change plus rien
    await vider();
    assert.deepEqual(rendu, refus('sans-reponse'));
  });

  it('une réponse dans la borne annule la minuterie de la borne', async () => {
    const h = fausseHorloge();
    await garder(fausseReconnaissance(), h);
    assert.equal(h.attendus(), 0);
  });
});

describe('table des codes d’erreur', () => {
  const attendu: [string, string, RaisonMicro][] = [
    ['language-not-supported', 'indisponible', 'langue'],
    ['not-allowed', 'arrete', 'micro-refuse'],
    ['service-not-allowed', 'arrete', 'service-refuse'],
    ['audio-capture', 'arrete', 'micro-introuvable'],
    ['network', 'arrete', 'reseau'],
  ];
  for (const [code, nom, raison] of attendu) {
    it(`${code} → ${nom}, « ${RAISONS_MICRO[raison]} »`, () => assert.deepEqual(etatDeCode(code), { nom, raison }));
  }

  it('un code inventé, ou qui est un nom de l’objet, arrête sans relance : « reconnaissance arrêtée »', () => {
    for (const code of ['x-nouveau', '', 'constructor', '__proto__', 'toString', 'NOT-ALLOWED']) {
      assert.deepEqual(etatDeCode(code), { nom: 'arrete', raison: 'arret' }, code);
    }
  });

  it('les mots de chaque raison sont ceux du plan', () => {
    assert.equal(RAISONS_MICRO['sans-api'], "ce navigateur ne sait pas reconnaître sur l'appareil");
    assert.equal(RAISONS_MICRO['sans-paquet'], 'pas de paquet français sur cet appareil');
    assert.equal(RAISONS_MICRO['sans-reponse'], 'pas de réponse du navigateur');
    assert.equal(RAISONS_MICRO.relances, 'plus rien entendu : rouvre le micro');
    assert.equal(motsEtat({ nom: 'ecoute', raison: null }, 'dictee'), 'dictée en cours');
    assert.equal(motsEtat({ nom: 'ecoute', raison: null }, 'appel'), 'écoute ouverte');
    assert.equal(motsEtat({ nom: 'a-telecharger', raison: null }, null), 'paquet français à télécharger');
  });
});

describe('le paquet français : install sur un clic seulement, available redemandé', () => {
  const monde = (o: Parameters<typeof fausseReconnaissance>[0]) => {
    const h = fausseHorloge();
    const r = fausseReconnaissance(o);
    const m = new Micro({ reconnaissance: r, horloge: h });
    return { h, r, m, s: sorties() };
  };

  it('downloadable : le bouton le dit, AUCUN install tant qu’il n’y a pas de clic ; le clic lance install, puis available est redemandé avant « prêt »', async () => {
    const { r, m, s } = monde({ reponse: 'downloadable' });
    await m.verifier();
    assert.equal(m.lire().etat.nom, 'a-telecharger');
    assert.ok(!r.journal.includes('installer'), 'aucun install d’office');
    r.reponse = 'available'; // le paquet est là quand available est redemandé
    m.cliquer('projet-a/maire-1', 'dictee', 1500, s);
    assert.equal(m.lire().etat.nom, 'telechargement', 'pendant la promesse');
    await vider();
    assert.deepEqual(r.journal, ['local', 'disponible', 'installer', 'local', 'disponible']);
    assert.equal(m.lire().etat.nom, 'pret');
    assert.ok(!r.journal.includes('demarrer'), 'l’installation n’ouvre pas l’écoute');
  });

  it('un install qui réussit mais dont available dit encore « downloadable » : pas « prêt »', async () => {
    const { m, s } = monde({ reponse: 'downloadable' });
    await m.verifier();
    m.cliquer('projet-a/maire-1', 'dictee', 1500, s);
    await vider();
    assert.equal(m.lire().etat.nom, 'a-telecharger');
  });

  it('install rend faux : « refusé ou impossible », actif ; install rejette : « en échec »', async () => {
    const faux = monde({ reponse: 'downloadable', installation: false });
    await faux.m.verifier();
    faux.m.cliquer('projet-a/maire-1', 'dictee', 1500, faux.s);
    await vider();
    assert.deepEqual(faux.m.lire().etat, { nom: 'arrete', raison: 'install-refuse' });
    const rejet = monde({ reponse: 'downloadable', tenirInstall: true });
    await rejet.m.verifier();
    rejet.m.cliquer('projet-a/maire-1', 'dictee', 1500, rejet.s);
    await vider();
    rejet.r.attentesInstall[0]!.rejeter(new Error('x'));
    await vider();
    assert.deepEqual(rejet.m.lire().etat, { nom: 'arrete', raison: 'install-echec' });
  });

  it('pas d’install au navigateur : refus dit en mots, aucun install appelé', async () => {
    const { r, m, s } = monde({ reponse: 'downloadable', avecInstaller: false });
    await m.verifier();
    m.cliquer('projet-a/maire-1', 'dictee', 1500, s);
    await vider();
    assert.equal(m.lire().etat.raison, 'install-refuse');
    assert.ok(!r.journal.includes('installer'));
  });

  it('downloading : un clic relit la garde, il n’installe pas ; unavailable : un clic ne fait rien', async () => {
    const dl = monde({ reponse: 'downloading' });
    await dl.m.verifier();
    assert.equal(dl.m.lire().etat.nom, 'telechargement');
    dl.r.reponse = 'available';
    dl.m.cliquer('projet-a/maire-1', 'dictee', 1500, dl.s);
    await vider();
    assert.equal(dl.m.lire().etat.nom, 'pret');
    assert.ok(!dl.r.journal.includes('installer') && !dl.r.journal.includes('demarrer'));
    const un = monde({ reponse: 'unavailable' });
    await un.m.verifier();
    const avant = [...un.r.journal];
    un.m.cliquer('projet-a/maire-1', 'dictee', 1500, un.s);
    await vider();
    assert.deepEqual(un.r.journal, avant);
    assert.deepEqual(un.m.lire().etat, { nom: 'indisponible', raison: 'sans-paquet' });
  });
});

describe('le contrôleur ne demande rien avant d’être utilisé', () => {
  it('construit, il n’interroge rien ; verifier interroge une fois, jamais le micro', async () => {
    const h = fausseHorloge();
    const r = fausseReconnaissance();
    let poses = 0;
    const m = new Micro({ reconnaissance: r, horloge: h, surCachee: () => (poses++, () => {}) });
    assert.deepEqual(r.journal, []);
    assert.equal(poses, 0);
    assert.equal(m.lire().etat.nom, 'verification');
    await m.verifier();
    assert.deepEqual(r.journal, ['local', 'disponible']);
    assert.equal(poses, 0, 'l’écouteur de page cachée n’est posé qu’au premier clic');
  });
});

describe('lireResultats', () => {
  it('finaux avec clé session:index, partiel à part, à partir de resultIndex', () => {
    const liste = [fin('un'), fin(' deux '), part('trois'), part('quatre')];
    assert.deepEqual(lireResultats(3, 1, liste), { finaux: [{ cle: '3:1', texte: 'deux' }], partiel: 'trois quatre' });
    assert.deepEqual(lireResultats(3, 0, []), { finaux: [], partiel: '' });
    assert.deepEqual(lireResultats(3, -4, [fin('a')]).finaux, [{ cle: '3:0', texte: 'a' }]);
  });
});
