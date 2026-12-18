// Pause des lectures de bout en bout (#111, WI-2, AC-1, AC-4, BR-18) : un cockpit avec les VRAIS modules `city` et `maire`, un faux Gas City
// qui compte chaque requête par chemin, un faux tmux, des noms factices et une grâce courte (`regardMs`). Un seul cockpit, un seul
// fichier à la fois (le pod est limité à 2 cœurs et 2 Gio). Chaque attente porte sur un état observé, avec une borne, ou sur un
// nombre de tours de `tic` du registre : jamais un délai fixe. Les chiffres (fenêtre, requêtes, mémoire) sont écrits en diagnostic.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import * as E from '../../modules/maire/test/fixtures-ecrans.ts';
import { creerFauxGasCity, creerFauxTmux, type FauxGasCity } from '../../modules/maire/test/fixtures-plusieurs.ts';
import type { Cockpit } from '../src/serveur.ts';
import { client, lancer } from './aide.ts';

const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-regard-instance-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

async function jusqua(ok: () => boolean, quoi: string, ms = 15_000): Promise<void> {
  for (const fin = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 25))) assert.ok(Date.now() < fin, `non atteint en ${ms} ms : ${quoi}`);
}
const tours = (c: Cockpit, n: number) => {
  const cible = c.registre.tours + n;
  return jusqua(() => c.registre.tours >= cible, `${n} tours de tic`);
};
// Mémoire résidente (Kio) du test et de ses processus enfants directs (les modules), lue dans /proc.
function rssKio(): { test: number; modules: number } {
  const lire = (pid: string | number) => {
    try {
      return readFileSync(`/proc/${pid}/status`, 'utf8');
    } catch {
      return '';
    }
  };
  const champ = (s: string, k: string) => Number(new RegExp(`^${k}:\\s+(\\d+)`, 'm').exec(s)?.[1] ?? 0);
  let modules = 0;
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    const s = lire(d);
    if (champ(s, 'PPid') === process.pid) modules += champ(s, 'VmRSS');
  }
  return { test: champ(lire('self'), 'VmRSS'), modules };
}

const cheminsMaire = (gc: FauxGasCity) => gc.vus.filter((v) => /\/session\/s1(\/|$)/.test(v));
const cheminsCity = (gc: FauxGasCity) => gc.vus.filter((v) => !/\/session\/s1(\/|$)/.test(v) && !v.endsWith('/v0/cities'));

