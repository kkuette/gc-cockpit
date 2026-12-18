// API de Gas City à une autre adresse que la boucle locale, et lente (gc-cockpit#76 : la city et le cockpit dans des conteneurs
// différents). Le faux Gas City écoute sur la première IPv4 non interne de la machine ; sans elle, les tests sont sautés avec
// une raison visible. Les chemins que l'API renvoie (city, rigs) n'existent pas ici, comme dans un autre conteneur : la vue
// se rend sans erreur, ce qui lit des fichiers se tait (limite documentée). Données inventées ; attentes bornées.
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import { describe, it } from 'node:test';
import module, { lireChaines, lireCity, lireOrders, nouvelEtat, nouvelEtatOrders, nouvelEtatSuivi, type ConfigChaines, type ConfigOrders } from '../serveur.ts';

const adresse = Object.values(networkInterfaces())
  .flat()
  .find((a) => a && a.family === 'IPv4' && !a.internal)?.address;
const saut = adresse ? false : 'aucune IPv4 non interne sur cette machine : API distante non jouable ici';

// Chemins d'une city vue d'un autre conteneur : absents de cette machine.
const ABSENT = '/chemin/absent/de/ce/conteneur';
const ROUTES: Record<string, unknown> = {
  '/v0/cities': { items: [{ name: 'essai', running: true }] },
  '/v0/city/essai/status': {
    name: 'essai',
    path: `${ABSENT}/city`,
    uptime_sec: 60,
    agents: { running: 1, total: 1 },
    work: { in_progress: 1 },
    rig_details: [{ name: 'atelier', path: `${ABSENT}/atelier`, suspended: false }],
  },
  '/v0/city/essai/sessions': { items: [{ id: 's1', title: 'atelier/ouvrier-1', running: true, activity: 'idle', work_dir: `${ABSENT}/atelier`, created_at: '2026-11-01T10:00:00Z' }] },
  '/v0/city/essai/beads?status=in_progress': { items: [{ id: 'ab-1', title: 'tâche inventée', status: 'in_progress', metadata: {} }] },
  '/v0/city/essai/mail': { items: [{ subject: 'sujet inventé', created_at: '2026-11-01', from: 'a' }] },
};

// Faux Gas City : GET seulement ; `retard` (ms) avant chaque réponse ; toute autre route rend une liste vide.
async function gasCity(hote: string) {
  const o = { retard: 0, vus: [] as string[] };
  const srv: Server = createServer((req, rep) => {
    o.vus.push(`${req.method} ${req.url}`);
    const corps = JSON.stringify(ROUTES[req.url ?? ''] ?? { items: [] });
    setTimeout(() => rep.writeHead(200, { 'content-type': 'application/json' }).end(corps), o.retard);
  });
  await new Promise<void>((ok) => srv.listen(0, hote, ok));
  return {
    o,
    api: `http://${hote}:${(srv.address() as AddressInfo).port}`,
    ferme: () => {
      srv.closeAllConnections();
      srv.close();
    },
  };
}

const chaines = (api: string): ConfigChaines => ({ api, city: '', dashboard: 'http://localhost:8372/', runs: 50, chaines: 20, phases: {}, destinataires: ['mayor'], seuil_min: 20, tickets: '' });
const orders = (api: string): ConfigOrders => ({ api, city: '', orders_city: [], orders_roles: {}, prise: String(module.defauts.prise), orders_prises: 20 });
const ctx = { instance: { nom: 'essai', port: 0, etat: '', theme: '' } };

describe('module city, API de Gas City sur une adresse non bouclée (gc-cockpit#76)', { skip: saut }, () => {
  it('lireCity, lireChaines, lireOrders rendent leur vue ; GET seulement ; chemins de la city absents : ni plantage ni erreur exposée', async () => {
    const g = await gasCity(adresse as string);
    try {
      assert.ok(!g.api.includes('127.0.0.1') && !g.api.includes('localhost'));
      const v = await lireCity({ api: g.api, city: '', dashboard: '' }, nouvelEtatSuivi());
      assert.equal(v.city, 'essai');
      assert.deepEqual(v.rigs, [{ name: 'atelier', suspended: false, projet: 'principal' }]);
      assert.deepEqual(v.sessions.map((s) => [s.id, s.suivi]), [['s1', null]], 'transcription introuvable ici : suivi vide, sans erreur');
      assert.deepEqual(v.beads.map((b) => b.id), ['ab-1']);
      assert.ok(!JSON.stringify(v).includes(ABSENT), 'aucun chemin vers la page');
      const c = await lireChaines(chaines(g.api), nouvelEtat());
      assert.ok(c && typeof c === 'object');
      assert.ok(!JSON.stringify(c).includes(ABSENT));
      const r = await lireOrders(orders(g.api), nouvelEtatOrders(), ctx);
      assert.ok(r && typeof r === 'object');
      assert.ok(g.o.vus.length > 5 && g.o.vus.every((x) => x.startsWith('GET ')), g.o.vus.join('|'));
    } finally {
      g.ferme();
    }
  });

  it('lectures lentes : sous la cadence, la vue passe ; au-delà, l’erreur de délai ; l’API redevenue rapide, la vue revient', async () => {
    const g = await gasCity(adresse as string);
    const cfg = { api: g.api, city: 'essai', dashboard: '', etat_cadence: 1 }; // chaque GET borné à 1 s
    try {
      g.o.retard = 300;
      assert.equal((await lireCity(cfg)).city, 'essai');
      g.o.retard = 1500;
      await assert.rejects(lireCity(cfg), (e: Error) => e.name === 'TimeoutError');
      g.o.retard = 0;
      assert.equal((await lireCity(cfg)).city, 'essai');
      // lireChaines et lireOrders bornent chaque GET à `timeoutMs`
      g.o.retard = 300;
      assert.ok(await lireChaines({ ...chaines(g.api), city: 'essai' }, nouvelEtat(), { timeoutMs: 1000 }));
      assert.ok(await lireOrders({ ...orders(g.api), city: 'essai' }, nouvelEtatOrders(), ctx, { timeoutMs: 1000 }));
      g.o.retard = 1500;
      await assert.rejects(lireChaines({ ...chaines(g.api), city: 'essai' }, nouvelEtat(), { timeoutMs: 500 }));
    } finally {
      g.ferme();
    }
  });
});
