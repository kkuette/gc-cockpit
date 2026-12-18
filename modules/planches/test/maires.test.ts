// Les maires d'une instance (#94, WI-2) : identités, premier maire, rapprochement d'une valeur à un maire, maire d'une chaîne,
// lecture tolérante d'une config brute. Table commune aux trois copies de `maires.ts` (planches, questions, city : leur égalité
// est vérifiée par serveur/test/maires-copies.test.ts). Noms factices seulement (`projet-a`, `maire-1`, `rig-a1`…).
// Aucun import de valeur du cœur : un test de module tourne dans une copie isolée du module (outils/installation.ts).
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  connue,
  decouper,
  deChaine,
  deSession,
  HISTORIQUE,
  identites,
  nomMaire,
  plusieurs,
  premier,
  premierDuRig,
  projetsDeConfig,
  rapprocher,
  RE_IDENTITE,
  type ProjetLu,
} from '../maires.ts';

// Trois maires, deux projets. Modèles : maire-1 `mayor-1`, maire-2 `mayor-2`, projet-b/maire-3 `mayor-3` ; maire-4 (projet-b)
// porte le même modèle que maire-1 (homonyme) ; maire-5 (projet-b) n'en déclare aucun (modèle par défaut `mayor`).
const PROJETS: ProjetLu[] = [
  { id: 'projet-a', nom: 'Projet A', maires: [{ id: 'maire-1', modele: 'mayor-1' }, { id: 'maire-2', modele: ' mayor-2 ' }], rigs: ['rig-a1', 'rig-a2'] },
  { id: 'projet-b', maires: [{ id: 'maire-3', modele: 'mayor-3' }, { id: 'maire-4', modele: 'mayor-1' }, { id: 'maire-5' }], rigs: ['rig-b'] },
];
// Sans homonyme.
const SANS_HOMONYME: ProjetLu[] = [PROJETS[0] as ProjetLu, { id: 'projet-b', maires: [{ id: 'maire-3', modele: 'mayor-3' }, { id: 'maire-5' }], rigs: ['rig-b'] }];
const IMPLICITE: ProjetLu[] = [{ id: 'principal', nom: 'cockpit', maires: [{ id: 'maire' }], rigs: [], implicite: true }];
const UN_SEUL: ProjetLu[] = [{ id: 'projet-a', maires: [{ id: 'maire-1', modele: 'mayor-1' }], rigs: ['rig-a1'] }];

