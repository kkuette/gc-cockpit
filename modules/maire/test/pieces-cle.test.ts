// La clé `pieces` par maire (#114, `maire` 0.21.3) : lecture et refus (E-1), recoupements au chargement et chemins interdits (E-2).
// Noms factices : `projet-a/maire-1`, `maire-2`, dossiers `/partage/…`, `/mnt/…`. Un seul faux Gas City et un seul faux tmux à la fois.
//   E-1 `lirePieces` : trois formes de config, chaque refus de REQ-002, valeur piégée absente de chaque texte, le constructeur de `Maire` lève
//   E-2 `demarrer` : dossiers égaux ou imbriqués, confondus avec `<état>/pieces` ; les deux chemins de la clé ne sortent pas dans « en ce moment ».
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { lirePieces, Maire, type ConfigMaire } from '../maire.ts';
import { PIECES_SANS_PARTAGE } from '../regles-pieces.ts';
import serveur from '../serveur.ts';
import * as E from './fixtures-ecrans.ts';
import { creerFauxGasCity, creerFauxTmux } from './fixtures-plusieurs.ts';

const PIEGE = '/partage/pod-piege-x9';
const SORTIE = { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined };
const config = (plus: Partial<ConfigMaire> = {}): ConfigMaire => ({ api: 'http://127.0.0.1:9', city: 'essai', modele: 'mayor', tmux: '/inexistant', crochets: '/inexistant', transcripts: '/inexistant', ...plus });
const BONNE = { dossier: '/partage/maire-1', chez_le_maire: '/mnt/pieces' };

describe('E-1 : `lirePieces`, la clé et ses trois formes de config (REQ-001)', () => {
  it('absente : `null` ; valide : chemins normalisés, lecture par défaut `proprietaire`', () => {
    assert.equal(lirePieces(undefined), null);
    assert.deepEqual(lirePieces(BONNE), { dossier: '/partage/maire-1', chezLeMaire: '/mnt/pieces', lecture: 'proprietaire' });
    assert.deepEqual(lirePieces({ ...BONNE, lecture: 'groupe' }), { dossier: '/partage/maire-1', chezLeMaire: '/mnt/pieces', lecture: 'groupe' });
    assert.deepEqual(lirePieces({ dossier: '/partage//maire-1/./', chez_le_maire: '/mnt/pieces///' }), { dossier: '/partage/maire-1', chezLeMaire: '/mnt/pieces', lecture: 'proprietaire' });
  });

  it('trois formes de config : maire historique, maire seul, maire de `projets` (le nom du refus change, la lecture non)', () => {
    for (const identite of [undefined, 'principal/maire', 'projet-a/maire-1']) {
      const opts = identite === undefined ? {} : { identite };
      const m = new Maire(config({ pieces: BONNE }), SORTIE, '', undefined, opts);
      assert.deepEqual(m.piecesPartagees, { dossier: '/partage/maire-1', chezLeMaire: '/mnt/pieces', lecture: 'proprietaire' });
      assert.equal(m.modePieces(), 'partage');
      m.garderPieces(); // ne lève pas
      m.fermerLiaison();
      const sans = new Maire(config(), SORTIE, '', undefined, opts);
      assert.equal(sans.piecesPartagees, null);
      assert.equal(sans.modePieces(), 'local');
      sans.garderPieces();
      sans.fermerLiaison();
    }
  });

  it('`acces` non vide sans clé : mode `refus`, texte fermé 503 ; avec la clé : `partage`, rien ne lève', () => {
    const acces = ['/usr/bin/acces-factice', '--'];
    const refus = new Maire(config({ acces }), SORTIE, '', undefined, { identite: 'projet-a/maire-1' });
    assert.equal(refus.modePieces(), 'refus');
    assert.throws(() => refus.garderPieces(), (e: Error) => e.message === `503 ${PIECES_SANS_PARTAGE}` && !/maire-1|pieces|dossier partagé n’est pas|\/usr/.test(e.message.replace(PIECES_SANS_PARTAGE, '')));
    refus.fermerLiaison();
    const partage = new Maire(config({ acces, pieces: BONNE }), SORTIE, '', undefined, { identite: 'projet-a/maire-1' });
    assert.equal(partage.modePieces(), 'partage');
    partage.garderPieces();
    partage.fermerLiaison();
  });

  it('le texte fermé ne nomme ni maire, ni clé, ni chemin', () => {
    assert.ok(!/projet-a|maire-1|\/(partage|mnt|usr)/.test(PIECES_SANS_PARTAGE));
    assert.ok(!PIECES_SANS_PARTAGE.includes('pieces:'), 'pas la forme de la clé');
  });
});

