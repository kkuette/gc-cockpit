// Source `orders` du module city (#22, WI-2), sur une API de Gas City factice : lectures en GET seulement, vue publiée
// sans exec ni chemin, dégradations, bornes de pages, persistance des prises. Données inventées ; tests nommés EX-00n / AC-00n.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, test } from 'node:test';
import module, { lireOrders, nouvelEtatOrders, type ConfigOrders } from '../serveur.ts';

const NOW = Date.parse('2026-03-10T12:00:00Z');
const iso = (t: number) => new Date(t).toISOString();
const S = 1000;
const MIN = 60 * S;

// Une réponse : le corps, `undefined` (404) ou une `Error` (500).
type Routes = (u: URL) => unknown;

async function serveur(routes: Routes) {
  const vus: string[] = [];
  const srv: Server = createServer((req, rep) => {
    vus.push(`${req.method} ${req.url}`);
    const r = routes(new URL(req.url ?? '/', 'http://x'));
    if (r instanceof Error) return void rep.writeHead(500).end();
    rep.writeHead(r === undefined ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(r ?? {}));
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return {
    api: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`,
    vus,
    n: (motif: string) => vus.filter((v) => v.includes(motif)).length,
    ferme: () => {
      srv.closeAllConnections();
      srv.close();
    },
  };
}

const config = (api: string, extra: Partial<ConfigOrders> = {}): ConfigOrders => ({
  api,
  city: 'essai',
  orders_city: [],
  orders_roles: {},
  prise: String.raw`^(\S+#\d+) : (.+) — prise en charge automatique$`,
  orders_prises: 100,
  ...extra,
});

const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-orders-'));
after(() => rmSync(tmp, { recursive: true, force: true }));
let n = 0;
const dossier = () => {
  const d = join(tmp, `etat-${++n}`);
  mkdirSync(d);
  return d;
};
const ctx = (etat: string) => ({ instance: { nom: 'essai', port: 0, etat, theme: '' } });

const CHEMIN = '/srv/essai/relever-les-tickets.sh';
const ORDERS = [
  { name: 'releve', scoped_name: 'releve', description: 'Relève les tickets prêts', type: 'exec', trigger: 'cooldown', interval: '5m', exec: CHEMIN, gate: 'secret-gate', timeout_ms: 90000, capture_output: true, enabled: true },
  { name: 'reaper', scoped_name: 'reaper', description: 'Ménage', type: 'exec', trigger: 'cooldown', interval: '30m', exec: '$PACK_DIR/scripts/reaper.sh', enabled: true },
  { name: 'nudge-on-route', scoped_name: 'nudge-on-route', description: 'Sur route', type: 'exec', trigger: 'event', on: 'bead.routed', exec: 'gc nudge', enabled: true },
];
const CHECKS = [
  { name: 'releve', scoped_name: 'releve', due: false, reason: 'cooldown', last_run: iso(NOW - 3 * MIN), last_run_outcome: 'success' },
  { name: 'reaper', scoped_name: 'reaper', due: true, reason: 'cooldown', last_run: iso(NOW - 40 * MIN), last_run_outcome: 'success' },
];
const TITRE = (ref: string) => `${ref} : un sujet — prise en charge automatique`;
const bead = (id: string, ref: string, a: number, statut = 'closed', extra: Record<string, unknown> = {}) => ({
  id,
  title: TITRE(ref),
  status: statut,
  created_at: iso(a),
  ...(statut === 'closed' && { closed_at: iso(a + 10 * MIN) }),
  ...extra,
});

// Le monde : trois orders, un rig `atelier`, une prise fermée (passage 16 s avant), une en cours.
function monde(o: {
  orders?: unknown;
  historique?: (nom: string) => unknown;
  beads?: (statut: string, cursor: string) => unknown;
  bead?: (id: string) => unknown;
  check?: unknown;
} = {}): Routes {
  return (u) => {
    const p = u.pathname.replace('/v0/city/essai', '');
    if (p === '/status') return { name: 'essai', rig_details: [{ name: 'atelier', path: '/srv/essai/atelier' }] };
    if (p === '/orders') return o.orders ?? { orders: ORDERS };
    if (p === '/orders/check') return o.check ?? { checks: CHECKS };
    if (p === '/orders/history') {
      const nom = u.searchParams.get('scoped_name') ?? '';
      return o.historique ? o.historique(nom) : { entries: nom === 'releve' ? [{ bead_id: 'ab-o2', scoped_name: nom, created_at: iso(NOW - 3 * MIN - 16 * S) }, { bead_id: 'ab-o1', scoped_name: nom, created_at: iso(NOW - 70 * MIN - 16 * S) }] : [] };
    }
    if (p === '/beads') {
      const statut = u.searchParams.get('status') ?? '';
      return o.beads ? o.beads(statut, u.searchParams.get('cursor') ?? '') : { items: PAGES[statut] ?? [] };
    }
    if (p.startsWith('/bead/')) return o.bead ? o.bead(decodeURIComponent(p.slice(6))) : undefined;
    return undefined;
  };
}
const PAGES: Record<string, unknown[]> = {
  closed: [bead('ab-p1', 'groupe/depot#7', NOW - 70 * MIN)],
  in_progress: [bead('ab-p2', 'groupe/depot#8', NOW - 3 * MIN, 'in_progress')],
  open: [],
};

describe('source orders du module city (#22, WI-2)', () => {
  test('AC-002 : seuls des GET partent, et la vue publiée ne porte ni exec ni chemin (EX-011)', async () => {
    const s = await serveur(monde());
    try {
      const v = await lireOrders(config(s.api), nouvelEtatOrders(), ctx(''), { maintenant: NOW });
      assert.ok(s.vus.length > 0 && s.vus.every((x) => x.startsWith('GET ')), s.vus.join('\n'));
      const json = JSON.stringify(v);
      for (const interdit of ['"exec"', 'exec', CHEMIN, '/srv/', 'PACK_DIR', 'secret-gate', 'timeout_ms', 'capture_output']) assert.ok(!json.includes(interdit), interdit);
      const releve = v.orders.find((x) => x.nom === 'releve');
      assert.equal(releve?.famille, 'city');
      assert.equal(releve?.historique, 'ok');
      assert.equal(releve?.outcome, 'success');
      assert.deepEqual(releve?.prises.map((p) => [p.ref, p.statut]), [['groupe/depot#8', 'in_progress'], ['groupe/depot#7', 'closed']]);
      assert.equal(v.controle, true);
      assert.deepEqual(v.lacunes, []);
    } finally {
      s.ferme();
    }
  });

  test('BR-014 : /orders en 500 fait lever la lecture (le cœur garde les dernières données)', async () => {
    const s = await serveur(monde({ orders: new Error('boum') }));
    try {
      await assert.rejects(lireOrders(config(s.api), nouvelEtatOrders(), ctx(''), { maintenant: NOW }), /HTTP 500 sur \/v0\/city\/essai\/orders$/);
    } finally {
      s.ferme();
    }
  });

  test('EX-008 : un historique en 500 rend cet order seul « indisponible », et lacunes le nomme', async () => {
    const orders = [...ORDERS, { name: 'autre', scoped_name: 'autre', description: 'Un second order', trigger: 'cooldown', interval: '1h', exec: '/srv/essai/autre.sh', enabled: true }];
    const s = await serveur(monde({ orders: { orders }, historique: (nom) => (nom === 'autre' ? new Error('boum') : { entries: [] }) }));
    try {
      const v = await lireOrders(config(s.api), nouvelEtatOrders(), ctx(''), { maintenant: NOW });
      assert.equal(v.orders.find((x) => x.nom === 'autre')?.historique, 'indisponible');
      assert.equal(v.orders.find((x) => x.nom === 'releve')?.historique, 'ok');
      assert.deepEqual(v.lacunes, ['historique autre']);
      assert.ok(!JSON.stringify(v).includes('scoped_name='), 'aucune requête dans la vue');
    } finally {
      s.ferme();
    }
  });

  test('un contrôle en 500 donne controle: false, les orders restent', async () => {
    const s = await serveur(monde({ check: new Error('boum') }));
    try {
      const v = await lireOrders(config(s.api), nouvelEtatOrders(), ctx(''), { maintenant: NOW });
      assert.equal(v.controle, false);
      assert.equal(v.orders.length, 3);
      assert.deepEqual(v.lacunes, ['controle']);
    } finally {
      s.ferme();
    }
  });

  test('/beads en 500 : les orders restent justes, sans prise, et lacunes nomme la lecture', async () => {
    const s = await serveur(monde({ beads: () => new Error('boum') }));
    try {
      const v = await lireOrders(config(s.api), nouvelEtatOrders(), ctx(''), { maintenant: NOW });
      assert.equal(v.orders.length, 3);
      assert.deepEqual(v.orders.flatMap((x) => x.prises), []);
      assert.deepEqual(v.lacunes, ['beads atelier']);
    } finally {
      s.ferme();
    }
  });

  test("l'historique du pack n'est jamais lu", async () => {
    const s = await serveur(monde());
    try {
      const v = await lireOrders(config(s.api), nouvelEtatOrders(), ctx(''), { maintenant: NOW });
      assert.equal(s.n('/orders/history'), 1);
      assert.ok(s.vus.some((x) => x.includes('scoped_name=releve')));
      assert.ok(!s.vus.some((x) => x.includes('scoped_name=reaper') || x.includes('scoped_name=nudge')));
      assert.equal(v.orders.find((x) => x.nom === 'reaper')?.historique, null);
    } finally {
      s.ferme();
    }
  });

  test("bornes de pages : 5 au plus au premier cycle (next_cursor toujours rendu), une seule ensuite", async () => {
    const s = await serveur(monde({ beads: (statut, cursor) => (statut === 'closed' ? { items: [bead(`ab-x${cursor || 0}`, 'groupe/depot#1', NOW - 90 * MIN)], next_cursor: `${Number(cursor || 0) + 1}` } : { items: [] }) }));
    try {
      const etat = nouvelEtatOrders();
      await lireOrders(config(s.api), etat, ctx(''), { maintenant: NOW });
      assert.equal(s.vus.filter((x) => x.includes('/beads?status=closed')).length, 5);
      assert.equal(etat.rattrape, true);
      s.vus.length = 0;
      await lireOrders(config(s.api), etat, ctx(''), { maintenant: NOW + MIN });
      assert.equal(s.vus.filter((x) => x.includes('/beads?status=closed')).length, 1);
      assert.equal(s.vus.filter((x) => x.includes('/beads?status=open')).length, 1);
      assert.equal(s.vus.filter((x) => x.includes('/beads?status=in_progress')).length, 1);
    } finally {
      s.ferme();
    }
  });

  test('le rattrapage s\'arrête dès que la page la plus ancienne a plus de 24 h, et se retente si une lecture a échoué', async () => {
    let echec = true;
    const s = await serveur(
      monde({
        beads: (statut, cursor) => {
          if (statut === 'open' && echec) return new Error('boum');
          return statut === 'closed' ? { items: [bead(`ab-v${cursor || 0}`, 'groupe/depot#1', NOW - 25 * 3600_000)], next_cursor: 'suite' } : { items: [] };
        },
      }),
    );
    try {
      const etat = nouvelEtatOrders();
      await lireOrders(config(s.api), etat, ctx(''), { maintenant: NOW });
      assert.equal(s.vus.filter((x) => x.includes('/beads?status=closed')).length, 1);
      assert.equal(etat.rattrape, false, 'une lecture a échoué : rattrapage à refaire');
      echec = false;
      await lireOrders(config(s.api), etat, ctx(''), { maintenant: NOW + MIN });
      assert.equal(etat.rattrape, true);
    } finally {
      s.ferme();
    }
  });

  test('EX-010 : prise vue avant son passage, puis passage visible au cycle suivant', async () => {
    let passage = false;
    const prise = bead('ab-n1', 'groupe/depot#9', NOW - 30 * S, 'in_progress');
    const s = await serveur(
      monde({
        beads: (statut) => ({ items: statut === 'in_progress' ? [prise] : [] }),
        historique: () => ({ entries: passage ? [{ created_at: iso(NOW - 40 * S) }] : [] }),
      }),
    );
    try {
      const etat = nouvelEtatOrders();
      const un = await lireOrders(config(s.api), etat, ctx(''), { maintenant: NOW });
      assert.deepEqual(un.orders.flatMap((x) => x.prises), []);
      assert.deepEqual(etat.prises, [], "pas gardée : elle n'a pas de passage");
      passage = true;
      const deux = await lireOrders(config(s.api), etat, ctx(''), { maintenant: NOW + 30 * S });
      assert.deepEqual(deux.orders.find((x) => x.nom === 'releve')?.prises.map((p) => p.ref), ['groupe/depot#9']);
    } finally {
      s.ferme();
    }
  });

  test("une prise gardée garde son order quand son passage sort de l'historique, et passe à « fermée » quand la liste la montre fermée", async () => {
    let phase = 0;
    const s = await serveur(
      monde({
        beads: (statut) => ({ items: phase === 0 ? (statut === 'in_progress' ? [bead('ab-k1', 'groupe/depot#4', NOW - 30 * S, 'in_progress')] : []) : statut === 'closed' ? [bead('ab-k1', 'groupe/depot#4', NOW - 30 * S)] : [] }),
        historique: () => ({ entries: phase === 0 ? [{ created_at: iso(NOW - 40 * S) }] : [] }),
      }),
    );
    try {
      const etat = nouvelEtatOrders();
      await lireOrders(config(s.api), etat, ctx(''), { maintenant: NOW });
      phase = 1;
      const v = await lireOrders(config(s.api), etat, ctx(''), { maintenant: NOW + 10 * MIN });
      const p = v.orders.find((x) => x.nom === 'releve')?.prises[0];
      assert.equal(p?.statut, 'closed');
      assert.equal(p?.order, 'releve');
    } finally {
      s.ferme();
    }
  });

  test('remarque de revue 1 : une prise gardée encore ouverte et absente des listes est relue par son id', async () => {
    let phase = 0;
    const s = await serveur(
      monde({
        beads: (statut) => ({ items: phase === 0 && statut === 'in_progress' ? [bead('ab-k2', 'groupe/depot#5', NOW - 30 * S, 'in_progress')] : [] }),
        historique: () => ({ entries: [{ created_at: iso(NOW - 40 * S) }] }),
        bead: (id) => (id === 'ab-k2' ? bead('ab-k2', 'groupe/depot#5', NOW - 30 * S) : undefined),
      }),
    );
    try {
      const etat = nouvelEtatOrders();
      await lireOrders(config(s.api), etat, ctx(''), { maintenant: NOW });
      assert.equal(s.n('/bead/'), 0);
      phase = 1;
      const v = await lireOrders(config(s.api), etat, ctx(''), { maintenant: NOW + 10 * MIN });
      assert.equal(s.n('/bead/ab-k2'), 1);
      assert.equal(v.orders.find((x) => x.nom === 'releve')?.prises[0].statut, 'closed');
      // fermée : plus relue
      await lireOrders(config(s.api), etat, ctx(''), { maintenant: NOW + 11 * MIN });
      assert.equal(s.n('/bead/ab-k2'), 1);
    } finally {
      s.ferme();
    }
  });

  test('AC-002 : les prises survivent à un redémarrage (même dossier d\'état), écrites par un .tmp renommé', async () => {
    const etatDir = dossier();
    const s = await serveur(monde());
    try {
      await lireOrders(config(s.api), nouvelEtatOrders(), ctx(etatDir), { maintenant: NOW });
      const fichier = join(etatDir, 'orders', 'prises.json');
      const ecrit = JSON.parse(readFileSync(fichier, 'utf8')) as Record<string, unknown>[];
      assert.equal(ecrit.length, 2);
      for (const p of ecrit) assert.deepEqual(Object.keys(p).sort(), ['a', 'bead', 'ferme_a', 'order', 'ref', 'statut', 'titre']);
      assert.throws(() => readFileSync(`${fichier}.tmp`));
    } finally {
      s.ferme();
    }
    // nouvelle instance du module : les listes de beads sont vides, les prises reviennent du fichier
    const vide = await serveur(monde({ beads: () => ({ items: [] }), historique: () => ({ entries: [] }), bead: () => undefined }));
    try {
      const v = await lireOrders(config(vide.api), nouvelEtatOrders(), ctx(etatDir), { maintenant: NOW + MIN });
      assert.deepEqual(v.orders.find((x) => x.nom === 'releve')?.prises.map((p) => p.ref), ['groupe/depot#8', 'groupe/depot#7']);
    } finally {
      vide.ferme();
    }
  });

  test('un fichier d\'état abîmé ou aux entrées invalides repart de zéro sans erreur', async () => {
    const etatDir = dossier();
    mkdirSync(join(etatDir, 'orders'));
    writeFileSync(join(etatDir, 'orders', 'prises.json'), '{pas du json');
    const s = await serveur(monde({ beads: () => ({ items: [] }) }));
    try {
      const v = await lireOrders(config(s.api), nouvelEtatOrders(), ctx(etatDir), { maintenant: NOW });
      assert.deepEqual(v.orders.flatMap((x) => x.prises), []);
      writeFileSync(join(etatDir, 'orders', 'prises.json'), JSON.stringify([{ bead: 1 }, null, 'x', { bead: 'ab-z', ref: 'g/d#1', titre: 't', a: NOW - MIN, statut: 'closed', ferme_a: null, order: 'releve', exec: '/srv/x' }]));
      const etat = nouvelEtatOrders();
      const w = await lireOrders(config(s.api), etat, ctx(etatDir), { maintenant: NOW });
      assert.deepEqual(w.orders.find((x) => x.nom === 'releve')?.prises.map((p) => p.bead), ['ab-z']);
      assert.ok(!JSON.stringify(etat.prises).includes('/srv/x'), 'seuls les champs de Prise sont repris');
    } finally {
      s.ferme();
    }
  });

  test('hors instance (dossier d\'état vide), les prises restent en mémoire et rien n\'est écrit', async () => {
    const s = await serveur(monde());
    try {
      const etat = nouvelEtatOrders();
      const v = await lireOrders(config(s.api), etat, ctx(''), { maintenant: NOW });
      assert.equal(etat.prises.length, 2);
      assert.deepEqual(v.lacunes, []);
    } finally {
      s.ferme();
    }
  });

  test('BR-010 : une expression de prise invalide ne fait pas lever sources(), la lecture lève le message de config', async () => {
    const sources = module.sources({ ...module.defauts, prise: '(' });
    assert.deepEqual(sources.map((x) => x.nom), ['etat', 'chaines', 'orders', 'lots']);
    const orders = sources.find((x) => x.nom === 'orders');
    assert.ok(orders);
    await assert.rejects(orders.lire({ config: { ...module.defauts, prise: '(' }, instance: ctx('').instance, signal: new AbortController().signal } as never), /^Error: city\.prise : expression invalide$/);
  });

  test('AC-005 : sources({}) sans aucune clé donne quatre sources et les défauts (orders à 30 s)', () => {
    const sources = module.sources({});
    assert.deepEqual(sources.map((x) => [x.nom, x.cadence]), [['etat', 15], ['chaines', 15], ['orders', 30], ['lots', 30]]);
    assert.equal(module.defauts.orders_cadence, 30);
    assert.equal(module.defauts.orders_prises, 100);
    assert.deepEqual(module.defauts.orders_city, []);
    assert.deepEqual(module.defauts.orders_roles, {});
  });

  test('la source orders lit la config du contexte (orders_city force un exec en gc … dans la city)', async () => {
    const s = await serveur(monde());
    try {
      const v = await lireOrders(config(s.api, { orders_city: ['nudge-on-route'], orders_roles: { reaper: 'sante' } }), nouvelEtatOrders(), ctx(''), { maintenant: NOW });
      assert.equal(v.orders.find((x) => x.nom === 'nudge-on-route')?.famille, 'city');
      assert.equal(v.orders.find((x) => x.nom === 'reaper')?.role, 'sante');
      assert.ok(s.vus.some((x) => x.includes('scoped_name=nudge-on-route')));
    } finally {
      s.ferme();
    }
  });
});