describe('identités', () => {
  it('dans l’ordre de la config, toutes conformes à RE_IDENTITE', () => {
    assert.deepEqual(identites(PROJETS), ['projet-a/maire-1', 'projet-a/maire-2', 'projet-b/maire-3', 'projet-b/maire-4', 'projet-b/maire-5']);
    for (const i of identites(PROJETS)) assert.match(i, RE_IDENTITE);
  });

  it('un id hors grammaire, un projet réservé ou un doublon est sauté, sans lever', () => {
    const lues = identites([
      { id: 'Projet-X', maires: [{ id: 'maire-1' }] },
      { id: 'citer', maires: [{ id: 'maire-1' }] },
      { id: 'projet-a', maires: [{ id: 'Maire' }, { id: 'a_b' }, { id: 'maire-1' }, { id: 'maire-1' }] },
      { id: 'projet-a', maires: [{ id: 'maire-1' }, { id: 'maire-2' }] },
    ]);
    assert.deepEqual(lues, ['projet-a/maire-1', 'projet-a/maire-2']);
    assert.deepEqual(identites(undefined as unknown as ProjetLu[]), []);
  });

  it('plusieurs : au moins deux identités (D-1)', () => {
    assert.equal(plusieurs(PROJETS), true);
    assert.equal(plusieurs(UN_SEUL), false);
    assert.equal(plusieurs(IMPLICITE), false);
    assert.equal(plusieurs([]), false);
    assert.equal(plusieurs([{ id: 'projet-a', maires: [{ id: 'maire-1' }] }, { id: 'projet-b', maires: [{ id: 'maire-1' }] }]), true);
  });

  it('premier : premier maire du premier projet ; null sans maire', () => {
    assert.equal(premier(PROJETS), 'projet-a/maire-1');
    assert.equal(premier(IMPLICITE), HISTORIQUE);
    assert.equal(premier([]), null);
  });

  it('premierDuRig : premier maire du projet qui liste le rig, sinon null', () => {
    assert.equal(premierDuRig(PROJETS, 'rig-a2'), 'projet-a/maire-1');
    assert.equal(premierDuRig(PROJETS, 'rig-b'), 'projet-b/maire-3');
    assert.equal(premierDuRig(PROJETS, 'rig-c'), null);
    assert.equal(premierDuRig(PROJETS, ''), null);
    assert.equal(premierDuRig(PROJETS, 42), null);
    assert.equal(premierDuRig(IMPLICITE, 'rig-a1'), null); // le projet implicite ne liste aucun rig
  });

  it('decouper et connue', () => {
    assert.deepEqual(decouper('projet-a/maire-1'), { projet: 'projet-a', maire: 'maire-1' });
    for (const mauvais of ['maire-1', 'Projet-A/maire-1', 'projet-a/maire-1/x', 'citer/maire-1', 'taches/maire-1', '', 7, null, `${'a'.repeat(25)}/b`]) {
      assert.equal(decouper(mauvais), null, JSON.stringify(mauvais));
    }
    assert.equal(connue('projet-b/maire-5', PROJETS), true);
    assert.equal(connue('projet-b/maire-9', PROJETS), false);
    assert.equal(connue('maire-1', PROJETS), false);
    assert.equal(connue(undefined, PROJETS), false);
  });

  it('nomMaire : `<maire> · <nom du projet>`, identités et noms seulement', () => {
    assert.equal(nomMaire('projet-a/maire-1', PROJETS), 'maire-1 · Projet A');
    assert.equal(nomMaire('projet-b/maire-3', PROJETS), 'maire-3 · projet-b'); // projet sans nom : son id
    assert.equal(nomMaire('projet-b/maire-9', PROJETS), 'projet-b/maire-9'); // identité de bonne forme, inconnue
    assert.equal(nomMaire('n’importe quoi\u0007', PROJETS), 'maire inconnu'); // jamais recopié
    assert.equal(nomMaire(undefined, PROJETS), 'maire inconnu');
  });
});

describe('rapprocher (D-2, AC-1)', () => {
  const ident = (identite: string) => ({ identite });
  const table: [string, unknown, ProjetLu[], ReturnType<typeof rapprocher>][] = [
    ['valeur entière = modèle', 'mayor-2', PROJETS, ident('projet-a/maire-2')], // le modèle déclaré est rogné
    ['valeur entière = modèle d’un autre projet', 'mayor-3', PROJETS, ident('projet-b/maire-3')],
    ['forme qualifiée <rig>/<modele> : dernier segment', 'rig-a1/mayor-2', PROJETS, ident('projet-a/maire-2')],
    ['dernier segment après plusieurs `/`', 'a/b/mayor-3', PROJETS, ident('projet-b/maire-3')],
    ['modèle par défaut quand le maire n’en déclare pas', 'mayor', PROJETS, ident('projet-b/maire-5')],
    ['défaut qualifié', 'rig-b/mayor', PROJETS, ident('projet-b/maire-5')],
    ['homonyme : deux maires, même modèle', 'mayor-1', PROJETS, 'ambigu'],
    ['homonyme qualifié', 'rig-a1/mayor-1', PROJETS, 'ambigu'],
    ['sans homonyme, le même modèle désigne un seul maire', 'mayor-1', SANS_HOMONYME, ident('projet-a/maire-1')],
    ['aucune correspondance', 'zzz', PROJETS, 'inconnu'],
    ['qualifiée sans correspondance', 'rig-a1/zzz', PROJETS, 'inconnu'],
    ['valeur égale à l’id sans égaler le modèle (OQ-1)', 'maire-3', PROJETS, 'inconnu'],
    ['identité complète : ce n’est pas un modèle', 'projet-b/maire-3', PROJETS, 'inconnu'],
    ['segment vide après `/`', 'rig-a1/', PROJETS, 'inconnu'],
    ['valeur vide', '', PROJETS, 'inconnu'],
    ['non textuelle : undefined', undefined, PROJETS, 'inconnu'],
    ['non textuelle : nombre', 3, PROJETS, 'inconnu'],
    ['non textuelle : objet', { toString: () => 'mayor-1' }, PROJETS, 'inconnu'],
    ['majuscules : comparaison exacte', 'MAYOR-2', PROJETS, 'inconnu'],
    ['avec une espace autour', ' mayor-2', PROJETS, 'inconnu'],
    ['caractère de contrôle', 'mayor-2\n', PROJETS, 'inconnu'],
    ['200 caractères', 'm'.repeat(200), PROJETS, 'inconnu'],
    ['200 caractères dont le dernier segment est un modèle', `${'r'.repeat(190)}/mayor-2`, PROJETS, 'inconnu'],
    ['128 caractères : la borne est admise', `${'r'.repeat(119)}/mayor-2`, PROJETS, ident('projet-a/maire-2')],
    ['un seul maire : sans correspondance exigée (BR-4)', 'zzz', UN_SEUL, ident('projet-a/maire-1')],
    ['un seul maire : valeur vide', '', UN_SEUL, ident('projet-a/maire-1')],
    ['un seul maire : valeur non textuelle', undefined, UN_SEUL, ident('projet-a/maire-1')],
    ['config à section `maire` seule', 'n’importe quoi', IMPLICITE, ident('principal/maire')],
    ['aucun maire', 'mayor', [], 'inconnu'],
  ];
  for (const [nom, valeur, projets, attendu] of table) {
    it(nom, () => assert.deepEqual(rapprocher(valeur, projets), attendu));
  }

  it('le résultat ne recopie jamais la valeur (identité ou mot fixe)', () => {
    for (const v of ['zzz', 'mayor-1', 'x'.repeat(300)]) {
      const r = rapprocher(v, PROJETS);
      assert.ok(typeof r === 'string' ? r === 'inconnu' || r === 'ambigu' : identites(PROJETS).includes(r.identite));
    }
  });
});

