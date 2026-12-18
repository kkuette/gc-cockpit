// Suivi d'une chaîne par la source `chaines` (gc-cockpit#40, serveur.ts) : avancement.md lu dans le dossier de la tâche,
// sessions reliées à la chaîne, mouvement (journal, commande qui tourne, commit, fichiers écrits) et alerte « sans mouvement »,
// sur une API de Gas City factice et de vrais fichiers temporaires. Les heures des fichiers sont posées par `utimes`, jamais
// par l'horloge. Données inventées.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { lireChaines, nouvelEtat, type ConfigChaines } from '../serveur.ts';
import type { SessionSuivie, VueJournal } from '../suivi.ts';
import { bead, racine as racineBead, t0, MIN, iso } from './fixtures-chaines.ts';

const NOW = t0 + 60 * MIN;
const DEBUT = NOW - 40 * MIN; // l'étape en cours a commencé il y a 40 min : sans autre signe, c'est « sans mouvement » (seuil : 20)

const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-suivi-'));
const ville = join(tmp, 'ville');
const depot = join(tmp, 'depot'); // le rig
const dossier = join(ville, 'taches', 'demo');
const worktree = join(ville, 'travail', 'demo');
const gitdir = join(depot, '.git', 'worktrees', 'demo');
const dehors = join(tmp, 'dehors');
const partage = join(tmp, 'partage'); // un dossier déclaré par suivi_racines (#41)
after(() => rmSync(tmp, { recursive: true, force: true }));

const date = (ms: number) => ms / 1000;
const toucher = (f: string, ms: number) => utimesSync(f, date(ms), date(ms));
const ecrire = (f: string, contenu: string, ms: number) => {
  mkdirSync(join(f, '..'), { recursive: true });
  writeFileSync(f, contenu);
  toucher(f, ms);
};
const VIEUX = NOW - 3 * 3600_000;
const AVANCEMENT = '- [x] Lire la consigne\n- [ ] Écrire le serveur\n- [ ] Les tests\nEn ce moment : j\'écris le serveur.\n';

// Remet tous les fichiers du monde à une date ancienne (avant le début de l'étape), sans aucun signe de mouvement.
function monde0() {
  rmSync(tmp, { recursive: true, force: true });
  for (const d of [dossier, worktree, join(gitdir, 'logs'), dehors, partage]) mkdirSync(d, { recursive: true });
  ecrire(join(dossier, 'consigne.md'), 'consigne', VIEUX);
  ecrire(join(worktree, 'src.ts'), 'code', VIEUX);
  ecrire(join(worktree, '.git'), `gitdir: ${gitdir}\n`, VIEUX);
  ecrire(join(gitdir, 'logs', 'HEAD'), 'commit', VIEUX);
  ecrire(join(dehors, 'avancement.md'), AVANCEMENT, NOW - MIN);
  ecrire(join(dehors, 'recent.ts'), 'x', NOW - MIN);
}
before(monde0);
beforeEach(monde0);

const racine = (extra: Record<string, unknown> = {}) =>
  racineBead('ab-t1', { 'gc.var.ticket': 'groupe/depot#40', 'gc.var.dossier': dossier, 'gc.var.worktree': worktree, 'gc.var.branche': '40-demo', ...extra }, { statut: 'in_progress', titre: 'groupe/depot#40 : tâche factice', formule: 'tache-relue' });
const etape = (extra: Record<string, unknown> = {}) =>
  bead({ id: 'ab-e1', step: 'faire', statut: 'in_progress', assignee: 'atelier/agent-1', extra: { 'gc.claimed_at': iso(DEBUT), ...extra } }, 'ab-t1');

