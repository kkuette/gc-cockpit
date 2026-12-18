// Tests du module city : vue de la city (sessions actives, beads sans enveloppes, mails groupés
// sans corps, alertes à part) et lecture seule de l'API (GET seulement), sur une API factice.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { test } from 'node:test';
import { lireCity, vueCity } from '../serveur.ts';

// Fixtures factices (aucune donnée réelle) : réponses de l'API de Gas City, déjà en listes.
type Fixture = { status: Record<string, unknown>; sessions: Record<string, unknown>[]; beads: Record<string, unknown>[]; mail: Record<string, unknown>[] };
const fixture = (nom: string) => JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', nom), 'utf8')) as Fixture;
const vue = (f: Fixture) => vueCity(f.status, f.sessions, f.beads, f.mail);

test('sessions actives, beads sans enveloppes, mails groupés par sujet sans corps, alertes système à part', () => {
  const v = vueCity(
    { name: 'c', uptime_sec: 5, agents: { running: 1 }, work: {} },
    [
      { title: 'rig/a-1', running: true },
      { title: 'x', running: false },
    ],
    [
      { id: 'w', status: 'in_progress', metadata: { 'gc.execution_routed_to': 'r' } },
      { id: 'racine', status: 'in_progress', metadata: { 'gc.kind': 'workflow' } },
      { id: 'étape', status: 'in_progress', metadata: { 'gc.step_id': 's' } },
    ],
    [
      { subject: 'vieux', created_at: '2026-10-01', from: 'a', read: true },
      { subject: 'neuf', created_at: '2026-10-14', body: 'secret', from: 'b' },
      { subject: 'neuf', created_at: '2026-10-15', from: 'c', read: true },
      { subject: 'BLOCKED: x', created_at: '2026-10-13', from: 'a', to: 'human' },
      ...Array.from({ length: 7 }, (_, i) => ({
        subject: 'ESCALATION: Reaper anomalies detected [MEDIUM]',
        from: 'human',
        to: 'human',
        created_at: `2026-10-1${i}`,
        read: true,
      })),
      { subject: 'Dolt backup: 11/11 databases failed', from: 'human', created_at: '2026-10-12' },
      { subject: 'ESCALATION: cleanup', from: 'dog', created_at: '2026-10-11' },
    ],
  );
  assert.deepEqual(
    v.sessions.map((s) => s.title),
    ['rig/a-1'],
  );
  assert.deepEqual(
    v.beads.map((b) => b.id),
    ['w'],
  );
  assert.deepEqual(
    v.mail.map((m) => [m.subject, m.n, m.last, m.from, m.read]),
    [
      ['neuf', 2, '2026-10-15', 'c', false],
      ['BLOCKED: x', 1, '2026-10-13', 'a', false],
      ['vieux', 1, '2026-10-01', 'a', true],
    ],
  );
  assert.ok(!('body' in v.mail[0]) && !JSON.stringify(v).includes('secret'), 'jamais le corps');
  assert.equal(v.n_alertes, 9);
  assert.deepEqual(
    v.alertes.map((a) => a.n),
    [7, 1, 1],
  );
  assert.equal(v.alertes[0].last, '2026-10-16');
});

