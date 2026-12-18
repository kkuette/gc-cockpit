// Source `chaines` du module city (#12, WI-3), sur une API de Gas City factice : lectures en GET seulement, vue publiée
// sans chemin, lecture confinée des fichiers (AC-003), caches des racines fermées, événements incrémentaux, erreurs.
// Données inventées (ids `ab-…`, `groupe/depot`) ; les tests se nomment par EX-00n ou AC-00n.
import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import module from '../serveur.ts';
import { adressesChainesDe, adressesDe, lireChaines, lireConfine, ligneChaineSansProjet, nouvelEtat, type ConfigChaines } from '../serveur.ts';
import { evenement, graphe, manifeste, MIN, pas, racine, t0 } from './fixtures-chaines.ts';

const dirFixtures = join(import.meta.dirname, 'fixtures', 'chaines');
const NOW = t0 + 60 * MIN;

// Une réponse : le corps, `undefined` (404), une `Error` (500) ou PEND (la requête reste sans réponse).
const PEND = Symbol('pend');
type Reponse = unknown;
type Routes = (u: URL) => Reponse;

async function serveur(routes: Routes) {
  const vus: string[] = [];
  const srv: Server = createServer((req, rep) => {
    vus.push(`${req.method} ${req.url}`);
    const r = routes(new URL(req.url ?? '/', 'http://x'));
    if (r === PEND) return;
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

const config = (api: string, extra: Partial<ConfigChaines> = {}): ConfigChaines => ({
  api,
  city: 'essai',
  dashboard: 'http://localhost:8372/',
  runs: 200,
  chaines: 20,
  phases: {},
  destinataires: ['mayor', 'human'],
  seuil_min: 20,
  tickets: 'tickets.donnees',
  ...extra,
});

const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-chaines-'));
const rig = join(tmp, 'atelier');
const dehors = join(tmp, 'dehors');
const plans = join(rig, 'plans', 'x');
before(() => {
  mkdirSync(plans, { recursive: true });
  mkdirSync(dehors);
  copyFileSync(join(dirFixtures, 'exigences.md'), join(plans, 'requirements.md'));
  copyFileSync(join(dirFixtures, 'plan.md'), join(plans, 'plan.md'));
  writeFileSync(join(dehors, 'requirements.md'), readFileSync(join(dirFixtures, 'exigences.md')));
  symlinkSync(join(dehors, 'requirements.md'), join(rig, 'lien.md'));
  writeFileSync(join(rig, 'notes.txt'), 'pas du markdown');
});
after(() => rmSync(tmp, { recursive: true, force: true }));

// Le monde : une chaîne ouverte (r1) avec son attente, une fermée avec ticket (r2), une fermée sans ticket (r3), une file.
function monde(o: { racine?: Record<string, unknown>; dossier?: string; artifactRoot?: string; mails?: unknown[]; status?: Reponse; runs?: Reponse; evenements?: (u: URL) => Reponse } = {}): Routes {
  const r1 = racine('ab-r1', { 'gc.var.ticket': 'groupe/depot#1', 'gc.var.apres_fusion': 'ab-att1', 'gc.var.artifact_root': o.artifactRoot ?? plans, ...(o.dossier ? { 'gc.var.dossier': o.dossier } : {}), ...o.racine }, { statut: 'in_progress', titre: 'groupe/depot#1 : première chaîne' });
  const r2 = racine('ab-r2', { 'gc.var.ticket': 'groupe/depot#2' }, { titre: 'groupe/depot#2 : seconde chaîne' });
  const r3 = racine('ab-r3', {}, { titre: 'chaîne sans ticket' });
  const r4 = racine('ab-r4', { 'gc.var.ticket': 'groupe/depot#2', 'gc.drain_control_id': 'ab-r2' }, { titre: 'racine de lot fermée' });
  const graphes: Record<string, unknown> = {
    'ab-r1': { root: r1, ...graphe('ab-r1', pas((i) => (i < 5 ? 'closed' : i === 5 ? 'in_progress' : 'open'))) },
    'ab-r2': { root: r2, ...graphe('ab-r2', pas(() => 'closed')) },
    'ab-r3': { root: r3, ...graphe('ab-r3', pas(() => 'closed')) },
    'ab-r4': { root: r4, ...graphe('ab-r4', pas(() => 'closed')) },
  };
  const attendu = { id: 'ab-q1', title: 'groupe/depot#3 : installation', status: 'open', dependencies: [{ issue_id: 'ab-q1', depends_on_id: 'ab-att1', type: 'blocks' }] };
  const mails = o.mails ?? JSON.parse(readFileSync(join(dirFixtures, 'mails.json'), 'utf8'));
  return (u) => {
    const p = u.pathname.replace('/v0/city/essai', '');
    if (p === '/status') return o.status ?? { name: 'essai', rig_details: [{ name: 'atelier', path: rig }] };
    if (p === '/beads') {
      const s = u.searchParams.get('status');
      if (s === 'in_progress') return { items: [r1] };
      return u.searchParams.get('cursor') ? { items: [{ id: 'ab-q2', title: 'autre bead ouvert', status: 'open' }] } : { items: [attendu], next_cursor: 'p2' };
    }
    if (p === '/runs') return o.runs ?? { runs: ['ab-r1', 'ab-r2', 'ab-r3', 'ab-r4'].map((run_id) => ({ run_id })) };
    if (p.startsWith('/beads/graph/')) return graphes[p.slice('/beads/graph/'.length)];
    if (p === '/bead/ab-att1') return { id: 'ab-att1', title: 'attente', status: 'open' };
    if (p === '/events') return o.evenements ? o.evenements(u) : { items: [] };
    if (p === '/mail') return { items: mails };
    return undefined;
  };
}

describe('lecture en GET seulement, vue sans chemin (BR-011, TS-003)', () => {
  test('AC-003 : toutes les adresses lues le sont en GET, y compris les nouvelles', async () => {
    const s = await serveur(monde());
    try {
      await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW });
      assert.ok(s.vus.every((v) => v.startsWith('GET ')), s.vus.join(', '));
      for (const motif of ['/runs?', '/beads/graph/ab-r1', '/bead/ab-att1', '/events?type=execution.step_started', '/events?type=execution.step_completed', '/mail?status=all', '/beads?status=open&cursor=p2']) {
        assert.ok(s.vus.some((v) => v.includes(motif)), `adresse non lue : ${motif}`);
      }
    } finally {
      s.ferme();
    }
  });

  test('AC-003 : la vue ne contient ni dossier, ni path, ni _path, ni .md', async () => {
    const s = await serveur(monde());
    try {
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW });
      const json = JSON.stringify(v);
      assert.ok(v.questions.some((q) => q.sorte === 'confirmer'), 'les textes des rigs ont été lus');
      for (const jamais of [tmp, '"path"', '_path', '.md', 'plans/x']) assert.ok(!json.includes(jamais), jamais);
    } finally {
      s.ferme();
    }
  });

  test('EX-001 : chaînes, lien du tableau de bord, file et questions publiés', async () => {
    const s = await serveur(monde());
    try {
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW });
      assert.deepEqual([v.city, v.dashboard, v.tickets, v.lacunes], ['essai', 'http://localhost:8372/', 'tickets.donnees', []]);
      assert.equal(v.fermees_heures, null); // #38 : sans réglage, sans limite
      for (const [h, attendu] of [[0, 0], [6, 6], [-1, null], ['6', null]] as const) {
        assert.equal((await lireChaines({ ...config(s.api), chaines_fermees_heures: h }, nouvelEtat(), { maintenant: NOW })).fermees_heures, attendu);
      }
      assert.deepEqual(v.chaines.map((c) => c.id).sort(), ['ab-r1', 'ab-r2']); // r3 : fermée sans ticket (BR-009) ; r4 : racine de lot fermée, pas une chaîne ; r2 vient de /runs seul
      const r1 = v.chaines.find((c) => c.id === 'ab-r1')!;
      assert.equal(r1.lien, 'http://localhost:8372/city/essai/runs/ab-r1');
      assert.equal(r1.ticket, 'groupe/depot#1');
      assert.equal(r1.phases?.find((p) => p.nom === 'Installation')?.etat, 'attente'); // ab-att1 lu ouvert
      assert.ok(v.file.noeuds.some((n) => n.id === 'ab-q1'), 'bead de la 1re page de beads ouverts');
      assert.deepEqual(v.file.liens.map((l) => [l.de, l.vers, l.etat]), [['ab-r1', 'ab-q1', 'attente']]);
      // un mail adressé au maire et qui cite une étape de la chaîne, sans réponse : bloquante ; l'autre a sa réponse
      assert.deepEqual(v.questions.filter((q) => q.sorte === 'bloquante').map((q) => q.cle), ['mail:ab-ml1']);
    } finally {
      s.ferme();
    }
  });

  test('un dashboard vide ne donne pas de lien', async () => {
    const s = await serveur(monde());
    try {
      const v = await lireChaines(config(s.api, { dashboard: '' }), nouvelEtat(), { maintenant: NOW });
      assert.ok(v.chaines.every((c) => c.lien === null));
    } finally {
      s.ferme();
    }
  });
});