describe('deSession : GC_AGENT puis GC_TEMPLATE (D-2, AC-1)', () => {
  it('GC_AGENT qui désigne un maire l’emporte', () => {
    assert.deepEqual(deSession({ GC_AGENT: 'mayor-2', GC_TEMPLATE: 'rig-b/mayor-3' }, PROJETS), { identite: 'projet-a/maire-2' });
  });
  it('GC_AGENT sans correspondance (session de pool), GC_TEMPLATE correspondant', () => {
    assert.deepEqual(deSession({ GC_AGENT: 'pool-17', GC_TEMPLATE: 'rig-a1/mayor-3' }, PROJETS), { identite: 'projet-b/maire-3' });
  });
  it('GC_AGENT absent ou vide : GC_TEMPLATE', () => {
    assert.deepEqual(deSession({ GC_TEMPLATE: 'rig-a1/mayor-2' }, PROJETS), { identite: 'projet-a/maire-2' });
    assert.deepEqual(deSession({ GC_AGENT: '', GC_TEMPLATE: 'mayor-3' }, PROJETS), { identite: 'projet-b/maire-3' });
  });
  it('GC_AGENT ambigu : on s’arrête, GC_TEMPLATE n’est pas essayé', () => {
    assert.equal(deSession({ GC_AGENT: 'mayor-1', GC_TEMPLATE: 'mayor-3' }, PROJETS), 'ambigu');
  });
  it('GC_AGENT inconnu et GC_TEMPLATE ambigu : ambigu', () => {
    assert.equal(deSession({ GC_AGENT: 'pool-1', GC_TEMPLATE: 'mayor-1' }, PROJETS), 'ambigu');
  });
  it('rien ne correspond : inconnu', () => {
    assert.equal(deSession({ GC_AGENT: 'pool-1', GC_TEMPLATE: 'zzz' }, PROJETS), 'inconnu');
    assert.equal(deSession({}, PROJETS), 'inconnu');
  });
  it('un seul maire : ce maire, sans variable', () => {
    assert.deepEqual(deSession({}, UN_SEUL), { identite: 'projet-a/maire-1' });
    assert.deepEqual(deSession({}, IMPLICITE), { identite: HISTORIQUE });
  });
  it('ne lit pas process.env : l’environnement est un argument', () => {
    const avant = process.env.GC_AGENT;
    process.env.GC_AGENT = 'mayor-3';
    try {
      assert.equal(deSession({}, PROJETS), 'inconnu');
    } finally {
      if (avant === undefined) delete process.env.GC_AGENT;
      else process.env.GC_AGENT = avant;
    }
  });
});

