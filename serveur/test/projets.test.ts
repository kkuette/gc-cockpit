// Les projets de l'instance (#96) : normalisation pure, chaque refus, config à `maire` seule = projet implicite, ce que la page
// reçoit, ce qu'un module reçoit, rechargement à chaud valide et invalide. Noms factices seulement.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { ecartsConfig, nettoyerConfig } from '../src/forme-config.ts';
import { ERREURS, geler, normaliserProjets, RESERVES_ADRESSE, vueProjets } from '../src/projets.ts';
import type { ConfigVue } from '../src/protocole.ts';
import type { ConfigInstance } from '../src/serveur.ts';
import { lancer } from './aide.ts';

const FIXTURES = join(import.meta.dirname, 'modules');
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const attendre = async (ok: () => boolean, ms = 6000): Promise<void> => {
  const fin = Date.now() + ms;
  while (!ok()) {
    assert.ok(Date.now() < fin, 'état attendu non atteint');
    await new Promise((r) => setTimeout(r, 25));
  }
};

// Une config à deux projets et trois maires (noms factices).
const deuxProjets = (): ConfigInstance => ({
  projets: [
    {
      id: 'projet-a',
      nom: 'Projet A',
      maires: [
        { id: 'maire-1', modele: 'mayor-1', city: 'ville-x', tmux: '/chemin/socket-tmux' },
        { id: 'maire-2', modele: 'mayor-2', city: 'ville-x' },
      ],
      rigs: ['rig-a1', 'rig-a2'],
      sources: [{ nom: 'tickets-a', type: 'gitlab' }],
      racines: ['/chemin/docs-a'],
    },
    { id: 'projet-b', nom: 'Projet B', maires: [{ id: 'maire-3', modele: 'mayor-3', city: 'ville-x' }], rigs: ['rig-b'] },
  ],
});
// Modifie la config valide et rend le texte de l'unique erreur attendue.
function refus(modifier: (c: { projets: Record<string, unknown>[] } & ConfigInstance) => void): string[] {
  const c = clone(deuxProjets()) as { projets: Record<string, unknown>[] } & ConfigInstance;
  modifier(c);
  return normaliserProjets(c).erreurs;
}
const maires = (c: { projets: Record<string, unknown>[] }, i: number) => c.projets[i]?.maires as Record<string, unknown>[];

describe('normaliserProjets : projet implicite', () => {
  it('sans rien : un projet `principal`, un maire `maire`, tous les rigs, nom par défaut', () => {
    const { projets, erreurs } = normaliserProjets({});
    assert.deepEqual(erreurs, []);
    assert.deepEqual(projets, [{ id: 'principal', nom: 'cockpit', maires: [{ id: 'maire' }], rigs: [], sources: [], racines: [], implicite: true }]);
  });

  it('section `maire` seule : un projet à un maire qui reprend la section, `titre`, `tickets.sources`, `documents.racines`', () => {
    const config = { titre: 'Mon cockpit', maire: { modele: 'mayor-1', tmux: '/chemin/socket-tmux', acces: ['/usr/bin/kubectl', 'exec'] }, tickets: { sources: [{ nom: 'tickets-a' }], cadence: 60 }, documents: { racines: ['/chemin/docs-a'] } };
    const avant = clone(config);
    const { projets, erreurs } = normaliserProjets(config);
    assert.deepEqual(erreurs, []);
    assert.deepEqual(projets, [
      {
        id: 'principal',
        nom: 'Mon cockpit',
        maires: [{ id: 'maire', modele: 'mayor-1', tmux: '/chemin/socket-tmux', acces: ['/usr/bin/kubectl', 'exec'] }],
        rigs: [],
        sources: [{ nom: 'tickets-a' }],
        racines: ['/chemin/docs-a'],
        implicite: true,
      },
    ]);
    assert.deepEqual(config, avant, 'la config n’est pas modifiée');
  });

  it('une section de module mal formée n’est pas jugée par le cœur : aucun refus', () => {
    for (const config of [{ maire: 'x' }, { maire: null }, { tickets: { sources: 3 } }, { documents: 'x' }, { titre: 3 }]) {
      const { projets, erreurs } = normaliserProjets(config);
      assert.deepEqual(erreurs, [], JSON.stringify(config));
      assert.equal(projets.length, 1);
    }
  });

  it('`titre` : sans caractère de contrôle, 80 caractères au plus ; `id` de la section `maire` écrasé', () => {
    assert.equal(normaliserProjets({ titre: 'a\nb\u0000c' }).projets[0]?.nom, 'abc');
    assert.equal(normaliserProjets({ titre: 'x'.repeat(200) }).projets[0]?.nom.length, 80);
    assert.equal(normaliserProjets({ titre: '' }).projets[0]?.nom, 'cockpit');
    assert.equal(normaliserProjets({ maire: { id: 'autre' } }).projets[0]?.maires[0]?.id, 'maire');
  });
});