describe('livrables ouvrables dans le lecteur de documents (#65)', () => {
  const tache = join(tmp, 'tache');
  const faux = (retenus: (chemins: string[]) => { brut?: string; chemin: string }[]) => {
    const appels: string[][] = [];
    const resoudre = (chemins: string[]) => (appels.push(chemins), Promise.resolve(retenus(chemins)));
    return { resoudre, appels };
  };

  test('un appel par chaîne ouverte ; seuls les chemins que le lecteur retient donnent un lien', async () => {
    const s = await serveur(monde({ dossier: tache }));
    try {
      const { resoudre, appels } = faux((c) => c.filter((x) => /plan\.md$|rapport\.md$/.test(x)).map((x) => ({ brut: x, chemin: x })));
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW, resoudre });
      assert.equal(appels.length, 1, 'une seule chaîne ouverte : un seul appel');
      assert.deepEqual(appels[0], [join(tache, 'consigne.md'), join(tache, 'ticket.md'), join(tache, 'plan.md'), join(tache, 'relecture-plan.md'), join(tache, 'rapport.md'), join(tache, 'relecture.md'), join(plans, 'requirements.md'), join(plans, 'plan.md')]);
      const r1 = v.chaines.find((c) => c.id === 'ab-r1')!;
      assert.deepEqual(r1.livrables?.map((l) => l.nom), ['plan', 'relecture du plan', 'rapport', 'plan de la chaîne']);
      assert.equal(r1.livrables?.[0]?.lien, `#documents/${encodeURIComponent(join(tache, 'plan.md'))}`);
      assert.equal(v.chaines.find((c) => c.id === 'ab-r2')?.livrables, undefined, 'une chaîne fermée n\'en a pas');
    } finally {
      s.ferme();
    }
  });

  test('module absent, lecteur sans racine ou réponse invalide : `[]`, sans lacune', async () => {
    const s = await serveur(monde({ dossier: tache }));
    try {
      for (const resoudre of [() => Promise.reject(new Error('404 module inconnu')), () => Promise.resolve([]), (() => Promise.resolve('x')) as never]) {
        const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW, resoudre });
        assert.deepEqual(v.chaines.find((c) => c.id === 'ab-r1')?.livrables, []);
        assert.deepEqual(v.lacunes, []);
      }
    } finally {
      s.ferme();
    }
  });

  test('sans résolveur : aucun champ `livrables`, et la vue reste sans chemin (BR-011)', async () => {
    const s = await serveur(monde({ dossier: tache }));
    try {
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW });
      assert.ok(v.chaines.every((c) => c.livrables === undefined));
      assert.ok(!JSON.stringify(v).includes(tache));
    } finally {
      s.ferme();
    }
  });

  test('un chemin que le lecteur rend sans qu\'on l\'ait demandé, ou deux fois, ne donne rien de plus', async () => {
    const s = await serveur(monde({ dossier: tache }));
    try {
      const { resoudre } = faux(() => [{ brut: join(tache, 'plan.md'), chemin: join(tache, 'plan.md') }, { brut: '/ailleurs/x.md', chemin: '/ailleurs/x.md' }, { brut: join(plans, 'plan.md'), chemin: join(tache, 'plan.md') }]);
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW, resoudre });
      assert.deepEqual(v.chaines.find((c) => c.id === 'ab-r1')?.livrables?.map((l) => l.nom), ['plan']);
    } finally {
      s.ferme();
    }
  });
});

