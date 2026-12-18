// Lecture des transcriptions des sessions par la source `etat` (gc-cockpit#40, serveur.ts) : recherche du fichier,
// lecture incrémentale bornée, repli sans journal, GET seulement, aucun chemin dans la vue. Transcriptions et sessions inventées.
import assert from 'node:assert/strict';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, test } from 'node:test';
import { BORNE_LECTURE, lireCity, lireTranscription, nouvelEtatSuivi, trouverTranscription } from '../serveur.ts';

const FIXTURE = join(import.meta.dirname, 'fixtures', 'journal.jsonl');
const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-journaux-'));
const racine = join(tmp, 'projets');
after(() => rmSync(tmp, { recursive: true, force: true }));

const T0 = Date.UTC(2026, 9, 24, 8, 0, 0);
const sec = (ms: number) => ms / 1000;
// Le dossier d'une transcription pour un dossier de travail : tout caractère non alphanumérique devient « - ».
const dossierDe = (workDir: string) => join(racine, workDir.replace(/[^A-Za-z0-9]/g, '-'));
const poser = (workDir: string, nom: string, depuis: string | null, mtime: number) => {
  mkdirSync(dossierDe(workDir), { recursive: true });
  const f = join(dossierDe(workDir), nom);
  if (depuis) copyFileSync(depuis, f);
  else writeFileSync(f, '');
  utimesSync(f, sec(mtime), sec(mtime));
  return f;
};
before(() => mkdirSync(racine, { recursive: true }));

const session = (id: string, o: Record<string, unknown> = {}) => ({
  id, alias: `rig/agent-${id}`, session_name: `agent-${id}`, template: 'worker', title: `agent ${id}`, running: true, provider: 'claude', activity: 'in-turn',
  work_dir: `/home/essai/${id}`, created_at: new Date(T0).toISOString(), active_bead: 'b-1', ...o,
});

async function avecCity(sessions: unknown[], f: (api: string, vus: string[]) => Promise<void>) {
  const vus: string[] = [];
  const reponses: Record<string, unknown> = {
    '/v0/city/essai/status': { name: 'essai', uptime_sec: 60, agents: { running: 1, total: 2 }, work: {} },
    '/v0/city/essai/sessions': { items: sessions },
    '/v0/city/essai/beads?status=in_progress': { items: [] },
    '/v0/city/essai/mail': { items: [] },
  };
  const srv = createServer((req, rep) => {
    vus.push(`${req.method} ${req.url}`);
    const r = reponses[req.url ?? ''];
    rep.writeHead(r ? 200 : 404, { 'content-type': 'application/json' }).end(JSON.stringify(r ?? {}));
  });
  await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok));
  try {
    await f(`http://127.0.0.1:${(srv.address() as AddressInfo).port}`, vus);
  } finally {
    srv.closeAllConnections();
    srv.close();
  }
}
const config = (api: string) => ({ api, city: 'essai', dashboard: '', journaux_dossier: racine });

describe('la transcription d\'une session', () => {
  test('le .jsonl le plus récent, modifié depuis le début de la session : un fichier plus ancien n\'est pas pris', async () => {
    const wd = '/home/essai/a';
    poser(wd, 'vieille.jsonl', FIXTURE, T0 - 3600_000);
    const bonne = poser(wd, 'bonne.jsonl', FIXTURE, T0 + 60_000);
    poser(wd, 'autre.jsonl', FIXTURE, T0 + 30_000);
    writeFileSync(join(dossierDe(wd), 'notes.txt'), 'pas un journal');
    assert.equal(await trouverTranscription(racine, wd, T0), bonne);
    assert.equal(await trouverTranscription(racine, wd, T0 + 120_000), null); // rien d'écrit depuis le début de la session
    assert.equal(await trouverTranscription(racine, '/home/essai/absent', T0), null);
  });
  test('un dossier qui sort de la racine par un lien est refusé', async () => {
    const dehors = join(tmp, 'dehors');
    mkdirSync(dehors);
    copyFileSync(FIXTURE, join(dehors, 'x.jsonl'));
    utimesSync(join(dehors, 'x.jsonl'), sec(T0 + 1000), sec(T0 + 1000));
    symlinkSync(dehors, dossierDe('/home/essai/lien'));
    assert.equal(await trouverTranscription(racine, '/home/essai/lien', T0), null);
  });
});

