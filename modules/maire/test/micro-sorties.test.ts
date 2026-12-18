// Ce que l'hôte fait des sorties du micro (gc-cockpit#135, étape 2, WI-3) : la fabrique `creerSorties` et le suivi `occupation`, SANS React, avec le VRAI
// contrôleur, une fausse reconnaissance et une horloge injectée (aucun délai réel).
//   C-2 : la fabrique lit l'état de l'hôte à CHAQUE sortie, jamais celui du clic : un refus ou un appel fermé APRÈS `cliquer` refuse l'envoi suivant.
//   C-4 : un texte reconnu est parti OU dans le champ, jamais nulle part (question, invite, approbation, téléversement, commande, appel fermé).
// Les noms sont factices (`projet-a/maire-1`).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { GARDE_REPRISE_MS, Micro } from '../web/micro-etat.ts';
import { creerSorties, occupation, RAISON_APPEL_FERME, RAISON_COMMANDE, suivreEnvoi, type HoteMicro } from '../web/micro-sorties.ts';
import { fausseReconnaissance, fin, vider, type FausseReconnaissance } from './fixtures-micro.ts';
import { fausseHorloge } from './fixtures-voix.ts';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const DELAI = 1500;

// Un hôte dont l'état se change après coup, et qui garde ce qu'on lui a fait : ce qui est parti, ce qui est revenu au champ, ce qui a été dit.
const unHote = () => {
  const h: HoteMicro & { champ: string[]; envois: [string, number][]; dits: string[] } = {
    enAppel: true,
    refus: () => null,
    champ: [],
    envois: [],
    dits: [],
    ajouter: (t) => void h.champ.push(t),
    envoyer: (t, p) => void h.envois.push([t, p]),
    dire: (r) => void h.dits.push(r),
  };
  return h;
};
const monde = async () => {
  const horloge = fausseHorloge();
  const r = fausseReconnaissance();
  const m = new Micro({ reconnaissance: r, horloge });
  await m.verifier();
  const h = unHote();
  const occ = occupation(m);
  m.cliquer(M1, 'appel', DELAI, creerSorties(() => h, occ)); // l'hôte est lu à chaque sortie : on peut le changer APRÈS ce clic
  await vider();
  const dire = (texte: string) => {
    r.derniere().resultat(0, [fin(texte)]);
    horloge.avancer(DELAI);
  };
  return { horloge, r, m, h, occ, dire };
};
const demarrages = (r: FausseReconnaissance) => r.journal.filter((j) => j === 'demarrer').length;

describe('C-2 : l’hôte est relu à chaque sortie, jamais figé au clic', () => {
  it('rien d’ouvert au clic, une question ouverte APRÈS : le tour fini n’est pas envoyé, il revient au champ avec sa raison', async () => {
    const { h, dire } = await monde();
    h.refus = () => 'une question est ouverte';
    dire('bonjour le maire');
    assert.deepEqual(h.envois, [], 'rien n’est parti');
    assert.deepEqual(h.champ, ['bonjour le maire'], 'le texte est dans le champ');
    assert.deepEqual(h.dits, ['une question est ouverte']);
  });

  it('l’appel est fermé APRÈS le clic : le tour fini n’est pas envoyé « à la voix », il revient au champ', async () => {
    const { h, dire } = await monde();
    h.enAppel = false;
    dire('bonjour le maire');
    assert.deepEqual(h.envois, []);
    assert.deepEqual(h.champ, ['bonjour le maire']);
    assert.deepEqual(h.dits, [RAISON_APPEL_FERME]);
  });

  it('le contraire : refusé au clic, plus rien d’ouvert ensuite, le tour part (l’état du clic ne pèse pas)', async () => {
    const horloge = fausseHorloge();
    const r = fausseReconnaissance();
    const m = new Micro({ reconnaissance: r, horloge });
    await m.verifier();
    const h = unHote();
    h.refus = () => 'une invite est ouverte';
    m.cliquer(M1, 'appel', DELAI, creerSorties(() => h, occupation(m)));
    await vider();
    h.refus = () => null;
    r.derniere().resultat(0, [fin('bonjour')]);
    horloge.avancer(DELAI);
    assert.deepEqual(h.envois, [['bonjour', 0]]);
    assert.deepEqual(h.champ, []);
  });

  it('un refus rend l’écoute : elle reprend après la garde, sans rester suspendue à un envoi qui n’a pas eu lieu', async () => {
    const { horloge, r, h, dire } = await monde();
    h.refus = () => 'une question est ouverte';
    dire('premier tour');
    assert.equal(demarrages(r), 1, 'l’écoute est suspendue le temps de la décision');
    horloge.avancer(GARDE_REPRISE_MS);
    await vider();
    assert.equal(demarrages(r), 2, 'puis elle reprend');
  });
});

