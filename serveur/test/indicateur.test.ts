// Indicateur du bandeau (#11, WI-1) : `coeur.config` porte `indicateurs`, avec le sujet complet,
// pour les seuls modules dont le manifeste en déclare un.
import assert from 'node:assert/strict';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { ConfigVue } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';
import { echanger } from '../../outils/installation.ts';
import { client, lancer, RACINE } from './aide.ts';

describe('indicateurs dans la config', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-indicateurs-'));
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

  const config = async () => {
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    const m = await k.attendre((x) => x.t === 'etat');
    k.ws.close();
    return (m as { valeur: ConfigVue }).valeur;
  };

  it('module sans indicateur : liste vide', async () => {
    assert.deepEqual((await config()).indicateurs, []);
  });

  it('module avec indicateur : sujet complet et ancre, après réinstallation à chaud', async () => {
    const f = join(avec, 'module.json');
    const man = JSON.parse(readFileSync(f, 'utf8')) as Record<string, unknown>;
    writeFileSync(f, JSON.stringify({ ...man, indicateur: { sujet: 'compteur', ancre: 'demo/detail' } }));
    echanger(avec, join(installes, 'demo'));
    const k = await client(port);
    k.envoyer({ t: 'abonner', sujet: 'coeur.config' });
    const m = await k.attendre((x) => x.t === 'etat' && (x.valeur as ConfigVue).indicateurs.length > 0, 5000);
    k.ws.close();
    assert.deepEqual((m as { valeur: ConfigVue }).valeur.indicateurs, [{ module: 'demo', sujet: 'demo.compteur', ancre: 'demo/detail' }]);
  });
});
