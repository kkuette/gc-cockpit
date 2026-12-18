// Document de module en téléchargement (gc-cockpit#54) : `Content-Disposition: attachment` seulement
// quand le module le demande ; `nosniff` et la CSP sandbox dans les deux cas.
import assert from 'node:assert/strict';
import { request } from 'node:http';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { MessageServeur } from '../src/protocole.ts';
import { client, lancer } from './aide.ts';

const get = (port: number, chemin: string) =>
  new Promise<{ code: number; entetes: Record<string, unknown> }>((ok, ko) => {
    const r = request({ host: '127.0.0.1', port, path: chemin, headers: { Host: `localhost:${port}` } }, (res) => {
      res.resume();
      res.on('end', () => ok({ code: res.statusCode ?? 0, entetes: res.headers }));
    });
    r.on('error', ko);
    r.end();
  });

describe('document de module en téléchargement', () => {
  let fin: () => Promise<void>;
  let port: number;
  before(async () => {
    const { c, port: p } = await lancer({ config: { modules: ['telechargement'] }, chemins: [join(import.meta.dirname, 'modules')] });
    port = p;
    fin = () => c.arreter();
  });
  after(() => fin());
  const adresse = async (chemin: string) => {
    const k = await client(port);
    k.envoyer({ t: 'commande', id: 'a', nom: 'telechargement.adresse', args: { chemin } });
    const r = (await k.attendre((m) => m.t === 'reponse' && m.id === 'a')) as Extract<MessageServeur, { t: 'reponse' }>;
    k.ws.close();
    return r.ok ? (r.resultat as { adresse: string }).adresse : '';
  };

  it('attachment seulement si le module le demande', async () => {
    const a = await get(port, await adresse('affiche'));
    assert.equal(a.code, 200);
    assert.equal(a.entetes['content-disposition'], undefined);
    assert.equal(a.entetes['x-content-type-options'], 'nosniff');
    const e = await get(port, await adresse('enregistre'));
    assert.equal(e.code, 200);
    assert.equal(e.entetes['content-disposition'], 'attachment');
    assert.equal(e.entetes['x-content-type-options'], 'nosniff');
    assert.match(String(e.entetes['content-security-policy']), /^sandbox allow-scripts;/);
  });
});