describe('lecture incrémentale bornée', () => {
  const ligneTexte = (n: number) => JSON.stringify({ type: 'assistant', timestamp: new Date(T0 + n * 1000).toISOString(), message: { content: [{ type: 'text', text: `Phrase numéro ${n}.` }] } }) + '\n';

  test('premier passage sur un gros fichier : au plus la borne, première ligne coupée écartée', async () => {
    const f = join(tmp, 'gros.jsonl');
    const remplissage = ligneTexte(1).repeat(Math.ceil((BORNE_LECTURE * 1.5) / ligneTexte(1).length));
    writeFileSync(f, remplissage + ligneTexte(99));
    const r = await lireTranscription(f, undefined);
    assert.ok(r.lus <= BORNE_LECTURE, `${r.lus} octets lus`);
    assert.equal(r.etat.journal.phrase?.texte, 'Phrase numéro 99.');
    assert.equal(r.etat.offset, Buffer.byteLength(remplissage + ligneTexte(99)));
  });
  test('passage suivant : seulement les octets ajoutés ; une ligne en cours d\'écriture attend le passage d\'après', async () => {
    const f = join(tmp, 'suite.jsonl');
    writeFileSync(f, ligneTexte(1) + ligneTexte(2));
    const a = await lireTranscription(f, undefined);
    assert.equal(a.etat.journal.phrase?.texte, 'Phrase numéro 2.');
    const entiere = ligneTexte(3);
    appendFileSync(f, entiere.slice(0, 40));
    const b = await lireTranscription(f, a.etat);
    assert.equal(b.lus, 40);
    assert.equal(b.etat.journal.phrase?.texte, 'Phrase numéro 2.', 'la ligne coupée n\'est pas lue');
    appendFileSync(f, entiere.slice(40));
    const c = await lireTranscription(f, b.etat);
    assert.equal(c.lus, Buffer.byteLength(entiere)); // relue entière
    assert.equal(c.etat.journal.phrase?.texte, 'Phrase numéro 3.');
    assert.equal((await lireTranscription(f, c.etat)).lus, 0);
  });
  test('retard de plus d\'une borne : état neuf sur le dernier morceau', async () => {
    const f = join(tmp, 'retard.jsonl');
    writeFileSync(f, ligneTexte(1));
    const a = await lireTranscription(f, undefined);
    appendFileSync(f, ligneTexte(5).repeat(Math.ceil((BORNE_LECTURE * 1.2) / ligneTexte(5).length)) + ligneTexte(7));
    const b = await lireTranscription(f, a.etat);
    assert.ok(b.lus <= BORNE_LECTURE);
    assert.notEqual(b.etat, a.etat);
    assert.equal(b.etat.journal.phrase?.texte, 'Phrase numéro 7.');
  });
  test('fichier rétréci ou autre fichier choisi : l\'état précédent (dont un arrière-plan ouvert) n\'est pas repris', async () => {
    const f = join(tmp, 'a.jsonl');
    copyFileSync(FIXTURE, f);
    const a = await lireTranscription(f, undefined);
    assert.equal(a.etat.journal.fond.size, 1);
    const autre = join(tmp, 'b.jsonl');
    writeFileSync(autre, ligneTexte(4));
    const b = await lireTranscription(autre, a.etat);
    assert.equal(b.etat.journal.fond.size, 0);
    assert.equal(b.etat.journal.phrase?.texte, 'Phrase numéro 4.');
    truncateSync(f, 10);
    const c = await lireTranscription(f, a.etat);
    assert.notEqual(c.etat, a.etat);
    assert.equal(c.etat.journal.fond.size, 0);
  });
});

