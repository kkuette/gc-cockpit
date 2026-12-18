// `requiert` du manifeste : sans les clés de config requises, un module n'est ni chargé ni montré
// (ni onglet, ni indicateur, ni source, ni erreur) ; avec elles, son onglet est dans chaque publication
// de coeur.config (#27). Modules de test en dossier temporaire.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { validerManifeste } from '../src/modules.ts';
import type { ConfigVue, MessageServeur } from '../src/protocole.ts';
import { Cockpit, type ConfigInstance } from '../src/serveur.ts';

const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-requiert-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

function module(dossier: string, nom: string, requiert?: string[], defauts = ''): void {
  const d = join(dossier, nom);
  mkdirSync(join(d, 'web'), { recursive: true });
  writeFileSync(
    join(d, 'module.json'),
    JSON.stringify({
      nom, version: '0.0.1', description: 'test', coeur: 1, onglets: [{ id: nom, titre: nom }],
      indicateur: { sujet: 'indicateur', ancre: nom }, ...(requiert ? { requiert } : {}),
    }),
  );
  writeFileSync(join(d, 'serveur.ts'), `export default { nom: '${nom}', ${defauts} sujets: { indicateur: { genre: 'etat' } } };\n`);
  writeFileSync(join(d, 'web', 'index.js'), 'export const onglets = {};\n');
}

const installes = join(tmp, 'modules');
mkdirSync(installes);
module(installes, 'libre');
module(installes, 'cond', ['fichier']);
module(installes, 'deux', ['fichier', 'commande']);
module(installes, 'defaut', ['fichier'], "defauts: { fichier: '/x/y' },");

async function demarrer(config: ConfigInstance, veille = false): Promise<{ c: Cockpit; vues: ConfigVue[] }> {
  const c = new Cockpit({ config, chemins: [installes], port: 0, veille, journal: () => {} });
  const vues: ConfigVue[] = [];
  c.bus.abonner('coeur.config', (m: MessageServeur) => {
    if (m.t === 'etat') vues.push(m.valeur as ConfigVue);
  });
  await c.demarrer();
  await new Promise((ok) => setTimeout(ok, 50));
  return { c, vues };
}

const ids = (v: ConfigVue) => v.onglets.map((o) => o.id);
const inds = (v: ConfigVue) => v.indicateurs.map((i) => i.module);
const mod = (nom: string, requiert: unknown) => ({ nom, version: '1', description: 'd', coeur: 1, onglets: [], requiert });