// #17 : les racines do-work des lots sont prises dans les beads ouverts, sinon lues par id (en GET, une fois fermées).
describe('lots d’un drain en cours (#17)', () => {
  const r5 = racine('ab-r5', { 'gc.var.ticket': 'groupe/depot#5' }, { statut: 'in_progress' });
  const g5 = graphe('ab-r5', pas((i) => (i < 8 ? 'closed' : 'open'), { 'gc.drain_count': '2', 'gc.drain_manifest.v1': manifeste([['ab-m1', 'wired'], ['ab-m2', 'wired']]) }));
  const lot = (id: string, status: string, m: Record<string, unknown> = {}, title?: string) => ({ id, status, ...(title ? { title } : {}), metadata: { 'gc.kind': 'workflow', 'gc.drain_control_id': 'ab-s09', ...m } });
  // titre du lot : la racine do-work n'en porte pas toujours le `WI-n` ; l'ancre le porte
  const routes: Routes = (u) => {
    const p = u.pathname.replace('/v0/city/essai', '');
    if (p === '/status') return { name: 'essai', rig_details: [] };
    if (p === '/beads') return { items: u.searchParams.get('status') === 'in_progress' ? [r5, lot('ab-lot2', 'in_progress', {}, 'Implement owned work')] : [] };
    if (p === '/runs') return { runs: [{ run_id: 'ab-r5' }] };
    if (p === '/beads/graph/ab-r5') return { root: r5, ...g5 };
    if (p === '/bead/ab-lot1') return lot('ab-lot1', 'closed', { 'gc.outcome': 'pass' }, 'do-work');
    if (p === '/bead/ab-m1') return { id: 'ab-m1', status: 'closed', title: 'WI-1 Premier lot' };
    if (p === '/bead/ab-m2') return { id: 'ab-m2', status: 'open', title: 'WI-2 Second lot' };
    if (p === '/events' || p === '/mail') return { items: [] };
    return undefined;
  };

  test('phase en cours, lots 1/2, lots fermés lus une fois, titre du lot lu sur l’ancre (gc-cockpit#18)', async () => {
    const s = await serveur(routes);
    try {
      const etat = nouvelEtat();
      for (let i = 0; i < 2; i++) {
        const v = await lireChaines(config(s.api), etat, { maintenant: NOW });
        const c = v.chaines.find((x) => x.id === 'ab-r5')!;
        const p = c.phases!.find((x) => x.nom === 'Implémentation')!;
        assert.deepEqual([p.etat, p.note, p.lots!.map((l) => l.etat), c.enCours?.phase, v.lacunes], ['en_cours', 'lots 1/2', ['faite', 'en_cours'], 'Implémentation', []]);
        assert.deepEqual(p.lots!.map((l) => l.titre), ['WI-1 Premier lot', 'WI-2 Second lot']);
        assert.equal(p.total, 2);
      }
      assert.ok(s.vus.every((v) => v.startsWith('GET ')), s.vus.join(', '));
      assert.deepEqual([s.n('/bead/ab-lot1'), s.n('/bead/ab-lot2'), s.n('/bead/ab-m1')], [1, 0, 1]); // racine et ancre fermées : lues une fois
    } finally {
      s.ferme();
    }
  });
});

