// La liaison contre un VRAI tmux jetable (gc-cockpit#108, WI-1) : attache, appariement, taille de la fenêtre jamais changée, cas
// d'erreur réels (C-1). Un seul serveur tmux par fichier, sur un socket d'un dossier temporaire, tué par son pid à la fin ; jamais le
// tmux d'un maire ni celui d'une session de travail. SAUTÉ proprement sans `tmux` (≥ 3.2) ou sans `script`.
// `LIAISON_BRUT=<fichier>` : écrit la sortie brute reçue par la liaison (sans rien d'autre), pour consigner l'essai dans un résumé.
// Noms factices : `session-a`, `session-b`.
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { ChuteLiaison, ErreurCommandeLiaison, Liaison, ligneLiaison, type ChangementLiaison } from '../liaison.ts';

const version = spawnSync('tmux', ['-V'], { encoding: 'utf8' });
const [, majeur, mineur] = /(\d+)\.(\d+)/.exec(version.stdout ?? '') ?? [];
const tmuxOk = version.status === 0 && (Number(majeur) > 3 || (Number(majeur) === 3 && Number(mineur) >= 2));
const scriptOk = spawnSync('script', ['--version'], { encoding: 'utf8' }).status === 0;
const sauter = !tmuxOk ? 'tmux ≥ 3.2 absent' : !scriptOk ? 'script absent' : false;

// Un socket Unix tient en moins de 108 caractères : un TMPDIR long (dossier de travail d'un agent) retombe sur /tmp.
const TMP = mkdtempSync(join(tmpdir().length <= 40 ? tmpdir() : '/tmp', 'ml-reel-'));
const SOCK = join(TMP, 'tmux.sock');
const BRUT = process.env.LIAISON_BRUT;
const env = { ...process.env, TMUX: '', TMUX_TMPDIR: TMP };
delete (env as Record<string, string | undefined>).TMUX;
const tmux = (...args: string[]) => spawnSync('tmux', ['-S', SOCK, ...args], { encoding: 'utf8', env });
let pidServeur = 0;