describe('requiert', () => {
  it('sans la clé (section absente, vide, non chaîne) : ni onglet, ni indicateur, ni chargement, ni erreur', async () => {
    for (const config of [{}, { cond: {} }, { cond: { fichier: '' } }, { cond: { fichier: 5 } }, { cond: { fichier: null } }] as ConfigInstance[]) {
      const { c, vues } = await demarrer(config);
      try {
        for (const v of vues) {
          assert.ok(!ids(v).includes('cond'), JSON.stringify(config));
          assert.ok(!inds(v).includes('cond'));
          assert.deepEqual(v.erreurs, []);
        }
        assert.ok(ids(vues.at(-1)!).includes('libre'), 'un module sans requiert reste montré');
        assert.equal(c.registre.modules.has('cond'), false);
      } finally {
        await c.arreter();
      }
    }
  });

  it('avec la clé : l’onglet est dans chaque publication, première comprise, à sa place dans l’ordre', async () => {
    const { c, vues } = await demarrer({ onglets: ['cond', 'libre'], cond: { fichier: '/tmp/q.json' } });
    try {
      assert.ok(vues.length >= 1);
      for (const v of vues) assert.deepEqual(ids(v).slice(0, 2), ['cond', 'libre']);
      assert.equal(c.registre.modules.has('cond'), true);
      assert.ok(inds(vues.at(-1)!).includes('cond'));
    } finally {
      await c.arreter();
    }
  });

  it('toutes les clés sont exigées', async () => {
    const { c, vues } = await demarrer({ deux: { fichier: '/a' } });
    try {
      assert.ok(!ids(vues.at(-1)!).includes('deux'));
    } finally {
      await c.arreter();
    }
    const b = await demarrer({ deux: { fichier: '/a', commande: '/b' } });
    try {
      assert.ok(ids(b.vues.at(-1)!).includes('deux'));
    } finally {
      await b.c.arreter();
    }
  });

  it('une clé posée seulement dans `defauts` du module ne suffit pas', async () => {
    const { c, vues } = await demarrer({});
    try {
      assert.ok(!ids(vues.at(-1)!).includes('defaut'));
      assert.equal(c.registre.modules.has('defaut'), false);
    } finally {
      await c.arreter();
    }
  });

  it('à chaud : poser la clé charge le module et montre onglet et indicateur, la retirer le décharge', async () => {
    const { c, vues } = await demarrer({});
    try {
      assert.ok(!ids(vues.at(-1)!).includes('cond'));
      await c.appliquer({ cond: { fichier: '/tmp/q.json' } });
      await new Promise((ok) => setTimeout(ok, 50));
      assert.ok(ids(vues.at(-1)!).includes('cond'));
      assert.ok(inds(vues.at(-1)!).includes('cond'));
      assert.equal(c.registre.modules.has('cond'), true);
      await c.appliquer({ cond: { fichier: '' } });
      await new Promise((ok) => setTimeout(ok, 50));
      assert.ok(!ids(vues.at(-1)!).includes('cond'));
      assert.ok(!inds(vues.at(-1)!).includes('cond'));
      assert.equal(c.registre.modules.has('cond'), false);
      assert.deepEqual(vues.at(-1)!.erreurs, []);
    } finally {
      await c.arreter();
    }
  });

  it('liste `modules` explicite : le module privé de sa clé reste muet et une erreur dit laquelle', async () => {
    const { c, vues } = await demarrer({ modules: ['libre', 'deux'], deux: { fichier: '/a' } });
    try {
      assert.ok(!ids(vues.at(-1)!).includes('deux'));
      assert.deepEqual(vues.at(-1)!.erreurs, ['deux : clé requise manquante : commande']);
      await c.appliquer({ modules: ['libre', 'deux'], deux: { fichier: '/a', commande: '/b' } });
      await new Promise((ok) => setTimeout(ok, 50));
      assert.ok(ids(vues.at(-1)!).includes('deux'));
      assert.deepEqual(vues.at(-1)!.erreurs, []);
    } finally {
      await c.arreter();
    }
  });

  it('veille active, liste explicite, clé absente : le dossier du module renommé (installation) ne le charge ni ne le montre', async () => {
    const { c, vues } = await demarrer({ modules: ['libre', 'cond'] }, true);
    try {
      assert.ok(!ids(vues.at(-1)!).includes('cond'));
      renameSync(join(installes, 'cond'), join(installes, '.cond-ancien'));
      renameSync(join(installes, '.cond-ancien'), join(installes, 'cond'));
      await new Promise((ok) => setTimeout(ok, 800));
      assert.equal(c.registre.modules.has('cond'), false);
      assert.deepEqual(ids(vues.at(-1)!), ['libre']);
      assert.deepEqual(vues.at(-1)!.erreurs, ['cond : clé requise manquante : fichier']);
    } finally {
      await c.arreter();
    }
  });

  it('l’erreur « clé requise manquante » s’efface quand le module sort de la liste, puis quand la liste redevient implicite', async () => {
    const { c } = await demarrer({ modules: ['libre', 'cond'] });
    try {
      const erreurs = () => c.vue().erreurs;
      assert.deepEqual(erreurs(), ['cond : clé requise manquante : fichier']);
      await c.appliquer({ modules: ['libre'] });
      assert.deepEqual(erreurs(), []);
      await c.appliquer({});
      assert.deepEqual(erreurs(), []);
    } finally {
      await c.arreter();
    }
  });

  it('un module listé mais introuvable garde son erreur « introuvable »', async () => {
    const { c, vues } = await demarrer({ modules: ['libre', 'absent'] });
    try {
      assert.ok(vues.at(-1)!.erreurs.some((e) => /^absent : introuvable/.test(e)), JSON.stringify(vues.at(-1)!.erreurs));
    } finally {
      await c.arreter();
    }
  });
});

describe('manifeste : requiert', () => {
  it('forme admise : jusqu’à 4 noms courts distincts', () => {
    assert.equal(validerManifeste(mod('a', ['fichier', 'commande'])), true);
    assert.equal(validerManifeste(mod('a', [])), true);
  });
  it('mal formé : refusé', () => {
    for (const r of ['fichier', [5], ['Fichier'], ['a', 'a'], ['a', 'b', 'c', 'd', 'e'], [''], ['a b']]) {
      assert.equal(validerManifeste(mod('a', r)), false, JSON.stringify(r));
    }
  });
});