test('API de Gas City lue en GET seulement, city trouvée si la config ne la nomme pas', async () => {
  const vus: string[] = [];
  const reponses: Record<string, unknown> = {
    '/v0/cities': { items: [{ name: 'arrêtée', running: false }, { name: 'essai', running: true }] },
    '/v0/city/essai/status': { name: 'essai', uptime_sec: 60, agents: { running: 1, total: 2 }, work: { in_progress: 1 } },
    '/v0/city/essai/sessions': { items: [{ id: 's1', title: 'maire', running: true, activity: 'idle' }] },
    '/v0/city/essai/beads?status=in_progress': { items: [] },
    '/v0/city/essai/mail': { items: [{ subject: 's', created_at: '2026-10-20', body: 'corps', from: 'a' }] },
  };
  const srv = createServer((req, rep) => {
    vus.push(`${req.method} ${req.url}`);
    const r = reponses[req.url ?? ''];
    rep.writeHead(r ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(r ?? {}));
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const api = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/`;
  try {
    const v = await lireCity({ api, city: '', dashboard: 'http://localhost:8372/' });
    assert.equal(v.city, 'essai');
    assert.equal(v.dashboard, 'http://localhost:8372/');
    assert.equal(v.mail[0].subject, 's');
    assert.ok(!JSON.stringify(v).includes('corps'));
    assert.equal(vus.length, 5);
    assert.ok(vus.every((x) => x.startsWith('GET ')), vus.join(', '));
    await assert.rejects(lireCity({ api, city: 'absente', dashboard: '' }), /HTTP 404/);
  } finally {
    srv.close();
  }
});

test('#32 : chaque lecture de l’onglet City tient dans etat_cadence ; un GET /sessions lent passe sous une cadence longue', async () => {
  const reponses: Record<string, unknown> = {
    '/v0/city/lente/status': { name: 'lente', uptime_sec: 60, agents: { running: 0, total: 0 }, work: { in_progress: 0 } },
    '/v0/city/lente/sessions': { items: [] },
    '/v0/city/lente/beads?status=in_progress': { items: [] },
    '/v0/city/lente/mail': { items: [] },
  };
  const srv = createServer((req, rep) => {
    const r = reponses[req.url ?? ''];
    const repondre = () => rep.writeHead(r ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(r ?? {}));
    if (req.url?.endsWith('/sessions')) setTimeout(repondre, 400); // comme gc avec des sessions en pods
    else repondre();
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const api = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  try {
    await assert.rejects(lireCity({ api, city: 'lente', dashboard: '', etat_cadence: 0.1 }), /abort|timeout|délai/i);
    assert.equal((await lireCity({ api, city: 'lente', dashboard: '', etat_cadence: 30 })).city, 'lente');
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
});

test('rigs, champs de session et étapes de workflow, sur la petite fixture (US-003, TS-002)', () => {
  const v = vue(fixture('petite.json'));
  // rigs : nom et état d'endormissement, jamais le chemin
  assert.deepEqual(v.rigs, [{ name: 'rig-01', suspended: false, projet: 'principal' }, { name: 'rig-02', suspended: true, projet: 'principal' }]);
  assert.ok(!JSON.stringify(v).includes('/chemin/factice'), 'jamais le chemin d\'un rig');
  // sessions actives seulement, avec de quoi rattacher une contribution : id, alias, nom de session, modèle de session
  assert.deepEqual(v.sessions.map((s) => s.id), ['ses-00', 'ses-01', 'ses-02', 'ses-03', 'ses-04', 'ses-05']);
  const maire = v.sessions[0];
  assert.deepEqual([maire.alias, maire.session_name, maire.template, maire.rig], ['mayor', 'maire-00', 'mayor', null]);
  assert.deepEqual([v.sessions[1].alias, v.sessions[1].session_name, v.sessions[1].template], ['rig-01/agent-01', 'agent-01-s', 'worker']);
  // une session qui n'expose pas un champ le porte à null (jamais une valeur inventée)
  assert.deepEqual([v.sessions[5].activity, v.sessions[5].model, v.sessions[5].last_active], [null, null, null]);
});

test('agent sur une étape de workflow : le titre de l\'étape et celui de la racine sont dans la vue (remarque R-1)', () => {
  const v = vue(fixture('petite.json'));
  const agent = v.sessions.find((s) => s.id === 'ses-04');
  assert.equal(agent?.active_bead, 'st-1');
  // l'enveloppe n'est pas un bead de travail (la vue en cartes en dépend) …
  assert.deepEqual(v.beads.map((b) => b.id), ['bd-101', 'bd-103']);
  // … mais ses clés utiles, son titre et celui de sa racine y sont
  assert.deepEqual(v.etapes, [
    { id: 'st-1', step: 'implement', root: 'wf-1', formula: 'do-work', title: 'Implement owned work', titre_racine: 'do-work : exemple factice' },
    { id: 'st-2', step: 'review', root: 'wf-absent', formula: null, title: 'Étape sans racine connue', titre_racine: null },
  ]);
  // seules les clés annoncées sortent des métadonnées
  const json = JSON.stringify(v);
  for (const jamais of ['gc.attempt', 'gc.var.issue', 'bd-999']) assert.ok(!json.includes(jamais), jamais);
});

test('données absentes : rigs et étapes vides, aucune erreur', () => {
  const v = vueCity({ name: 'c' }, [], [{ id: 'b', status: 'in_progress', metadata: { 'gc.step_id': 's' } }], []);
  assert.deepEqual(v.rigs, []);
  assert.deepEqual(v.etapes, [{ id: 'b', step: 's', root: null, formula: null, title: null, titre_racine: null }]);
  assert.deepEqual(vueCity({ rig_details: 'oups' }, [], [], []).rigs, []);
});

test('fixture 12 rigs × 60 agents : 12 rigs dont un endormi, 60 agents répartis inégalement, maire à part', () => {
  const f = fixture('charge-12x60.json');
  const v = vue(f);
  assert.equal(v.rigs.length, 12);
  assert.deepEqual(v.rigs.filter((r) => r.suspended).map((r) => r.name), ['rig-09']);
  const agents = v.sessions.filter((s) => s.rig);
  assert.equal(agents.length, 60);
  assert.equal(v.sessions.length, 61);
  assert.deepEqual(v.sessions.filter((s) => !s.rig).map((s) => s.template), ['mayor']);
  const par = new Map<unknown, number>();
  for (const a of agents) par.set(a.rig, (par.get(a.rig) ?? 0) + 1);
  assert.equal(par.get('rig-01'), 14);
  assert.equal(par.get('rig-12'), undefined); // un rig sans agent existe quand même dans `rigs`
  assert.equal(new Set(v.sessions.map((s) => s.id)).size, 61);
  // beads avec et sans numéro de ticket dans le titre
  const titres = v.beads.map((b) => String(b.title));
  assert.ok(titres.some((t) => /\(#\d+\)$/.test(t)) && titres.some((t) => !/\(#\d+\)/.test(t)));
  assert.deepEqual(v.etapes, []);
});

test('la vue enrichie vient des GET existants (quatre quand la city est nommée, cinq sinon) : aucune requête nouvelle', async () => {
  const f = fixture('petite.json');
  const vus: string[] = [];
  const reponses: Record<string, unknown> = {
    '/v0/city/ville-factice/status': f.status,
    '/v0/city/ville-factice/sessions': { items: f.sessions },
    '/v0/city/ville-factice/beads?status=in_progress': { items: f.beads },
    '/v0/city/ville-factice/mail': { items: f.mail },
  };
  const srv = createServer((req, rep) => {
    vus.push(`${req.method} ${req.url}`);
    const r = reponses[req.url ?? ''];
    rep.writeHead(r ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(r ?? {}));
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  try {
    const v = await lireCity({ api: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, city: 'ville-factice', dashboard: '' });
    assert.equal(v.rigs.length, 2);
    assert.equal(v.etapes.length, 2);
    assert.equal(vus.length, 4); // city nommée : pas de /v0/cities
    assert.ok(vus.every((x) => x.startsWith('GET ')), vus.join(', '));
  } finally {
    srv.close();
  }
});

test('sans `city` dans la config : 0 city ou plusieurs qui tournent, erreur lisible ; une seule, celle-là (#49)', async () => {
  let cities: Record<string, unknown>[] = [];
  const srv = createServer((req, rep) => {
    const r = req.url === '/v0/cities' ? { items: cities } : req.url === '/v0/city/a/status' ? { name: 'a' } : req.url?.startsWith('/v0/city/a/') ? { items: [] } : null;
    rep.writeHead(r ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(r ?? {}));
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  const c = { api: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, city: '', dashboard: '' };
  try {
    cities = [{ name: 'arrêtée', running: false }];
    await assert.rejects(lireCity(c), /aucune city ne tourne/);
    cities = [{ name: 'arrêtée', running: false }, { name: 'a', running: true }];
    assert.equal((await lireCity(c)).city, 'a');
    cities = [{ name: 'a', running: true }, { name: 'b', running: true }];
    await assert.rejects(lireCity(c), /plusieurs cities tournent \(a, b\) : fixe `city` dans la config/);
    assert.equal((await lireCity({ ...c, city: 'a' })).city, 'a');
  } finally {
    srv.close();
  }
});