describe('lecture confinée des fichiers (AC-003, TS-003)', () => {
  const racines = () => [rig];

  test('AC-003 : un .md sous le rig est lu', async () => {
    assert.match((await lireConfine(join(plans, 'plan.md'), racines()))!, /Hypothèses/);
  });

  test('AC-003 : un artifact_root hors des rigs n’est pas lu', async () => {
    assert.equal(await lireConfine(join(dehors, 'requirements.md'), racines()), null);
    const s = await serveur(monde({ artifactRoot: dehors }));
    try {
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW });
      assert.ok(!v.questions.some((q) => q.sorte === 'confirmer'), 'aucune question tirée d’un texte hors des rigs');
    } finally {
      s.ferme();
    }
  });

  test('AC-003 : un lien symbolique sous un rig qui pointe hors des rigs n’est pas lu', async () => {
    assert.equal(await lireConfine(join(rig, 'lien.md'), racines()), null);
  });

  test('AC-003 : un nom qui ne finit pas par .md, un chemin relatif ou un octet nul sont refusés', async () => {
    assert.equal(await lireConfine(join(rig, 'notes.txt'), racines()), null);
    assert.equal(await lireConfine('plans/x/plan.md', racines()), null);
    assert.equal(await lireConfine(`${plans}/plan.md\0.md`, racines()), null);
    assert.equal(await lireConfine(join(plans, 'absent.md'), racines()), null);
    assert.equal(await lireConfine(plans, racines()), null);
  });

  test('AC-003 : un préfixe de nom n’ouvre pas un rig voisin (atelier ≠ atelier-bis)', async () => {
    const bis = `${rig}-bis`;
    mkdirSync(bis);
    writeFileSync(join(bis, 'a.md'), 'voisin');
    assert.equal(await lireConfine(join(bis, 'a.md'), racines()), null);
  });

  test('AC-003 : un fichier de 200 Ko n’est lu que sur ses 64 Ko de fin, première ligne coupée retirée', async () => {
    const lignes = Array.from({ length: 4000 }, (_, i) => `ligne ${String(i).padStart(5, '0')} ${'x'.repeat(40)}`);
    const gros = join(rig, 'gros.md');
    writeFileSync(gros, lignes.join('\n'));
    const t = (await lireConfine(gros, racines()))!;
    assert.ok(Buffer.byteLength(t) <= 64 * 1024, `${Buffer.byteLength(t)} octets`);
    assert.ok(Buffer.byteLength(t) > 60 * 1024);
    assert.ok(t.endsWith(lignes.at(-1)!), 'la fin du fichier est là');
    assert.ok(/^ligne \d{5} x{40}\n/.test(t), 'commence par une ligne entière');
    assert.ok(!t.includes('ligne 00000'), 'le début n’est pas lu');
  });

  test('un fichier inchangé vient du cache, un fichier modifié est relu', async () => {
    const f = join(plans, 'cache.md');
    const cache = nouvelEtat().textes;
    writeFileSync(f, 'un');
    assert.equal(await lireConfine(f, racines(), cache), 'un');
    assert.equal(cache.size, 1);
    writeFileSync(f, 'deux!');
    assert.equal(await lireConfine(f, racines(), cache), 'deux!');
  });
});

