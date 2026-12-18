// Lecture partagée de `/status` (#80) : un seul lecteur pour les sources `etat`, `chaines` et `orders`, au plus une
// lecture en vol, un délai qui lui est propre, une pause après un échec, une réponse ancienne signalée. API de Gas City
// factice qui compte les requêtes ; horloge injectée (aucun test ne dort la cadence). Données inventées.
import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, test } from 'node:test';
import module, { lecteurStatus, lireChaines, lireCity, lireOrders, nouvelEtat, nouvelEtatOrders, nouvelEtatSuivi, type ConfigChaines, type ConfigOrders, type LecteurStatus } from '../serveur.ts';

const S = 1000;
const STATUS = { name: 'essai', uptime_sec: 60, agents: { running: 0, total: 0 }, work: {}, rig_details: [{ name: 'rig-a' }] };

// `/status` répond tout de suite, rend 500 (`echec`) ou se fait attendre jusqu'à `relacher()` (`retenir`). `t` : l'heure de
// l'horloge factice à chaque requête de `/status` reçue ; `coupees` : durée (réelle) des requêtes coupées avant leur réponse.
async function api(horloge: () => number) {
  const etat = { echec: false, retenir: false };
  const t: number[] = [];
  const coupees: number[] = [];
  const enAttente: (() => void)[] = [];
  const srv: Server = createServer((req, rep) => {
    const u = new URL(req.url ?? '/', 'http://x');
    if (u.pathname === '/v0/city/essai/status') {
      t.push(horloge());
      if (etat.echec) return void rep.writeHead(500).end();
      const repondre = () => rep.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(STATUS));
      if (!etat.retenir) return repondre();
      const debut = Date.now();
      rep.on('close', () => {
        if (!rep.writableEnded) coupees.push(Date.now() - debut);
      });
      return void enAttente.push(repondre);
    }
    const corps = u.pathname.endsWith('/orders') ? { orders: [] } : { items: [] };
    rep.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(corps));
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return {
    url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`,
    etat,
    t,
    coupees,
    attente: () => enAttente.length,
    relacher: () => {
      for (const f of enAttente.splice(0)) f();
    },
    ferme: () => {
      srv.closeAllConnections();
      srv.close();
    },
  };
}

const configChaines = (api: string): ConfigChaines => ({ api, city: 'essai', dashboard: '', runs: 10, chaines: 20, phases: {}, destinataires: ['mayor'], seuil_min: 20, tickets: '' });
const configOrders = (api: string): ConfigOrders => ({ api, city: 'essai', orders_city: [], orders_roles: {}, prise: String.raw`^(\S+#\d+) : (.+)$`, orders_prises: 10 });
const instance = { nom: 'essai', port: 0, etat: '', theme: '' };

// Les trois lectures du module sur un même lecteur, comme `sources()` les branche ; `attenteMs` : combien chaque source attend
// la réponse de `/status`. Le délai des GET ordinaires (`/sessions`, `/orders`, `/beads`…) reste de 2 s : les sources le tirent du
// même réglage que l'attente de `/status` (`etat_cadence`, `timeoutMs`), et à 50 ms un nœud chargé coupait un GET ordinaire,
// la source levait une erreur sans rapport avec ce que le test mesure (vue une fois à la construction de l'image, #90). Seule
// l'attente de `/status` prend donc `attenteMs`, par un lecteur qui la remplace.
function troisSources(url: string, lecteur: LecteurStatus, attenteMs = 2 * S) {
  const suivi = nouvelEtatSuivi();
  const chaines = nouvelEtat();
  const orders = nouvelEtatOrders();
  const get = 2 * S;
  const court: LecteurStatus = { lire: (u, o) => lecteur.lire(u, { ...o, attenteMs }), calme: () => lecteur.calme() };
  return {
    etat: () => lireCity({ api: url, city: 'essai', dashboard: '', etat_cadence: get / S }, suivi, court),
    chaines: () => lireChaines(configChaines(url), chaines, { status: court, timeoutMs: get, resoudre: async () => [] }),
    orders: () => lireOrders(configOrders(url), orders, { instance }, { status: court, timeoutMs: get }),
  };
}

// Pas de borne de temps fixe : on attend un état observé (`calme()` du lecteur, la requête vue par l'API factice, ou la coupure).
// La borne de 60 s n'est qu'un garde-fou contre un test qui ne finirait pas : jamais une durée attendue.
const tour = () => new Promise((ok) => setTimeout(ok, 20));
async function jusqua(condition: () => boolean, quoi: string): Promise<void> {
  for (const fin = Date.now() + 60 * S; !condition(); ) {
    assert.ok(Date.now() < fin, `jamais observé : ${quoi}`);
    await tour();
  }
}

describe('lecture partagée de /status (#80)', () => {
  test('trois sources sur dix minutes : au plus une requête /status par status_cadence', async () => {
    let maintenant = 0;
    const a = await api(() => maintenant);
    try {
      const l = lecteurStatus({ status_cadence: 30 }, () => maintenant);
      const s = troisSources(a.url, l);
      for (; maintenant <= 600 * S; maintenant += 5 * S) {
        if (maintenant % (15 * S) === 0) {
          assert.equal((await s.etat()).city, 'essai');
          assert.ok(!(await s.chaines()).lacunes.includes('status ancien'));
        }
        if (maintenant % (30 * S) === 0) assert.deepEqual((await s.orders()).lacunes, []);
        await l.calme();
      }
      // avant #80 : une requête par passage de chaque source, soit 41 + 41 + 21 sur ces dix minutes
      assert.ok(a.t.length <= 600 / 30 + 1, `${a.t.length} requêtes /status`);
      for (let i = 1; i < a.t.length; i++) assert.ok(a.t[i] - a.t[i - 1] >= 30 * S, `requêtes à ${a.t[i - 1]} puis ${a.t[i]} ms`);
    } finally {
      a.ferme();
    }
  });

  test('sans réponse connue, une API qui répond en 40 s ne reçoit qu’une requête ; les sources lèvent à leur délai', async () => {
    let maintenant = 0;
    const a = await api(() => maintenant);
    a.etat.retenir = true;
    try {
      const l = lecteurStatus({ status_cadence: 30 }, () => maintenant);
      const s = troisSources(a.url, l, 50);
      for (; maintenant <= 40 * S; maintenant += 5 * S) {
        await assert.rejects(s.etat(), /timeout|abort/i);
        await assert.rejects(s.chaines(), /timeout|abort/i);
        assert.ok((await s.orders()).lacunes.includes('rigs')); // orders dégrade, comme avant, sans lever
      }
      // Sur un nœud lent, les sources ont pu lever (50 ms) avant que la requête arrive à l'API : on attend de l'avoir vue
      // (et retenue) avant de compter et de la relâcher, sinon `relacher()` ne libérerait rien et `calme()` n'aurait pas de fin.
      await jusqua(() => a.t.length >= 1 && a.attente() >= 1, 'la requête /status retenue par l\'API');
      assert.equal(a.t.length, 1);
      // le délai des sources (50 ms) n'a pas coupé la lecture : sa réponse arrive et sert sans nouvelle requête
      a.relacher();
      await l.calme();
      assert.deepEqual(a.coupees, []);
      assert.equal((await s.etat()).city, 'essai');
      assert.ok(!(await s.chaines()).lacunes.includes('status ancien'));
      assert.equal(a.t.length, 1);
    } finally {
      a.ferme();
    }
  });

  test('avec une réponse connue, une lecture lente sert l’ancienne réponse, signalée au-delà de deux fois status_cadence', async () => {
    let maintenant = 0;
    const a = await api(() => maintenant);
    try {
      const l = lecteurStatus({ status_cadence: 30 }, () => maintenant);
      const s = troisSources(a.url, l);
      assert.equal((await s.etat()).lacunes, undefined);
      a.etat.retenir = true;
      for (maintenant = 30 * S; maintenant <= 70 * S; maintenant += 5 * S) {
        const [e, c, o] = [await s.etat(), await s.chaines(), await s.orders()];
        const ancien = maintenant > 60 * S;
        assert.equal(e.city, 'essai');
        assert.deepEqual(e.lacunes, ancien ? ['status ancien'] : undefined, `etat à ${maintenant} ms`);
        assert.equal(c.lacunes.includes('status ancien'), ancien, `chaines à ${maintenant} ms`);
        assert.equal(o.lacunes.includes('status ancien'), ancien, `orders à ${maintenant} ms`);
        assert.ok(!o.lacunes.includes('rigs'));
      }
      // Les sources servent l'ancienne réponse sans attendre : la seconde requête a pu n'arriver à l'API qu'après la boucle
      // (nœud lent). On attend de l'avoir vue retenue avant de compter et de la relâcher.
      await jusqua(() => a.t.length >= 2 && a.attente() >= 1, 'la seconde requête /status retenue par l\'API');
      assert.equal(a.t.length, 2); // la première, puis une seule pendant les 40 s de la seconde
      a.relacher();
      await l.calme();
      assert.equal((await s.etat()).lacunes, undefined);
      assert.equal(a.t.length, 2);
    } finally {
      a.ferme();
    }
  });

  test('après un échec, aucune requête avant status_cadence ; l’erreur levée reste celle de la lecture', async () => {
    let maintenant = 0;
    const a = await api(() => maintenant);
    a.etat.echec = true;
    try {
      const s = troisSources(a.url, lecteurStatus({ status_cadence: 30 }, () => maintenant));
      for (; maintenant < 30 * S; maintenant += 5 * S) {
        await assert.rejects(s.etat(), /HTTP 500 sur \/v0\/city\/essai\/status/);
        await assert.rejects(s.chaines(), /HTTP 500/);
        assert.ok((await s.orders()).lacunes.includes('rigs'));
      }
      assert.equal(a.t.length, 1);
      a.etat.echec = false;
      assert.equal((await s.etat()).city, 'essai'); // à 30 s
      assert.equal(a.t.length, 2);
    } finally {
      a.ferme();
    }
  });

  test('après un échec, la dernière réponse connue sert pendant la pause', async () => {
    let maintenant = 0;
    const a = await api(() => maintenant);
    try {
      const l = lecteurStatus({ status_cadence: 30 }, () => maintenant);
      const url = `${a.url}/v0/city/essai/status`;
      assert.deepEqual(await l.lire(url), { status: STATUS, ancien: false });
      a.etat.echec = true;
      maintenant = 30 * S;
      assert.deepEqual(await l.lire(url), { status: STATUS, ancien: false }); // la lecture part, la réponse connue sert
      await l.calme();
      for (maintenant = 35 * S; maintenant < 60 * S; maintenant += 5 * S) assert.deepEqual(await l.lire(url), { status: STATUS, ancien: false });
      await l.calme();
      assert.equal(a.t.length, 2);
      maintenant = 61 * S;
      assert.deepEqual(await l.lire(url), { status: STATUS, ancien: true });
      await l.calme();
      assert.equal(a.t.length, 3);
    } finally {
      a.ferme();
    }
  });

  test('status_delai borne la lecture ; le délai et le signal de la source qui attend ne la coupent pas', async () => {
    const a = await api(() => 0);
    a.etat.retenir = true;
    try {
      const l = lecteurStatus({ status_cadence: 30, status_delai: 0.3 }, () => 0);
      const url = `${a.url}/v0/city/essai/status`;
      const debut = Date.now();
      await assert.rejects(l.lire(url, { attenteMs: 20 }), /timeout/i);
      await assert.rejects(l.lire(url, { attenteMs: 5 * S, signal: AbortSignal.abort() }), /abort/i);
      while (a.coupees.length === 0) {
        assert.ok(Date.now() - debut < 60 * S, 'status_delai aurait dû couper la lecture');
        await tour();
      }
      // Mesurée du côté de l'appelant : la durée vue par le serveur part de l'arrivée de la requête, plus tard que le délai de
      // la lecture sur un nœud lent (« coupée après 215 ms » pour un délai de 300 ms). Sans cette marge, rien ne prouve que le
      // délai de 20 ms de l'appelant ne l'ait pas coupée avant.
      assert.ok(Date.now() - debut >= 290, `coupée après ${Date.now() - debut} ms`);
      assert.equal(a.t.length, 1);
      // délai dépassé = échec : pause jusqu'à status_cadence
      await assert.rejects(l.lire(url), /timeout|abort/i);
      assert.equal(a.t.length, 1);
    } finally {
      a.ferme();
    }
  });

  // #87 : un pod pair tout neuf est refusé quelques secondes par la règle réseau de l'opérateur (refus à 0 s, 200 à 15 s sur le premier
  // essai). Le cockpit ne s'arrête pas sur ce refus : la lecture suivante, après la pause de status_cadence, repart seule.
  test('premier appel refusé (connexion refusée), puis l’API répond : la lecture reprend après la pause, sans redémarrage', async () => {
    const libre = createServer();
    await new Promise<void>((ok) => libre.listen(0, '127.0.0.1', ok));
    const port = (libre.address() as AddressInfo).port;
    await new Promise<void>((ok) => libre.close(() => ok()));
    const url = `http://127.0.0.1:${port}/v0/city/essai/status`;
    let maintenant = 0;
    const l = lecteurStatus({ status_cadence: 30 }, () => maintenant);
    await assert.rejects(l.lire(url), /fetch failed|ECONNREFUSED/i); // refusée : la source dit son erreur
    await l.calme();
    const srv = createServer((_req, rep) => rep.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(STATUS)));
    await new Promise<void>((ok) => srv.listen(port, '127.0.0.1', ok));
    try {
      maintenant = 5 * S;
      await assert.rejects(l.lire(url), /fetch failed|ECONNREFUSED/i); // dans la pause : pas de nouvelle requête, la même erreur
      maintenant = 30 * S;
      const r = await l.lire(url); // la pause est finie : nouvelle requête, la réponse sert
      assert.equal(r.status.name, 'essai');
      assert.equal(r.ancien, false);
    } finally {
      srv.closeAllConnections();
      srv.close();
    }
  });

  test('clés invalides : status_cadence et status_delai prennent leur défaut (30 s, 120 s)', async () => {
    let maintenant = 0;
    const a = await api(() => maintenant);
    try {
      const l = lecteurStatus({ status_cadence: 'vite', status_delai: -1 }, () => maintenant);
      const url = `${a.url}/v0/city/essai/status`;
      await l.lire(url);
      maintenant = 29 * S;
      await l.lire(url);
      assert.equal(a.t.length, 1);
      maintenant = 30 * S;
      await l.lire(url);
      await l.calme();
      assert.equal(a.t.length, 2);
      assert.equal(module.defauts.status_cadence, 30);
      assert.equal(module.defauts.status_delai, 120);
    } finally {
      a.ferme();
    }
  });

  test('sources() : etat, chaines et orders partagent un seul lecteur', async () => {
    const a = await api(() => 0);
    try {
      const config = { ...module.defauts, api: a.url, city: 'essai' } as Record<string, unknown>;
      const ctx = { nom: 'city', config, instance, signal: new AbortController().signal, commande: async () => [] } as unknown as Parameters<ReturnType<typeof module.sources>[number]['lire']>[0];
      const sources = module.sources(config).filter((x) => ['etat', 'chaines', 'orders'].includes(x.nom));
      assert.equal(sources.length, 3);
      for (const x of sources) await x.lire(ctx);
      assert.equal(a.t.length, 1);
    } finally {
      a.ferme();
    }
  });
});
