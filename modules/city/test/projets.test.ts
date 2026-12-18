// Projets de la city (#95, WI-4) : table rig → projet, marquage `projet` des agents, rigs, chaînes, lots et orders, ligne de
// journal d'un rig sans projet. Fixtures en noms factices : projet-a (rig-a1, rig-a2), projet-b (rig-b), rig-c sans projet.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { test } from 'node:test';
import type { Projet } from '../../../serveur/src/contrat.ts';
import { lotsDe } from '../lots.ts';
import { vueOrders } from '../orders.ts';
import { ligneSansProjet, nomRig, rigsSansProjet, tableRigs } from '../projets.ts';
import module, { lireChaines, lireEtatLots, nouvelEtat, vueCity, type ConfigChaines } from '../serveur.ts';
import { graphe, pas, racine, t0, MIN } from './fixtures-chaines.ts';

const projet = (id: string, rigs: string[]): Projet => ({ id, nom: id, maires: [{ id: `maire-${id}` }], rigs, sources: [], racines: [] });
const DEUX: Projet[] = [projet('projet-a', ['rig-a1', 'rig-a2']), projet('projet-b', ['rig-b'])];
const IMPLICITE: Projet[] = [{ id: 'principal', nom: 'principal', maires: [{ id: 'maire' }], rigs: [], sources: [], racines: [], implicite: true }];

test('AC-7 : tableRigs, projets explicites : le projet qui liste le rig, sinon null', () => {
  const t = tableRigs(DEUX);
  assert.deepEqual(['rig-a1', 'rig-a2', 'rig-b', 'rig-c'].map(t), ['projet-a', 'projet-a', 'projet-b', null]);
});

test('AC-8 : tableRigs, projet implicite ou projets absents : tout rig valide est du projet implicite', () => {
  for (const projets of [IMPLICITE, undefined, []]) {
    const t = tableRigs(projets);
    assert.equal(t('rig-c'), 'principal');
  }
});

test('un élément sans rig, ou au rig invalide, n’a jamais de projet', () => {
  for (const projets of [DEUX, IMPLICITE]) {
    const t = tableRigs(projets);
    for (const v of [null, undefined, '', 7, {}, 'a'.repeat(65), 'rig\nb', 'rig-a1\u0000']) assert.equal(t(v), null, String(v));
  }
  assert.equal(nomRig('x'.repeat(64)), 'x'.repeat(64));
  assert.equal(nomRig('x'.repeat(65)), null);
});

test('AC-9 : rigsSansProjet signale un rig sans projet une seule fois, jamais un nom invalide', () => {
  const t = tableRigs(DEUX);
  const deja = new Set<string>();
  assert.deepEqual(rigsSansProjet(['rig-a1', 'rig-c', 'rig-b'], t, deja), ['rig-c']);
  assert.deepEqual(rigsSansProjet(['rig-c', 'rig-c'], t, deja), [], 'déjà signalé');
  assert.deepEqual(rigsSansProjet(['', 'a'.repeat(65), 'x\ny', 3, null], t, deja), []);
  assert.deepEqual(rigsSansProjet(['rig-c'], tableRigs(IMPLICITE), new Set()), [], 'projet implicite : rien à signaler');
});

test('AC-7 : vueCity marque sessions et rigs, null sans rig ou sans projet ; jamais le chemin d’un rig', () => {
  const v = vueCity(
    { name: 'c', rig_details: [{ name: 'rig-a1', path: '/chemin/factice/a1' }, { name: 'rig-b', path: '/chemin/factice/b' }, { name: 'rig-c', path: '/chemin/factice/c' }] },
    [
      { id: 's1', title: 'a', running: true, rig: 'rig-a1' },
      { id: 's2', title: 'b', running: true, rig: 'rig-b' },
      { id: 's3', title: 'c', running: true, rig: 'rig-c' },
      { id: 's4', title: 'maire', running: true, rig: null },
      { id: 's5', title: 'sans champ', running: true },
    ],
    [],
    [],
    undefined,
    tableRigs(DEUX),
  );
  assert.deepEqual(v.sessions.map((s) => s.projet), ['projet-a', 'projet-b', null, null, null]);
  assert.deepEqual(v.rigs.map((r) => [r.name, r.projet]), [['rig-a1', 'projet-a'], ['rig-b', 'projet-b'], ['rig-c', null]]);
  assert.ok(!JSON.stringify(v).includes('/chemin/factice'));
});