describe('caches et lecture incrémentale', () => {
  test('une racine fermée n’est lue qu’une fois ; une racine ouverte l’est à chaque passage', async () => {
    const s = await serveur(monde());
    try {
      const etat = nouvelEtat();
      await lireChaines(config(s.api), etat, { maintenant: NOW });
      await lireChaines(config(s.api), etat, { maintenant: NOW + 15_000 });
      assert.equal(s.n('/beads/graph/ab-r2'), 1);
      assert.equal(s.n('/beads/graph/ab-r3'), 1, 'même sans ticket, la fermée n’est pas relue');
      assert.equal(s.n('/beads/graph/ab-r1'), 2);
    } finally {
      s.ferme();
    }
  });

  // #97 : le graphe d'une racine de lot ne sert à aucune chaîne ; il n'est plus relu à chaque cycle
  describe('racines de lot (#97)', () => {
    const lotOuvert = (id: string) => ({ id, title: 'do-work', status: 'in_progress', metadata: { 'gc.kind': 'workflow', 'gc.drain_control_id': 'ab-s09' } });
    // le monde ordinaire, dont /runs porte en plus une racine de lot ouverte ; `dansOuverts` la met aussi dans /beads
    const avecLot = (dansOuverts: boolean) => {
      const lot = lotOuvert('ab-lot9');
      const base = monde({ runs: { runs: ['ab-r1', 'ab-r2', 'ab-r3', 'ab-lot9'].map((run_id) => ({ run_id })) } });
      return (u: URL): Reponse => {
        const p = u.pathname.replace('/v0/city/essai', '');
        if (p === '/beads/graph/ab-lot9') return { root: lot, ...graphe('ab-lot9', pas(() => 'open')) };
        if (dansOuverts && p === '/beads' && u.searchParams.get('status') === 'in_progress') {
          const r = base(u) as { items: unknown[] };
          return { items: [...r.items, lot] };
        }
        return base(u);
      };
    };

    test('présente dans /runs et absente des ouverts : lue une seule fois sur plusieurs cycles', async () => {
      const s = await serveur(avecLot(false));
      try {
        const etat = nouvelEtat();
        for (let i = 0; i < 3; i++) await lireChaines(config(s.api), etat, { maintenant: NOW + i * 15_000 });
        assert.equal(s.n('/beads/graph/ab-lot9'), 1);
        assert.equal(etat.lots.has('ab-lot9'), true);
        assert.ok(s.vus.every((v) => v.startsWith('GET ')), s.vus.join(', '));
      } finally {
        s.ferme();
      }
    });

    test('présente aussi dans les ouverts : jamais lue', async () => {
      const s = await serveur(avecLot(true));
      try {
        const etat = nouvelEtat();
        for (let i = 0; i < 3; i++) await lireChaines(config(s.api), etat, { maintenant: NOW + i * 15_000 });
        assert.equal(s.n('/beads/graph/ab-lot9'), 0);
        assert.equal(etat.lots.has('ab-lot9'), true);
      } finally {
        s.ferme();
      }
    });

    test('la vue des chaînes ne change pas : mêmes chaînes avec ou sans la racine de lot dans /runs', async () => {
      const sans = await serveur(monde({ runs: { runs: ['ab-r1', 'ab-r2', 'ab-r3'].map((run_id) => ({ run_id })) } }));
      const avec = await serveur(avecLot(false));
      try {
        const a = await lireChaines(config(sans.api), nouvelEtat(), { maintenant: NOW });
        const b = await lireChaines(config(avec.api), nouvelEtat(), { maintenant: NOW });
        assert.deepEqual(b.chaines, a.chaines);
        assert.deepEqual(b.lacunes, a.lacunes);
      } finally {
        sans.ferme();
        avec.ferme();
      }
    });

    test('la racine de lot fermée du monde ordinaire (ab-r4) est lue une fois, puis plus jamais', async () => {
      const s = await serveur(monde());
      try {
        const etat = nouvelEtat();
        for (let i = 0; i < 3; i++) await lireChaines(config(s.api), etat, { maintenant: NOW + i * 15_000 });
        assert.equal(s.n('/beads/graph/ab-r4'), 1);
      } finally {
        s.ferme();
      }
    });

    test('la table est bornée', async () => {
      const etat = nouvelEtat();
      const s = await serveur(monde());
      try {
        await lireChaines(config(s.api), etat, { maintenant: NOW });
        assert.ok(etat.lots.size <= 500);
      } finally {
        s.ferme();
      }
    });
  });

  test('#35 : une racine fermée est relue tant qu’une de ses étapes reste ouverte, puis gardée', async () => {
    let fini = false; // workflow-finalize ferme la racine avant de se fermer elle-même
    const r5 = racine('ab-r5', { 'gc.var.ticket': 'groupe/depot#5' }, { titre: 'groupe/depot#5 : fin en cours' });
    const base = monde({ runs: { runs: [{ run_id: 'ab-r5' }] } });
    const s = await serveur((u) =>
      u.pathname.endsWith('/beads/graph/ab-r5') ? { root: r5, ...graphe('ab-r5', pas((i) => (fini || i < 20 ? 'closed' : 'open'))) } : base(u),
    );
    try {
      const etat = nouvelEtat();
      await lireChaines(config(s.api), etat, { maintenant: NOW });
      await lireChaines(config(s.api), etat, { maintenant: NOW + 15_000 });
      assert.equal(s.n('/beads/graph/ab-r5'), 2, 'relue : workflow-finalize était encore ouverte');
      fini = true;
      await lireChaines(config(s.api), etat, { maintenant: NOW + 30_000 });
      const v = await lireChaines(config(s.api), etat, { maintenant: NOW + 45_000 });
      assert.equal(s.n('/beads/graph/ab-r5'), 3, 'gardée une fois toutes ses étapes fermées');
      assert.ok(!v.questions.some((q) => q.cle.startsWith('sans-preneur:')), 'plus d’étape prête sans preneur');
    } finally {
      s.ferme();
    }
  });

  test('les événements : un second passage s’arrête au seq déjà vu', async () => {
    // du plus récent au plus ancien, deux pages au premier passage ; ensuite la 1re page contient du déjà vu
    let passage = 1;
    const ev = (u: URL) => {
      const cursor = u.searchParams.get('cursor');
      const t = u.searchParams.get('type') === 'execution.step_started' ? 'started' : 'completed';
      const e = (seq: number) => evenement(seq, t, t0 + seq * MIN, 'ab-s01', 'ab-r1');
      if (passage === 1) return cursor ? { items: [e(3), e(2), e(1)] } : { items: [e(6), e(5), e(4)], next_cursor: 'suite' };
      return { items: [e(8), e(7), e(6)], next_cursor: 'suite' }; // 6 est déjà vu : la page suivante n’est pas lue
    };
    const s = await serveur(monde({ evenements: ev }));
    try {
      const etat = nouvelEtat();
      await lireChaines(config(s.api), etat, { maintenant: NOW });
      assert.equal(s.n('/events?'), 4, 'deux types × deux pages');
      assert.ok(s.vus.filter((v) => v.includes('/events?')).every((v) => (v.includes('since=48h') ? !v.includes('cursor') : v.includes('cursor'))), 'since au premier appel de chaque type, curseur ensuite');
      s.vus.length = 0;
      passage = 2;
      await lireChaines(config(s.api), etat, { maintenant: NOW + 15_000 });
      assert.equal(s.n('/events?'), 2, 'une seule page par type');
      assert.ok(s.vus.filter((v) => v.includes('/events?')).every((v) => !v.includes('since=') && !v.includes('cursor')));
      assert.equal(etat.seq.get('execution.step_started'), 8);
      assert.equal(etat.temps.bead.get('ab-s01')?.fin, t0 + 8 * MIN);
    } finally {
      s.ferme();
    }
  });
});