describe('E-1 : chaque refus de REQ-002, valeur piégée jamais recopiée', () => {
  const grand = `/partage/${'x'.repeat(4100)}`;
  const mauvais: [string, unknown][] = [
    ['une chaîne', PIEGE],
    ['un nombre', 12],
    ['null', null],
    ['une liste', [PIEGE]],
    ['un booléen', true],
    ['un champ hors liste', { ...BONNE, [`intrus-${PIEGE}`]: PIEGE }],
    ['dossier manquant', { chez_le_maire: PIEGE }],
    ['chez_le_maire manquant', { dossier: PIEGE }],
    ['dossier pas une chaîne', { dossier: 5, chez_le_maire: PIEGE }],
    ['chez_le_maire pas une chaîne', { dossier: PIEGE, chez_le_maire: ['/mnt/x'] }],
    ['dossier vide', { dossier: '', chez_le_maire: PIEGE }],
    ['chez_le_maire vide', { dossier: PIEGE, chez_le_maire: '' }],
    ['dossier de plus de 4096 caractères', { dossier: grand, chez_le_maire: PIEGE }],
    ['dossier relatif', { dossier: `partage/${PIEGE}`, chez_le_maire: '/mnt/x' }],
    ['chez_le_maire relatif', { dossier: PIEGE, chez_le_maire: 'mnt/x' }],
    ['segment .. dans dossier', { dossier: `${PIEGE}/../autre`, chez_le_maire: '/mnt/x' }],
    ['segment .. dans chez_le_maire', { dossier: PIEGE, chez_le_maire: '/mnt/../x' }],
    ['segment .. final', { dossier: `${PIEGE}/..`, chez_le_maire: '/mnt/x' }],
    ['NUL dans dossier', { dossier: `${PIEGE}\u0000/x`, chez_le_maire: '/mnt/x' }],
    ['saut de ligne dans chez_le_maire', { dossier: PIEGE, chez_le_maire: '/mnt/x\n/y' }],
    ['caractère de mise en forme (inversion de sens)', { dossier: `${PIEGE}‮`, chez_le_maire: '/mnt/x' }],
    ['caractère de contrôle C1', { dossier: `${PIEGE}\u0085`, chez_le_maire: '/mnt/x' }],
    ['racine du système', { dossier: '/', chez_le_maire: '/mnt/x' }],
    ['lecture hors liste', { ...BONNE, lecture: `tous-${PIEGE}` }],
    ['lecture pas une chaîne', { ...BONNE, lecture: true }],
  ];
  for (const [cas, valeur] of mauvais) {
    it(`refus : ${cas}`, () => {
      const sansPiege = (e: Error) => !e.message.includes('piege') && !e.message.includes('pod-') && !e.message.includes('/mnt/') && !e.message.includes('/partage');
      assert.throws(() => lirePieces(valeur), (e: Error) => /^`maire\.pieces` /.test(e.message) && sansPiege(e));
      assert.throws(() => new Maire(config({ pieces: valeur }), SORTIE), (e: Error) => /^`maire\.pieces` /.test(e.message) && sansPiege(e));
      assert.throws(
        () => new Maire(config({ pieces: valeur }), SORTIE, '', undefined, { identite: 'projet-a/maire-1' }),
        (e: Error) => /^`pieces` du maire projet-a\/maire-1 /.test(e.message) && sansPiege(e),
      );
    });
  }

  it('le refus d’un champ hors liste nomme les champs attendus, jamais le champ reçu', () => {
    assert.throws(() => lirePieces({ ...BONNE, intrus: 1 }), (e: Error) => e.message === '`maire.pieces` ne porte que les champs dossier, chez_le_maire, lecture' && !e.message.includes('intrus'));
  });
});