describe('normaliserProjets : `projets`', () => {
  it('une config valide : projets dans l’ordre de la config, nom par défaut = id, maires tels quels', () => {
    const { projets, erreurs } = normaliserProjets(deuxProjets());
    assert.deepEqual(erreurs, []);
    assert.deepEqual(projets.map((p) => p.id), ['projet-a', 'projet-b']);
    assert.deepEqual(projets[0]?.maires.map((m) => m.id), ['maire-1', 'maire-2']);
    assert.equal(projets[0]?.maires[0]?.tmux, '/chemin/socket-tmux', 'les clés du maire passent au module');
    assert.deepEqual(projets[1]?.sources, []);
    assert.equal(normaliserProjets({ projets: [{ id: 'p', maires: [{ id: 'm' }] }] }).projets[0]?.nom, 'p');
    assert.equal(projets[0]?.implicite, undefined);
  });

  it('bornes : 16 projets, 8 maires par projet, 32 maires, listes de rigs, sources et racines', () => {
    const projet = (i: number, n: number) => ({ id: `p${i}`, maires: Array.from({ length: n }, (_, k) => ({ id: `m${k}`, modele: `mod-${i}-${k}` })) });
    assert.deepEqual(normaliserProjets({ projets: Array.from({ length: 16 }, (_, i) => projet(i, 1)) }).erreurs, []);
    assert.deepEqual(normaliserProjets({ projets: Array.from({ length: 17 }, (_, i) => projet(i, 1)) }).erreurs, [ERREURS.liste]);
    assert.deepEqual(normaliserProjets({ projets: [projet(0, 8)] }).erreurs, []);
    assert.deepEqual(normaliserProjets({ projets: [projet(0, 9)] }).erreurs, [ERREURS.maires]);
    assert.deepEqual(normaliserProjets({ projets: [0, 1, 2, 3].map((i) => projet(i, 8)) }).erreurs, [], '32 maires : à la borne');
    assert.deepEqual(normaliserProjets({ projets: [...[0, 1, 2, 3].map((i) => projet(i, 8)), projet(4, 1)] }).erreurs, [ERREURS.tropDeMaires]);
    const avec = (cle: string, valeur: unknown) => normaliserProjets({ projets: [{ ...projet(0, 1), [cle]: valeur }] }).erreurs;
    assert.deepEqual(avec('rigs', Array.from({ length: 64 }, (_, i) => `rig-${i}`)), []);
    assert.deepEqual(avec('rigs', Array.from({ length: 65 }, (_, i) => `rig-${i}`)), [ERREURS.rigs]);
    assert.deepEqual(avec('sources', Array.from({ length: 16 }, (_, i) => ({ nom: `s${i}` }))), []);
    assert.deepEqual(avec('sources', Array.from({ length: 17 }, (_, i) => ({ nom: `s${i}` }))), [ERREURS.sources]);
    assert.deepEqual(avec('racines', Array.from({ length: 16 }, (_, i) => `/r${i}`)), []);
    assert.deepEqual(avec('racines', Array.from({ length: 17 }, (_, i) => `/r${i}`)), [ERREURS.racines]);
  });

  it('forme : pas une liste, liste vide, projet qui n’est pas un objet, clé inconnue, projet sans maire', () => {
    for (const projets of [{}, 'x', 3, null, []]) assert.deepEqual(normaliserProjets({ projets }).erreurs, [ERREURS.liste], JSON.stringify(projets));
    assert.deepEqual(normaliserProjets({ projets: ['x'] }).erreurs, [ERREURS.projet]);
    assert.deepEqual(normaliserProjets({ projets: [null] }).erreurs, [ERREURS.projet]);
    assert.deepEqual(refus((c) => { (c.projets[0] as Record<string, unknown>).tmux = '/chemin'; }), [ERREURS.cleProjet], 'un champ de maire posé sur le projet');
    assert.deepEqual(refus((c) => { c.projets[1]!.maires = []; }), [ERREURS.maires]);
    assert.deepEqual(refus((c) => { delete c.projets[1]!.maires; }), [ERREURS.maires]);
    assert.deepEqual(refus((c) => { c.projets[1]!.maires = 'maire-3'; }), [ERREURS.maires]);
    assert.deepEqual(refus((c) => { c.projets[1]!.maires = ['maire-3']; }), [ERREURS.maire]);
  });

  it('ids : grammaire, réservés, doublons ; un id de maire peut être `citer`, et se répéter d’un projet à l’autre', () => {
    for (const id of ['Projet', '1a', 'a_b', 'a.b', 'a/b', 'a'.repeat(25), '', '-a', 'é', 3, null]) {
      assert.deepEqual(refus((c) => { c.projets[0]!.id = id; }), [ERREURS.idProjet], JSON.stringify(id));
      assert.deepEqual(refus((c) => { maires(c, 0)[0]!.id = id; }), [ERREURS.idMaire], JSON.stringify(id));
    }
    assert.deepEqual(refus((c) => { delete c.projets[0]!.id; }), [ERREURS.idProjet]);
    assert.deepEqual(refus((c) => { c.projets[0]!.id = 'a'.repeat(24); }), []);
    assert.deepEqual([...RESERVES_ADRESSE], ['citer', 'taches']);
    for (const id of RESERVES_ADRESSE) assert.deepEqual(refus((c) => { c.projets[1]!.id = id; }), [ERREURS.reserve], id);
    assert.deepEqual(refus((c) => { c.projets[1]!.id = 'projet-a'; }), [ERREURS.idProjetDouble]);
    assert.deepEqual(refus((c) => { maires(c, 0)[1]!.id = 'maire-1'; }), [ERREURS.idMaireDouble]);
    assert.deepEqual(refus((c) => { maires(c, 0)[0]!.id = 'citer'; maires(c, 1)[0]!.id = 'maire-1'; maires(c, 0)[1]!.id = 'taches'; }), [], 'ids de maire : seuls les ids de projet sont réservés');
    assert.deepEqual(refus((c) => { maires(c, 1)[0]!.id = 'maire-1'; }), [], 'deux projets peuvent chacun avoir un `maire-1`');
  });

  it('`nom` : 1 à 80 caractères, sans caractère de contrôle', () => {
    for (const nom of ['', 'x'.repeat(81), 'a\nb', 'a\u0000', 3, null, ['x']]) assert.deepEqual(refus((c) => { c.projets[0]!.nom = nom; }), [ERREURS.nom], JSON.stringify(nom));
    assert.deepEqual(refus((c) => { c.projets[0]!.nom = 'x'.repeat(80); }), []);
  });

  it('`api` et `city` : identiques pour tous les maires (après normalisation, vide = vide)', () => {
    assert.deepEqual(refus((c) => { maires(c, 1)[0]!.city = 'ville-y'; }), [ERREURS.villes]);
    assert.deepEqual(refus((c) => { maires(c, 1)[0]!.api = 'http://127.0.0.1:1'; }), [ERREURS.villes]);
    assert.deepEqual(refus((c) => { for (const p of c.projets) for (const m of p.maires as Record<string, unknown>[]) { m.city = ''; m.api = ' http://x:1// '; } maires(c, 1)[0]!.api = 'http://x:1'; }), [], 'espaces et barres finales sans effet');
    assert.deepEqual(refus((c) => { for (const p of c.projets) for (const m of p.maires as Record<string, unknown>[]) delete m.city; maires(c, 1)[0]!.city = ''; }), [], 'absent = vide');
    for (const champ of ['api', 'city', 'modele']) assert.deepEqual(refus((c) => { maires(c, 0)[0]![champ] = 3; }), [ERREURS.champMaire], champ);
  });

  it('une session ne se suit qu’une fois : triplet (`api`, `city`, `modele`) unique, `modele` seul différencie', () => {
    assert.deepEqual(refus((c) => { maires(c, 1)[0]!.modele = 'mayor-1'; }), [ERREURS.session], 'même gabarit dans deux projets');
    assert.deepEqual(refus((c) => { maires(c, 0)[1]!.modele = ' mayor-1 '; }), [ERREURS.session], 'espaces sans effet');
    assert.deepEqual(refus((c) => { delete maires(c, 0)[0]!.modele; delete maires(c, 0)[1]!.modele; }), [ERREURS.session], 'deux maires sans `modele` : même défaut');
    assert.deepEqual(refus((c) => { maires(c, 0)[1]!.modele = 'MAYOR-1'; }), [], 'la casse compte');
  });

  it('un rig dans un seul projet, un nom de source une fois, un chemin de racine dans un seul projet', () => {
    assert.deepEqual(refus((c) => { c.projets[1]!.rigs = ['rig-a2']; }), [ERREURS.rigDouble]);
    assert.deepEqual(refus((c) => { c.projets[0]!.rigs = ['rig-a1', 'rig-a1']; }), [ERREURS.rigDouble], 'même dans un seul projet');
    assert.deepEqual(refus((c) => { c.projets[1]!.sources = [{ nom: 'tickets-a' }]; }), [ERREURS.sourceDouble]);
    assert.deepEqual(refus((c) => { c.projets[1]!.sources = [{ nom: 'tickets-b' }]; }), []);
    assert.deepEqual(refus((c) => { c.projets[1]!.racines = ['/chemin/docs-a']; }), [ERREURS.racineDouble]);
    for (const ecriture of ['/chemin//docs-a/', '/chemin/./docs-a', '/chemin/x/../docs-a//']) assert.deepEqual(refus((c) => { c.projets[1]!.racines = [ecriture]; }), [ERREURS.racineDouble], ecriture);
    assert.deepEqual(refus((c) => { c.projets[1]!.racines = ['/chemin/docs-b', '~/docs']; }), []);
  });

  it('rigs, sources et racines mal formés', () => {
    for (const rigs of ['rig', [3], [''], ['a'.repeat(65)], ['a\nb']]) assert.deepEqual(refus((c) => { c.projets[1]!.rigs = rigs; }), [ERREURS.rigs], JSON.stringify(rigs));
    for (const sources of ['s', [3], [{}], [{ nom: 'Majuscule' }], [{ nom: 'a/b' }], [{ nom: 3 }]]) assert.deepEqual(refus((c) => { c.projets[1]!.sources = sources; }), [ERREURS.sources], JSON.stringify(sources));
    for (const racines of ['/r', [3], [''], ['/a\nb'], ['/'.repeat(4097)]]) assert.deepEqual(refus((c) => { c.projets[1]!.racines = racines; }), [ERREURS.racines], JSON.stringify(racines));
  });

  it('exclusions : `maire`, `tickets.sources` et `documents.racines` avec `projets`', () => {
    assert.deepEqual(refus((c) => { c.maire = { modele: 'mayor-9' }; }), [ERREURS.exclusionMaire]);
    assert.deepEqual(refus((c) => { c.maire = {}; }), [ERREURS.exclusionMaire], 'même une section vide');
    assert.deepEqual(refus((c) => { c.tickets = { sources: [] }; }), [ERREURS.exclusionSources]);
    assert.deepEqual(refus((c) => { c.documents = { racines: ['/chemin/docs-z'] }; }), [ERREURS.exclusionRacines]);
    assert.deepEqual(refus((c) => { c.tickets = { cadence: 60 }; c.documents = { cadence: 60 }; }), [], 'le reste des sections tickets et documents vaut pour tous les projets');
    assert.deepEqual(refus((c) => { c.maire = {}; c.tickets = { sources: [] }; c.documents = { racines: [] }; }), [ERREURS.exclusionMaire, ERREURS.exclusionSources, ERREURS.exclusionRacines]);
  });

  it('une erreur ne laisse aucune liste à moitié bonne', () => {
    const r = normaliserProjets((() => { const c = clone(deuxProjets()) as { projets: Record<string, unknown>[] }; c.projets[1]!.rigs = ['rig-a1']; return c; })());
    assert.deepEqual(r.projets, []);
    assert.equal(r.erreurs.length, 1);
  });

  it('la config n’est jamais modifiée', () => {
    const c = deuxProjets();
    const avant = clone(c);
    normaliserProjets(c);
    assert.deepEqual(c, avant);
  });

  it('les messages viennent d’une liste fermée et ne citent jamais une valeur (jetons plantés dans chaque champ fautif)', () => {
    const SECRET = 'SECRET-0123456789';
    const plante = (v: unknown) => `${SECRET}-${JSON.stringify(v)}`;
    const mauvaises: ConfigInstance[] = [
      { projets: plante('x') as unknown as never },
      { projets: [plante('p')] as never },
      { projets: [{ id: plante('id'), maires: [{ id: 'm' }] }] },
      { projets: [{ id: 'p', nom: plante('nom'), maires: [{ id: plante('m'), modele: plante('modele'), api: plante('api'), city: plante('city'), tmux: plante('tmux'), acces: [plante('acces')] }], rigs: [plante('rig'), 3], sources: [{ nom: plante('source'), jeton_fichier: plante('jeton') }], racines: [plante('racine'), 3], [plante('cle')]: 1 }] },
      { projets: [{ id: 'p', maires: [{ id: 'a', modele: plante('m'), api: plante('api1') }, { id: 'b', modele: plante('m'), api: plante('api2') }], rigs: [plante('rig'), plante('rig')], racines: [plante('/r'), plante('/r')] }, { id: 'q', maires: [{ id: 'c', modele: plante('m'), api: plante('api1') }], rigs: [plante('rig')], racines: [plante('/r')] }] },
      { maire: { tmux: plante('tmux') }, tickets: { sources: [{ nom: plante('s') }] }, documents: { racines: [plante('r')] }, projets: [{ id: 'p', maires: [{ id: 'm' }] }] },
    ];
    const permis = new Set<string>(Object.values(ERREURS));
    for (const c of mauvaises) {
      const { erreurs } = normaliserProjets(c);
      assert.ok(erreurs.length > 0, JSON.stringify(c).slice(0, 80));
      for (const e of erreurs) {
        assert.ok(permis.has(e), `texte hors liste : ${e}`);
        assert.ok(!e.includes(SECRET), e);
      }
      assert.ok(!JSON.stringify(ecartsConfig(c)).includes(SECRET), 'ni dans les écarts de forme');
      assert.ok(!JSON.stringify(nettoyerConfig(c).ecarts).includes(SECRET), 'ni dans ceux du démarrage');
    }
  });
});

