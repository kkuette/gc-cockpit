// Maire dans un autre conteneur (gc-cockpit#76). 1) Crochets et transcripts sur un volume partagé : la veille lit par `stat`
// (VEILLE_MS), sans notification de fichiers, que le partage réseau ne donne pas — ici `fs.watch` lève : rien ne l'attend.
// Un transcript annoncé sous un autre chemin de montage n'est pas lu : le fil repart de l'API (limite documentée : même chemin
// des deux côtés). 2) API de Gas City sur une adresse non bouclée et lente : la session se trouve par tmux sans l'attendre, et
// un `submit` sans réponse ne colle rien dans tmux (pas de double envoi). Faux tmux, faux Gas City, attentes bornées.
import assert from 'node:assert/strict';
import fs, { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import type { AddressInfo } from 'node:net';
import { networkInterfaces, tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import type { ConfigMaire, Json } from '../maire.ts';

// Avant d'importer le module : toute veille par notification lève.
const interdit = () => {
  throw new Error('fs.watch interdit : un partage réseau ne notifie pas');
};
const ancien = { watch: fs.watch, watchFile: fs.watchFile };
fs.watch = interdit as never;
fs.watchFile = interdit as never;
syncBuiltinESMExports();
const { Maire, VEILLE_MS } = await import('../maire.ts');

const TMP = mkdtempSync(join(tmpdir(), 'maire-distant-'));
after(() => {
  fs.watch = ancien.watch;
  fs.watchFile = ancien.watchFile;
  syncBuiltinESMExports();
  rmSync(TMP, { recursive: true, force: true });
});

const sortie = () => ({ publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined });
const config = (o: Partial<ConfigMaire> = {}): ConfigMaire => ({
  api: 'http://127.0.0.1:9',
  city: 'essai',
  modele: 'mayor',
  tmux: '/nulle/part',
  crochets: join(TMP, 'partage', 'crochets'),
  transcripts: join(TMP, 'partage', 'projets'),
  ...o,
});
const ln = (u: string, genre: string, content: unknown): Json => ({ uuid: u, type: genre, timestamp: '2026-11-01T10:00:00Z', message: { role: genre, content } });
async function attendre(ok: () => boolean, quoi: string, ms = 5000): Promise<void> {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > fin) throw new Error(`attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}

describe('crochets et transcripts sur un volume partagé (gc-cockpit#76)', () => {
  const crochets = join(TMP, 'partage', 'crochets');
  const projets = join(TMP, 'partage', 'projets', 'p');
  mkdirSync(crochets, { recursive: true });
  mkdirSync(projets, { recursive: true });

  it('sans fs.watch : un état du crochet écrit par renommage, puis les lignes ajoutées au transcript, vus par la veille', async () => {
    const tp = join(projets, 't.jsonl');
    writeFileSync(tp, JSON.stringify(ln('t0', 'user', 'avant')) + '\n');
    const m = new Maire(config(), sortie());
    m.reset('s1', 'mayor');
    const veille = setInterval(() => m.pollFiles(), VEILLE_MS); // comme le module (serveur.ts)
    try {
      // écriture atomique, comme le crochet : fichier temporaire puis renommage
      const tmp = join(crochets, '.etat-s1.json.tmp');
      writeFileSync(tmp, JSON.stringify({ etat: 'travail', transcript: tp }));
      renameSync(tmp, join(crochets, 'etat-s1.json'));
      await attendre(() => (m.etat().live as Json | null)?.etat === 'travail', 'état du crochet lu');
      await attendre(() => m.turns.map((t) => t.text).join('|') === 'avant', 'transcript chargé');
      assert.equal(m.source, 'fichier');
      appendFileSync(tp, JSON.stringify(ln('t1', 'assistant', [{ type: 'text', text: 'suite' }])) + '\n');
      await attendre(() => m.turns.at(-1)?.text === 'suite', 'ligne ajoutée lue');
    } finally {
      clearInterval(veille);
    }
  });

  it('transcript annoncé sous un autre chemin de montage : jamais lu, le fil repart de l’API', async () => {
    const tp = join(projets, 'u.jsonl');
    writeFileSync(tp, JSON.stringify(ln('u0', 'user', 'lu')) + '\n');
    const m = new Maire(config(), sortie());
    m.reset('s2', 'mayor');
    const fe = join(crochets, 'etat-s2.json');
    writeFileSync(fe, JSON.stringify({ etat: 'attente', transcript: tp }));
    m.pollFiles();
    assert.equal(m.source, 'fichier');
    // le conteneur du maire monte le partage ailleurs : le chemin annoncé n'est pas sous `transcripts` de ce côté
    const ailleurs = join(TMP, 'autre-montage', 'projets', 'p');
    mkdirSync(ailleurs, { recursive: true });
    const tq = join(ailleurs, 'u.jsonl');
    writeFileSync(tq, JSON.stringify(ln('u1', 'user', 'jamais lu')) + '\n');
    writeFileSync(fe, JSON.stringify({ etat: 'attente', transcript: tq }));
    m.pollFiles();
    assert.equal(m.source, 'api');
    assert.ok(!m.turns.some((t) => t.text === 'jamais lu'));
  });
});

const adresse = Object.values(networkInterfaces())
  .flat()
  .find((a) => a && a.family === 'IPv4' && !a.internal)?.address;

describe('API de Gas City sur une adresse non bouclée, lente (gc-cockpit#76)', { skip: adresse ? false : 'aucune IPv4 non interne sur cette machine' }, () => {
  // Faux tmux : une session du maire, la saisie vide ; les frappes sont notées.
  class TmuxFactice extends Maire {
    appels: string[][] = [];
    override async tmux(args: string[]): Promise<string> {
      this.appels.push(args);
      if (args[0] === 'list-sessions') return 'maire-a 1\n';
      if (args[0] === 'show-environment') return args[3] === 'GC_TEMPLATE' ? 'GC_TEMPLATE=mayor\n' : 'GC_SESSION_ID=s-a\n';
      if (args[0] === 'capture-pane') return '\n───\n❯ \n───\n  ⏵⏵ bypass permissions on';
      return '';
    }
  }
  // Faux Gas City qui reçoit tout et ne répond jamais.
  async function muet() {
    const vus: string[] = [];
    const srv = createServer((req) => void vus.push(`${req.method} ${req.url}`));
    await new Promise<void>((ok) => srv.listen(0, adresse, ok));
    return {
      vus,
      api: `http://${adresse}:${(srv.address() as AddressInfo).port}`,
      ferme: () => {
        srv.closeAllConnections();
        srv.close();
      },
    };
  }

  it('la session du maire se trouve par tmux sans attendre une API qui ne répond pas', async () => {
    const g = await muet();
    try {
      const m = new TmuxFactice(config({ api: g.api, city: '' }), sortie());
      const t0 = Date.now();
      assert.deepEqual(await m.sessionTmux(), { sid: 's-a', tmux: 'maire-a' });
      assert.ok(Date.now() - t0 < 10_000, 'sans attendre l’API muette (qui coupe à 20 s)');
      assert.deepEqual(g.vus, [], 'aucune requête à l’API pour trouver la session');
    } finally {
      g.ferme();
    }
  });

  it('submit sans réponse jusqu’au délai : erreur 502, rien n’est collé dans tmux (le message a pu arriver)', { timeout: 60_000 }, async () => {
    const g = await muet();
    try {
      const m = new TmuxFactice(config({ api: g.api }), sortie());
      m.reset('s-a', 'maire-a');
      await assert.rejects(m.envoyer('bonjour'), /^Error: 502 Gas City injoignable/);
      assert.ok(g.vus.some((v) => v.startsWith('POST ') && v.endsWith('/submit')), g.vus.join('|'));
      assert.deepEqual(m.appels.filter((a) => ['load-buffer', 'paste-buffer', 'send-keys'].includes(a[0])), [], 'aucune frappe');
    } finally {
      g.ferme();
    }
  });
});
