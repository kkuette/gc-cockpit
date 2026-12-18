// Sections de module (#12, WI-1) : `coeur.config` porte `sections`, avec le module et la version
// d'installation, pour les seuls modules dont le manifeste en déclare.
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { ConfigVue } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';
import { echanger } from '../../outils/installation.ts';
import { client, lancer, RACINE } from './aide.ts';

describe('sections dans la config', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-sections-'));
  const installes = join(tmp, 'modules');
  const avec = join(tmp, 'source', 'demo');
  let c: Cockpit;
  let port: number;

  before(async () => {
    cpSync(join(RACINE, 'modules', 'demo'), avec, { recursive: true });
    echanger(avec, join(installes, 'demo'));
    ({ c, port } = await lancer({ config: {}, chemins: [installes], veille: true }));
  });
  after(async () => {
    await c.arreter();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('module sans section : liste vide', async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    const m = await k.attendre((x) => x.t === 'etat');
    k.ws.close();
    assert.deepEqual((m as { valeur: ConfigVue }).valeur.sections, []);
  });

  it('module avec section : module, version et feuille de style, après réinstallation à chaud', async () => {
    const f = join(avec, 'module.json');
    const man = JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>;
    writeFileSync(f, JSON.stringify({ ...man, sections: [{ id: 'bilan', onglet: 'ailleurs', titre: 'Bilan' }] }));
    echanger(avec, join(installes, 'demo'));
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    const m = await k.attendre((x) => x.t === 'etat' && (x.valeur as ConfigVue).sections.length > 0, 5000);
    k.ws.close();
    const v = (m as { valeur: ConfigVue }).valeur;
    const installation = v.onglets.find((o) => o.module === 'demo')?.v;
    assert.ok(installation);
    assert.deepEqual(v.sections, [{ id: 'bilan', onglet: 'ailleurs', titre: 'Bilan', module: 'demo', v: installation, css: existsSync(join(installes, 'demo', 'web', 'index.css')) }]);
    assert.deepEqual(v.erreurs, [], 'un onglet visé absent n’est pas une erreur');
  });

  it('place : présente dans la vue quand le manifeste la porte, absente sinon', async () => {
    const f = join(avec, 'module.json');
    const man = JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>;
    writeFileSync(f, JSON.stringify({ ...man, sections: [{ id: 'coin', onglet: 'ailleurs', titre: 'Coin', place: 'tete' }, { id: 'bilan', onglet: 'ailleurs', titre: 'Bilan' }] }));
    echanger(avec, join(installes, 'demo'));
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    const m = await k.attendre((x) => x.t === 'etat' && (x.valeur as ConfigVue).sections.some((s) => s.id === 'coin'), 5000);
    k.ws.close();
    const { sections } = (m as { valeur: ConfigVue }).valeur;
    assert.equal(sections.find((s) => s.id === 'coin')?.place, 'tete');
    assert.equal('place' in (sections.find((s) => s.id === 'bilan') ?? { place: 1 }), false);
  });
});