describe('erreurs et bornes', () => {
  test('une erreur de /runs laisse les racines ouvertes, et le dit', async () => {
    const s = await serveur(monde({ runs: new Error('500') }));
    try {
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW });
      assert.deepEqual(v.chaines.map((c) => c.id), ['ab-r1']);
      assert.deepEqual(v.lacunes, ['runs']);
    } finally {
      s.ferme();
    }
  });

  test('une erreur de /status fait lever la source (le cœur garde les dernières données)', async () => {
    const s = await serveur(monde({ status: new Error('500') }));
    try {
      await assert.rejects(lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW }), /HTTP 500 sur \/v0\/city\/essai\/status/);
    } finally {
      s.ferme();
    }
  });

  test('une erreur d’événements ou de mail dégrade sans lever', async () => {
    const s = await serveur((u) => (u.pathname.endsWith('/events') || u.pathname.endsWith('/mail') ? new Error('500') : monde()(u)));
    try {
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW });
      assert.deepEqual([...v.lacunes].sort(), ['evenements', 'mail']);
      assert.equal(v.chaines.length, 2);
    } finally {
      s.ferme();
    }
  });

  test('chaque GET a sa borne de durée : une API qui ne répond pas ne bloque pas le passage', async () => {
    const s = await serveur((u) => (u.pathname.includes('/beads/graph/') ? PEND : monde()(u)));
    try {
      const debut = Date.now();
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW, timeoutMs: 150 });
      assert.ok(Date.now() - debut < 30_000, 'garde-fou : le délai de 150 ms borne chaque GET');
      assert.deepEqual(v.chaines, [], 'aucun graphe lu');
      assert.deepEqual(v.lacunes, ['graphes']);
      const t = await serveur(() => PEND);
      try {
        await assert.rejects(lireChaines(config(t.api), nouvelEtat(), { timeoutMs: 100 }), /abort|timeout/i);
      } finally {
        t.ferme();
      }
    } finally {
      s.ferme();
    }
  });

  test('l’arrêt du module (signal) interrompt le passage', async () => {
    const s = await serveur(() => PEND);
    try {
      const stop = new AbortController();
      const p = lireChaines(config(s.api), nouvelEtat(), { signal: stop.signal });
      setTimeout(() => stop.abort(), 50);
      await assert.rejects(p);
    } finally {
      s.ferme();
    }
  });

  test('pas de city nommée : la première qui tourne est lue ; aucune : erreur', async () => {
    const s = await serveur((u) => (u.pathname === '/v0/cities' ? { items: [{ name: 'arrêtée', running: false }, { name: 'essai', running: true }] } : monde()(u)));
    try {
      const v = await lireChaines(config(s.api, { city: '' }), nouvelEtat(), { maintenant: NOW });
      assert.equal(v.city, 'essai');
    } finally {
      s.ferme();
    }
    const vide = await serveur(() => ({ items: [] }));
    try {
      await assert.rejects(lireChaines(config(vide.api, { city: '' }), nouvelEtat()), /aucune city ne tourne/);
    } finally {
      vide.ferme();
    }
  });
});

describe('mails (remarque de revue 3)', () => {
  test('le corps d’un mail non retenu est absent ; celui d’un mail retenu est coupé à 1 200 caractères', async () => {
    const mails = [
      { id: 'ab-ma', from: 'ouvrier-1', to: 'mayor', subject: 'ab-s06 : point à trancher', body: `Que faire ?\n${'y'.repeat(3000)}`, created_at: new Date(t0 + 45 * MIN).toISOString(), read: false, thread_id: 'th-a' },
      { id: 'ab-mb', from: 'ouvrier-1', to: 'ouvrier-2', subject: 'ab-s06 : entre pairs', body: 'CORPS-ENTRE-PAIRS', created_at: new Date(t0 + 46 * MIN).toISOString(), read: false },
      { id: 'ab-mc', from: 'passant', to: 'mayor', subject: 'sans rapport', body: 'CORPS-SANS-RAPPORT ?', created_at: new Date(t0 + 47 * MIN).toISOString(), read: false },
    ];
    const s = await serveur(monde({ mails }));
    try {
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW });
      const q = v.questions.find((x) => x.cle === 'mail:ab-ma')!;
      assert.ok(q, 'mail retenu');
      assert.equal([...q.extrait!].length, 1200);
      const json = JSON.stringify(v);
      for (const corps of ['CORPS-ENTRE-PAIRS', 'CORPS-SANS-RAPPORT', 'y'.repeat(1201)]) assert.ok(!json.includes(corps), corps);
      assert.ok(!v.questions.some((x) => x.cle === 'mail:ab-mb' || x.cle === 'mail:ab-mc'));
    } finally {
      s.ferme();
    }
  });
});

