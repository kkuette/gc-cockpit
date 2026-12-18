// Plusieurs maires (#93). WI-2 : la recette 12 d'abord (EX-008, BR-012, AC-002), écrite AVANT le correctif de `taper` : sur le code
// d'avant, elle ÉCHOUE (deux maires d'un même serveur tmux nomment leur tampon `cockpit-<pid>-1`, le second écrase le premier).
// Deux `Maire` (le vrai code, `tmux()` compris) sur le MÊME socket d'un faux tmux, deux sessions, deux `envoyer` simultanés.
// Noms factices seulement ; faux tmux en script (fixtures-plusieurs.ts), jamais la session vivante du maire.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { Maire, type ConfigMaire, type VueEcran } from '../maire.ts';
import serveur from '../serveur.ts';
import { Pieces } from '../pieces.ts';
import * as E from './fixtures-ecrans.ts';
import { creerFauxGasCity, creerFauxTmux, US } from './fixtures-plusieurs.ts';
import { capturerReference, lignesMesure106, RE_LIGNE_MESURE_106, sansEnvoiTmux, sansEvolutions } from './reference-93.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-plusieurs-'));
const tmux = creerFauxTmux(TMP);
const SOCK = tmux.socket('partage');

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
beforeEach(() => {
  tmux.vider();
  tmux.lenteur(0.2);
  process.env.FAUX_LOAD_BUFFER_S = '0.2';
});
// Un geste lancé sans être attendu aussitôt est suivi ici (#112) : après chaque test, vert ou rouge, les barrières sont levées et
// tout geste encore en vol est attendu avant le test suivant (sinon son `send-keys` tombe dans le journal de celui-ci).
const enVol = new Set<Promise<unknown>>();
function suivre<T>(p: Promise<T>): Promise<T> {
  enVol.add(p);
  const oter = () => void enVol.delete(p);
  p.then(oter, oter);
  return p;
}
afterEach(async () => {
  tmux.relacherTout();
  await Promise.allSettled([...enVol]);
  enVol.clear();
});

const config = (o: Partial<ConfigMaire> = {}): ConfigMaire => ({
  api: 'http://127.0.0.1:9',
  city: 'essai',
  modele: 'mayor',
  tmux: SOCK,
  crochets: join(TMP, 'crochets'),
  transcripts: join(TMP, 'projets'),
  ...o,
});
function unMaire(session: string, sid: string, identite?: string) {
  const journal: string[] = [];
  const m = new Maire(config(), {
    publier: () => undefined,
    ajouter: () => undefined,
    vider: () => undefined,
    journal: (s) => void journal.push(s),
  }, '', undefined, { identite });
  m.reset(sid, session);
  return { m, journal };
}

describe('recette 12 : deux maires sur un même serveur tmux (EX-008, BR-012)', () => {
  it('deux `envoyer` simultanés : chaque terminal ne reçoit que son texte, deux noms de tampon distincts, aucun tampon ne reste', async () => {
    tmux.session('projet-a.maire-1', { id: 's-1' });
    tmux.session('projet-a.maire-2', { id: 's-2' });
    tmux.ecran(E.ENQUETE); // la ligne d'enquête à l'écran : `envoyer` colle dans tmux (taper), sans passer par Gas City
    const a = unMaire('projet-a.maire-1', 's-1', 'projet-a/maire-1');
    const b = unMaire('projet-a.maire-2', 's-2', 'projet-a/maire-2');
    const [ra, rb] = await Promise.allSettled([a.m.envoyer('message pour le maire un'), b.m.envoyer('message pour le maire deux')]);
    assert.equal(ra.status, 'fulfilled', `envoi du maire 1 : ${ra.status === 'rejected' ? String(ra.reason) : ''}`);
    assert.equal(rb.status, 'fulfilled', `envoi du maire 2 : ${rb.status === 'rejected' ? String(rb.reason) : ''}`);
    assert.deepEqual(tmux.recu('projet-a.maire-1'), ['message pour le maire un'], 'le terminal du maire 1 ne reçoit que son texte');
    assert.deepEqual(tmux.recu('projet-a.maire-2'), ['message pour le maire deux'], 'le terminal du maire 2 ne reçoit que son texte');
    const noms = tmux.chargements();
    assert.equal(noms.length, 2);
    assert.equal(new Set(noms).size, 2, `deux noms de tampon distincts, vu : ${noms.join(', ')}`);
    assert.deepEqual(tmux.tampons(), [], 'aucun tampon ne reste (paste-buffer -d)');
  });
});