const attendre = async (ok: () => boolean, quoi: string, ms = 10_000): Promise<void> => {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > fin) throw new Error(`attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 10));
  }
};
const reste = (p: Promise<unknown>) => p.then(() => 'ok', (e: Error) => e);

before(() => {
  if (sauter) return;
  // session-a : un écran statique ; session-b : un panneau qui écrit sans arrêt (sortie abondante).
  const a = tmux('-f', '/dev/null', 'new-session', '-d', '-s', 'session-a', '-x', '120', '-y', '40', 'sh -c "seq 1 30; exec sleep 3600"');
  assert.equal(a.status, 0, a.stderr);
  const b = tmux('new-session', '-d', '-s', 'session-b', '-x', '100', '-y', '30', 'sh -c "while :; do seq 1 200; sleep 0.1; done"');
  assert.equal(b.status, 0, b.stderr);
  pidServeur = Number(tmux('display-message', '-p', '#{pid}').stdout.trim());
  assert.ok(pidServeur > 1);
});
after(() => {
  if (pidServeur > 1) {
    try {
      process.kill(pidServeur, 'SIGKILL'); // le serveur jetable, par son pid
    } catch {
      /* déjà parti */
    }
  }
  rmSync(TMP, { recursive: true, force: true });
});

const taille = (s: string) => {
  const r = tmux('display-message', '-p', '-t', s, '#{window_width}x#{window_height} #{pane_width}x#{pane_height}').stdout.trim();
  return r;
};
// `resize-window -x/-y` met l'option `window-size` à `manual` (un second client ne redimensionnerait plus rien) : on la remet à `latest`.
const remettreTaille = () => {
  tmux('resize-window', '-t', 'session-a', '-x', '120', '-y', '40');
  tmux('set-option', '-w', '-t', 'session-a', 'window-size', 'latest');
};
const attaches = (s: string) => Number(tmux('display-message', '-p', '-t', s, '#{session_attached}').stdout.trim());

function ouvrirLiaison(evts: ChangementLiaison[] = []) {
  const procs: ChildProcessWithoutNullStreams[] = [];
  const sortie = { octets: 0, output: 0 };
  const l = new Liaison({
    lancer: (cible) => {
      const p = spawn('tmux', ['-S', SOCK, '-C', 'attach-session', '-t', `=${cible}`, '-f', 'ignore-size,no-output'], { env });
      p.stdout.on('data', (d: Buffer) => {
        const s = d.toString('utf8');
        sortie.octets += s.length;
        sortie.output += (s.match(/^%output /gm) ?? []).length;
        if (BRUT) appendFileSync(BRUT, s);
      });
      procs.push(p);
      return p;
    },
    auChangement: (c) => evts.push(c),
  });
  return { l, procs, sortie };
}
const clients = (s: string) => tmux('list-clients', '-t', s, '-F', '#{client_flags}').stdout.trim();
const fermerEtAttendre = async (l: Liaison, procs: ChildProcessWithoutNullStreams[]) => {
  l.fermer('arrêt du module');
  await attendre(() => procs.every((p) => p.exitCode !== null || p.signalCode !== null), 'sortie du client tmux');
};

describe('liaison contre un vrai tmux', { skip: sauter }, () => {
  it('attache : un client en mode contrôle ignore-size, appariement par blocs, G4 à deux blocs, même texte que la voie processus', async () => {
    const { l, procs } = ouvrirLiaison();
    try {
      assert.equal(attaches('session-a'), 0);
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      assert.equal(attaches('session-a'), 1);
      assert.match(clients('session-a'), /control-mode/);
      assert.match(clients('session-a'), /ignore-size/);
      assert.match(clients('session-a'), /no-output/);
      const g4 = await l.envoyer(ligneLiaison(['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', 'session-a', '-p', '-S', '-120'], 'session-a')!);
      assert.match(g4, /^40\n/);
      const viaLiaison = await l.envoyer(ligneLiaison(['capture-pane', '-p', '-S', '-120'], 'session-a')!);
      const viaProcessus = tmux('capture-pane', '-t', 'session-a', '-p', '-S', '-120').stdout;
      assert.equal(viaLiaison, viaProcessus, 'mêmes octets par les deux voies');
      assert.equal(g4, `40\n${viaProcessus}`);
      const liste = await l.envoyer(ligneLiaison(['list-sessions', '-F', '#{session_name} #{session_created}'], null)!);
      assert.equal(liste, tmux('list-sessions', '-F', '#{session_name} #{session_created}').stdout);
    } finally {
      await fermerEtAttendre(l, procs);
    }
    assert.equal(attaches('session-a'), 0, 'détaché après la fermeture');
  });
  it('cible absente : attache refusée, aucune session créée', async () => {
    const avant = tmux('list-sessions', '-F', '#{session_name}').stdout;
    const evts: ChangementLiaison[] = [];
    const { l, procs } = ouvrirLiaison(evts);
    l.ouvrir('session-zz');
    await attendre(() => l.etat === 'recul', 'recul');
    assert.deepEqual(evts, [{ etat: 'tombée', raison: 'attache refusée' }]);
    await attendre(() => procs.every((p) => p.exitCode !== null), 'sortie');
    assert.equal(tmux('list-sessions', '-F', '#{session_name}').stdout, avant);
  });
  it('taille : 120×40 avant, pendant et après (écran statique), et identique à la même suite jouée sans liaison', async (t) => {
    // Deuxième client, d'une autre taille, par un pty (`script`) : la même suite avec puis sans liaison.
    const suite = async (avecLiaison: boolean) => {
      remettreTaille();
      const releves: string[] = [taille('session-a')];
      const h = avecLiaison ? ouvrirLiaison() : null;
      try {
        if (h) {
          h.l.ouvrir('session-a');
          await attendre(() => h.l.etat === 'tenue', 'tenue');
          await h.l.envoyer(ligneLiaison(['capture-pane', '-p', '-S', '-120'], 'session-a')!);
          assert.equal(attaches('session-a'), 1);
        }
        releves.push(taille('session-a')); // pendant
        const second = spawn('script', ['-qec', `stty cols 50 rows 10; exec tmux -S ${SOCK} attach-session -t =session-a`, '/dev/null'], { env: { ...env, TERM: 'xterm' }, stdio: ['pipe', 'ignore', 'ignore'] });
        try {
          await attendre(() => /^attached/.test(tmux('list-clients', '-t', 'session-a', '-F', '#{client_flags}').stdout.split('\n').filter((x) => !x.includes('control-mode'))[0] ?? ''), 'second client', 5000);
          await attendre(() => taille('session-a') !== releves[1], 'taille du second client', 5000); // le serveur redimensionne avant de compter le client
          releves.push(taille('session-a')); // avec le second client
        } finally {
          second.stdin.end();
          second.kill('SIGKILL');
        }
        await attendre(() => attaches('session-a') === (h ? 1 : 0), 'second client parti', 5000); // tmux ne redimensionne rien au départ : le relevé suivant est l'état
        releves.push(taille('session-a')); // après le second client
      } finally {
        if (h) await fermerEtAttendre(h.l, h.procs);
      }
      releves.push(taille('session-a')); // après la fermeture
      return releves;
    };
    let sans: string[];
    try {
      sans = await suite(false);
    } catch (e) {
      t.skip(`second client par script impossible ici : ${(e as Error).message}`);
      // la partie sans second client reste prouvée : 120×40 avant, pendant et après
      remettreTaille();
      const { l, procs } = ouvrirLiaison();
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      assert.match(taille('session-a'), /^120x40 /);
      await fermerEtAttendre(l, procs);
      assert.match(taille('session-a'), /^120x40 /);
      return;
    }
    const avec = await suite(true);
    assert.deepEqual(avec, sans, 'la liaison ne change aucune taille d’un passage à l’autre');
    assert.match(avec[0] as string, /^120x40 /);
    assert.match(avec[1] as string, /^120x40 /, 'pendant, liaison seule');
    assert.notEqual(avec[2], avec[0], 'le second client a bien une autre taille : la comparaison porte sur quelque chose');
  });
  it('sortie abondante : no-output, aucun %output, la liaison reste tenue et répond', async () => {
    const { l, procs, sortie } = ouvrirLiaison();
    try {
      l.ouvrir('session-b');
      await attendre(() => l.etat === 'tenue', 'tenue');
      await new Promise((r) => setTimeout(r, 700)); // le panneau écrit pendant ce temps
      assert.match(await l.envoyer(ligneLiaison(['capture-pane', '-p'], 'session-b')!), /\d/);
      assert.equal(sortie.output, 0, 'aucune notification de sortie');
      assert.equal(l.etat, 'tenue');
    } finally {
      await fermerEtAttendre(l, procs);
    }
    assert.equal(taille('session-b').split(' ')[0], '100x30', 'la taille de session-b n’a pas bougé');
  });
  it('erreurs réelles (C-1) : un seul %error, aucun bloc de témoin, liaison tenue, ligne suivante appariée', async () => {
    remettreTaille(); // l'essai de taille a laissé la fenêtre à la taille de son second client
    const evts: ChangementLiaison[] = [];
    const { l, procs } = ouvrirLiaison(evts);
    try {
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      const cas: [string, ReturnType<typeof ligneLiaison>][] = [
        ['G1 sur une cible de panneau inexistante', ligneLiaison(['capture-pane', '-p'], 'session-zz')],
        ['G7 sur une cible de panneau inexistante', ligneLiaison(['send-keys', 'Down'], 'session-zz')],
        ['G4 : la deuxième commande vise un panneau inexistant', ligneLiaison(['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', 'session-zz', '-p', '-S', '-120'], 'session-zz')],
        ['G6 d’une variable absente', ligneLiaison(['show-environment', '-t', '=session-a', 'GC_TEMPLATE'], null)],
      ];
      for (const [nom, ligne] of cas) {
        assert.ok(ligne, nom);
        const e = await reste(l.envoyer(ligne));
        assert.ok(e instanceof ErreurCommandeLiaison, `${nom} : ${String(e)}`);
        assert.doesNotMatch((e as Error).message, /session-zz|can't|unknown/);
        assert.equal(l.etat, 'tenue', nom);
        assert.match(clients('session-a'), /control-mode/, `${nom} : le client est encore listé`);
        // la ligne suivante est appariée à ses propres blocs : la capture est celle de l'écran, pas un reste d'erreur
        const suite = await l.envoyer(ligneLiaison(['capture-pane', '-p', '-S', '-120'], 'session-a')!);
        assert.equal(suite, tmux('capture-pane', '-t', 'session-a', '-p', '-S', '-120').stdout, nom);
      }
      assert.deepEqual(evts, [{ etat: 'ouverte' }], 'aucune ligne d’état pour une erreur de commande');
      assert.match(taille('session-a'), /^120x40 /);
    } finally {
      await fermerEtAttendre(l, procs);
    }
  });
  it('le serveur disparaît : « processus sorti », rien de rejoué', async () => {
    // Un serveur à part, tué : le serveur jetable des autres essais n'est pas touché.
    const sock2 = join(TMP, 'tmux2.sock');
    const t2 = (...a: string[]) => spawnSync('tmux', ['-S', sock2, ...a], { encoding: 'utf8', env });
    assert.equal(t2('-f', '/dev/null', 'new-session', '-d', '-s', 'session-a', '-x', '80', '-y', '24', 'sleep 3600').status, 0);
    const pid2 = Number(t2('display-message', '-p', '#{pid}').stdout.trim());
    const evts: ChangementLiaison[] = [];
    const procs: ChildProcessWithoutNullStreams[] = [];
    const l = new Liaison({
      lancer: (cible) => {
        const p = spawn('tmux', ['-S', sock2, '-C', 'attach-session', '-t', `=${cible}`, '-f', 'ignore-size,no-output'], { env });
        procs.push(p);
        return p;
      },
      auChangement: (c) => evts.push(c),
    });
    try {
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      process.kill(pid2, 'SIGKILL');
      await attendre(() => l.etat === 'recul', 'chute');
      assert.deepEqual(evts.at(-1), { etat: 'tombée', raison: 'processus sorti' });
      const e = await reste(l.envoyer(ligneLiaison(['send-keys', 'Enter'], 'session-a')!));
      assert.ok(e instanceof ChuteLiaison);
    } finally {
      try {
        process.kill(pid2, 'SIGKILL');
      } catch {
        /* déjà parti */
      }
    }
  });
});