describe('table des phases et module', () => {
  test('EX-009 : une formule hors table n’a pas de phases, la config la complète', async () => {
    const r = racine('ab-rx', { 'gc.var.ticket': 'groupe/depot#9' }, { statut: 'in_progress', formule: 'formule-maison', titre: 'groupe/depot#9 : maison' });
    const g = graphe('ab-rx', [
      { id: 'ab-x1', step: 'lire', statut: 'closed' },
      { id: 'ab-x2', step: 'ecrire', statut: 'in_progress' },
    ]);
    const base = monde();
    const s = await serveur((u) => {
      if (u.pathname.endsWith('/beads')) return { items: u.searchParams.get('status') === 'in_progress' ? [r] : [] };
      if (u.pathname.endsWith('/runs')) return { runs: [] };
      if (u.pathname.includes('/beads/graph/')) return { root: r, ...g };
      return base(u);
    });
    try {
      const sans = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW });
      assert.equal(sans.chaines[0].phases, null);
      assert.deepEqual(sans.chaines[0].etapes.map((e) => e.step), ['lire', 'ecrire']);
      const avec = await lireChaines(config(s.api, { phases: { 'formule-maison': { lire: 'Plan', ecrire: 'Implémentation', autre: 'Inconnue' } } }), nouvelEtat(), { maintenant: NOW });
      assert.deepEqual(avec.chaines[0].phases?.filter((p) => p.etat !== 'absente').map((p) => [p.nom, p.etat]), [['Plan', 'faite'], ['Implémentation', 'en_cours']]);
    } finally {
      s.ferme();
    }
  });

  test('le module déclare quatre sources (15 s, 15 s, 30 s, 30 s) et leurs défauts', () => {
    const sources = module.sources(module.defauts);
    assert.deepEqual(sources.map((s) => [s.nom, s.cadence]), [['etat', 15], ['chaines', 15], ['orders', 30], ['lots', 30]]);
    assert.deepEqual(
      Object.keys(module.defauts).sort(),
      ['api', 'chaines', 'city', 'dashboard', 'destinataires', 'etat_cadence', 'lots_cadence', 'lots_fichier', 'orders_city', 'orders_cadence', 'orders_prises', 'orders_roles', 'phases', 'prise', 'runs', 'seuil_min', 'tickets', 'chaines_fermees_heures', 'journaux_dossier', 'suivi_racines', 'status_cadence', 'status_delai'].sort(),
    );
    // #32 : la cadence de l'onglet City se règle, comme celle des orders
    assert.deepEqual(module.sources({ ...module.defauts, etat_cadence: 45 }).map((s) => [s.nom, s.cadence]), [['etat', 45], ['chaines', 15], ['orders', 30], ['lots', 30]]);
    assert.deepEqual(JSON.parse(readFileSync(join(import.meta.dirname, '..', 'module.json'), 'utf8')).sections, [
      { id: 'chaines', onglet: 'aujourdhui', titre: 'Chaînes' },
      { id: 'lots', onglet: 'aujourdhui', titre: 'Lots' },
    ]);
  });
});