describe('deChaine (BR-26 à BR-28, D-3)', () => {
  it('une valeur qui désigne exactement un maire : ce maire, sans marque (E22)', () => {
    assert.deepEqual(deChaine('mayor-2', 'rig-a1', PROJETS), { identite: 'projet-a/maire-2', parDefaut: false, sansProjet: false });
    assert.deepEqual(deChaine('rig-a1/mayor-3', 'rig-a1', PROJETS), { identite: 'projet-b/maire-3', parDefaut: false, sansProjet: false }); // le rig ne restreint pas une valeur sans homonyme
  });
  it('homonymes : on ne garde que le projet du rig (E24)', () => {
    assert.deepEqual(deChaine('mayor-1', 'rig-a1', PROJETS), { identite: 'projet-a/maire-1', parDefaut: false, sansProjet: false });
    assert.deepEqual(deChaine('mayor-1', 'rig-b', PROJETS), { identite: 'projet-b/maire-4', parDefaut: false, sansProjet: false });
  });
  it('homonymes sans projet pour le rig : manque, repli au premier maire du premier projet', () => {
    assert.deepEqual(deChaine('mayor-1', 'rig-c', PROJETS), { identite: 'projet-a/maire-1', parDefaut: true, sansProjet: true });
  });
  it('homonymes dans le projet du rig lui-même : manque, repli au premier maire du projet du rig', () => {
    const deux: ProjetLu[] = [{ id: 'projet-a', maires: [{ id: 'maire-1', modele: 'm' }, { id: 'maire-2', modele: 'm' }], rigs: ['rig-a1'] }, { id: 'projet-b', maires: [{ id: 'maire-3', modele: 'n' }], rigs: ['rig-b'] }];
    assert.deepEqual(deChaine('m', 'rig-a1', deux), { identite: 'projet-a/maire-1', parDefaut: true, sansProjet: false });
  });
  it('valeur manquante : premier maire du projet du rig, marque « par défaut » (E23)', () => {
    assert.deepEqual(deChaine(undefined, 'rig-b', PROJETS), { identite: 'projet-b/maire-3', parDefaut: true, sansProjet: false });
    assert.deepEqual(deChaine('', 'rig-a2', PROJETS), { identite: 'projet-a/maire-1', parDefaut: true, sansProjet: false });
  });
  it('valeur inconnue, rig sans projet : premier maire du premier projet, « sans projet » (E25)', () => {
    assert.deepEqual(deChaine('zzz', 'rig-c', PROJETS), { identite: 'projet-a/maire-1', parDefaut: true, sansProjet: true });
    assert.deepEqual(deChaine('zzz', undefined, PROJETS), { identite: 'projet-a/maire-1', parDefaut: true, sansProjet: true });
  });
  it('valeur vide, de 200 caractères, non textuelle (AC-20) : manque', () => {
    for (const v of ['', 'm'.repeat(200), 7, null, { a: 1 }]) {
      assert.deepEqual(deChaine(v, 'rig-b', PROJETS), { identite: 'projet-b/maire-3', parDefaut: true, sansProjet: false }, JSON.stringify(v));
    }
  });
  it('un seul maire : ce maire, ni repli ni marque ni « sans projet »', () => {
    for (const projets of [UN_SEUL, IMPLICITE]) {
      assert.deepEqual(deChaine('zzz', 'rig-c', projets), { identite: (projets[0] as ProjetLu).id + '/' + (projets[0] as ProjetLu).maires[0]?.id, parDefaut: false, sansProjet: false });
    }
  });
  it('aucun maire lisible : identité nulle', () => {
    assert.deepEqual(deChaine('mayor', 'rig-a1', []), { identite: null, parDefaut: false, sansProjet: false });
  });
});