describe('forme de la config et démarrage', () => {
  it('ecartsConfig : les erreurs de `projets` sont des écarts de forme ; sans `projets`, rien de plus', () => {
    assert.deepEqual(ecartsConfig({ maire: { modele: 'x' }, tickets: { sources: [] } }), []);
    assert.deepEqual(ecartsConfig(deuxProjets()), []);
    assert.deepEqual(ecartsConfig({ projets: [] }), [ERREURS.liste]);
    assert.deepEqual(ecartsConfig({ projets: deuxProjets().projets, maire: {} }), [ERREURS.exclusionMaire]);
  });

  it('nettoyerConfig : `projets` fautif est ignoré en entier ; le reste de la config, `maire` compris, est gardé', () => {
    const brut = { titre: 'T', maire: { modele: 'mayor-1' }, projets: deuxProjets().projets };
    const { config, ecarts } = nettoyerConfig(brut);
    assert.deepEqual(ecarts, [ERREURS.exclusionMaire]);
    assert.equal('projets' in config, false);
    assert.deepEqual(config.maire, { modele: 'mayor-1' });
    assert.ok('projets' in brut, 'la config d’origine n’est pas modifiée');
    const valide = nettoyerConfig(deuxProjets());
    assert.deepEqual(valide.ecarts, []);
    assert.equal((valide.config.projets as unknown[]).length, 2);
  });
});