test('AC-7 : sans table donnée, la vue est celle du projet implicite', () => {
  const v = vueCity({ name: 'c', rig_details: [{ name: 'rig-a1' }] }, [{ id: 's1', title: 'a', running: true, rig: 'rig-a1' }, { id: 's2', title: 'm', running: true }], [], []);
  assert.deepEqual(v.sessions.map((s) => s.projet), ['principal', null]);
  assert.equal(v.rigs[0].projet, 'principal');
});

// ── source `etat` complète, sur une API factice ──────────────────────────────────────────────────
test('AC-9 : la source etat écrit une ligne par rig sans projet, une seule après plusieurs relevés, sans valeur de config', async () => {
  const reponses: Record<string, unknown> = {
    '/v0/city/essai/status': { name: 'essai', rig_details: [{ name: 'rig-a1' }, { name: 'rig-a2' }, { name: 'rig-b' }, { name: 'rig-c' }, { name: 'rig\u0007x' }] },
    '/v0/city/essai/sessions': { items: [{ id: 's1', title: 'a', running: true, rig: 'rig-a2' }, { id: 's3', title: 'c', running: true, rig: 'rig-c' }] },
    '/v0/city/essai/beads?status=in_progress': { items: [] },
    '/v0/city/essai/mail': { items: [] },
  };
  const srv = createServer((req, rep) => {
    const r = reponses[req.url ?? ''];
    rep.writeHead(r ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(r ?? {}));
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const api = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const config = { ...module.defauts, api, city: 'essai', dashboard: 'http://secret.invalid/jeton-factice' } as Record<string, unknown>;
    const lignes: string[] = [];
    const sources = module.sources(config, DEUX);
    const etat = sources.find((s) => s.nom === 'etat');
    assert.ok(etat);
    const ctx = { nom: 'city', config, projets: DEUX, instance: { nom: 'x', port: 0, etat: '', theme: '' }, signal: new AbortController().signal, journal: (m: string) => lignes.push(m) } as never;
    const vues = [];
    for (let i = 0; i < 3; i++) vues.push((await etat.lire(ctx)) as ReturnType<typeof vueCity>);
    assert.deepEqual(lignes, [ligneSansProjet('rig-c')]);
    assert.equal(lignes[0], 'city : rig « rig-c » rattaché à aucun projet, affiché sous « sans projet »');
    assert.ok(!lignes.join('').includes('secret.invalid') && !lignes.join('').includes('jeton-factice'));
    assert.deepEqual(vues[2].sessions.map((s) => s.projet), ['projet-a', null]);
    assert.deepEqual(vues[2].rigs.map((r) => r.projet), ['projet-a', 'projet-a', 'projet-b', null, null]);
    // un nouveau chargement (nouvelles sources) signale de nouveau
    const autres: string[] = [];
    await module.sources(config, DEUX).find((s) => s.nom === 'etat')!.lire({ ...(ctx as object), journal: (m: string) => autres.push(m) } as never);
    assert.deepEqual(autres, [ligneSansProjet('rig-c')]);
    // projet implicite : aucune ligne
    const muettes: string[] = [];
    await module.sources(config, IMPLICITE).find((s) => s.nom === 'etat')!.lire({ ...(ctx as object), journal: (m: string) => muettes.push(m) } as never);
    assert.deepEqual(muettes, []);
  } finally {
    srv.close();
  }
});

// ── lots ─────────────────────────────────────────────────────────────────────────────────────────
test('AC-7 : lots, champ rig facultatif (invalide = absent), Lot.projet d’après la table', () => {
  const v = lotsDe(
    {
      lots: [
        { id: 'l1', etat: 'en_cours', rig: 'rig-a1' },
        { id: 'l2', etat: 'fini', rig: 'rig-c' },
        { id: 'l3', etat: 'tombe' },
        { id: 'l4', etat: 'fini', rig: 'a'.repeat(65) },
        { id: 'l5', etat: 'fini', rig: 12 },
        { id: 'l6', etat: 'fini', rig: 'rig-b\n' },
      ],
    },
    tableRigs(DEUX),
  );
  assert.deepEqual(v.lots.map((l) => [l.id, l.rig, l.projet]), [['l1', 'rig-a1', 'projet-a'], ['l2', 'rig-c', null], ['l3', null, null], ['l4', null, null], ['l5', null, null], ['l6', null, null]]);
  assert.equal(v.ecartes, 0, 'un rig invalide n’écarte pas le lot');
});

test('lireEtatLots : sans table, projet implicite pour un lot qui a un rig', async () => {
  const { mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const d = mkdtempSync(join(tmpdir(), 'lots-projets-'));
  try {
    const f = join(d, 'lots.json');
    writeFileSync(f, JSON.stringify({ lots: [{ id: 'l1', etat: 'en_cours', rig: 'rig-b' }, { id: 'l2', etat: 'en_cours' }] }));
    assert.deepEqual((await lireEtatLots({ lots_fichier: f })).lots.map((l) => l.projet), ['principal', null]);
    assert.deepEqual((await lireEtatLots({ lots_fichier: f }, Date.now(), tableRigs(DEUX))).lots.map((l) => l.projet), ['projet-b', null]);
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

// ── orders ───────────────────────────────────────────────────────────────────────────────────────
test('AC-7 : orders, champ rig de l’API s’il existe, sinon projet null ; le rig lui-même ne sort pas', () => {
  const o = (name: string, extra: Record<string, unknown> = {}) => ({ name, scoped_name: name, trigger: 'cooldown', exec: 'secret-exec', ...extra });
  const v = vueOrders([o('a', { rig: 'rig-a1' }), o('c', { rig: 'rig-c' }), o('sans'), o('long', { rig: 'x'.repeat(65) })], [], [], { table: tableRigs(DEUX) });
  assert.deepEqual(v.orders.map((x) => [x.nom, x.projet]), [['a', 'projet-a'], ['c', null], ['long', null], ['sans', null]]);
  const json = JSON.stringify(v);
  assert.ok(!json.includes('rig-a1') && !json.includes('secret-exec'));
});

// ── chaînes ──────────────────────────────────────────────────────────────────────────────────────
test('AC-7 : chaînes, Chaine.projet d’après le rig de la racine ; questions et file inchangées', async () => {
  const r = (id: string, rig: string | null) => {
    const b = racine(id, rig === null ? { 'gc.root_store_ref': '' } : { 'gc.root_store_ref': `rig:${rig}` }, { statut: 'closed', titre: `groupe/depot#1 : ${id}` });
    return b;
  };
  const racines = { 'ab-r1': r('ab-r1', 'rig-a1'), 'ab-r2': r('ab-r2', 'rig-b'), 'ab-r3': r('ab-r3', 'rig-c'), 'ab-r4': r('ab-r4', null) };
  const srv = createServer((req, rep) => {
    const u = new URL(req.url ?? '/', 'http://x');
    const p = u.pathname.replace('/v0/city/essai', '');
    let corps: unknown;
    if (p === '/status') corps = { name: 'essai', rig_details: [] };
    else if (p === '/beads') corps = { items: [] };
    else if (p === '/runs') corps = { runs: Object.keys(racines).map((run_id) => ({ run_id })) };
    else if (p.startsWith('/beads/graph/')) {
      const id = p.slice('/beads/graph/'.length) as keyof typeof racines;
      corps = { root: racines[id], ...graphe(id, pas(() => 'closed')) };
    } else if (p === '/events' || p === '/mail') corps = { items: [] };
    rep.writeHead(corps === undefined ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(corps ?? {}));
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const api = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    const config = { api, city: 'essai', dashboard: '', runs: 200, chaines: 20, phases: {}, destinataires: ['mayor', 'human'], seuil_min: 20, tickets: 'tickets.donnees' } as ConfigChaines;
    const v = await lireChaines(config, nouvelEtat(), { maintenant: t0 + 60 * MIN, table: tableRigs(DEUX) });
    const par = Object.fromEntries(v.chaines.map((c) => [c.id, c.projet]));
    assert.deepEqual(par, { 'ab-r1': 'projet-a', 'ab-r2': 'projet-b', 'ab-r3': null, 'ab-r4': null });
    // sans table : projet implicite pour un rig, null sans rig
    const w = await lireChaines(config, nouvelEtat(), { maintenant: t0 + 60 * MIN });
    assert.deepEqual(Object.fromEntries(w.chaines.map((c) => [c.id, c.projet])), { 'ab-r1': 'principal', 'ab-r2': 'principal', 'ab-r3': 'principal', 'ab-r4': null });
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});