describe('C-4 : un texte reconnu est parti ou dans le champ, jamais nulle part', () => {
  const cas: { nom: string; plus: (h: HoteMicro) => void; texte: string; raison: string | RegExp }[] = [
    { nom: 'question ouverte', plus: (h) => (h.refus = () => 'une question est ouverte'), texte: 'bonjour', raison: 'une question est ouverte' },
    { nom: 'invite ou approbation', plus: (h) => (h.refus = () => 'le maire attend une réponse'), texte: 'bonjour', raison: 'le maire attend une réponse' },
    { nom: 'téléversement en cours', plus: (h) => (h.refus = () => 'attends la fin du téléversement des pièces'), texte: 'bonjour', raison: 'attends la fin du téléversement des pièces' },
    { nom: 'appel fermé', plus: (h) => (h.enAppel = false), texte: 'bonjour', raison: RAISON_APPEL_FERME },
    { nom: 'texte de commande « / »', plus: () => undefined, texte: '/cost', raison: RAISON_COMMANDE },
    { nom: 'texte de commande « ! »', plus: () => undefined, texte: '!ls', raison: RAISON_COMMANDE },
    { nom: 'aucun obstacle', plus: () => undefined, texte: 'bonjour', raison: '' },
  ];
  for (const c of cas) {
    it(`${c.nom} : exactement un des deux, avec la raison quand il revient`, async () => {
      const { h, dire } = await monde();
      c.plus(h);
      dire(c.texte);
      const parti = h.envois.length;
      const revenu = h.champ.length;
      assert.equal(parti + revenu, 1, `parti ${parti}, revenu ${revenu} : jamais nulle part, jamais aux deux`);
      if (c.raison === '') assert.deepEqual(h.envois, [[c.texte, 0]]);
      else {
        assert.deepEqual(h.champ, [c.texte], 'le texte revient tel quel, rien de plus');
        assert.deepEqual(h.dits, [c.raison]);
      }
    });
  }

  it('une commande reconnue n’est jamais envoyée, même appel ouvert et rien en travers', async () => {
    const { h, dire } = await monde();
    dire('/clear');
    assert.deepEqual(h.envois, []);
    assert.match(h.dits[0]!, /une commande ne part pas à la voix/);
  });
});

describe('l’occupation : la voix et un envoi en vol suspendent l’écoute, la reprise attend les deux', () => {
  const prete = async () => {
    const horloge = fausseHorloge();
    const r = fausseReconnaissance();
    const m = new Micro({ reconnaissance: r, horloge });
    await m.verifier();
    const h = unHote();
    const occ = occupation(m);
    m.cliquer(M1, 'appel', DELAI, creerSorties(() => h, occ));
    await vider();
    return { horloge, r, m, h, occ };
  };

  it('un envoi accepté suspend l’écoute jusqu’à sa fin ; la fin lève la suspension (la garde de reprise, puis un nouveau démarrage)', async () => {
    const { horloge, r, h, occ } = await prete();
    r.derniere().resultat(0, [fin('bonjour')]);
    horloge.avancer(DELAI);
    assert.equal(h.envois.length, 1);
    horloge.avancer(60_000);
    await vider();
    assert.equal(demarrages(r), 1, 'rien ne reprend tant que l’envoi n’est pas fini');
    occ.envoi(false);
    horloge.avancer(GARDE_REPRISE_MS);
    await vider();
    assert.equal(demarrages(r), 2);
  });

  it('la voix qui parle encore à la fin de l’envoi garde l’écoute suspendue ; elle reprend à la fin de la voix', async () => {
    const { horloge, r, h, occ } = await prete();
    occ.parle(true);
    assert.equal(h.envois.length, 0);
    occ.envoi(true);
    occ.envoi(false);
    horloge.avancer(60_000);
    await vider();
    assert.equal(demarrages(r), 1, 'la voix parle : pas de reprise');
    occ.parle(false);
    horloge.avancer(GARDE_REPRISE_MS);
    await vider();
    assert.equal(demarrages(r), 2, 'la voix a fini : l’écoute reprend');
  });
});