describe('ce que la page reçoit', () => {
  it('vueProjets : ids, noms, rigs, ids des maires ; aucune valeur de config d’un maire, source ni racine', () => {
    const config = deuxProjets();
    (config.projets as Record<string, unknown>[])[0]!.maires = [{ id: 'maire-1', modele: 'mayor-1', city: 'ville-x', tmux: '/chemin/socket-tmux', acces: ['/chemin/outil', 'exec'], crochets: '/chemin/crochets' }];
    const vue = vueProjets(normaliserProjets(config).projets);
    assert.deepEqual(vue, [
      { id: 'projet-a', nom: 'Projet A', rigs: ['rig-a1', 'rig-a2'], maires: ['maire-1'] },
      { id: 'projet-b', nom: 'Projet B', rigs: ['rig-b'], maires: ['maire-3'] },
    ]);
    const texte = JSON.stringify(vue);
    for (const interdit of ['socket', 'tmux', 'acces', 'outil', 'crochets', 'mayor', 'tickets-a', 'docs-a', 'gitlab']) assert.ok(!texte.includes(interdit), interdit);
  });

  it('projet implicite : marqué `implicite`, sans rig, avec le seul maire `maire`', () => {
    assert.deepEqual(vueProjets(normaliserProjets({ titre: 'T', maire: { tmux: '/chemin/socket-tmux' } }).projets), [{ id: 'principal', nom: 'T', rigs: [], maires: ['maire'], implicite: true }]);
  });

  it('coeur.config porte `projets` ; la trame d’une config ancienne ne change que de ce champ', async () => {
    const { c } = await lancer({ config: { modules: [], titre: 'T', maire: { tmux: '/chemin/socket-tmux', acces: ['/chemin/outil'] } } });
    try {
      await attendre(() => c.bus.lire('coeur.config') !== undefined);
      const vue = c.bus.lire('coeur.config') as ConfigVue;
      assert.deepEqual(vue.projets, [{ id: 'principal', nom: 'T', rigs: [], maires: ['maire'], implicite: true }]);
      const texte = JSON.stringify(vue);
      assert.ok(!texte.includes('socket') && !texte.includes('outil'), 'aucune valeur de la section maire dans la trame');
      const autres: Partial<ConfigVue> = { ...vue };
      delete autres.projets;
      assert.deepEqual(Object.keys(autres).sort(), ['accueil', 'erreurs', 'indicateurs', 'modules', 'mise_a_jour', 'onglets', 'palette', 'sections', 'titre', 'titres', 'version'].sort());
    } finally {
      await c.arreter();
    }
  });
});