// Recette 11 (AC-003, EX-009) : une config à section `maire` seule est celle d'avant #93, à l'octet près. La référence a été
// capturée sur 9d4f632 avant toute modification du module (reference-93.ts). Ce test passe dès WI-2 (le module n'a pas changé) et
// garde les étapes suivantes : un écart est un défaut du module, jamais une raison de régénérer le fichier.
describe('recette 11 : config à `maire` seule = référence d\'avant #93 (EX-009, AC-003)', () => {
  it('mêmes sujets, commandes, dossier d\'état, file.json, trames, indicateur et requêtes à Gas City', async () => {
    const racine = join(TMP, 'reference');
    mkdirSync(racine, { recursive: true });
    const attendu = readFileSync(new URL('./fixtures/reference-93.json', import.meta.url), 'utf8');
    // Évolutions voulues (#93 : trois clés du manifeste ; #106 : la ligne de mesure des envois) : tout le reste est comparé (reference-93.ts).
    const vu = JSON.stringify(await capturerReference(racine), null, 2) + '\n';
    assert.equal(sansEvolutions(vu), sansEvolutions(attendu));
    assert.equal(lignesMesure106(vu), 1, 'le scénario fait un envoi : exactement une ligne de mesure est écartée, pas une de plus');
  });

  // L'exception de #110 est étroite : elle retire `gestes` de `maire.etat` (liste vide ou non vide), et rien d'autre.
  it('l’exception `sansGestes` (#110) retire le seul champ `gestes` de l’état, liste vide comme liste non vide', () => {
    const base = { manifeste: {}, journal: [], trames: { etat: { sid: 's1', repos: true, file: { panneau: [], claude: [] } }, fil: [{ n: 1 }] } };
    const avec = (etat: Record<string, unknown>, reste: Record<string, unknown> = {}): string => JSON.stringify({ ...base, trames: { ...base.trames, etat, ...reste } });
    const nu = sansEvolutions(avec(base.trames.etat));
    assert.equal(sansEvolutions(avec({ ...base.trames.etat, gestes: [] })), nu, 'liste vide');
    assert.equal(sansEvolutions(avec({ ...base.trames.etat, gestes: ['retour'] })), nu, 'liste non vide');
    assert.equal(sansEvolutions(avec({ ...base.trames.etat, gestes: ['interrompre', 'fond', 'retour'] })), nu, 'trois gestes');
    // La commande `geste` est retirée de la liste des commandes, et elle seule.
    const avecCommandes = (commandes: string[]): string => JSON.stringify({ ...base, commandes });
    assert.equal(sansEvolutions(avecCommandes(['envoyer', 'geste', 'touches'])), sansEvolutions(avecCommandes(['envoyer', 'touches'])));
    assert.notEqual(sansEvolutions(avecCommandes(['envoyer', 'geste', 'touches', 'autre'])), sansEvolutions(avecCommandes(['envoyer', 'touches'])), 'une autre commande de plus échoue');
    assert.notEqual(sansEvolutions(avecCommandes(['envoyer', 'geste'])), sansEvolutions(avecCommandes(['envoyer', 'touches'])), 'une commande de moins échoue');
    // Une différence ailleurs dans l'état, ou ailleurs que dans l'état, fait échouer la comparaison.
    assert.notEqual(sansEvolutions(avec({ ...base.trames.etat, gestes: ['retour'], repos: false })), nu, 'autre champ de l’état');
    assert.notEqual(sansEvolutions(avec({ ...base.trames.etat, gestes: ['retour'], geste: 1 })), nu, 'champ voisin');
    assert.notEqual(sansEvolutions(avec({ ...base.trames.etat, gestes: ['retour'] }, { fil: [{ n: 2 }] })), nu, 'autre trame');
    assert.notEqual(sansEvolutions(avec({ ...base.trames.etat, file: { panneau: [{ id: 'x' }], claude: [] }, gestes: [] })), nu, 'file de l’état');
  });

  // L'exception de #116 est étroite : elle retire la commande `relancer` de la liste des commandes, et rien d'autre. Le champ `relance` de l'état
  // n'est jamais retiré : il est omis au repos, donc absent de la capture ; s'il y était, la comparaison échouerait.
  it('l’exception `sansRelance` (#116) retire la seule commande `relancer`, jamais le champ `relance` de l’état', () => {
    const base = { manifeste: {}, journal: [], trames: { etat: { sid: 's1', repos: true, file: { panneau: [], claude: [] } }, fil: [{ n: 1 }] } };
    const avecCommandes = (commandes: string[]): string => JSON.stringify({ ...base, commandes });
    assert.equal(sansEvolutions(avecCommandes(['envoyer', 'relancer', 'touches'])), sansEvolutions(avecCommandes(['envoyer', 'touches'])));
    assert.notEqual(sansEvolutions(avecCommandes(['envoyer', 'relancer', 'touches', 'autre'])), sansEvolutions(avecCommandes(['envoyer', 'touches'])), 'une autre commande de plus échoue');
    assert.notEqual(sansEvolutions(avecCommandes(['envoyer', 'relancer'])), sansEvolutions(avecCommandes(['envoyer', 'touches'])), 'une commande de moins échoue');
    assert.notEqual(sansEvolutions(avecCommandes(['envoyer', 'touches', 'relancer', 'relance'])), sansEvolutions(avecCommandes(['envoyer', 'touches'])), 'une commande voisine échoue');
    const avec = (etat: Record<string, unknown>): string => JSON.stringify({ ...base, trames: { ...base.trames, etat } });
    assert.notEqual(sansEvolutions(avec({ ...base.trames.etat, relance: { etat: 'demandée', depuis: 1 } })), sansEvolutions(avec(base.trames.etat)), 'un champ `relance` présent fait échouer : il est omis au repos');
    assert.notEqual(sansEvolutions(avec({ ...base.trames.etat, relance: { etat: 'attente', depuis: 1, offert_a: 2 } })), sansEvolutions(avec(base.trames.etat)), 'même « attente »');
  });

  // #119 : clé éteinte, aucun champ de l'état n'est toléré pour la relance : `relance_permise` présent (même `true`) fait échouer `sansEvolutions`.
  // La commande `relancer` reste enregistrée (table fixe) : le seul écart clé éteinte est son nom dans la liste des commandes (OQ-002).
  it('`relance_permise` n’est jamais toléré par `sansEvolutions` (#119) : la clé éteinte ne publie rien de la relance', () => {
    const base = { manifeste: {}, journal: [], commandes: ['envoyer'], trames: { etat: { sid: 's1', repos: true, file: { panneau: [], claude: [] } }, fil: [{ n: 1 }] } };
    const avec = (etat: Record<string, unknown>): string => JSON.stringify({ ...base, trames: { ...base.trames, etat } });
    for (const v of [true, false, null]) assert.notEqual(sansEvolutions(avec({ ...base.trames.etat, relance_permise: v })), sansEvolutions(avec(base.trames.etat)), JSON.stringify(v));
  });

  // L'exception de #106 est étroite : une ligne entière de la grammaire, jamais un préfixe, jamais un texte de message.
  it('l’exception de la ligne de mesure (#106) n’écarte que la ligne de mesure entière', () => {
    const ligne = (j: string[]): string => sansEvolutions(JSON.stringify({ manifeste: {}, journal: j }));
    const garde = (j: string[]): boolean => JSON.parse(ligne(j)).journal.length === j.length;
    for (const ok of [
      'envoi : envoi · capture 400 ms · gc 7000 ms · total 7400 ms · livré',
      'envoi : pieces · capture réutilisée (âge 120 ms) · tmux 900 ms · total 905 ms · livré',
      'envoi : file · capture illisible 3 ms · nudge 10 ms · total 14 ms · livré',
      'envoi : envoi · capture 5 ms · total 6 ms · refusé : invite',
      'envoi : envoi · total 0 ms · refusé : annulation en cours',
      'envoi : envoi · capture 5 ms · attente 900 ms · total 906 ms · refusé : question ouverte',
      'envoi : envoi · total 0 ms · refusé : envoi en cours',
      'envoi : envoi · capture 5 ms · gc 20000 ms · total 20005 ms · échec : injoignable',
      'envoi : envoi · capture 5 ms · gc 9 ms · total 14 ms · échec : 500',
      'envoi : envoi · sans terminal · gc 812 ms · total 815 ms · livré',
    ]) assert.ok(RE_LIGNE_MESURE_106.test(ok) && !garde([ok]), `écartée : ${ok}`);
    for (const non of [
      'envoi : envoi · capture 400 ms · gc 7000 ms · total 7400 ms · livré · bonjour maire',
      'avant envoi : envoi · capture 400 ms · total 7400 ms · livré',
      'envoi : bonjour maire · capture 400 ms · total 7400 ms · livré',
      'envoi : envoi · capture 400 ms · total 7400 ms · échec : le serveur a dit non',
      'envoi : envoi · total 0 ms · refusé : question ouverte x',
      'envoi : envoi · total 0 ms · refusé : envoi en cours : bonjour maire',
      'envoi : envoi · sans terminal de maire-1 · gc 1 ms · total 1 ms · livré',
      'envoi : envoi',
      'submit : livré, activité du maire non observée par Gas City',
      'bonjour maire',
    ]) assert.ok(!RE_LIGNE_MESURE_106.test(non) && garde([non]), `gardée : ${non}`);
  });

  // #109 (REQ-018) : la référence rejouée sous CHAQUE valeur de la clé `envoi`. Le scénario envoie sans `suivi` : sa voie ne change pas (Gas City, comme
  // avant), donc aucune exception nouvelle, et `positions` est omis quand il est vide. `reference-93.json` n'est pas régénéré.
  for (const envoi of ['tmux', 'gascity'] as const) {
    it(`#109 : la référence est la même sous \`envoi: "${envoi}"\` (sans \`suivi\`, aucune exception nouvelle)`, async () => {
      const racine = join(TMP, `reference-109-${envoi}`);
      mkdirSync(racine, { recursive: true });
      const attendu = readFileSync(new URL('./fixtures/reference-93.json', import.meta.url), 'utf8');
      const vu = JSON.stringify(await capturerReference(racine, { envoi }), null, 2) + '\n';
      assert.equal(sansEvolutions(vu), sansEvolutions(attendu));
      assert.equal(lignesMesure106(vu), 1);
      assert.ok(!('positions' in (JSON.parse(vu) as { trames: { etat: object } }).trames.etat), 'positions est omis quand il est vide');
    });
  }

  // Un envoi AVEC `suivi` prend la voie nouvelle sous le défaut : les deux captures (clé `gascity`, clé par défaut) ne diffèrent que par l'exception
  // nommée `sansEnvoiTmux` (reference-93.ts), et par rien d'autre.
  it('#109 : un envoi avec `suivi`, sous `gascity` et sous le défaut : captures égales hors `sansEnvoiTmux`', async () => {
    const [a, b] = [join(TMP, 'reference-109-suivi-gascity'), join(TMP, 'reference-109-suivi-tmux')];
    mkdirSync(a, { recursive: true });
    mkdirSync(b, { recursive: true });
    const sous = async (racine: string, envoi: 'tmux' | 'gascity') => JSON.stringify(await capturerReference(racine, { envoi, suivi: 'a1b2c3d4' }), null, 2) + '\n';
    const [vuGascity, vuTmux] = [await sous(a, 'gascity'), await sous(b, 'tmux')];
    assert.notEqual(vuGascity, vuTmux, 'la voie nouvelle change bien quelque chose (sinon l’exception ne sert à rien)');
    assert.equal(sansEnvoiTmux(vuTmux), sansEnvoiTmux(vuGascity));
    const tmuxJson = JSON.parse(vuTmux) as { soumis: unknown[]; requetes_gas_city: string[]; trames: { etat: { livraisons?: unknown[] } } };
    assert.deepEqual(tmuxJson.soumis, [], 'sous tmux d’abord, aucun submit pour le message suivi');
    assert.ok(!tmuxJson.requetes_gas_city.some((x) => x.endsWith('/submit')));
    assert.equal(tmuxJson.trames.etat.livraisons?.length, 1, 'une issue publiée');
    assert.equal(JSON.stringify(JSON.parse(vuGascity)).includes('positions'), false, 'sous gascity, aucune position');
  });

  // L'exception est étroite : elle retire `positions`, `livraisons`, la ligne de mesure entière et le `submit` du message, et rien d'autre.
  it('#109 : l’exception `sansEnvoiTmux` ne retire que ses cinq choses ; un champ voisin, une autre trame, une autre ligne ou un autre submit la font échouer', () => {
    const base = { manifeste: {}, journal: ['démarrage'], soumis: [] as unknown[], requetes_gas_city: ['GET /v0/city/essai/session/s1/pending'], trames: { etat: { sid: 's1', repos: true, file: { panneau: [], claude: [] } }, fil: [{ n: 1 }] } };
    const avec = (etat: Record<string, unknown>, reste: Record<string, unknown> = {}): string => JSON.stringify({ ...base, ...reste, trames: { ...base.trames, ...(reste.trames as object | undefined), etat } });
    const nu = sansEnvoiTmux(avec(base.trames.etat));
    // ce qu'elle retire
    assert.equal(sansEnvoiTmux(avec({ ...base.trames.etat, positions: [{ id: 'a1b2c3d4', ou: 'collé' }] })), nu, 'positions');
    assert.equal(sansEnvoiTmux(avec({ ...base.trames.etat, livraisons: [{ id: 'ID8', etat: 'livre' }] })), nu, 'livraisons');
    assert.equal(sansEnvoiTmux(avec(base.trames.etat, { journal: ['démarrage', 'envoi : envoi · capture 5 ms · tmux 600 ms · collage 300 ms · vu · total 700 ms · livré'] })), nu, 'la ligne de mesure entière');
    assert.equal(sansEnvoiTmux(avec(base.trames.etat, { soumis: [{ sid: 's1', corps: { message: 'bonjour maire' } }] })), nu, 'le submit du message');
    assert.equal(sansEnvoiTmux(avec(base.trames.etat, { requetes_gas_city: [...base.requetes_gas_city, 'POST /v0/city/essai/session/s1/submit'] })), nu, 'la requête submit');
    // ce qu'elle ne retire pas
    const different = (quoi: string, v: string) => assert.notEqual(v, nu, quoi);
    different('un champ voisin de l’état', sansEnvoiTmux(avec({ ...base.trames.etat, positionsAutres: [] })));
    different('un autre champ de l’état', sansEnvoiTmux(avec({ ...base.trames.etat, repos: false })));
    different('une autre trame', sansEnvoiTmux(avec(base.trames.etat, { trames: { fil: [{ n: 2 }] } })));
    different('une autre ligne du journal', sansEnvoiTmux(avec(base.trames.etat, { journal: ['démarrage', 'une autre ligne'] })));
    different('une ligne de mesure plus un mot', sansEnvoiTmux(avec(base.trames.etat, { journal: ['démarrage', 'envoi : envoi · capture 5 ms · tmux 600 ms · collage 300 ms · vu · total 700 ms · livré · bonjour maire'] })));
    different('un autre submit', sansEnvoiTmux(avec(base.trames.etat, { soumis: [{ sid: 's1', corps: { message: 'autre message' } }] })));
    different('une autre requête', sansEnvoiTmux(avec(base.trames.etat, { requetes_gas_city: [...base.requetes_gas_city, 'GET /v0/city/essai/sessions'] })));
    different('un autre POST', sansEnvoiTmux(avec(base.trames.etat, { requetes_gas_city: [...base.requetes_gas_city, 'POST /v0/city/essai/session/s1/respond'] })));
  });
});

