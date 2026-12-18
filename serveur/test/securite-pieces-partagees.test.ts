// Recette de sécurité des pièces jointes d'un maire en pod (gc-cockpit#114, `maire` 0.21.3), À CÔTÉ de `securite.test.ts` (proche de sa borne de 120 s).
// Le VRAI module maire (`demarrer`, les commandes `piece_*` et `envoyer`), le faux Gas City et le faux tmux des essais du module. Noms factices :
// `projet-a/maire-1`…, dossiers `/partage/…` (vus du cockpit) et `/mnt/…` (vus du maire). Jamais de session vivante, jamais d'envoi à un vrai maire.
//   E-8 (a) un maire à `acces` sans clé : `piece_debut` et `envoyer` refusés par un texte fermé, avant tout appel ; rien d'écrit, rien de compté ;
//       (b) deux maires à clé étanches dans les deux sens ; (c) traversée ; (d) liens, en écriture et en lecture ; (e) chemins piégés absents de tout ce qui sort.
//   E-9 de bout en bout : le « maire » factice lit, sous son chemin à lui (un lien posé par l'essai), le fichier que cite la ligne remise.
// Un seul faux tmux à la fois : chaque `describe` démarre son instance et l'arrête. Aucun délai à battre : états observés, avec une borne.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import module from '../../modules/maire/serveur.ts';
import { PIECES_SANS_PARTAGE, separer } from '../../modules/maire/regles-pieces.ts';
import * as E from '../../modules/maire/test/fixtures-ecrans.ts';
import { creerFauxGasCity, creerFauxTmux, delaisArmes, type FauxGasCity, type FauxTmux } from '../../modules/maire/test/fixtures-plusieurs.ts';