describe('B-1 : une Occupation appartient au Chat qui l’a créée', () => {
  const deuxMaires = async () => {
    const horloge = fausseHorloge();
    const r = fausseReconnaissance();
    const m = new Micro({ reconnaissance: r, horloge });
    await m.verifier();
    const h1 = unHote();
    const occ1 = occupation(m);
    m.cliquer(M1, 'appel', DELAI, creerSorties(() => h1, occ1));
    await vider();
    return { horloge, r, m, occ1 };
  };

  it('la fin d’envoi tardive d’un Chat démonté ne lève pas la suspension tenue par la voix d’un autre maire', async () => {
    const { horloge, r, m, occ1 } = await deuxMaires();
    let terminer!: () => void;
    const enVol = new Promise<void>((ok) => (terminer = ok));
    const commande = suivreEnvoi(() => enVol, occ1);
    // 1. un tour part de maire-1, l'envoi reste en vol
    r.derniere().resultat(0, [fin('bonjour')]);
    horloge.avancer(DELAI);
    void commande('maire.envoyer', {});
    // 2. changement de maire : arrêt de maire-1, puis clic sur maire-2
    const occ2 = occupation(m);
    m.arreter(M1);
    occ1.fermer();
    m.cliquer(M2, 'appel', DELAI, creerSorties(() => unHote(), occ2));
    await vider();
    const avant = demarrages(r);
    // 3. maire-2 parle : l'écoute se suspend
    occ2.parle(true);
    // 4. fin tardive de l'envoi de maire-1 (le chemin réel : le finally de suivreEnvoi)
    terminer();
    await vider();
    // 5. la garde passe : aucune session nouvelle tant que maire-2 parle
    horloge.avancer(GARDE_REPRISE_MS * 2);
    await vider();
    assert.equal(demarrages(r), avant, 'aucune session nouvelle pendant que maire-2 parle');
    occ2.parle(false);
    horloge.avancer(GARDE_REPRISE_MS);
    await vider();
    assert.equal(demarrages(r), avant + 1, 'une session de plus quand maire-2 se tait');
  });

  it('point à vérifier : maire-1 parle quand son Chat se démonte, maire-2 peut encore écouter', async () => {
    const { r, m, occ1 } = await deuxMaires();
    occ1.parle(true);
    occ1.fermer();
    m.arreter(M1);
    m.cliquer(M2, 'appel', DELAI, creerSorties(() => unHote(), occupation(m)));
    await vider();
    assert.equal(demarrages(r), 2, 'une session démarre pour maire-2');
  });

  it('point à vérifier : maire-1 a un envoi en vol quand son Chat se démonte, maire-2 peut encore écouter', async () => {
    const { r, m, occ1 } = await deuxMaires();
    occ1.envoi(true);
    occ1.fermer();
    m.cliquer(M2, 'appel', DELAI, creerSorties(() => unHote(), occupation(m)));
    await vider();
    assert.equal(demarrages(r), 2, 'une session démarre pour maire-2');
  });

  it('fermée, l’Occupation n’agit plus : un appel tardif de parle ou envoi ne suspend pas la nouvelle écoute', async () => {
    const { r, m, occ1 } = await deuxMaires();
    occ1.fermer();
    m.arreter(M1);
    const occ2 = occupation(m);
    m.cliquer(M2, 'appel', DELAI, creerSorties(() => unHote(), occ2));
    await vider();
    assert.equal(demarrages(r), 2);
    const avant = r.derniere().abandons;
    occ1.parle(true);
    occ1.envoi(true);
    occ1.envoi(false);
    occ1.parle(false);
    assert.equal(r.derniere().abandons, avant, 'la session de maire-2 n’est pas suspendue');
    assert.equal(m.lire().etat.nom, 'ecoute');
  });

  it('fermer une Occupation qui tenait quelque chose ne lève pas la suspension tenue par une autre', async () => {
    const { horloge, r, m, occ1 } = await deuxMaires();
    const occ2 = occupation(m);
    occ1.parle(true);
    occ2.parle(true);
    occ1.fermer();
    m.arreter(M1);
    m.cliquer(M2, 'appel', DELAI, creerSorties(() => unHote(), occ2));
    await vider();
    horloge.avancer(GARDE_REPRISE_MS * 2);
    await vider();
    assert.equal(demarrages(r), 1, 'la suspension d’occ2 tient encore');
    occ2.parle(false);
    horloge.avancer(GARDE_REPRISE_MS);
    await vider();
    assert.equal(demarrages(r), 2, 'l’écoute reprend quand occ2 lâche');
  });
});