// ── Aucun appel croisé entre deux maires (AC-005, EX-005, EX-013, EX-015) ───────────────────────────
// Deux maires, deux sockets, deux sessions, UN faux tmux enregistreur (il note le socket de chaque appel) : chaque appel porte
// le socket ET la session de son maire, jamais ceux de l'autre. Chaque garde (verrou des frappes, délai de 3 s, vue de
// l'écran, saisie, images, pièces) est un champ d'instance : ce que fait l'un ne change rien chez l'autre.
const SOCK_A = tmux.socket('projet-a');
const SOCK_B = tmux.socket('projet-b');
const SESSION_A = 'projet-a.maire-1';
const SESSION_B = 'projet-b.maire-3';
const ID_A = 'projet-a/maire-1';
const ID_B = 'projet-b/maire-3';

// Le journal brut du faux tmux : [socket, commande, ...args] pour chaque appel, dans l'ordre.
const brut = (): string[][] =>
  readFileSync(join(tmux.etat, 'journal'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(US).slice(2));
const duSocket = (socket: string) => brut().filter((a) => a[0] === socket).map((a) => a.slice(1));
const frappes = (socket: string) => duSocket(socket).filter((a) => a[0] === 'send-keys');

function deuxMaires(o: { a?: Partial<ConfigMaire>; b?: Partial<ConfigMaire>; pieces?: Pieces } = {}) {
  const fabrique = (socket: string, session: string, sid: string, identite: string, cfg: Partial<ConfigMaire>) => {
    const vues: VueEcran[] = [];
    const m = new Maire(config({ tmux: socket, ...cfg }), {
      publier: () => undefined,
      ajouter: () => undefined,
      vider: () => undefined,
      journal: () => undefined,
      ecran: (v) => void vues.push(v),
    }, '', o.pieces, { identite });
    m.reset(sid, session);
    m.calmeMs = 0;
    m.confirmeMs = 5;
    m.ecranMs = 5;
    m.toucheEcranMs = 0;
    return { m, vues };
  };
  tmux.session(SESSION_A, { id: 's-1' });
  tmux.session(SESSION_B, { id: 's-3' });
  return { a: fabrique(SOCK_A, SESSION_A, 's-1', ID_A, o.a ?? {}), b: fabrique(SOCK_B, SESSION_B, 's-3', ID_B, o.b ?? {}) };
}
// Une borne large sur un ÉTAT à observer (jamais une course à gagner) : rejette « attente vaine » si `p` ne se règle pas avant `ms`.
async function borne<T>(p: Promise<T>, ms: number, quoi: string): Promise<T> {
  let t: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, ko) => void (t = setTimeout(() => ko(new Error(`attente vaine : ${quoi}`)), ms)))]);
  } finally {
    clearTimeout(t);
  }
}
async function attendre(ok: () => boolean, quoi: string, ms = 5000): Promise<void> {
  const fin = Date.now() + ms;
  while (!ok()) {
    assert.ok(Date.now() < fin, `attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe('deux maires, deux sockets : aucun appel croisé (AC-005)', () => {
  it('chaque appel à tmux porte le socket et la session de son maire, jamais ceux de l’autre', async () => {
    tmux.lenteur(0);
    process.env.FAUX_LOAD_BUFFER_S = '0';
    const { a, b } = deuxMaires();
    a.m.live = { etat: 'travail' };
    b.m.live = { etat: 'travail' };
    tmux.ecran(E.TOUR_EN_COURS);
    await a.m.interrompre();
    await b.m.interrompre();
    tmux.ecran(E.ENQUETE);
    await a.m.envoyer('message pour le maire un');
    await b.m.envoyer('message pour le maire trois');
    await a.m.majInvite();
    await b.m.majInvite();
    const appels = brut();
    assert.ok(appels.length >= 8, `appels vus : ${appels.length}`);
    for (const [socket, ...argv] of appels) {
      assert.ok(socket === SOCK_A || socket === SOCK_B, `socket inconnu : ${socket}`);
      const [propre, autre] = socket === SOCK_A ? [SESSION_A, SESSION_B] : [SESSION_B, SESSION_A];
      assert.ok(!argv.some((x) => x.includes(autre)), `l’appel ${argv.join(' ')} sur ${socket} vise la session de l’autre maire`);
      const cible = argv.indexOf('-t');
      if (cible >= 0) assert.equal(argv[cible + 1]?.replace(/^=/, ''), propre, `cible de ${argv[0]}`);
    }
    assert.deepEqual(frappes(SOCK_A).map((a) => a.join(' ')), [`send-keys -t ${SESSION_A} Escape`, `send-keys -t ${SESSION_A} Enter`]);
    assert.deepEqual(frappes(SOCK_B).map((a) => a.join(' ')), [`send-keys -t ${SESSION_B} Escape`, `send-keys -t ${SESSION_B} Enter`]);
    assert.deepEqual(tmux.recu(SESSION_A), ['message pour le maire un']);
    assert.deepEqual(tmux.recu(SESSION_B), ['message pour le maire trois']);
  });

  it('le verrou des frappes est par instance : un collage lent chez un maire ne retient pas le geste de l’autre (EX-005)', async () => {
    tmux.lenteur(0);
    process.env.FAUX_LOAD_BUFFER_S = '0';
    const { a, b } = deuxMaires();
    b.m.live = { etat: 'travail' };
    tmux.ecran(E.ENQUETE, SESSION_A);
    tmux.ecran(E.TOUR_EN_COURS, SESSION_B);
    // Le `load-buffer` de A reste ouvert tant que le test ne lève pas sa barrière : B n'a donc aucune course à gagner (#112).
    const lacher = tmux.tenir(SOCK_A);
    try {
      const envoi = suivre(a.m.envoyer('long message'));
      await attendre(() => duSocket(SOCK_A).some((x) => x[0] === 'load-buffer'), 'collage de A commencé');
      assert.deepEqual(await borne(b.m.interrompre(), 5000, 'geste de B pendant le collage tenu de A'), { ok: true }, 'le geste de B n’attend pas celui de A');
      assert.equal(duSocket(SOCK_A).some((x) => x[0] === 'paste-buffer'), false, 'le collage de A n’est pas fini quand B a déjà tapé');
      assert.deepEqual(frappes(SOCK_B).map((x) => x[3]), ['Escape'], 'B a tapé pendant que A est tenu');
      lacher();
      await borne(envoi, 10000, 'envoi de A après la levée de la barrière');
      assert.deepEqual(tmux.recu(SESSION_A), ['long message']);
      assert.deepEqual(tmux.recu(SESSION_B), []);
      assert.deepEqual(frappes(SOCK_B).map((x) => x[3]), ['Escape']);
    } finally {
      lacher();
    }
  });

  it('le délai de 3 s entre deux Échap est par maire : refusé chez l’un, accepté chez l’autre, un seul Échap chacun (EX-005)', async (t) => {
    tmux.lenteur(0);
    const { a, b } = deuxMaires();
    a.m.live = { etat: 'travail' };
    b.m.live = { etat: 'travail' };
    tmux.ecran(E.TOUR_EN_COURS);
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() }); // les 3 s entre deux Échap se jugent sur une date figée : aucun retard ne les écoule
    assert.deepEqual(await a.m.interrompre(), { ok: true });
    await assert.rejects(a.m.interrompre(), /^Error: 409 interruption déjà envoyée/);
    assert.deepEqual(await b.m.interrompre(), { ok: true }, 'l’Échap de A ne bloque pas B');
    await assert.rejects(b.m.interrompre(), /^Error: 409 interruption déjà envoyée/);
    assert.equal(frappes(SOCK_A).length, 1);
    assert.equal(frappes(SOCK_B).length, 1);
    assert.equal(a.m.interruptionMs, 3000);
    assert.equal(b.m.interruptionMs, 3000);
  });

  it('la vue de l’écran est par maire : l’écran interactif de l’un s’ouvre chez lui seul, et `touches` ne tape que chez lui', async () => {
    tmux.lenteur(0);
    const { a, b } = deuxMaires();
    tmux.ecran(E.MODEL, SESSION_A);
    tmux.ecran(E.SAISIE, SESSION_B);
    try {
      await a.m.majInvite();
      await b.m.majInvite();
      await attendre(() => a.vues.at(-1)?.ouvert === true, 'vue de A ouverte');
      assert.equal(b.vues.at(-1)?.ouvert ?? false, false, 'la vue de B reste fermée');
      await assert.rejects(b.m.touchesEcran({ touche: 'Down' }), /^Error: 409 aucun écran interactif/);
      assert.deepEqual(frappes(SOCK_B), [], 'rien n’est tapé chez B');
      assert.deepEqual(await a.m.touchesEcran({ touche: 'Down' }), { ok: true });
      assert.deepEqual(frappes(SOCK_A).map((x) => x.join(' ')), [`send-keys -t ${SESSION_A} Down`]);
      assert.deepEqual(frappes(SOCK_B), []);
    } finally {
      a.m.fermerVue();
      b.m.fermerVue();
    }
  });

  // BR-5 / AC-1 (#110) : la vue se ferme quand la cible change, chez ce maire seul. Les deux voies : `corrigerCible` (la veille retrouve une
  // autre cible) et `reset` (nouvelle session). Retirer `this.fermerVue()` de l'une ou de l'autre fait rougir l'essai correspondant.
  const FERMEE = { ouvert: false, lignes: [], largeur: 0 };
  const ouvrirLesDeux = async (a: ReturnType<typeof deuxMaires>['a'], b: ReturnType<typeof deuxMaires>['b']) => {
    tmux.ecran(E.MODEL, SESSION_A);
    tmux.ecran(E.MODEL, SESSION_B);
    await a.m.majInvite();
    await b.m.majInvite();
    await attendre(() => a.vues.at(-1)?.ouvert === true && b.vues.at(-1)?.ouvert === true, 'vues de A et de B ouvertes');
  };

  it('la vue se ferme quand la cible change (`corrigerCible`), chez ce maire seul (BR-5)', async () => {
    tmux.lenteur(0);
    const { a, b } = deuxMaires();
    try {
      await ouvrirLesDeux(a, b);
      const vueB = JSON.stringify(b.vues.at(-1));
      const nB = b.vues.length;
      (a.m as unknown as { corrigerCible(t: string | null): void }).corrigerCible('mayor-autre');
      assert.deepEqual(a.vues.at(-1), FERMEE, 'la vue de A est fermée, à l’octet');
      assert.equal(JSON.stringify(b.vues.at(-1)), vueB, 'la vue de B reste ouverte, inchangée');
      assert.equal(b.vues.length, nB, 'rien n’est republié chez B');
      assert.ok(!JSON.stringify(b.vues.at(-1)).includes(SESSION_A), 'aucune ligne de A chez B');
    } finally {
      a.m.fermerVue();
      b.m.fermerVue();
    }
  });

  it('la vue se ferme quand la session change (`reset`), chez ce maire seul (BR-5)', async () => {
    tmux.lenteur(0);
    const { a, b } = deuxMaires();
    try {
      await ouvrirLesDeux(a, b);
      const vueB = JSON.stringify(b.vues.at(-1));
      const nB = b.vues.length;
      a.m.reset('s-2', SESSION_A);
      assert.deepEqual(a.vues.at(-1), FERMEE, 'la vue de A est fermée, à l’octet');
      assert.equal(JSON.stringify(b.vues.at(-1)), vueB, 'la vue de B reste ouverte, inchangée');
      assert.equal(b.vues.length, nB, 'rien n’est republié chez B');
    } finally {
      a.m.fermerVue();
      b.m.fermerVue();
    }
  });

  it('la saisie en file et les images sont par instance (EX-013)', async () => {
    tmux.lenteur(0);
    const { a, b } = deuxMaires();
    a.m.live = { etat: 'travail' };
    b.m.live = { etat: 'travail' };
    // une commande pendant un tour : mise en file du panneau de A seulement
    assert.equal((await a.m.envoyer('!date')).status, 'en_file');
    const file = (m: Maire) => (m.etat().file as { panneau: { texte: string }[] }).panneau.map((e) => e.texte);
    assert.deepEqual(file(a.m), ['!date']);
    assert.deepEqual(file(b.m), []);
    // une image gardée par A n'est ni lisible ni servie par B ; même clé, deux octets différents
    const garder = (m: Maire, cle: string, octet: number) => (m as unknown as { garderImage(c: string, t: string, b: Buffer, anc: boolean): void }).garderImage(cle, 'image/png', Buffer.alloc(4, octet), false);
    garder(a.m, 'toolu_1-0', 1);
    assert.deepEqual(a.m.image('toolu_1-0')?.corps, Buffer.alloc(4, 1));
    assert.equal(b.m.image('toolu_1-0'), null);
    garder(b.m, 'toolu_1-0', 2);
    assert.deepEqual(a.m.image('toolu_1-0')?.corps, Buffer.alloc(4, 1), 'la même clé chez B n’écrase pas celle de A');
    assert.deepEqual(b.m.image('toolu_1-0')?.corps, Buffer.alloc(4, 2));
  });

  it('une pièce n’est citée que dans l’`envoyer` qui la nomme, et part vers son maire seul (EX-015)', async () => {
    tmux.lenteur(0);
    process.env.FAUX_LOAD_BUFFER_S = '0';
    const pieces = new Pieces(join(TMP, 'pieces-partagees'));
    const contenu = Buffer.from('contenu de la pièce factice');
    const { id } = pieces.debut({ nom: 'note.txt', type: 'text/plain', taille: contenu.length });
    pieces.morceau({ id, rang: 0, donnees: contenu.toString('base64') });
    pieces.fin({ id, sha256: createHash('sha256').update(contenu).digest('hex') });
    const { a, b } = deuxMaires({ pieces });
    tmux.ecran(E.ENQUETE);
    await b.m.envoyer('message sans pièce pour le maire trois');
    await a.m.envoyer('voici la note', [id]);
    const deA = tmux.recu(SESSION_A);
    const deB = tmux.recu(SESSION_B);
    assert.equal(deA.length, 1);
    assert.ok(deA[0]?.includes('voici la note') && deA[0].includes('note.txt'), 'la pièce est citée dans le message de A');
    assert.deepEqual(deB, ['message sans pièce pour le maire trois'], 'B ne cite rien');
    assert.ok(!deB.join('').includes('note.txt'));
    // la pièce est envoyée : B ne peut plus la citer (déjà envoyée), rien n'est collé chez lui
    await assert.rejects(b.m.envoyer('encore', [id]), /^Error: 409 pièce déjà envoyée/);
    assert.equal(tmux.recu(SESSION_B).length, 1);
  });
});

// ── `maire.maires` enrichi et régulé (#101, WI-3 : BR-012, BR-014, BR-015, EX-001 côté serveur, AC-005) ─────────────────────────
// Le vrai `demarrer` sur trois maires factices : faux Gas City, faux tmux, crochets et transcripts dans le dossier de test.
describe('`maire.maires` : activité, dernier message et compteur (WI-3, EX-001)', () => {
  const T1 = '2026-11-01T10:00:00Z';
  const T3 = '2026-11-01T08:00:00Z';
  const SECRET = 'dossier-secret-factice';
  const sec = (iso: string) => Math.floor(Date.parse(iso) / 1000);
  const racine = join(TMP, 'liste');
  const ids = ['maire-1', 'maire-2', 'maire-3'] as const;
  const sid = (m: string) => `s-${m}`;
  let gc: Awaited<ReturnType<typeof creerFauxGasCity>>;
  const publie = new Map<string, unknown>();
  const journal: string[] = [];
  const nPublications: Record<string, number> = {};
  const ac = new AbortController();
  type Vue = { id: string; attend: boolean; travaille: boolean; taches: number; activite?: { genre: string; texte: string }; dernier?: number; messages?: { n: number; e: string } };
  const liste = (): Vue[] => ((publie.get('maires') as { projets: { maires: Vue[] }[] } | undefined)?.projets ?? []).flatMap((p) => p.maires);
  const vue = (m: string) => liste().find((v) => v.id.endsWith(`/${m}`));
  const attendre = async (cond: () => boolean, quoi: string) => {
    for (const fin = Date.now() + 15_000; !cond(); await new Promise((r) => setTimeout(r, 50))) assert.ok(Date.now() < fin, `délai dépassé : ${quoi}`);
  };
  const ligne = (uuid: string, ts: string, texte: string) => JSON.stringify({ uuid, type: 'assistant', timestamp: ts, message: { role: 'assistant', content: [{ type: 'text', text: texte }] } });
  const cfg = (m: string) => ({
    id: m, api: gc.api, city: 'essai', modele: `mayor-${m}`, tmux: tmux.socket(m), crochets: join(racine, m, 'crochets'), transcripts: join(racine, m, 'projets'),
    historique: join(racine, m, 'historique.jsonl'), sessions: join(racine, m, 'sessions'),
  });

  before(async () => {
    tmux.vider();
    gc = await creerFauxGasCity({ sessions: Object.fromEntries(ids.map((m) => [`mayor-${m}`, { id: sid(m) }])), racine: join(racine, 'city') });
    for (const m of ids) {
      mkdirSync(join(racine, m, 'crochets'), { recursive: true });
      mkdirSync(join(racine, m, 'projets'), { recursive: true });
      tmux.session(`mayor-${m}`, { gabarit: `mayor-${m}`, id: sid(m) });
    }
    const t = (m: string) => join(racine, m, 'projets', 't.jsonl');
    // maire-1 travaille (outil Bash, argument avec un chemin) ; un message ; maire-2 pose une question ; maire-3 au repos, deux messages
    writeFileSync(t('maire-1'), ligne('u1', T1, 'bonjour') + '\n');
    writeFileSync(join(racine, 'maire-1', 'crochets', `etat-${sid('maire-1')}.json`), JSON.stringify({ etat: 'travail', outil: `[Bash] cat /home/x/${SECRET}/fichier.ts`, transcript: t('maire-1') }));
    writeFileSync(t('maire-2'), '');
    writeFileSync(join(racine, 'maire-2', 'crochets', `etat-${sid('maire-2')}.json`), JSON.stringify({ etat: 'repos', transcript: t('maire-2') }));
    writeFileSync(join(racine, 'maire-2', 'crochets', `question-${sid('maire-2')}.json`), JSON.stringify({ id: 'q-2', ts: new Date().toISOString(), input: { questions: [{ question: "option A ou B pour le déploiement ?", header: '', multiSelect: false, options: [{ label: 'A', description: '' }, { label: 'B', description: '' }] }] } }));
    writeFileSync(t('maire-3'), ligne('u3a', '2026-11-01T07:00:00Z', 'un') + '\n' + ligne('u3b', T3, 'deux') + '\n');
    writeFileSync(join(racine, 'maire-3', 'crochets', `etat-${sid('maire-3')}.json`), JSON.stringify({ etat: 'repos', transcript: t('maire-3') }));
    const projets = [
      { id: 'projet-a', nom: 'Projet A', maires: [cfg('maire-1'), cfg('maire-2')], rigs: [], sources: [], racines: [] },
      { id: 'projet-b', nom: 'Projet B', maires: [cfg('maire-3')], rigs: [], sources: [], racines: [] },
    ];
    const ctx = {
      nom: 'maire', config: {}, projets, instance: { nom: 'essai', port: 0, etat: join(racine, 'etat'), theme: '' },
      publier: (s: string, v: unknown) => {
        publie.set(s, v);
        nPublications[s] = (nPublications[s] ?? 0) + 1;
      },
      ajouter: () => undefined, vider: () => undefined, lire: (s: string) => publie.get(s), commande: async () => undefined, adresse: (c: string) => `/document/${c}`,
      journal: (m: string) => void journal.push(m), signal: ac.signal,
    };
    serveur.demarrer(ctx as never);
  });
  after(async () => {
    ac.abort();
    await gc.ferme();
  });

  it('trois maires : activité, dernier message et compteur attendus, sans le chemin ni le nom de dossier', async () => {
    await attendre(() => vue('maire-1')?.activite !== undefined && vue('maire-2')?.activite !== undefined && vue('maire-3')?.messages?.n === 2 && vue('maire-1')?.messages?.n === 1, 'liste enrichie');
    const [m1, m2, m3] = [vue('maire-1')!, vue('maire-2')!, vue('maire-3')!];
    assert.deepEqual(m1.activite, { genre: 'travail', texte: 'Bash' }, 'le nom de l’outil seul, jamais son argument');
    assert.equal(m1.travaille, true);
    assert.equal(m1.dernier, sec(T1));
    assert.equal(m2.attend, true);
    assert.equal(m2.activite?.genre, 'question');
    assert.ok(m2.activite!.texte.startsWith('option A ou B pour') && m2.activite!.texte.length <= 120 && !/[\r\n]/.test(m2.activite!.texte));
    assert.equal(m2.messages?.n, 0);
    assert.equal(m2.dernier, undefined, 'aucun message vu : champ omis, pas 0');
    assert.equal(m3.activite, undefined);
    assert.equal(m3.dernier, sec(T3));
    for (const m of [m1, m2, m3]) assert.match(m.messages!.e, /^[0-9a-z]+:\d+$/, 'époque du fil');
    const json = JSON.stringify(publie.get('maires'));
    for (const interdit of [racine, '.sock', 'tmux', SECRET, 'crochets', gc.api]) assert.ok(!json.includes(interdit), `maire.maires ne porte pas « ${interdit} »`);
  });

  it('le texte « en ce moment » ne va qu’à `maire.maires` : ni le journal ni les autres sujets ne le portent', () => {
    assert.ok(!journal.join('\n').includes('option A ou B'), 'le journal ne cite pas le texte de la question');
    assert.ok(!journal.join('\n').includes(SECRET));
    for (const [sujet, v] of publie) {
      if (sujet === 'maires' || sujet.startsWith('etat.')) continue; // l'état du panneau porte déjà la question
      assert.ok(!JSON.stringify(v).includes('option A ou B'), sujet);
    }
  });

  it('régulé : peu de publications malgré les changements d’état, et l’arrêt efface la minuterie', async () => {
    const avant = nPublications.maires ?? 0;
    assert.ok(avant >= 1);
    const dossier = join(racine, 'maire-3', 'crochets', `etat-${sid('maire-3')}.json`);
    const t3 = join(racine, 'maire-3', 'projets', 't.jsonl');
    // quinze changements d'outil en rafale chez maire-3 : au plus une publication de plus par seconde écoulée
    const debut = Date.now();
    for (let i = 0; i < 15; i++) {
      writeFileSync(dossier, JSON.stringify({ etat: 'travail', outil: `[Outil${i}] x`, transcript: t3 }));
      await new Promise((r) => setTimeout(r, 60));
    }
    const duree = Date.now() - debut;
    await attendre(() => vue('maire-3')?.activite?.texte === 'Outil14', 'dernier outil publié');
    const ajoutees = (nPublications.maires ?? 0) - avant;
    assert.ok(ajoutees <= Math.ceil((Date.now() - debut) / 1000) + 1, `${ajoutees} publications en ${Date.now() - debut} ms (rafale de ${duree} ms)`);
    ac.abort();
    const figee = nPublications.maires;
    writeFileSync(dossier, JSON.stringify({ etat: 'travail', outil: '[Apres] x', transcript: t3 }));
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(nPublications.maires, figee, 'plus rien après l’arrêt');
  });
});