describe('journal des sessions dans la vue de la city', () => {
  test('une session Claude Code a son suivi, sans chemin ; la source en garde la liste pour les chaînes', async () => {
    poser('/home/essai/s1', 'j.jsonl', FIXTURE, T0 + 1000);
    const suivi = nouvelEtatSuivi();
    await avecCity([session('s1', { work_dir: '/home/essai/s1' })], async (api, vus) => {
      const v = await lireCity(config(api), suivi);
      const s = v.sessions[0];
      assert.equal(s.suivi?.phrase?.texte, 'Je vérifie la CI avant de conclure.');
      assert.equal(s.suivi?.commande?.texte, 'Vérifier la CI');
      assert.deepEqual(s.suivi?.fond.map((f) => f.texte), ['Simulation longue']);
      assert.equal(s.suivi?.ecrit, T0 + 1000);
      const json = JSON.stringify(v);
      for (const jamais of ['SECRET', '/home/', 'work_dir', racine, '.jsonl', 'echo ']) assert.ok(!json.includes(jamais), jamais);
      assert.equal(suivi.sessions[0].journal?.commande?.texte, 'Vérifier la CI');
      assert.deepEqual([suivi.sessions[0].id, suivi.sessions[0].alias, suivi.sessions[0].active_bead], ['s1', 'rig/agent-s1', 'b-1']);
      assert.equal(vus.length, 4);
      assert.ok(vus.every((x) => x.startsWith('GET ')), vus.join(', '));
    });
  });
  test('autre fournisseur, activité absente (un dispatcher), session arrêtée : suivi null, même avec un .jsonl récent', async () => {
    for (const id of ['s2', 's3', 's4']) poser(`/home/essai/${id}`, 'j.jsonl', FIXTURE, T0 + 1000);
    await avecCity([session('s2', { provider: 'codex' }), session('s3', { activity: '' }), session('s4', { running: false })], async (api) => {
      const v = await lireCity(config(api), nouvelEtatSuivi());
      assert.deepEqual(v.sessions.map((s) => [s.id, s.suivi]), [['s2', null], ['s3', null]]);
    });
  });
  test('deux sessions vivantes dans le même dossier de travail : aucune n\'a de journal', async () => {
    poser('/home/essai/commun', 'j.jsonl', FIXTURE, T0 + 1000);
    await avecCity([session('c1', { work_dir: '/home/essai/commun' }), session('c2', { work_dir: '/home/essai/commun' })], async (api) => {
      const v = await lireCity(config(api), nouvelEtatSuivi());
      assert.deepEqual(v.sessions.map((s) => s.suivi), [null, null]);
    });
  });
  test('dossier des transcriptions absent, ou aucun suivi demandé : la vue reste celle de la city', async () => {
    poser('/home/essai/s5', 'j.jsonl', FIXTURE, T0 + 1000);
    await avecCity([session('s5', { work_dir: '/home/essai/s5' })], async (api) => {
      assert.equal((await lireCity({ ...config(api), journaux_dossier: join(tmp, 'nexiste-pas') }, nouvelEtatSuivi())).sessions[0].suivi, null);
      assert.equal((await lireCity(config(api))).sessions[0].suivi, null);
    });
  });
  test('un passage suivant ne relit que les octets ajoutés, et l\'état d\'une session partie est oublié', async () => {
    const f = poser('/home/essai/s6', 'j.jsonl', FIXTURE, T0 + 1000);
    const suivi = nouvelEtatSuivi();
    await avecCity([session('s6', { work_dir: '/home/essai/s6' })], async (api) => {
      await lireCity(config(api), suivi);
      const avant = suivi.transcriptions.get('s6')!;
      appendFileSync(f, JSON.stringify({ type: 'assistant', timestamp: new Date(T0 + 900_000).toISOString(), message: { content: [{ type: 'text', text: 'Tout est fini.' }] } }) + '\n');
      utimesSync(f, sec(T0 + 900_000), sec(T0 + 900_000)); // l'horloge de la machine d'essai n'est pas celle des sessions factices
      const v = await lireCity(config(api), suivi);
      assert.equal(suivi.transcriptions.get('s6'), avant, 'même état, poursuivi');
      assert.equal(v.sessions[0].suivi?.phrase?.texte, 'Tout est fini.');
    });
    await avecCity([], async (api) => {
      await lireCity(config(api), suivi);
      assert.equal(suivi.transcriptions.size, 0);
    });
  });
});