// #94 : la question d'une chaîne va au maire qui l'a lancée (gc.var.maire), sinon au premier maire du projet du rig.
describe('maire d’une question de chaîne (#94, BR-26 à BR-29)', () => {
  const maire = (id: string, modele?: string) => ({ id, ...(modele ? { modele } : {}) });
  // projet-a porte le rig `atelier` ; projet-b un autre
  const DEUX = [
    { id: 'projet-a', nom: 'Projet A', rigs: ['atelier'], maires: [maire('maire-1', 'mayor-1')] },
    { id: 'projet-b', nom: 'Projet B', rigs: ['autre'], maires: [maire('maire-2', 'mayor-2')] },
  ];
  const SANS_PROJET = [
    { id: 'projet-a', nom: 'Projet A', rigs: ['autre'], maires: [maire('maire-1', 'mayor-1')] },
    { id: 'projet-b', nom: 'Projet B', rigs: [], maires: [maire('maire-2', 'mayor-2')] },
  ];
  // la question de la chaîne ab-r1 : le mail ab-ml1
  const lire = async (racineMeta: Record<string, unknown>, projets: unknown[], journal?: (l: string) => void, deja?: Set<string>) => {
    const s = await serveur(monde({ racine: racineMeta }));
    try {
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW, maires: { projets: projets as never, journal, deja } });
      return { v, q: v.questions.find((x) => x.cle === 'mail:ab-ml1')! };
    } finally {
      s.ferme();
    }
  };

  test('AC-20 : gc.var.maire désigne un maire (modèle) : sa question lui est adressée, sans repli', async () => {
    for (const [valeur, attendu] of [['mayor-2', 'projet-b/maire-2'], ['atelier/mayor-1', 'projet-a/maire-1']] as const) {
      const { q } = await lire({ 'gc.var.maire': valeur }, DEUX);
      assert.deepEqual([q.maire, q.maireParDefaut], [attendu, false], valeur);
    }
  });

  test('AC-21 : valeur inconnue, vide, non textuelle ou de 200 caractères : premier maire du projet du rig, marqué « par défaut »', async () => {
    for (const valeur of ['inconnu', '', 42, 'm'.repeat(200), 'mayor-1\nx']) {
      const { q } = await lire({ 'gc.var.maire': valeur }, DEUX);
      assert.deepEqual([q.maire, q.maireParDefaut], ['projet-a/maire-1', true], JSON.stringify(valeur));
    }
    const { q } = await lire({}, DEUX); // chaîne d'avant : aucune variable
    assert.deepEqual([q.maire, q.maireParDefaut], ['projet-a/maire-1', true]);
  });

  test('AC-21 : created_by ne désigne jamais un maire', async () => {
    const base = monde({ racine: { 'gc.var.maire': 'inconnu' } });
    const avec: Routes = (u) => {
      const r = base(u) as { root?: { id?: string } } | undefined;
      return r?.root?.id === 'ab-r1' ? { ...r, root: { ...r.root, created_by: 'mayor-2' } } : r;
    };
    const s = await serveur(avec);
    try {
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW, maires: { projets: DEUX as never } });
      const q = v.questions.find((x) => x.cle === 'mail:ab-ml1')!;
      assert.deepEqual([q.maire, q.maireParDefaut], ['projet-a/maire-1', true]);
    } finally {
      s.ferme();
    }
  });

  test('AC-22 : homonymes de modèle : restreints au projet du rig ; hors projet du rig, repli', async () => {
    const homonymes = [
      { id: 'projet-a', nom: 'A', rigs: ['atelier'], maires: [maire('maire-1', 'mayor')] },
      { id: 'projet-b', nom: 'B', rigs: ['autre'], maires: [maire('maire-2', 'mayor')] },
    ];
    const { q } = await lire({ 'gc.var.maire': 'mayor' }, homonymes);
    assert.deepEqual([q.maire, q.maireParDefaut], ['projet-a/maire-1', false], 'le projet du rig lève l’homonymie');
    const sans = await lire({ 'gc.var.maire': 'mayor' }, [{ ...homonymes[0]!, rigs: [] }, homonymes[1]!]);
    assert.deepEqual([sans.q.maire, sans.q.maireParDefaut], ['projet-a/maire-1', true], 'rig sans projet : repli sur le premier maire');
  });

  test('AC-23 : rig sans projet : premier maire, une seule ligne de journal par chaîne et par chargement (dix relectures)', async () => {
    const lignes: string[] = [];
    const deja = new Set<string>();
    const s = await serveur(monde({}));
    try {
      for (let i = 0; i < 10; i++) {
        const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW, maires: { projets: SANS_PROJET as never, journal: (l) => lignes.push(l), deja } });
        const q = v.questions.find((x) => x.cle === 'mail:ab-ml1')!;
        assert.deepEqual([q.maire, q.maireParDefaut], ['projet-a/maire-1', true]);
      }
      assert.deepEqual(lignes, [ligneChaineSansProjet('ab-r1')]);
      assert.equal(lignes[0], 'city : chaîne ab-r1 sans projet : question adressée au premier maire');
      // un nouveau chargement (ensemble neuf) la signale de nouveau, une fois
      await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW, maires: { projets: SANS_PROJET as never, journal: (l) => lignes.push(l), deja: new Set() } });
      assert.equal(lignes.length, 2);
    } finally {
      s.ferme();
    }
    // un rig qui a son projet n'est pas signalé
    const l2: string[] = [];
    await lire({}, DEUX, (l) => l2.push(l));
    assert.deepEqual(l2, []);
  });

  test('D-1 : un seul maire (ou aucun) : aucun champ nouveau, vue identique à celle sans maires', async () => {
    const s = await serveur(monde({ racine: { 'gc.var.maire': 'mayor-1' } }));
    try {
      const sans = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW });
      const un = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW, maires: { projets: [DEUX[0]] as never } });
      const implicite = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW, maires: { projets: [{ id: 'principal', nom: 'x', rigs: [], maires: [maire('maire')], implicite: true }] as never } });
      assert.deepEqual(un, sans);
      assert.deepEqual(implicite, sans);
      for (const q of sans.questions) assert.ok(!('maire' in q) && !('maireParDefaut' in q));
      assert.deepEqual(adressesDe(sans.questions).size, 0);
    } finally {
      s.ferme();
    }
  });

  test('la vue ne publie pas la valeur brute de gc.var.maire (champ `lanceur`)', async () => {
    const { v } = await lire({ 'gc.var.maire': 'mayor-2' }, DEUX);
    assert.ok(v.chaines.every((c) => !('lanceur' in c)));
    assert.ok(!JSON.stringify(v).includes('lanceur'));
  });

  test('F-2 : la table `id de chaîne → maire` suit la règle des questions de la chaîne, ne part pas vers la page, et est vide à un seul maire', async () => {
    const s = await serveur(monde({ racine: { 'gc.var.maire': 'mayor-2' } }));
    try {
      const tables: ReadonlyMap<string, { maire: string; maireParDefaut: boolean }>[] = [];
      const surChaines = (t: ReadonlyMap<string, { maire: string; maireParDefaut: boolean }>) => void tables.push(t);
      const v = await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW, maires: { projets: DEUX as never, surChaines } });
      assert.equal(tables.length, 1);
      assert.deepEqual(tables[0]!.get('ab-r1'), { maire: 'projet-b/maire-2', maireParDefaut: false });
      assert.equal(JSON.stringify(v).includes('surChaines'), false);
      // même identité que celle de la question de la chaîne (une seule règle)
      assert.equal(v.questions.find((q) => q.chaine === 'ab-r1')?.maire, 'projet-b/maire-2');
      // un seul maire : table vide, rien n'est appelé avec des entrées
      await lireChaines(config(s.api), nouvelEtat(), { maintenant: NOW, maires: { projets: [DEUX[0]] as never, surChaines } });
      assert.equal(tables[1]!.size, 0);
      assert.equal(adressesChainesDe([], DEUX as never).size, 0);
    } finally {
      s.ferme();
    }
  });

  test('adressesDe : une entrée par question qui porte un maire', async () => {
    const { v } = await lire({ 'gc.var.maire': 'mayor-2' }, DEUX);
    const t = adressesDe(v.questions);
    assert.deepEqual(t.get('mail:ab-ml1'), { maire: 'projet-b/maire-2', maireParDefaut: false });
    assert.equal(t.size, v.questions.length);
  });
});