describe('projetsDeConfig : lecture tolérante (AC-2)', () => {
  it('sans `projets` : le projet implicite, un seul maire `principal/maire`', () => {
    for (const config of [{}, { maire: { modele: 'mayor-9', api: 'http://x' } }, { titre: 'Mon cockpit' }, null, undefined, 'texte', 12, []]) {
      const p = projetsDeConfig(config);
      assert.deepEqual(identites(p), [HISTORIQUE], JSON.stringify(config));
      assert.equal(plusieurs(p), false);
      assert.equal(p[0]?.implicite, true);
    }
  });
  it('le modèle de la section `maire` est gardé ; le nom du projet vient du titre sans caractère de contrôle', () => {
    const p = projetsDeConfig({ titre: 'Mon\u0007 cockpit', maire: { modele: 'mayor-9' } });
    assert.equal(p[0]?.nom, 'Mon cockpit');
    assert.equal(p[0]?.maires[0]?.modele, 'mayor-9');
  });
  it('`projets` mal formé au point que le cœur l’ignorerait : projet implicite', () => {
    for (const projets of ['x', 3, {}, [], [null, 4, 'a'], [{ id: 'Mauvais', maires: [{ id: 'm' }] }], [{ id: 'projet-a', maires: [] }], [{ id: 'projet-a' }], [{ id: 'citer', maires: [{ id: 'm' }] }]]) {
      assert.deepEqual(identites(projetsDeConfig({ projets })), [HISTORIQUE], JSON.stringify(projets));
    }
  });
  it('sinon les projets et maires aux ids valides, dans l’ordre, sans les refus du cœur', () => {
    const p = projetsDeConfig({
      projets: [
        { id: 'projet-a', nom: 'Projet A', maires: [{ id: 'maire-1', modele: 'mayor-1', api: 'http://x', acces: ['a'] }, { id: 'MAIRE' }, { id: 'maire-1' }, { id: 'maire-2' }], rigs: ['rig-a1', 7, 'rig\n'], sources: [{ nom: 's' }] },
        { id: 'projet-a', maires: [{ id: 'maire-9' }] }, // doublon : sauté
        { id: 'projet-b', nom: 'a\u0000b', maires: [{ id: 'maire-3' }] },
        { id: 'projet-c', maires: [] }, // sans maire lisible : sauté
        { id: 'projet-d', maires: [{ id: 'maire-4' }], rigs: ['rig-a1'] }, // un rig dans deux projets : le cœur refuse, ici le premier gagne
      ],
      maire: { modele: 'ignoré' }, // le cœur refuse `maire` avec `projets` : lecture tolérante
    });
    assert.deepEqual(identites(p), ['projet-a/maire-1', 'projet-a/maire-2', 'projet-b/maire-3', 'projet-d/maire-4']);
    assert.deepEqual(p[0]?.rigs, ['rig-a1']);
    assert.equal(p[1]?.nom, 'projet-b');
    assert.equal(premierDuRig(p, 'rig-a1'), 'projet-a/maire-1');
    assert.deepEqual(rapprocher('mayor-1', p), { identite: 'projet-a/maire-1' });
    assert.equal(rapprocher('mayor', p), 'ambigu'); // maire-2, maire-3 et maire-4 sans modèle : tous `mayor`
  });
  it('ne recopie dans le résultat aucune clé de config d’un maire (socket, accès, chemins)', () => {
    const p = projetsDeConfig({ projets: [{ id: 'projet-a', maires: [{ id: 'maire-1', modele: 'm', api: 'http://secret', acces: ['ssh'], tmux: '/s' }, { id: 'maire-2' }] }] });
    assert.deepEqual(Object.keys(p[0]?.maires[0] ?? {}).sort(), ['id', 'modele']);
    assert.equal(JSON.stringify(p).includes('secret'), false);
  });
  it('la lecture à deux maires donne le mode « plusieurs » et la même règle que le cœur', () => {
    const p = projetsDeConfig({ projets: [{ id: 'projet-a', maires: [{ id: 'maire-1', modele: 'mayor-1' }, { id: 'maire-2', modele: 'mayor-2' }] }] });
    assert.equal(plusieurs(p), true);
    assert.deepEqual(rapprocher('mayor-2', p), { identite: 'projet-a/maire-2' });
  });
});