describe('geler', () => {
  it('gèle en profondeur : une écriture, un ajout ou un retrait lève', () => {
    const p = geler(normaliserProjets(deuxProjets()).projets);
    assert.throws(() => { (p[0] as { id: string }).id = 'x'; }, TypeError);
    assert.throws(() => { (p[0]!.maires[0] as { id: string }).id = 'x'; }, TypeError);
    assert.throws(() => { (p[0]!.rigs as string[]).push('x'); }, TypeError);
    assert.throws(() => { (p as unknown[]).pop(); }, TypeError);
  });
});

describe('à chaud et au démarrage', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-projets-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const vue = (c: { bus: { lire(n: string): unknown } }) => c.bus.lire('coeur.config') as ConfigVue;
  const pret = (c: { bus: { lire(n: string): unknown } }) => attendre(() => c.bus.lire('coeur.config') !== undefined); // la première publication part au tour de boucle suivant
  const ids = (v: ConfigVue) => (v.projets ?? []).map((p) => p.id);

  it('démarrage : `projets` fautif (ou en conflit avec `maire`) est ignoré, l’erreur est affichée sans valeur, le cœur démarre', async () => {
    const { c } = await lancer({ config: { modules: [], maire: { tmux: '/chemin/SECRET-socket' }, projets: deuxProjets().projets } });
    try {
      await pret(c);
      const v = vue(c);
      assert.deepEqual(ids(v), ['principal'], 'repli : une instance sans `projets`');
      assert.equal(v.erreurs.length, 1);
      assert.match(v.erreurs[0]!, /^config invalide au démarrage, clés fautives ignorées : `maire` et `projets` ensemble : choisir l'une des deux$/);
      assert.ok(!JSON.stringify(v).includes('SECRET'));
    } finally {
      await c.arreter();
    }
  });

  it('démarrage : une config valide à deux projets', async () => {
    const { c } = await lancer({ config: { modules: [], projets: deuxProjets().projets } });
    try {
      await pret(c);
      const v = vue(c);
      assert.deepEqual(ids(v), ['projet-a', 'projet-b']);
      assert.deepEqual(v.erreurs, []);
      assert.deepEqual(v.projets?.[0], { id: 'projet-a', nom: 'Projet A', rigs: ['rig-a1', 'rig-a2'], maires: ['maire-1', 'maire-2'] });
    } finally {
      await c.arreter();
    }
  });

  it('à chaud : une config valide est prise, une config invalide laisse l’ancienne (erreur sans valeur), puis la correction est prise', async () => {
    const fichier = join(tmp, 'chaud.json');
    writeFileSync(fichier, JSON.stringify({ modules: [] }));
    const { c } = await lancer({ config: { modules: [] }, fichierConfig: fichier, veille: true });
    try {
      await pret(c);
      assert.deepEqual(ids(vue(c)), ['principal']);

      writeFileSync(fichier, JSON.stringify({ modules: [], ...deuxProjets() }));
      await attendre(() => ids(vue(c)).length === 2);
      assert.deepEqual(vue(c).erreurs, []);

      // invalide : `maire` avec `projets`, avec un jeton planté dans la valeur
      writeFileSync(fichier, JSON.stringify({ modules: [], ...deuxProjets(), maire: { tmux: '/chemin/SECRET-socket' } }));
      await attendre(() => vue(c).erreurs.length > 0);
      assert.deepEqual(ids(vue(c)), ['projet-a', 'projet-b'], 'l’ancienne config reste en vigueur');
      assert.deepEqual(vue(c).erreurs, [`config illisible, l'ancienne reste en vigueur : ${ERREURS.exclusionMaire}`]);
      assert.ok(!JSON.stringify(vue(c)).includes('SECRET'));

      // invalide : projet sans maire
      const sans = deuxProjets();
      (sans.projets as Record<string, unknown>[])[1]!.maires = [];
      writeFileSync(fichier, JSON.stringify({ modules: [], ...sans }));
      await attendre(() => vue(c).erreurs[0]?.includes(ERREURS.maires) === true);
      assert.deepEqual(ids(vue(c)), ['projet-a', 'projet-b']);

      // corrigée : retour à une config sans `projets`
      writeFileSync(fichier, JSON.stringify({ modules: [] }));
      await attendre(() => ids(vue(c)).join() === 'principal');
      assert.deepEqual(vue(c).erreurs, []);
    } finally {
      await c.arreter();
    }
  });

  it('appliquer(), appelé sans passer par la veille, ignore un `projets` fautif : le cœur ne lève pas et se lit sans `projets`', async () => {
    const { c } = await lancer({ config: { modules: [] } });
    try {
      await pret(c);
      await c.appliquer({ modules: [], projets: [] });
      assert.deepEqual(ids(vue(c)), ['principal']);
    } finally {
      await c.arreter();
    }
  });
});