describe('N-2 : le même Chat qui remonte retrouve une Occupation qui suspend', () => {
  it('fermée par un démontage simulé puis rouverte au remontage, elle suspend de nouveau l’écoute quand le maire parle, et la rend après', async () => {
    const horloge = fausseHorloge();
    const r = fausseReconnaissance();
    const m = new Micro({ reconnaissance: r, horloge });
    await m.verifier();
    const occ = occupation(m);
    occ.ouvrir();
    occ.fermer(); // les effets du montage sont rejoués : le nettoyage ferme l'occupation que le rendu garde en mémoire
    occ.ouvrir();
    m.cliquer(M1, 'appel', DELAI, creerSorties(() => unHote(), occ));
    await vider();
    assert.equal(demarrages(r), 1);
    const avant = r.derniere().abandons;
    occ.parle(true);
    assert.equal(r.derniere().abandons, avant + 1, 'la voix du maire suspend l’écoute : le micro ne l’entend pas');
    occ.parle(false);
    horloge.avancer(GARDE_REPRISE_MS);
    await vider();
    assert.equal(demarrages(r), 2, 'l’écoute reprend après la voix');
  });

  it('lecture de code : l’effet de `useMicro` rouvre l’occupation avant de rendre son nettoyage', () => {
    const source = readFileSync(new URL('../web/micro.tsx', import.meta.url), 'utf8');
    assert.match(source, /useEffect\(\(\) => \{\s*occ\?\.ouvrir\(\);\s*return \(\) => occ\?\.fermer\(\);\s*\}, \[occ\]\);/);
    assert.equal(source.split('occ?.fermer()').length - 1, 1, 'un seul nettoyage ferme l’occupation');
  });
});

describe('la fin de la commande d’envoi lève la suspension, quelle que soit son issue', () => {
  const issues: [string, () => Promise<unknown>][] = [
    ['réussie', () => Promise.resolve({ status: 'remis' })],
    ['rejetée', () => Promise.reject(new Error('403 refusé'))],
    ['levée tout de suite', () => {
      throw new Error('boum');
    }],
  ];
  for (const [nom, cmd] of issues) {
    it(`${nom} : l’écoute reprend après la garde, et le résultat de la commande passe tel quel`, async () => {
      const horloge = fausseHorloge();
      const r = fausseReconnaissance();
      const m = new Micro({ reconnaissance: r, horloge });
      await m.verifier();
      const h = unHote();
      const occ = occupation(m);
      m.cliquer(M1, 'appel', DELAI, creerSorties(() => h, occ));
      await vider();
      r.derniere().resultat(0, [fin('bonjour')]);
      horloge.avancer(DELAI); // le tour part : l'écoute est suspendue jusqu'à la fin de l'envoi
      horloge.avancer(60_000);
      await vider();
      assert.equal(demarrages(r), 1);
      const lance = suivreEnvoi(cmd, occ);
      const issue = await lance('maire.envoyer', {}).then(
        (v) => ({ ok: v }),
        (e: Error) => ({ erreur: e.message }),
      );
      assert.deepEqual(issue, nom === 'réussie' ? { ok: { status: 'remis' } } : { erreur: nom === 'rejetée' ? '403 refusé' : 'boum' });
      horloge.avancer(GARDE_REPRISE_MS);
      await vider();
      assert.equal(demarrages(r), 2, 'la suspension est levée');
    });
  }
});
