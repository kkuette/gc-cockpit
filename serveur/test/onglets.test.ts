// Onglets fixes (#27) : dès la première publication de coeur.config, la liste des onglets est
// complète et dans son ordre définitif ; un module lent ou en échec garde sa place, un
// rechargement à chaud ne la change pas.
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import type { ConfigVue, MessageServeur } from '../src/protocole.ts';
import { validerManifeste } from '../src/modules.ts';
import { Cockpit, type ConfigInstance } from '../src/serveur.ts';
import { echanger } from '../../outils/installation.ts';
import { RACINE } from './aide.ts';

const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-onglets-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

// Module de test : `serveur.ts` donné tel quel, un onglet, un tableau sur son sujet `compte`.
function module(dossier: string, nom: string, serveur: string): void {
  const d = join(dossier, nom);
  mkdirSync(join(d, 'web'), { recursive: true });
  mkdirSync(join(d, 'tableaux'));
  writeFileSync(join(d, 'module.json'), JSON.stringify({ nom, version: '0.0.1', description: 'test', coeur: 1, onglets: [{ id: nom, titre: nom }] }));
  writeFileSync(join(d, 'serveur.ts'), serveur);
  writeFileSync(join(d, 'web', 'index.js'), 'export const onglets = {};\n');
  writeFileSync(
    join(d, 'tableaux', `${nom}.json`),
    JSON.stringify({ id: `${nom}-t`, titre: `${nom} t`, cartes: [{ widget: 'chiffre', titre: 'C', sujet: `${nom}.compte` }] }),
  );
}

const installes = join(tmp, 'modules');
mkdirSync(installes);
cpSync(join(RACINE, 'modules', 'demo'), join(installes, 'demo'), { recursive: true });
module(installes, 'lent', "await new Promise((ok) => setTimeout(ok, 800));\nexport default { nom: 'lent', sujets: { compte: { genre: 'etat' } } };\n");
module(installes, 'discret', "export default { nom: 'discret', sujets: { compte: { genre: 'etat' } } };\n");
{
  // un second onglet, sans lien au bandeau
  const f = join(installes, 'discret', 'module.json');
  const man = JSON.parse(readFileSync(f, 'utf8'));
  man.onglets.push({ id: 'discret-vue', titre: 'Vue', panneau: 'fixe', cache: true });
  writeFileSync(f, JSON.stringify(man));
}
module(installes, 'casse', "throw new Error('casse voulue');\n");

// Démarre une instance et note chaque publication de coeur.config, première comprise.
async function demarrer(config: ConfigInstance, veille = false): Promise<{ c: Cockpit; vues: ConfigVue[] }> {
  const c = new Cockpit({ config, chemins: [installes], port: 0, veille, journal: () => {} });
  const vues: ConfigVue[] = [];
  c.bus.abonner('coeur.config', (m: MessageServeur) => {
    if (m.t === 'etat') vues.push(m.valeur as ConfigVue);
  });
  await c.demarrer();
  await new Promise((ok) => setTimeout(ok, 50)); // dernière publication, au tour suivant
  return { c, vues };
}

const ids = (v: ConfigVue) => v.onglets.map((o) => o.id);

describe('onglets fixes', () => {
  it('module lent : chaque publication porte déjà la liste et l’ordre définitifs', async () => {
    const { c, vues } = await demarrer({ modules: ['lent', 'demo'], onglets: ['demo', 'lent-t', 'lent'] });
    try {
      const final = ['demo', 'lent-t', 'lent', 'demo-tableau'];
      assert.ok(vues.length >= 2, `${vues.length} publication(s)`);
      for (const v of vues) assert.deepEqual(ids(v), final);
      // la première : lent pas encore prêt, son onglet et son tableau attendent à leur place
      const premiere = vues[0].onglets;
      assert.equal(premiere.find((o) => o.id === 'lent')?.etat, 'chargement');
      assert.equal(premiere.find((o) => o.id === 'lent-t')?.etat, 'chargement');
      const derniere = vues.at(-1)!.onglets;
      assert.ok(derniere.every((o) => o.etat === undefined), JSON.stringify(derniere));
      assert.equal(derniere.find((o) => o.id === 'lent')?.v, 'dev');
    } finally {
      await c.arreter();
    }
  });

  it('module en échec : son onglet reste à sa place, avec l’erreur', async () => {
    const { c, vues } = await demarrer({ modules: ['demo', 'casse'], onglets: ['casse', 'demo'] });
    try {
      for (const v of vues) assert.deepEqual(ids(v), ['casse', 'demo', 'demo-tableau', 'casse-t']);
      const casse = vues.at(-1)!.onglets.filter((o) => o.module === 'casse' || o.id === 'casse-t');
      assert.equal(casse.length, 2);
      for (const o of casse) {
        assert.equal(o.etat, 'erreur');
        assert.match(o.erreur ?? '', /^casse : chargement en échec/);
      }
      assert.ok(vues.at(-1)!.erreurs.some((e) => e.startsWith('casse :')));
    } finally {
      await c.arreter();
    }
  });

  it('rechargement à chaud d’un module : la liste des onglets ne change pas', async () => {
    const { c, vues } = await demarrer({ modules: ['demo', 'lent'] }, true);
    try {
      const avant = ids(vues.at(-1)!);
      const ancien = c.registre.modules.get('lent');
      const source = join(tmp, 'source-lent');
      cpSync(join(installes, 'lent'), source, { recursive: true });
      echanger(source, join(installes, 'lent'));
      const fin = Date.now() + 30_000; // garde-fou : on sort dès que le module est remplacé
      while (c.registre.modules.get('lent') === ancien && Date.now() < fin) await new Promise((ok) => setTimeout(ok, 50));
      assert.notEqual(c.registre.modules.get('lent'), ancien, 'lent non rechargé');
      await new Promise((ok) => setTimeout(ok, 50));
      for (const v of vues) assert.deepEqual(ids(v), avant);
    } finally {
      await c.arreter();
    }
  });

  it('sans clé onglets : l’ordre reste celui des modules, puis leurs tableaux', async () => {
    const { c, vues } = await demarrer({ modules: ['lent', 'demo'] });
    try {
      for (const v of vues) assert.deepEqual(ids(v), ['lent', 'demo', 'lent-t', 'demo-tableau']);
    } finally {
      await c.arreter();
    }
  });

  it('onglet caché : recopié dans la vue de la config, seul celui qui le déclare', async () => {
    const { c, vues } = await demarrer({ modules: ['discret'], onglets: ['discret', 'discret-vue'] });
    try {
      const o = vues.at(-1)!.onglets;
      assert.equal(o.find((x) => x.id === 'discret-vue')?.cache, true);
      assert.equal(o.find((x) => x.id === 'discret-vue')?.panneau, 'fixe');
      assert.equal('cache' in o.find((x) => x.id === 'discret')!, false);
      // module pas encore prêt : la vue d'attente le recopie aussi
      assert.equal(vues[0].onglets.find((x) => x.id === 'discret-vue')?.cache, true);
    } finally {
      await c.arreter();
    }
  });

  it('manifeste : cache doit être un booléen', () => {
    const mod = (cache: unknown) => ({ nom: 'x', version: '0.0.1', description: 'd', coeur: 1, onglets: [{ id: 'a', titre: 'A', cache }] });
    assert.equal(validerManifeste(mod(true)), true);
    assert.equal(validerManifeste(mod('oui')), false);
  });
});
