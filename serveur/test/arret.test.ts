// Arrêt (#24) : arreter() aboutit même si un navigateur garde des connexions ouvertes sans requête
// terminée (préconnexion muette, en-têtes à moitié envoyés), que Fastify ne ferme pas d'office.
import assert from 'node:assert/strict';
import { connect, type Socket } from 'node:net';
import { it } from 'node:test';
import { client, lancer } from './aide.ts';

const ouvrir = (port: number, debut: string): Promise<Socket> =>
  new Promise((ok) => {
    const s = connect(port, '127.0.0.1', () => {
      s.write(debut);
      ok(s);
    });
    s.on('error', () => {});
  });

it('arreter() aboutit avec des connexions ouvertes', async () => {
  const { c, port } = await lancer();
  const sockets = [
    await ouvrir(port, ''),
    await ouvrir(port, 'GET / HTTP/1.1\r\nHost: localhost\r\n'),
    await ouvrir(port, `GET /ws HTTP/1.1\r\nHost: localhost:${port}\r\n`),
  ];
  await client(port);
  await new Promise((ok) => setTimeout(ok, 100)); // le serveur a accepté les sockets
  let t: NodeJS.Timeout | undefined;
  const fin = await Promise.race([
    c.arreter().then(() => 'arrêté'),
    new Promise((ok) => (t = setTimeout(() => ok('bloqué'), 10_000))), // détecteur de blocage, au-dessus de ARRET_MS (2 s) de registre.ts
  ]);
  clearTimeout(t);
  for (const s of sockets) s.destroy();
  assert.equal(fin, 'arrêté');
});