describe('ce qu’un module reçoit', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-projets-mod-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));
  const compte = (f: string): number => { try { return readFileSync(f, 'utf8').length; } catch { return 0; } };

  it('`ctx.projets` : les projets normalisés, en lecture seule ; sans `projets`, le projet implicite', async () => {
    const journal = join(tmp, 'lecteur.txt');
    const { c } = await lancer({ config: { modules: ['lecteur'], lecteur: { journal }, projets: deuxProjets().projets }, chemins: [FIXTURES] });
    try {
      await attendre(() => c.bus.lire('lecteur.etat') !== undefined);
      const recu = c.bus.lire('lecteur.etat') as { projets: { id: string; maires: { id: string; tmux?: string }[] }[]; ecriture: string };
      assert.deepEqual(recu.projets.map((p) => p.id), ['projet-a', 'projet-b']);
      assert.equal(recu.projets[0]?.maires[0]?.tmux, '/chemin/socket-tmux', 'le module reçoit la config des maires');
      assert.equal(recu.ecriture, 'refusée');
    } finally {
      await c.arreter();
    }
    const nu = await lancer({ config: { modules: ['lecteur'], maire: { modele: 'mayor-1' } }, chemins: [FIXTURES] });
    try {
      await attendre(() => nu.c.bus.lire('lecteur.etat') !== undefined);
      const recu = nu.c.bus.lire('lecteur.etat') as { projets: { id: string; implicite?: boolean; maires: { id: string; modele?: string }[] }[] };
      assert.deepEqual(recu.projets.map((p) => [p.id, p.implicite, p.maires[0]?.id, p.maires[0]?.modele]), [['principal', true, 'maire', 'mayor-1']]);
    } finally {
      await nu.c.arreter();
    }
  });

  it('`projets` n’est la section d’aucun module : un module qui s’appelle ainsi reçoit {}', async () => {
    const { c } = await lancer({ config: { modules: ['projets'], projets: deuxProjets().projets }, chemins: [FIXTURES] });
    try {
      await attendre(() => c.bus.lire('projets.config') !== undefined);
      assert.deepEqual(c.bus.lire('projets.config'), {});
    } finally {
      await c.arreter();
    }
  });

  it('sujets calculés d’après la config chargée, et un nom invalide refusé avec la config de l’instance', async () => {
    const { c } = await lancer({ config: { modules: ['lecteur'], projets: deuxProjets().projets }, chemins: [FIXTURES] });
    try {
      await attendre(() => c.registre.modules.has('lecteur'));
      assert.deepEqual(c.bus.noms().filter((n) => n.startsWith('lecteur.')).sort(), ['lecteur.etat', 'lecteur.etat.projet-a', 'lecteur.etat.projet-b']);
      // `nom` d'un projet (« Projet A ») dans un nom de sujet : refusé au chargement, la version en service reste
      await c.appliquer({ modules: ['lecteur'], projets: deuxProjets().projets, lecteur: { nom_brut: true } });
      await attendre(() => (c.bus.lire('coeur.config') as ConfigVue).erreurs.length > 0);
      const erreur = (c.bus.lire('coeur.config') as ConfigVue).erreurs.join('\n');
      assert.match(erreur, /lecteur : nom de sujet invalide : etat\.Projet A/);
      assert.match(erreur, /la version en service reste chargée/);
      assert.deepEqual(c.bus.noms().filter((n) => n.startsWith('lecteur.')).sort(), ['lecteur.etat', 'lecteur.etat.projet-a', 'lecteur.etat.projet-b']);
    } finally {
      await c.arreter();
    }
  });

  it('sources calculées d’après les projets (#95) : une source du cœur par projet, et un module à `sources(config)` marche à côté', async () => {
    const { c } = await lancer({ config: { modules: ['sourcesdeux', 'sourcesun'], projets: deuxProjets().projets }, chemins: [FIXTURES] });
    try {
      const noms = () => c.registre.etatsSources().map((s) => s.nom).sort();
      await attendre(() => noms().length === 3);
      assert.deepEqual(noms(), ['sourcesdeux.src-projet-a', 'sourcesdeux.src-projet-b', 'sourcesun.une']);
      // un projet de plus : le module à `projets: true` est rechargé et ses sources suivent
      const trois = clone(deuxProjets()).projets as Record<string, unknown>[];
      trois.push({ id: 'projet-c', maires: [{ id: 'maire-4', modele: 'mayor-4', city: 'ville-x' }] });
      await c.appliquer({ modules: ['sourcesdeux', 'sourcesun'], projets: trois as never });
      await attendre(() => noms().length === 4);
      assert.deepEqual(noms(), ['sourcesdeux.src-projet-a', 'sourcesdeux.src-projet-b', 'sourcesdeux.src-projet-c', 'sourcesun.une']);
    } finally {
      await c.arreter();
    }
  });

  it('un changement de `projets` recharge le module qui le déclare, pas celui qui ne le déclare pas', async () => {
    const lecteur = join(tmp, 'recharge-lecteur.txt');
    const sourd = join(tmp, 'recharge-sourd.txt');
    const config = (projets: unknown): ConfigInstance => ({ modules: ['lecteur', 'sourd'], lecteur: { journal: lecteur }, sourd: { journal: sourd }, projets: projets as never });
    const { c } = await lancer({ config: config(deuxProjets().projets), chemins: [FIXTURES] });
    try {
      await attendre(() => compte(lecteur) === 1 && compte(sourd) === 1);
      // la liste change : un projet de plus
      const trois = clone(deuxProjets()).projets as Record<string, unknown>[];
      trois.push({ id: 'projet-c', maires: [{ id: 'maire-4', modele: 'mayor-4', city: 'ville-x' }] });
      await c.appliquer(config(trois));
      await attendre(() => compte(lecteur) === 2);
      assert.deepEqual(c.bus.noms().filter((n) => n.startsWith('lecteur.etat.')).sort(), ['lecteur.etat.projet-a', 'lecteur.etat.projet-b', 'lecteur.etat.projet-c']);
      assert.equal(compte(sourd), 1, 'le module sans `projets: true` n’est pas relancé');
      // le même contenu réécrit : aucun rechargement
      await c.appliquer(config(clone(trois)));
      await new Promise((r) => setTimeout(r, 300));
      assert.equal(compte(lecteur), 2, 'même contenu : aucun rechargement');
      // un maire de plus dans un projet existant : recharge encore le lecteur
      (trois[0]!.maires as Record<string, unknown>[]).push({ id: 'maire-5', modele: 'mayor-5', city: 'ville-x' });
      await c.appliquer(config(trois));
      await attendre(() => compte(lecteur) === 3);
      assert.equal(compte(sourd), 1);
      // retour à l'instance sans `projets` (et sans `maire`) : le projet implicite, le lecteur est relancé
      await c.appliquer({ modules: ['lecteur', 'sourd'], lecteur: { journal: lecteur }, sourd: { journal: sourd } });
      await attendre(() => compte(lecteur) === 4);
      assert.deepEqual(c.bus.noms().filter((n) => n.startsWith('lecteur.etat.')), ['lecteur.etat.principal']);
      assert.equal(compte(sourd), 1);
    } finally {
      await c.arreter();
    }
  });

  // AC-25, AC-26, BR-27 (#95, #94) : les vrais modules. `city`, `tickets`, `documents` et, depuis #94, `planches` déclarent
  // `projets: true` et sont rechargés par un changement de `projets` (leur processus change).
  it('#95, #94 : un changement de `projets` recharge city, tickets, documents et planches', async () => {
    const config = (projets: unknown): ConfigInstance => ({ modules: ['city', 'tickets', 'documents', 'planches'], projets: projets as never });
    const { c } = await lancer({ config: config(deuxProjets().projets) });
    const pid = (nom: string): number | undefined => c.registre.modules.get(nom)?.proc.pid;
    const tous = ['city', 'tickets', 'documents', 'planches'];
    try {
      await attendre(() => tous.every((n) => pid(n) !== undefined), 15_000);
      for (const n of tous) assert.equal(c.registre.modules.get(n)?.manifeste.projets, true, `${n} déclare projets: true`);
      const avant = Object.fromEntries(tous.map((n) => [n, pid(n)]));
      // le même contenu réécrit : aucun rechargement
      await c.appliquer(config(clone(deuxProjets()).projets));
      await new Promise((r) => setTimeout(r, 300));
      assert.deepEqual(Object.fromEntries(tous.map((n) => [n, pid(n)])), avant, 'même contenu : aucun module relancé');
      // un projet de plus : les quatre modules à projets sont relancés (nouveau processus)
      const trois = clone(deuxProjets()).projets as Record<string, unknown>[];
      trois.push({ id: 'projet-c', maires: [{ id: 'maire-4', modele: 'mayor-4', city: 'ville-x' }], rigs: ['rig-c'] });
      await c.appliquer(config(trois));
      await attendre(() => tous.every((n) => pid(n) !== undefined && pid(n) !== avant[n]), 15_000);
      // un rig déplacé d'un projet à l'autre, sans redémarrer l'instance : encore un rechargement des quatre
      const apres = Object.fromEntries(tous.map((n) => [n, pid(n)]));
      // (copie : la config déjà appliquée ne doit pas être modifiée sur place, le cœur compare l'ancienne et la nouvelle)
      const deplace = clone(trois);
      (deplace[0]!.rigs as string[]).pop();
      (deplace[2]!.rigs as string[]).push('rig-a2');
      await c.appliquer(config(deplace));
      await attendre(() => tous.every((n) => pid(n) !== undefined && pid(n) !== apres[n]), 15_000);
    } finally {
      await c.arreter();
    }
  });
});