// ── E-2 : `demarrer` ─────────────────────────────────────────────────────────────────────────────
const TMP = mkdtempSync(join(tmpdir(), 'maire-pieces-cle-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const entreeMaire = (m: string, plus: Record<string, unknown> = {}) => ({
  id: m, api: 'http://127.0.0.1:9', city: 'essai', modele: `mayor-${m}`, tmux: join(TMP, `${m}.sock`), crochets: join(TMP, m, 'crochets'), transcripts: join(TMP, m, 'projets'),
  historique: join(TMP, m, 'h.jsonl'), sessions: join(TMP, m, 's'), ...plus,
});
const contexte = (maires: Record<string, unknown>[], etat: string, journal: string[] = []) =>
  ({
    nom: 'maire', config: {}, projets: [{ id: 'projet-a', nom: 'Projet A', maires, rigs: [], sources: [], racines: [] }], instance: { nom: 'essai', port: 0, etat, theme: '' },
    publier: () => undefined, ajouter: () => undefined, vider: () => undefined, lire: () => undefined, commande: async () => undefined, adresse: () => '',
    journal: (s: string) => void journal.push(s), signal: new AbortController().signal,
  }) as never;

describe('E-2 : recoupements au chargement (REQ-002, TS-6)', () => {
  const etat = join(TMP, 'etat-recoupements');
  const refuse = (maires: Record<string, unknown>[], attendu: RegExp, etatDe = etat) =>
    assert.throws(() => serveur.demarrer(contexte(maires, etatDe)), (e: Error) => attendu.test(e.message) && !/\/partage|\/mnt|\/tmp|piege/.test(e.message));
  const cle = (dossier: string, chez = '/mnt/pieces') => ({ pieces: { dossier, chez_le_maire: chez } });

  it('deux maires au même dossier : refusé, texte avec les deux identités, sans chemin', () => {
    refuse([entreeMaire('maire-1', cle('/partage/piege-a')), entreeMaire('maire-2', cle('/partage/piege-a'))], /^`pieces` des maires projet-a\/maire-1 et projet-a\/maire-2 : dossiers égaux ou imbriqués$/);
  });
  it('imbriqués dans les deux sens : refusé', () => {
    refuse([entreeMaire('maire-1', cle('/partage/piege-a')), entreeMaire('maire-2', cle('/partage/piege-a/sous'))], /dossiers égaux ou imbriqués$/);
    refuse([entreeMaire('maire-1', cle('/partage/piege-a/sous')), entreeMaire('maire-2', cle('/partage/piege-a'))], /dossiers égaux ou imbriqués$/);
  });
  it('des frères qui partagent seulement un préfixe de nom ne sont pas imbriqués', () => {
    // `/partage/piege-a` et `/partage/piege-ab` : le chargement ne les refuse pas (le module démarre, on l'arrête aussitôt)
    const ctx = contexte([entreeMaire('maire-1', cle('/partage/piege-a')), entreeMaire('maire-2', cle('/partage/piege-ab'))], etat);
    const ac = new AbortController();
    (ctx as { signal: AbortSignal }).signal = ac.signal;
    serveur.demarrer(ctx);
    ac.abort();
  });
  it('confondu avec `<état>/pieces`, dedans ou autour : refusé', () => {
    refuse([entreeMaire('maire-1', cle(join(etat, 'pieces')))], /^`pieces` du maire projet-a\/maire-1 : dossier confondu avec le dossier des pièces de l'instance$/);
    refuse([entreeMaire('maire-1', cle(join(etat, 'pieces', 'sous')))], /dossier confondu avec le dossier des pièces de l'instance$/);
    refuse([entreeMaire('maire-1', cle(etat))], /dossier confondu avec le dossier des pièces de l'instance$/);
    refuse([entreeMaire('maire-1', cle(join(etat, '..')))], /dossier confondu avec le dossier des pièces de l'instance$/); // le parent de l'état contient `<état>/pieces`
  });
  it('instance sans dossier d’état : le recoupement avec `<état>/pieces` est sauté (CORRECTION 5)', () => {
    const ac = new AbortController();
    const ctx = contexte([entreeMaire('maire-1', cle('/partage/piege-a'))], '');
    (ctx as { signal: AbortSignal }).signal = ac.signal;
    serveur.demarrer(ctx);
    ac.abort();
  });
  it('une clé fautive refuse le chargement avant tout recoupement (le texte nomme le maire, jamais la valeur)', () => {
    refuse([entreeMaire('maire-1', { pieces: { dossier: 'relatif', chez_le_maire: '/mnt/x' } })], /^`pieces` du maire projet-a\/maire-1 /);
  });
});

describe('E-2 : les deux chemins de la clé ne sortent jamais dans « en ce moment » (REQ-014, TS-6)', () => {
  const racine = join(TMP, 'liste');
  // Deux chemins AVEC une espace : le nettoyage général des chemins n'en retire que le premier morceau, le reste ne part que si la chaîne entière est interdite.
  const DOSSIER = '/partage/dossier piegecockpit';
  const CHEZ = '/mnt/vu piegemaire';
  const sid = (m: string) => `s-${m}`;
  const tmux = creerFauxTmux(racine);
  let gc: Awaited<ReturnType<typeof creerFauxGasCity>>;
  const publie = new Map<string, unknown>();
  const ac = new AbortController();
  const ancien: Record<string, string | undefined> = {};
  type Vue = { id: string; activite?: { genre: string; texte: string } };
  const vue = (m: string) => ((publie.get('maires') as { projets: { maires: Vue[] }[] } | undefined)?.projets ?? []).flatMap((p) => p.maires).find((v) => v.id.endsWith(`/${m}`));
  const attendre = async (cond: () => boolean, quoi: string) => {
    for (const fin = Date.now() + 15_000; !cond(); await new Promise((r) => setTimeout(r, 50))) assert.ok(Date.now() < fin, `délai dépassé : ${quoi}`);
  };

  before(async () => {
    for (const [k, v] of Object.entries(tmux.env())) {
      ancien[k] = process.env[k];
      process.env[k] = v;
    }
    tmux.ecran(E.SAISIE);
    gc = await creerFauxGasCity({ sessions: { 'mayor-maire-1': { id: sid('maire-1') }, 'mayor-maire-2': { id: sid('maire-2') } }, racine: join(racine, 'city') });
    const question = JSON.stringify({ id: 'q', ts: new Date().toISOString(), input: { questions: [{ question: `ranger dans ${DOSSIER} ou lire ${CHEZ} ?`, header: '', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] } });
    for (const m of ['maire-1', 'maire-2']) {
      mkdirSync(join(racine, m, 'crochets'), { recursive: true });
      mkdirSync(join(racine, m, 'projets'), { recursive: true });
      tmux.session(`mayor-${m}`, { gabarit: `mayor-${m}`, id: sid(m) });
      writeFileSync(join(racine, m, 'projets', 't.jsonl'), '');
      writeFileSync(join(racine, m, 'crochets', `etat-${sid(m)}.json`), JSON.stringify({ etat: 'repos', transcript: join(racine, m, 'projets', 't.jsonl') }));
      writeFileSync(join(racine, m, 'crochets', `question-${sid(m)}.json`), question);
    }
    const cfg = (m: string, plus: Record<string, unknown> = {}) => ({
      id: m, api: gc.api, city: 'essai', modele: `mayor-${m}`, tmux: tmux.socket(m), crochets: join(racine, m, 'crochets'), transcripts: join(racine, m, 'projets'),
      historique: join(racine, m, 'h.jsonl'), sessions: join(racine, m, 's'), ...plus,
    });
    const ctx = {
      nom: 'maire', config: {}, projets: [{ id: 'projet-a', nom: 'A', maires: [cfg('maire-1', { pieces: { dossier: DOSSIER, chez_le_maire: CHEZ } }), cfg('maire-2')], rigs: [], sources: [], racines: [] }],
      instance: { nom: 'essai', port: 0, etat: join(racine, 'etat'), theme: '' },
      publier: (s: string, v: unknown) => void publie.set(s, v), ajouter: () => undefined, vider: () => undefined, lire: (s: string) => publie.get(s), commande: async () => undefined,
      adresse: () => '', journal: () => undefined, signal: ac.signal,
    };
    serveur.demarrer(ctx as never);
  });
  after(async () => {
    ac.abort();
    await new Promise((r) => setTimeout(r, 150));
    await gc.ferme();
    for (const [k, v] of Object.entries(ancien)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  });

  it('même texte de question chez deux maires : le maire à clé n’en laisse sortir aucun chemin de la clé, l’autre le laisse (témoin)', async () => {
    await attendre(() => vue('maire-1')?.activite !== undefined && vue('maire-2')?.activite !== undefined, 'activité des deux maires');
    const a = vue('maire-1')!.activite!.texte;
    const b = vue('maire-2')!.activite!.texte;
    assert.ok(!a.includes('piegecockpit') && !a.includes('piegemaire'), `maire à clé : ${a}`);
    assert.ok(b.includes('piegecockpit') && b.includes('piegemaire'), `témoin (maire sans clé) : le reste du chemin passe : ${b}`);
  });
});