const TMP = mkdtempSync(join(tmpdir(), 'securite-pieces-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const M3 = 'projet-a/maire-3';
const PIEGE_COCKPIT = '/partage/piege-cockpit';
const PIEGE_MAIRE = '/mnt/piege-maire';
const ID_INCONNU = '0123456789abcdef';
const NOTE = Buffer.from('contenu de la pièce factice\n');
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const attendre = async (ok: () => boolean, quoi: string, ms = 15_000): Promise<void> => {
  for (const fin = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < fin, `attente vaine : ${quoi}`);
};

type Json = Record<string, unknown>;
type Cmd = { traiter(a: unknown, c: unknown): Promise<unknown> };
interface Maire {
  id: string;
  acces?: boolean;
  pieces?: Json;
  session?: boolean; // faux : la ville ne connaît aucune session de ce maire (le refus doit venir AVANT toute attente de session)
}
interface Instance {
  racine: string;
  etat: string;
  tmux: FauxTmux;
  gc: FauxGasCity;
  publie: Map<string, unknown>;
  journal: string[];
  sorties: string[]; // tout ce que les commandes ont rendu (réponses et refus), en texte
  cmd(nom: string, args: Json): Promise<unknown>;
  essai(nom: string, args: Json): Promise<{ ok?: unknown; refus?: string }>;
  piece(maire: string | undefined, nom: string, contenu: Buffer, plus?: Json): Promise<{ id: string; jour: string; nom: string }>;
  arreter(): Promise<void>;
}

// Une instance d'essai : le vrai `demarrer` sur des maires factices, leur état dans `<racine>/etat`. `regarde` : le regard du
// cœur (#111), vrai par défaut ; faux, un maire sans session connue fait vraiment attendre `attendreSession` (10 s).
async function instance(nom: string, maires: Maire[], opts: { etat?: boolean; regarde?: () => boolean } = {}): Promise<Instance> {
  const racine = join(TMP, nom);
  mkdirSync(racine, { recursive: true });
  const tmux = creerFauxTmux(racine);
  const gc = await creerFauxGasCity({ sessions: Object.fromEntries(maires.filter((m) => m.session !== false).map((m) => [`mayor-${m.id}`, { id: `s-${m.id}` }])), racine: join(racine, 'city') });
  const acces = join(racine, 'acces-factice');
  writeFileSync(acces, '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done; shift\nexec "$@"\n');
  chmodSync(acces, 0o755);
  const home = join(racine, 'home');
  mkdirSync(home, { recursive: true });
  const ancien: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries({ ...tmux.env(), HOME: home, FAUX_LOAD_BUFFER_S: '0' })) {
    ancien[k] = process.env[k];
    process.env[k] = v;
  }
  tmux.lenteur(0);
  tmux.ecran(E.SAISIE);
  const cfg = (m: Maire) => {
    const base = join(racine, m.id);
    mkdirSync(join(base, 'crochets'), { recursive: true });
    mkdirSync(join(base, 'projets'), { recursive: true });
    const transcript = join(base, 'projets', 't.jsonl');
    writeFileSync(transcript, JSON.stringify({ uuid: `t-${m.id}`, type: 'assistant', timestamp: '2026-11-01T10:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'bonjour' }] } }) + '\n');
    if (m.session !== false) {
      writeFileSync(join(base, 'crochets', `etat-s-${m.id}.json`), JSON.stringify({ etat: 'repos', transcript }));
      tmux.session(`mayor-${m.id}`, { gabarit: `mayor-${m.id}`, id: `s-${m.id}` });
    }
    return {
      id: m.id, api: gc.api, city: 'essai', modele: `mayor-${m.id}`, tmux: tmux.socket(m.id), crochets: join(base, 'crochets'), transcripts: join(base, 'projets'),
      historique: join(base, 'h.jsonl'), sessions: join(base, 's'), ...(m.acces ? { acces: [acces, '--'] } : {}), ...(m.pieces ? { pieces: m.pieces } : {}),
    };
  };
  const etat = opts.etat === false ? '' : join(racine, 'etat');
  const publie = new Map<string, unknown>();
  const journal: string[] = [];
  const sorties: string[] = [];
  const arret = new AbortController();
  const ctx = {
    nom: 'maire', config: {}, projets: [{ id: 'projet-a', nom: 'Projet A', maires: maires.map(cfg), rigs: [], sources: [], racines: [] }], instance: { nom: 'essai', port: 0, etat, theme: '' },
    publier: (s: string, v: unknown) => void publie.set(s, JSON.parse(JSON.stringify(v))), ajouter: () => undefined, vider: () => undefined, lire: (s: string) => publie.get(s),
    commande: async () => undefined, adresse: (c: string) => `/cadre/maire/${c}?sig=factice`, journal: (s: string) => void journal.push(s), signal: arret.signal,
    regarde: opts.regarde ?? (() => true),
  };
  module.demarrer(ctx as never);
  await attendre(() => maires.filter((m) => m.session !== false).every((m) => (publie.get(`etat.projet-a.${m.id}`) as Json | undefined)?.sid === `s-${m.id}`), 'sessions suivies');
  const commandes = module.commandes as unknown as Record<string, Cmd>;
  const cmd = async (n: string, a: Json) => commandes[n]!.traiter(a, ctx);
  const essai = async (n: string, a: Json) => {
    try {
      const ok = await cmd(n, a);
      sorties.push(JSON.stringify(ok) ?? '');
      return { ok };
    } catch (e) {
      sorties.push((e as Error).message);
      return { refus: (e as Error).message };
    }
  };
  const piece = async (maire: string | undefined, nom: string, contenu: Buffer, plus: Json = {}) => {
    const d = (await cmd('piece_debut', { nom, type: nom.endsWith('.png') ? 'image/png' : 'text/plain', taille: contenu.length, ...(maire ? { maire } : {}), ...plus })) as { id: string; nom: string };
    await cmd('piece_morceau', { id: d.id, rang: 0, donnees: contenu.toString('base64') });
    const f = (await cmd('piece_fin', { id: d.id, sha256: sha(contenu) })) as { jour: string };
    return { id: d.id, nom: d.nom, jour: f.jour };
  };
  return {
    racine, etat, tmux, gc, publie, journal, sorties, cmd, essai, piece,
    arreter: async () => {
      arret.abort();
      await new Promise((r) => setTimeout(r, 200));
      await gc.ferme();
      for (const [k, v] of Object.entries(ancien)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    },
  };
}
const ecritures = (i: Instance) => i.tmux.journal().filter((c) => ['send-keys', 'paste-buffer', 'load-buffer'].includes(c[0] as string)).length;
const fichiers = (d: string): string[] => (existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : []);
const FERME = `503 ${PIECES_SANS_PARTAGE}`;

describe('E-8 (a) : un maire à `acces` sans clé ne reçoit aucune pièce, refusé avant tout appel (REQ-005, AC-6)', () => {
  it('piece_debut et envoyer de maire-1 : texte fermé, rien d’écrit ni de compté, aucune écriture vers la ville ni tmux', async () => {
    const i = await instance('a', [{ id: 'maire-1', acces: true }, { id: 'maire-2' }]);
    try {
      const soumis = i.gc.soumis.length;
      const avant = ecritures(i);
      const r = await i.essai('piece_debut', { nom: 'note.txt', type: 'text/plain', taille: NOTE.length, maire: M1 });
      assert.equal(r.refus, FERME);
      assert.equal(existsSync(join(i.etat, 'pieces')), false, '`<état>/pieces` n’a même pas été créé');
      for (let k = 0; k < 12; k++) assert.equal((await i.essai('piece_debut', { nom: `n${k}.txt`, type: 'text/plain', taille: 3, maire: M1 })).refus, FERME, 'les refus ne comptent pas dans les bornes (10 pièces)');
      const e = await i.essai('envoyer', { message: 'bonjour', pieces: [ID_INCONNU], maire: M1 });
      assert.equal(e.refus, FERME);
      assert.equal(i.gc.soumis.length, soumis, 'aucun `submit` vers la ville');
      assert.equal(ecritures(i), avant, 'aucune écriture tmux (collage, touche, tampon)');
    } finally {
      await i.arreter();
    }
  });

  it('le refus précède l’attente de session et toute lecture : un maire que la ville ne connaît pas reçoit le texte fermé, tout de suite', async (t) => {
    // Le démarrage reste regardé (l'attente de la session de maire-2 est valable) ; on retire ensuite le regard : maire-1, sans
    // session connue, ferait vraiment attendre `attendreSession` (minuteur `sessionMs` = 10 000 ms) si la garde des pièces passait
    // après elle. C'est ce minuteur que `delaisArmes` doit ne jamais voir : le refus vient avant toute attente, sans mesurer de durée.
    let regarde = true;
    const i = await instance('a-sans-session', [{ id: 'maire-1', acces: true, session: false }, { id: 'maire-2' }], { regarde: () => regarde });
    try {
      regarde = false;
      const delais = delaisArmes(t);
      const e = await i.essai('envoyer', { message: 'bonjour', pieces: [ID_INCONNU], maire: M1 });
      assert.equal(e.refus, FERME);
      assert.ok(!delais.includes(10_000), 'refus immédiat : l’attente de la première lecture de session (10 s) n’est jamais armée');
    } finally {
      await i.arreter();
    }
  });

  it('maire-1 cite une pièce de maire-2 (local) : le même refus ; la pièce n’est pas réservée ; l’envoi de maire-2 réussit ensuite', async () => {
    const i = await instance('a-croise', [{ id: 'maire-1', acces: true }, { id: 'maire-2' }]);
    try {
      const p = await i.piece(M2, 'note.txt', NOTE);
      const e = await i.essai('envoyer', { message: 'voici', pieces: [p.id], maire: M1 });
      assert.equal(e.refus, FERME);
      const ok = await i.essai('envoyer', { message: 'voici la note', pieces: [p.id], maire: M2 });
      assert.ok(ok.ok, JSON.stringify(ok));
      await attendre(() => i.gc.soumis.length >= 1, 'message remis à maire-2');
      const corps = (i.gc.soumis[0] as { sid: string; corps: { message: string } });
      assert.equal(corps.sid, 's-maire-2');
      assert.match(corps.corps.message, /note\.txt/);
    } finally {
      await i.arreter();
    }
  });

  it('une instance sans maire ni `acces` ni clé reste l’instance locale d’avant : `piece_debut` sans `maire` marche, même avec plusieurs maires', async () => {
    const i = await instance('a-locale', [{ id: 'maire-1' }, { id: 'maire-2' }]);
    try {
      const p = await i.piece(undefined, 'note.txt', NOTE);
      assert.ok(existsSync(join(i.etat, 'pieces', p.jour)));
      assert.equal((await i.essai('piece_debut', { nom: 'a.txt', type: 'text/plain', taille: 3, maire: 'projet-a/maire-9' })).refus, '404 maire inconnu');
    } finally {
      await i.arreter();
    }
  });
});

describe('E-8 (b), (c), (e) : deux maires à clé, étanches dans les deux sens (REQ-010, REQ-011, REQ-014, AC-11, AC-15)', () => {
  it('écriture, envoi, adresse et document ne passent jamais d’un maire à l’autre ; rien du cockpit ni du maire ne sort que dans le texte remis', async () => {
    const base = join(TMP, 'b');
    const dossier = (m: string) => join(base, 'partage', m);
    mkdirSync(dossier('maire-1'), { recursive: true });
    mkdirSync(dossier('maire-2'), { recursive: true });
    // Les chemins « piégés » sont les noms des dossiers eux-mêmes : s'ils sortaient quelque part, la recherche les trouverait.
    const cle = (m: string, vu: string) => ({ dossier: dossier(m), chez_le_maire: vu });
    const i = await instance('b', [{ id: 'maire-1', pieces: cle('maire-1', `${PIEGE_MAIRE}/maire-1`) }, { id: 'maire-2', pieces: cle('maire-2', `${PIEGE_MAIRE}/maire-2`) }, { id: 'maire-3' }]);
    try {
      const un = await i.piece(M1, 'note.txt', NOTE);
      const deux = await i.piece(M2, 'note.txt', Buffer.from('autre contenu\n'));
      assert.equal(readFileSync(join(dossier('maire-1'), 'pieces', un.jour, `${un.id}-note.txt`), 'utf8'), NOTE.toString());
      assert.deepEqual(fichiers(join(i.etat, 'pieces')), [], 'rien dans `<état>/pieces`');
      // adresses : chacune dans son dossier ; l'identifiant de l'autre = la même 404 qu'un identifiant inconnu
      const a1 = (await i.cmd('piece_adresse', { id: un.id, jour: un.jour, maire: M1 })) as { adresse: string };
      assert.match(a1.adresse, new RegExp(`^/cadre/maire/pieces/projet-a\\.maire-1/${un.jour}/${un.id}`));
      const croise = await i.essai('piece_adresse', { id: deux.id, jour: deux.jour, maire: M1 });
      const inconnu = await i.essai('piece_adresse', { id: ID_INCONNU, jour: un.jour, maire: M1 });
      assert.equal(croise.refus, '404 pièce introuvable');
      assert.deepEqual(croise, inconnu, 'même refus pour une pièce d’un autre maire et pour une pièce inconnue');
      assert.equal((await i.essai('piece_adresse', { id: un.id, jour: un.jour, maire: M2 })).refus, '404 pièce introuvable');
      assert.equal((await i.essai('piece_adresse', { id: un.id, jour: un.jour, maire: M3 })).refus, '404 pièce introuvable', 'un maire sans clé : le rangement d’instance, où elle n’est pas');
      // documents : l'adresse signée de maire-1 ne sert jamais un fichier de maire-2
      const doc = async (c: string) => module.document?.(c);
      assert.deepEqual((await doc(`pieces/projet-a.maire-1/${un.jour}/${un.id}`))?.corps, NOTE);
      assert.equal(await doc(`pieces/projet-a.maire-1/${deux.jour}/${deux.id}`), null);
      assert.equal(await doc(`pieces/projet-a.maire-2/${un.jour}/${un.id}`), null);
      assert.equal(await doc(`pieces/${un.jour}/${un.id}`), null, 'l’adresse d’instance ne sert pas un fichier d’un dossier partagé');
      assert.equal(await doc(`pieces/projet-a.maire-3/${un.jour}/${un.id}`), null, 'un maire sans clé n’a pas d’adresse propre');
      assert.equal(await doc(`pieces/projet-a.maire-9/${un.jour}/${un.id}`), null);
      // envoi : chacun ne cite que les siennes, la 404 d'une pièce étrangère est celle d'une pièce inconnue, et rien n'est réservé par ce refus
      const e1 = await i.essai('envoyer', { message: 'a', pieces: [deux.id], maire: M1 });
      const inc = await i.essai('envoyer', { message: 'a', pieces: [ID_INCONNU], maire: M1 });
      assert.equal(e1.refus, '404 pièce inconnue ou inachevée');
      assert.deepEqual(e1, inc);
      assert.equal((await i.essai('envoyer', { message: 'a', pieces: [un.id], maire: M3 })).refus, '404 pièce inconnue ou inachevée');
      const ok1 = await i.essai('envoyer', { message: 'pour le premier', pieces: [un.id], maire: M1 });
      const ok2 = await i.essai('envoyer', { message: 'pour le second', pieces: [deux.id], maire: M2 });
      assert.ok(ok1.ok && ok2.ok);
      await attendre(() => i.gc.soumis.length >= 2, 'deux messages remis');
      const msg = (sid: string) => (i.gc.soumis.find((s) => (s as { sid: string }).sid === sid) as { corps: { message: string } }).corps.message;
      assert.ok(msg('s-maire-1').includes(`${PIEGE_MAIRE}/maire-1/pieces/${un.jour}/${un.id}-note.txt`));
      assert.ok(msg('s-maire-2').includes(`${PIEGE_MAIRE}/maire-2/pieces/${deux.jour}/${deux.id}-note.txt`));
      assert.ok(!msg('s-maire-1').includes('maire-2') && !msg('s-maire-2').includes('maire-1'), 'aucun chemin de l’autre maire dans un message');
      assert.ok(!msg('s-maire-1').includes(base) && !msg('s-maire-2').includes(base), 'aucun chemin du cockpit dans un message');
      // (e) rien d'autre ne porte un chemin : états publiés, journal, réponses et refus, adresses
      const tout = [...i.sorties, ...i.journal, JSON.stringify([...i.publie]), a1.adresse].join('\n');
      for (const interdit of [base, 'partage/maire-1', 'partage/maire-2', PIEGE_MAIRE, '/mnt/piege-maire']) assert.ok(!tout.includes(interdit), `« ${interdit} » ne sort ni dans les états, ni dans le journal, ni dans les réponses`);
    } finally {
      await i.arreter();
    }
  });

  it('(c) traversée : `maire` forgé, `jour` forgé, nom `../../x.png` nettoyé et écrit dans le jour', async () => {
    const base = join(TMP, 'c');
    const racine = join(base, 'partage', 'maire-1');
    mkdirSync(racine, { recursive: true });
    const i = await instance('c', [{ id: 'maire-1', pieces: { dossier: racine, chez_le_maire: `${PIEGE_MAIRE}/maire-1` } }, { id: 'maire-2' }]);
    try {
      for (const maire of ['../maire-2', 'projet-a/maire-1/../maire-2', 'projet-a/../../etc', '', 'projet-a/maire-9']) {
        assert.equal((await i.essai('piece_debut', { nom: 'a.txt', type: 'text/plain', taille: 3, maire })).refus, '404 maire inconnu', JSON.stringify(maire));
        assert.equal((await i.essai('piece_adresse', { id: ID_INCONNU, jour: '2026-12-15', maire })).refus, '404 maire inconnu', JSON.stringify(maire));
      }
      assert.deepEqual(fichiers(join(base, 'partage')), [], 'aucun refus n’a écrit quoi que ce soit dans le volume');
      for (const jour of ['../..', '2026-12-15/../x', '..', '2026-12-15\n']) assert.equal((await i.essai('piece_adresse', { id: ID_INCONNU, jour, maire: M1 })).refus, '404 pièce introuvable', jour);
      const p = await i.piece(M1, '../../x.png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 7)]));
      assert.equal(p.nom, 'x.png');
      assert.deepEqual(fichiers(join(base, 'partage')).map((f) => f.slice(base.length)), [`/partage/maire-1/pieces/${p.jour}/${p.id}-x.png`]);
    } finally {
      await i.arreter();
    }
  });

  it('clé fautive ou dossiers qui se recoupent : le module ne se charge pas (`..`, égaux, imbriqués) et le refus ne cite aucun chemin', () => {
    const ctx = (maires: Json[]) => ({ nom: 'maire', config: {}, projets: [{ id: 'projet-a', nom: 'A', maires, rigs: [], sources: [], racines: [] }], instance: { nom: 'essai', port: 0, etat: join(TMP, 'refus-etat'), theme: '' }, publier: () => undefined, ajouter: () => undefined, vider: () => undefined, lire: () => undefined, commande: async () => undefined, adresse: () => '', journal: () => undefined, signal: new AbortController().signal }) as never;
    const m = (id: string, pieces: unknown) => ({ id, api: 'http://127.0.0.1:9', city: 'essai', modele: 'm', tmux: '/nul', crochets: '/nul', transcripts: '/nul', pieces });
    for (const maires of [
      [m('maire-1', { dossier: `${PIEGE_COCKPIT}/../x`, chez_le_maire: PIEGE_MAIRE })],
      [m('maire-1', { dossier: PIEGE_COCKPIT, chez_le_maire: PIEGE_MAIRE }), m('maire-2', { dossier: PIEGE_COCKPIT, chez_le_maire: PIEGE_MAIRE })],
      [m('maire-1', { dossier: PIEGE_COCKPIT, chez_le_maire: PIEGE_MAIRE }), m('maire-2', { dossier: `${PIEGE_COCKPIT}/sous`, chez_le_maire: PIEGE_MAIRE })],
    ]) assert.throws(() => module.demarrer(ctx(maires)), (e: Error) => !e.message.includes('piege') && !e.message.includes('/partage'));
  });
});

describe('E-8 (d) : aucun lien suivi, en écriture et en lecture (REQ-011, TS-5, AC-12)', () => {
  it('par les commandes : `pieces/` ou le jour remplacés par un lien → 503, rien écrit à la cible ; un fichier final remplacé → pas d’adresse, pas de document', async () => {
    const base = join(TMP, 'd');
    const racine = join(base, 'partage', 'maire-1');
    mkdirSync(racine, { recursive: true });
    const i = await instance('d', [{ id: 'maire-1', pieces: { dossier: racine, chez_le_maire: `${PIEGE_MAIRE}/maire-1` } }, { id: 'maire-2' }]);
    try {
      const p = await i.piece(M1, 'note.txt', NOTE);
      const cible = join(base, 'ailleurs');
      mkdirSync(cible);
      chmodSync(cible, 0o700); // exactement le mode voulu : seul le `lstat` du dossier protège
      // écriture : le jour remplacé par un lien
      rmSync(join(racine, 'pieces', p.jour), { recursive: true });
      symlinkSync(cible, join(racine, 'pieces', p.jour));
      assert.equal((await i.essai('piece_debut', { nom: 'b.txt', type: 'text/plain', taille: 3, maire: M1 })).refus, '503 dossier des pièces inaccessible');
      assert.deepEqual(readdirSync(cible), []);
      // écriture : `pieces/` lui-même remplacé par un lien
      rmSync(join(racine, 'pieces'), { recursive: true });
      symlinkSync(cible, join(racine, 'pieces'));
      assert.equal((await i.essai('piece_debut', { nom: 'b.txt', type: 'text/plain', taille: 3, maire: M1 })).refus, '503 dossier des pièces inaccessible');
      assert.deepEqual(readdirSync(cible), []);
      rmSync(join(racine, 'pieces'));
      // lecture : un fichier final remplacé par un lien vers un secret du cockpit
      const q = await i.piece(M1, 'autre.txt', NOTE);
      const secret = join(base, 'secret-cockpit.txt');
      writeFileSync(secret, 'secret du cockpit');
      const final = join(racine, 'pieces', q.jour, `${q.id}-autre.txt`);
      rmSync(final);
      symlinkSync(secret, final);
      assert.equal((await i.essai('piece_adresse', { id: q.id, jour: q.jour, maire: M1 })).refus, '404 pièce introuvable');
      assert.equal(await module.document?.(`pieces/projet-a.maire-1/${q.jour}/${q.id}`), null);
      // envoi d'une pièce dont le fichier final est devenu un lien : la pièce citée ne sort pas son contenu (la ligne ne porte que le chemin du maire)
      assert.ok(!i.sorties.join('\n').includes('secret du cockpit'));
    } finally {
      await i.arreter();
    }
  });
});

describe('E-9 : de bout en bout, le « maire » factice lit le fichier sous son chemin (REQ-003, REQ-016, AC-4)', () => {
  it('dossier = <tmp>/partage/maire-1, chez_le_maire = <tmp>/vu/maire-1 (lien posé par l’essai) : le fichier lu est identique octet pour octet', async () => {
    const base = join(TMP, 'e9');
    const dossier = join(base, 'partage', 'maire-1');
    const vu = join(base, 'vu', 'maire-1');
    mkdirSync(dossier, { recursive: true });
    mkdirSync(join(base, 'vu'), { recursive: true });
    symlinkSync(dossier, vu); // ce que le maire voit : le même dossier, sous un autre chemin
    const i = await instance('e9', [{ id: 'maire-1', pieces: { dossier, chez_le_maire: vu } }]);
    try {
      const contenu = Buffer.concat([Buffer.from('première ligne\n'), Buffer.from([0, 1, 2, 250, 251]), Buffer.from('fin\n')]);
      const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(300, 9)]);
      const t = await i.piece(M1, 'note.txt', Buffer.from('un texte sans octet nul\n'));
      const im = await i.piece(M1, 'capture.png', png);
      const r = await i.essai('envoyer', { message: 'voici deux pièces', pieces: [t.id, im.id], maire: M1 });
      assert.ok(r.ok, JSON.stringify(r));
      await attendre(() => i.gc.soumis.length >= 1, 'message remis');
      const message = (i.gc.soumis[0] as { corps: { message: string } }).corps.message;
      assert.ok(!message.includes(dossier), 'le chemin du cockpit n’est pas dans le message');
      const { texte, pieces } = separer(message);
      assert.equal(texte, 'voici deux pièces');
      assert.equal(pieces.length, 2);
      // le « maire » lit ce que la ligne désigne
      assert.ok(pieces[0]!.chemin.startsWith(`${vu}/pieces/`), pieces[0]!.chemin);
      assert.deepEqual(readFileSync(pieces[0]!.chemin), Buffer.from('un texte sans octet nul\n'));
      assert.deepEqual(readFileSync(pieces[1]!.chemin), png);
      void contenu;
      // l'image se sert aussi à une adresse signée de son maire
      const adr = (await i.cmd('piece_adresse', { id: im.id, jour: im.jour, maire: M1 })) as { adresse: string };
      assert.ok(adr.adresse.includes(`pieces/projet-a.maire-1/${im.jour}/${im.id}`));
      assert.equal((await module.document?.(`pieces/projet-a.maire-1/${im.jour}/${im.id}`))?.type, 'image/png');
    } finally {
      await i.arreter();
    }
  });

  it('un maire seul à clé, sans `<état>` : la pièce part avec son chemin chez le maire', async () => {
    const base = join(TMP, 'e9-seul');
    const dossier = join(base, 'partage', 'maire-1');
    mkdirSync(dossier, { recursive: true });
    const i = await instance('e9-seul', [{ id: 'maire-1', pieces: { dossier, chez_le_maire: '/mnt/pieces' } }], { etat: false });
    try {
      const p = await i.piece(undefined, 'note.txt', NOTE); // pas de champ `maire` : le maire unique
      const r = await i.essai('envoyer', { message: 'voici', pieces: [p.id] });
      assert.ok(r.ok, JSON.stringify(r));
      await attendre(() => i.gc.soumis.length >= 1, 'message remis');
      const { pieces } = separer((i.gc.soumis[0] as { corps: { message: string } }).corps.message);
      assert.equal(pieces[0]?.chemin, `/mnt/pieces/pieces/${p.jour}/${p.id}-note.txt`);
    } finally {
      await i.arreter();
    }
  });
});