// Recette de comparaison : `trame-ancienne.json` a été relevé sur le cœur d'AVANT #96 (base a5e8e87) avec deux configs anciennes
// (une valide, une dont les clés sont fautives) ; le cœur d'aujourd'hui doit rendre exactement les mêmes sujets, la même trame
// `coeur.config` (hors le champ ajouté `projets`) et les mêmes erreurs de forme.
describe('une config ancienne ne change pas (recette de comparaison)', () => {
  interface Releve { config: unknown; vue: ConfigVue; sujets: string[] }
  const avant = JSON.parse(readFileSync(join(import.meta.dirname, 'trame-ancienne.json'), 'utf8')) as { ancienne: Releve; fautive: Releve; formes: { config: unknown; ecarts: string[] }[] };

  for (const nom of ['ancienne', 'fautive'] as const) {
    it(`config ${nom} : mêmes sujets, même trame coeur.config hors \`projets\`, mêmes erreurs`, async () => {
      const { c } = await lancer({ config: avant[nom].config as ConfigInstance, chemins: [join(import.meta.dirname, '..', '..', 'modules')] });
      try {
        await new Promise((r) => setTimeout(r, 300));
        const vue = { ...(c.bus.lire('coeur.config') as ConfigVue) };
        assert.equal(vue.projets?.length, 1, 'le projet implicite');
        delete vue.projets;
        assert.deepEqual(vue, avant[nom].vue);
        assert.deepEqual(c.bus.noms().sort(), avant[nom].sujets);
      } finally {
        await c.arreter();
      }
    });
  }

  it('mêmes écarts de forme pour les configs anciennes fautives', () => {
    assert.ok(avant.formes.length >= 8);
    for (const f of avant.formes) assert.deepEqual(ecartsConfig(f.config), f.ecarts, JSON.stringify(f.config));
  });
});