type Routes = (u: URL) => unknown;
async function serveur(routes: Routes) {
  const vus: string[] = [];
  const srv: Server = createServer((req, rep) => {
    vus.push(`${req.method} ${req.url}`);
    const r = routes(new URL(req.url ?? '/', 'http://x'));
    rep.writeHead(r === undefined ? 404 : 200, { 'content-type': 'application/json' }).end(JSON.stringify(r ?? {}));
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  return { api: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, vus, ferme: () => { srv.closeAllConnections(); srv.close(); } };
}
function monde(o: { r?: ReturnType<typeof racine>; e?: ReturnType<typeof etape>; ouverts?: unknown[]; cityPath?: string | null } = {}): Routes {
  const r = o.r ?? racine();
  const e = o.e ?? etape();
  return (u) => {
    const p = u.pathname.replace('/v0/city/essai', '');
    if (p === '/status') return { name: 'essai', ...(o.cityPath === null ? {} : { path: o.cityPath ?? ville }), rig_details: [{ name: 'atelier', path: depot }] };
    if (p === '/beads') return { items: u.searchParams.get('status') === 'in_progress' ? [r, ...(o.ouverts ?? [e])] : [] };
    if (p === '/runs') return { runs: [{ run_id: 'ab-t1' }] };
    if (p === '/beads/graph/ab-t1') return { root: r, beads: [e], deps: [] };
    if (p === '/events' || p === '/mail') return { items: [] };
    return undefined;
  };
}
const config = (api: string): ConfigChaines => ({ api, city: 'essai', dashboard: '', runs: 200, chaines: 20, phases: {}, destinataires: ['mayor', 'human'], seuil_min: 20, tickets: 'tickets.donnees' });
const lire = async (routes: Routes, sessions?: SessionSuivie[], extra: Partial<ConfigChaines> = {}) => {
  const s = await serveur(routes);
  try {
    const v = await lireChaines({ ...config(s.api), ...extra }, nouvelEtat(), { maintenant: NOW, sessions });
    assert.ok(s.vus.every((x) => x.startsWith('GET ')), s.vus.join(', '));
    return v;
  } finally {
    s.ferme();
  }
};
const coincee = (v: Awaited<ReturnType<typeof lire>>) => v.questions.filter((q) => q.sorte === 'coincee').map((q) => q.cle);

const journal = (o: Partial<VueJournal> = {}): VueJournal => ({ phrase: null, commande: null, fond: [], recentes: [], ecrit: null, ...o });
const session = (o: Partial<SessionSuivie> = {}): SessionSuivie => ({ id: 'sess-A', alias: 'atelier/agent-1', session_name: 'agent-1-s', active_bead: '', journal: journal(), ...o });

describe('avancement.md d\'une tâche', () => {
  test('écrit après le début de l\'étape : la liste est publiée, sans aucun chemin', async () => {
    ecrire(join(dossier, 'avancement.md'), AVANCEMENT, NOW - 10 * MIN);
    const v = await lire(monde());
    const c = v.chaines[0];
    assert.equal(c.suivi?.avancement?.points.length, 3);
    assert.equal(c.suivi?.avancement?.courant, 1);
    assert.equal(c.suivi?.avancement?.enCeMoment, "j'écris le serveur.");
    assert.equal(c.suivi?.maj, NOW - 10 * MIN);
    const json = JSON.stringify(v);
    for (const jamais of [tmp, '"path"', '_path', '.md', 'avancement.md', 'demo']) assert.ok(!json.includes(jamais), jamais);
  });
  test('écrit avant le début de l\'étape (celle d\'avant) : pas de liste', async () => {
    ecrire(join(dossier, 'avancement.md'), AVANCEMENT, DEBUT - MIN);
    assert.equal((await lire(monde())).chaines[0].suivi?.avancement, null);
  });
  test('absent, vide, mal formé : pas de liste, le reste marche', async () => {
    assert.equal((await lire(monde())).chaines[0].suivi?.avancement, null);
    ecrire(join(dossier, 'avancement.md'), 'rien à cocher ici', NOW - MIN);
    assert.equal((await lire(monde())).chaines[0].suivi?.avancement, null);
  });
  test('dossier hors des racines admises (ni rig, ni dossier de la city) : rien n\'est lu', async () => {
    const v = await lire(monde({ r: racine({ 'gc.var.dossier': dehors, 'gc.var.worktree': dehors }) }));
    assert.equal(v.chaines[0].suivi?.avancement, null);
    assert.deepEqual(coincee(v), ['coincee:ab-t1'], 'ni l\'avancement ni les fichiers écrits là-bas ne comptent');
  });
  test('sans le dossier de la city dans /status, seuls les rigs sont admis', async () => {
    ecrire(join(dossier, 'avancement.md'), AVANCEMENT, NOW - 10 * MIN);
    assert.equal((await lire(monde({ cityPath: null }))).chaines[0].suivi?.avancement, null);
  });
  test('une chaîne de pack compte ses lots comme des points', async () => {
    const r = racineBead('ab-t1', { 'gc.var.ticket': 'groupe/depot#40' }, { statut: 'in_progress', formule: 'build-from-requirements' });
    const impl = bead({ id: 'ab-e1', step: 'implement', statut: 'in_progress', kind: 'drain', extra: { 'gc.claimed_at': iso(DEBUT), 'gc.drain_count': '2', 'gc.drain_manifest.v1': JSON.stringify({ rows: [{ member_id: 'ab-m1', item_root_id: 'ab-lot1', status: 'succeeded' }, { member_id: 'ab-m2', item_root_id: 'ab-lot2', status: 'running' }] }) } }, 'ab-t1');
    const lot = (id: string, status: string) => ({ id, status, title: id === 'ab-lot1' ? 'WI-1 Premier lot' : 'WI-2 Second lot', metadata: { 'gc.kind': 'workflow', 'gc.drain_control_id': 'ab-e1', ...(status === 'closed' ? { 'gc.outcome': 'pass' } : {}) } });
    const routes: Routes = (u) => {
      const p = u.pathname.replace('/v0/city/essai', '');
      if (p === '/beads') return { items: u.searchParams.get('status') === 'in_progress' ? [r, impl, lot('ab-lot2', 'in_progress')] : [] };
      if (p === '/bead/ab-lot1') return lot('ab-lot1', 'closed');
      return monde({ r, e: impl })(u);
    };
    const a = (await lire(routes)).chaines[0].suivi?.avancement;
    assert.deepEqual(a?.points.map((p) => [p.fait, p.texte]), [[true, 'Premier lot'], [false, 'Second lot']]);
    assert.equal(a?.courant, 1);
  });
});

describe('dossiers déclarés par suivi_racines (#41)', () => {
  const ailleurs = (d: string) => monde({ r: racine({ 'gc.var.dossier': d, 'gc.var.worktree': d }) });
  test('un dossier de tâche sous une racine déclarée donne son avancement, et ses fichiers écrits comptent', async () => {
    ecrire(join(partage, 'demo', 'avancement.md'), AVANCEMENT, NOW - 10 * MIN);
    const v = await lire(ailleurs(join(partage, 'demo')), undefined, { suivi_racines: [partage] });
    assert.equal(v.chaines[0].suivi?.avancement?.points.length, 3);
    assert.deepEqual(coincee(v), []);
    assert.deepEqual(v.lacunes, []);
    assert.ok(!JSON.stringify(v).includes(tmp));
  });
  test('un dossier hors des racines, déclarées comprises, ne donne rien', async () => {
    const v = await lire(ailleurs(dehors), undefined, { suivi_racines: [partage] });
    assert.equal(v.chaines[0].suivi?.avancement, null);
    assert.deepEqual(coincee(v), ['coincee:ab-t1']);
  });
  test('un lien qui sort d\'une racine déclarée est refusé', async () => {
    symlinkSync(dehors, join(partage, 'lien'));
    const v = await lire(ailleurs(join(partage, 'lien')), undefined, { suivi_racines: [partage] });
    assert.equal(v.chaines[0].suivi?.avancement, null);
    assert.deepEqual(coincee(v), ['coincee:ab-t1']);
  });
  test('un chemin illisible ou relatif est ignoré et noté dans les lacunes ; les autres racines restent admises', async () => {
    ecrire(join(partage, 'demo', 'avancement.md'), AVANCEMENT, NOW - 10 * MIN);
    const v = await lire(ailleurs(join(partage, 'demo')), undefined, { suivi_racines: [join(tmp, 'absent'), 'relatif', partage] });
    assert.equal(v.chaines[0].suivi?.avancement?.points.length, 3);
    assert.deepEqual(v.lacunes, ['suivi_racines']);
  });
});

describe('sessions reliées à la chaîne', () => {
  test('par gc.session_id d\'un bead de la chaîne, que l\'assignee soit un alias ou un id', async () => {
    const e = etape({ 'gc.session_id': 'sess-A' });
    const v = await lire(monde({ e: { ...e, assignee: 'atelier/agent-nomme' } }), [session({ id: 'sess-A', alias: 'autre' }), session({ id: 'sess-B', alias: 'autre', session_name: 'x' })]);
    assert.deepEqual(v.chaines[0].suivi?.sessions.map((s) => s.id), ['sess-A']);
  });
  test('par assignee égal à l\'id de la session (worker de pool), sans gc.session_id', async () => {
    const v = await lire(monde({ e: { ...etape(), assignee: 'sess-B' } }), [session({ id: 'sess-A', alias: 'a', session_name: 'a' }), session({ id: 'sess-B', alias: 'b', session_name: 'b' })]);
    assert.deepEqual(v.chaines[0].suivi?.sessions.map((s) => s.id), ['sess-B']);
  });
  test('par le bead actif de la session, sans aucune des deux autres traces', async () => {
    const v = await lire(monde({ e: { ...etape(), assignee: 'personne' } }), [session({ id: 'sess-C', alias: 'c', session_name: 'c', active_bead: 'ab-e1' }), session({ id: 'sess-D', alias: 'd', session_name: 'd', active_bead: 'ab-autre' })]);
    assert.deepEqual(v.chaines[0].suivi?.sessions.map((s) => s.id), ['sess-C']);
  });
  test('premier passage (la source etat n\'a rien lu) : pas de session, pas d\'erreur, alerte inchangée', async () => {
    const v = await lire(monde());
    assert.deepEqual(v.chaines[0].suivi?.sessions, []);
    assert.deepEqual(coincee(v), ['coincee:ab-t1']);
  });
});

describe('alerte « sans mouvement » (#40)', () => {
  test('rien ne bouge depuis 40 min : l\'alerte reste', async () => {
    const v = await lire(monde());
    assert.deepEqual(coincee(v), ['coincee:ab-t1']);
    assert.equal(v.chaines[0].actif, false);
  });
  test('un fichier écrit dans le dossier de la tâche, ou dans son worktree, n\'alerte pas', async () => {
    ecrire(join(dossier, 'rapport.md'), 'x', NOW - 5 * MIN);
    assert.deepEqual(coincee(await lire(monde())), []);
    rmSync(join(dossier, 'rapport.md'));
    ecrire(join(worktree, 'src', 'profond', 'nouveau.ts'), 'x', NOW - 5 * MIN);
    assert.deepEqual(coincee(await lire(monde())), []);
  });
  test('un fichier écrit il y a plus que le seuil (30 min) n\'est pas du mouvement', async () => {
    ecrire(join(worktree, 'src.ts'), 'x', NOW - 30 * MIN);
    assert.deepEqual(coincee(await lire(monde())), ['coincee:ab-t1']);
  });
  test('un commit (logs/HEAD du dépôt du worktree) n\'alerte pas ; le gitdir hors des racines est ignoré', async () => {
    toucher(join(gitdir, 'logs', 'HEAD'), NOW - 2 * MIN);
    const v = await lire(monde());
    assert.deepEqual(coincee(v), []);
    assert.equal(v.chaines[0].mouvement, NOW - 2 * MIN);
    ecrire(join(worktree, '.git'), `gitdir: ${join(dehors, 'git')}\n`, VIEUX);
    mkdirSync(join(dehors, 'git', 'logs'), { recursive: true });
    ecrire(join(dehors, 'git', 'logs', 'HEAD'), 'x', NOW - MIN);
    assert.deepEqual(coincee(await lire(monde())), ['coincee:ab-t1']);
  });
  test('une écriture du journal d\'une session de la chaîne n\'alerte pas', async () => {
    const v = await lire(monde(), [session({ journal: journal({ ecrit: NOW - 3 * MIN }) })]);
    assert.deepEqual(coincee(v), []);
  });
  test('une commande en arrière-plan qui tourne n\'alerte pas, même sans fichier écrit ni journal récent', async () => {
    const v = await lire(monde(), [session({ journal: journal({ ecrit: VIEUX, fond: [{ texte: 'Simulation longue', depuis: NOW - 2 * 3600_000 }] }) })]);
    assert.deepEqual(coincee(v), []);
    assert.equal(v.chaines[0].actif, true);
  });
  test('une commande au premier plan : 5 min, elle tourne ; 90 min, elle n\'éteint plus l\'alerte', async () => {
    const avec = (min: number) => [session({ journal: journal({ ecrit: VIEUX, commande: { texte: 'Lancer les tests', depuis: NOW - min * MIN } }) })];
    assert.deepEqual(coincee(await lire(monde(), avec(5))), []);
    assert.deepEqual(coincee(await lire(monde(), avec(90))), ['coincee:ab-t1']);
  });
  test('la session d\'une autre chaîne ne compte pas', async () => {
    const v = await lire(monde({ e: { ...etape(), assignee: 'personne' } }), [session({ id: 'sess-Z', alias: 'z', session_name: 'z', active_bead: 'ab-ailleurs', journal: journal({ fond: [{ texte: 'x', depuis: NOW - MIN }] }) })]);
    assert.deepEqual(coincee(v), ['coincee:ab-t1']);
  });
});