describe('pause de bout en bout : city et maire vrais, faux Gas City à compteur par chemin', () => {
  it('un client puis plus aucun : plus aucune requête après la grâce ; il revient : city et maire relisent aussitôt ; un message en file part sans client', async (t) => {
    const home = join(tmp, 'home');
    const crochets = join(tmp, 'crochets');
    const projets = join(tmp, 'projets', 'p');
    for (const d of [home, crochets, projets, join(tmp, 'etat')]) mkdirSync(d, { recursive: true });
    const transcript = join(projets, 't.jsonl');
    const ligne = (u: string, type: string, content: unknown) => JSON.stringify({ uuid: u, type, timestamp: '2026-12-11T10:00:00Z', message: { role: type, content } }) + '\n';
    writeFileSync(transcript, ligne('t0', 'user', 'avant') + ligne('t1', 'assistant', [{ type: 'text', text: 'bonjour' }]));
    const crochet = (etat: string) => writeFileSync(join(crochets, 'etat-s1.json'), JSON.stringify({ etat, transcript }));
    crochet('travail'); // le maire travaille : une commande `/…` attend dans la file du panneau
    const tmux = creerFauxTmux(tmp);
    tmux.session('mayor', { id: 's1' });
    tmux.ecran(E.SAISIE);
    const posees: Record<string, string | undefined> = { ...tmux.env(), HOME: home, XDG_CONFIG_HOME: undefined, XDG_STATE_HOME: undefined, XDG_DATA_HOME: undefined, XDG_CACHE_HOME: undefined };
    const ancien: Record<string, string | undefined> = {};
    for (const [k, v] of Object.entries(posees)) {
      ancien[k] = process.env[k];
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    const gc = await creerFauxGasCity({ sessions: { mayor: { id: 's1', session_name: 'mayor' } }, racine: join(tmp, 'city') });
    const lignes: string[] = [];
    const { c, port } = await lancer({
      config: {
        modules: ['city', 'maire'],
        city: { api: gc.api, city: 'essai', etat_cadence: 1 },
        maire: { api: gc.api, city: 'essai', tmux: tmux.socket('inst'), crochets, transcripts: join(tmp, 'projets'), historique: join(home, 'history.jsonl'), sessions: join(home, 'sessions') },
      } as never,
      etat: join(tmp, 'etat'),
      regardMs: 400,
      journal: (l) => lignes.push(l),
    });
    try {
      // 1. un client : city lit, le maire suit (flux ouvert)
      const k = await client(port);
      await jusqua(() => cheminsCity(gc).length > 0 && gc.ouverts() === 1, 'city lit et le maire suit');
      assert.ok(c.regarde());
      const pausesAvant = lignes.filter((l) => /suivi en pause/.test(l)).length;

      // 2. plus aucun client : après la grâce, plus aucune requête
      const t0 = Date.now();
      k.ws.close();
      await k.fermeture;
      await jusqua(() => !c.regarde(), 'plus regardé après la grâce');
      await jusqua(() => lignes.filter((l) => /suivi en pause/.test(l)).length > pausesAvant && gc.ouverts() === 0, 'le suivi du maire est en pause, son flux fermé');
      const tPause = Date.now() - t0;
      await jusqua(() => c.registre.lecturesEnVol === 0, 'aucune lecture en vol'); // les lectures déjà en vol finissent
      const base = gc.vus.length;
      const t1 = Date.now();
      await tours(c, 3);
      const fenetre = Date.now() - t1;
      assert.equal(gc.vus.length, base, `aucune requête vers Gas City pendant ${fenetre} ms (3 tours de tic) ; vues en plus : ${gc.vus.slice(base).join(', ')}`);
      assert.equal(lignes.filter((l) => /reconnexion/.test(l)).length, 0, 'aucune ligne « reconnexion »');
      const rss1 = rssKio();
      t.diagnostic(`pause installée ${tPause} ms après la fermeture (grâce 400 ms) ; fenêtre ${fenetre} ms, 3 tours de tic, ${gc.vus.length - base} requêtes ; ${base} requêtes avant la fenêtre ; mémoire en pause : test ${rss1.test} Kio, modules ${rss1.modules} Kio`);

      // 3. le client revient : une requête de city et une relecture du maire partent aussitôt
      const city0 = cheminsCity(gc).length;
      const maire0 = cheminsMaire(gc).length;
      const t2 = Date.now();
      const k2 = await client(port);
      await jusqua(() => cheminsCity(gc).length > city0 && cheminsMaire(gc).length > maire0 && gc.ouverts() === 1, 'reprise de city et du maire');
      t.diagnostic(`reprise : city et maire relisent ${Date.now() - t2} ms après le bonjour (${cheminsCity(gc).length - city0} requêtes city, ${cheminsMaire(gc).length - maire0} du maire)`);
      const rss2 = rssKio();
      t.diagnostic(`mémoire regardé : test ${rss2.test} Kio, modules ${rss2.modules} Kio ; crête du test ${(process.resourceUsage().maxRSS / 1024).toFixed(0)} Mio`);
      k2.ws.close();
      await k2.fermeture;
      await jusqua(() => !c.regarde() && gc.ouverts() === 0, 'de nouveau en pause');

      // 4. un message en file part sans client ouvert
      const soumis0 = gc.soumis.length;
      const r = (await c.registre.commande('maire.envoyer', { message: '/context' })) as { status?: string };
      assert.equal(r.status, 'en_file', 'le maire travaille : la commande attend dans la file du panneau');
      await jusqua(() => gc.ouverts() === 1, 'la file retient le suivi : le flux se rouvre sans client');
      crochet('attente'); // fin du tour
      await jusqua(() => gc.soumis.length === soumis0 + 1, 'le message en file part sans onglet ouvert');
      assert.equal((gc.soumis.at(-1)?.corps as { message?: string }).message, '/context');
      assert.ok(gc.vus.every((v) => v.startsWith('GET ') || v.endsWith('/submit')), 'GET seulement, sauf le submit attendu');
    } finally {
      await c.arreter();
      await gc.ferme();
      for (const [k, v] of Object.entries(ancien)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  });
});
