// Interdits tirés de l'`acces` de chaque maire (#103) : de bout en bout, le vrai `demarrer` sur trois maires factices (faux Gas City,
// faux tmux passé par un script d'accès qui transmet son argv, comme `kubectl exec -i … --`). Le texte « en ce moment » de chaque maire
// perd les éléments de SON accès, comme mots entiers, et rien d'autre ; aucun élément d'accès ne sort ailleurs que dans le texte que
// le maire a lui-même écrit. Noms factices seulement. Jamais la session vivante d'un maire.
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, beforeEach, describe, it } from 'node:test';
import serveur from '../serveur.ts';
import { creerFauxGasCity, creerFauxTmux } from './fixtures-plusieurs.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-interdits-acces-'));
const tmux = creerFauxTmux(TMP);
// Accès qui transmet son argv tel quel : tout ce qui suit `--` est exécuté (le faux tmux, trouvé dans le PATH).
const ACCES = join(TMP, 'acces-passe');
writeFileSync(ACCES, '#!/bin/bash\nwhile [ "$1" != "--" ]; do shift; done; shift\nexec "$@"\n');
chmodSync(ACCES, 0o755);

const ancien: Record<string, string | undefined> = {};
before(() => {
  for (const [k, v] of Object.entries(tmux.env())) {
    ancien[k] = process.env[k];
    process.env[k] = v;
  }
});
after(() => {
  for (const [k, v] of Object.entries(ancien)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  rmSync(TMP, { recursive: true, force: true });
});
beforeEach(() => tmux.vider());

const NS = 'espace-projet-a';
const POD = 'pod-maire-1';
const HOTE = 'hote-maire-2';
const attendre = async (cond: () => boolean, quoi: string) => {
  for (const fin = performance.now() + 15_000; !cond(); await new Promise((r) => setTimeout(r, 50))) assert.ok(performance.now() < fin, `délai dépassé : ${quoi}`);
};

describe('un `acces` invalide refuse le chargement sans rien citer (BR-10)', () => {
  it('le message ne porte aucun élément de l’accès, le journal reste vide, aucun processus lancé', () => {
    const journal: string[] = [];
    const ac = new AbortController();
    const racine = join(TMP, 'refus');
    const maire = { id: 'maire-1', api: 'http://127.0.0.1:9', city: 'essai', modele: 'mayor-maire-1', tmux: tmux.socket('refus'), crochets: join(racine, 'c'), transcripts: join(racine, 't'), acces: [ACCES, '--namespace=espace-refuse-x', 'bash'] };
    const ctx = {
      nom: 'maire', config: {}, projets: [{ id: 'projet-a', nom: 'Projet A', maires: [maire], rigs: [], sources: [], racines: [] }], instance: { nom: 'essai', port: 0, etat: join(racine, 'etat'), theme: '' },
      publier: () => undefined, ajouter: () => undefined, vider: () => undefined, lire: () => undefined, commande: async () => undefined, adresse: (c: string) => `/document/${c}`,
      journal: (m: string) => void journal.push(m), signal: ac.signal,
    };
    assert.throws(() => serveur.demarrer(ctx as never), (e: Error) => {
      assert.match(e.message, /projet-a\/maire-1/);
      for (const v of ['espace-refuse-x', ACCES, 'bash']) assert.ok(!e.message.includes(v), `le message cite « ${v} »`);
      return true;
    });
    assert.deepEqual(journal, []);
    assert.deepEqual(tmux.journal(), []);
    ac.abort();
  });
});

describe('texte « en ce moment » : l’accès de chaque maire ne nettoie que son texte (#103, AC-4, AC-7, AC-8)', () => {
  const racine = join(TMP, 'liste');
  const ids = ['maire-1', 'maire-2', 'maire-3'] as const;
  const sid = (m: string) => `s-${m}`;
  let gc: Awaited<ReturnType<typeof creerFauxGasCity>>;
  const publie = new Map<string, unknown>();
  const journal: string[] = [];
  const ac = new AbortController();
  type Vue = { id: string; activite?: { genre: string; texte: string } };
  const liste = (): Vue[] => ((publie.get('maires') as { projets: { maires: Vue[] }[] } | undefined)?.projets ?? []).flatMap((p) => p.maires);
  const texte = (m: string) => liste().find((v) => v.id.endsWith(`/${m}`))?.activite?.texte;
  const cfg = (m: string, acces?: string[]) => ({
    id: m, api: gc.api, city: 'essai', modele: `mayor-${m}`, tmux: tmux.socket(m), crochets: join(racine, m, 'crochets'), transcripts: join(racine, m, 'projets'),
    historique: join(racine, m, 'historique.jsonl'), sessions: join(racine, m, 'sessions'), ...(acces ? { acces } : {}),
  });
  const question = (m: string, q: string) =>
    writeFileSync(join(racine, m, 'crochets', `question-${sid(m)}.json`), JSON.stringify({ id: `q-${m}`, ts: new Date().toISOString(), input: { questions: [{ question: q, header: '', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] } }));

  before(async () => {
    tmux.vider();
    gc = await creerFauxGasCity({ sessions: Object.fromEntries(ids.map((m) => [`mayor-${m}`, { id: sid(m) }])), racine: join(racine, 'city') });
    for (const m of ids) {
      mkdirSync(join(racine, m, 'crochets'), { recursive: true });
      mkdirSync(join(racine, m, 'projets'), { recursive: true });
      tmux.session(`mayor-${m}`, { gabarit: `mayor-${m}`, id: sid(m) });
      const t = join(racine, m, 'projets', 't.jsonl');
      writeFileSync(t, '');
      writeFileSync(join(racine, m, 'crochets', `etat-${sid(m)}.json`), JSON.stringify({ etat: 'repos', transcript: t }));
    }
    question('maire-1', `sur ${NS} et ${POD} avec ${HOTE} : exec option -n ?`);
    question('maire-2', `sur ${HOTE} et ${NS} ?`);
    question('maire-3', `sur ${NS}, ${POD} et ${HOTE} ?`);
    const projets = [
      { id: 'projet-a', nom: 'Projet A', maires: [cfg('maire-1', [ACCES, '--contexte', NS, `--namespace=${POD}`, '-n', 'exec', '--']), cfg('maire-2', [ACCES, '--contexte', HOTE, '--'])], rigs: [], sources: [], racines: [] },
      { id: 'projet-b', nom: 'Projet B', maires: [cfg('maire-3')], rigs: [], sources: [], racines: [] },
    ];
    const ctx = {
      nom: 'maire', config: {}, projets, instance: { nom: 'essai', port: 0, etat: join(racine, 'etat'), theme: '' },
      publier: (s: string, v: unknown) => void publie.set(s, v),
      ajouter: () => undefined, vider: () => undefined, lire: (s: string) => publie.get(s), commande: async () => undefined, adresse: (c: string) => `/document/${c}`,
      journal: (m: string) => void journal.push(m), signal: ac.signal,
    };
    serveur.demarrer(ctx as never);
  });
  after(async () => {
    ac.abort();
    await gc.ferme();
  });

  it('chaque maire efface les éléments de son accès, comme mots entiers, et rien d’autre', async () => {
    await attendre(() => ids.every((m) => texte(m) !== undefined), 'texte « en ce moment » des trois maires');
    assert.equal(texte('maire-1'), `sur … et … avec ${HOTE} : exec option -n ?`, 'son contexte et son espace partent ; « exec » et « -n » restent, le nom de l’autre maire aussi');
    assert.equal(texte('maire-2'), `sur … et ${NS} ?`, 'son hôte part ; l’espace de l’autre maire reste');
    assert.equal(texte('maire-3'), `sur ${NS}, ${POD} et ${HOTE} ?`, 'sans accès : texte intact');
  });

  it('aucun élément d’accès ne sort ailleurs que dans le texte écrit par le maire (journal, sujets, chemin d’accès)', () => {
    const tout = journal.join('\n');
    for (const v of [NS, POD, HOTE, ACCES]) assert.ok(!tout.includes(v), `le journal cite « ${v} »`);
    for (const [sujet, v] of publie) {
      const json = JSON.stringify(v);
      assert.ok(!json.includes(ACCES), `${sujet} porte le chemin de l’accès`);
      if (sujet === 'maires' || sujet.startsWith('etat.')) continue; // le texte écrit par le maire s'y lit déjà (état du panneau)
      for (const nom of [NS, POD, HOTE]) assert.ok(!json.includes(nom), `${sujet} porte « ${nom} »`);
    }
    const maires = JSON.stringify(publie.get('maires'));
    for (const motif of ['--contexte', '--namespace', 'acces']) assert.ok(!maires.includes(motif), `maire.maires porte « ${motif} »`);
  });
});
