// Recette de sécurité de la liaison tmux (gc-cockpit#108, `maire` 0.18.0). Ce fichier est À CÔTÉ de `securite.test.ts` (qu'il ne touche pas) :
// `npm test` borne chaque fichier à 120 s et `securite.test.ts` en prend déjà une centaine sur le pod ; la recette (une dizaine de secondes)
// y aurait fait passer la borne. Les petits outils ci-dessous sont des copies de ceux de `securite.test.ts` (non exportés là-bas).
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { client, lancer } from './aide.ts';
import * as E from '../../modules/maire/test/fixtures-ecrans.ts';
import { ligneLiaison, TOUCHES_LIAISON } from '../../modules/maire/liaison.ts';
import { LIGNE_RETOUR } from '../../modules/maire/maire.ts';
import { creerFauxGasCity, creerFauxTmux, US, type FauxGasCity, type FauxTmux } from '../../modules/maire/test/fixtures-plusieurs.ts';
import type { MessageServeur } from '../src/protocole.ts';
import type { Cockpit } from '../src/serveur.ts';

const M1 = 'projet-a/maire-1';
const M2 = 'projet-a/maire-2';
const SESSION: Record<string, string> = { [M1]: 'projet-a.maire-1', [M2]: 'projet-a.maire-2' };
const SID: Record<string, string> = { [M1]: 's-1', [M2]: 's-2' };
const MODELE: Record<string, string> = { [M1]: 'mayor-1', [M2]: 'mayor-2' };
const sujetDe = (base: string, id: string) => `maire.${base}.${id.replace('/', '.')}`;

type Reponse = Extract<MessageServeur, { t: 'reponse' }>;
type Client = Awaited<ReturnType<typeof client>>;
let numeroCmd = 0;
const commande = async (k: Client, nom: string, args: unknown): Promise<Reponse> => {
  const id = `m${++numeroCmd}`;
  k.envoyer({ t: 'commande', id, nom: `maire.${nom}`, args });
  return (await k.attendre((m) => m.t === 'reponse' && m.id === id, 10_000)) as Reponse;
};
const attendreVrai = async (ok: () => boolean, quoi: string, ms = 12_000): Promise<void> => {
  for (const fin = Date.now() + ms; !ok(); await new Promise((r) => setTimeout(r, 20))) assert.ok(Date.now() < fin, `attente vaine : ${quoi}`);
};
const dernierEtat = (k: Client, sujet: string): unknown => {
  const r = [...k.recus].reverse().find((x) => x.t === 'etat' && x.sujet === sujet);
  return r?.t === 'etat' ? r.valeur : undefined;
};
// Le journal brut du faux tmux : [socket, commande, ...args] pour chaque appel, dans l'ordre.
const brutTmux = (tmux: FauxTmux): string[][] =>
  readFileSync(join(tmux.etat, 'journal'), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => l.split(US).slice(2));
const sansEgal = (t: string | undefined) => t?.replace(/^=/, '');
// Variables d'environnement d'un essai : le faux tmux en tête du PATH, `HOME` à part, aucune variable XDG.
function poserEnv(tmux: FauxTmux, home: string): () => void {
  const posees: Record<string, string | undefined> = { ...tmux.env(), HOME: home };
  for (const k of ['XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME']) posees[k] = undefined;
  const ancien: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(posees)) {
    ancien[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return () => {
    for (const [k, v] of Object.entries(ancien)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
}
// Un maire factice : sa config (gabarit, socket et dossiers à lui) et ses fichiers d'état (crochet « travail », transcript d'une ligne).
function maireFactice(tmp: string, tmux: FauxTmux, gc: FauxGasCity, identite: string, o: { socket?: string } = {}): Record<string, unknown> {
  const id = identite.split('/')[1]!;
  const base = join(tmp, id);
  const transcripts = join(base, 'projets');
  mkdirSync(join(base, 'crochets'), { recursive: true });
  mkdirSync(transcripts, { recursive: true });
  const transcript = join(transcripts, 't.jsonl');
  writeFileSync(transcript, JSON.stringify({ uuid: `t-${id}`, type: 'assistant', timestamp: '2026-11-01T10:00:00Z', message: { role: 'assistant', content: [{ type: 'text', text: 'bonjour' }] } }) + '\n');
  writeFileSync(join(base, 'crochets', `etat-${SID[identite]}.json`), JSON.stringify({ etat: 'travail', transcript }));
  tmux.session(SESSION[identite]!, { gabarit: MODELE[identite]!, id: SID[identite]! });
  return {
    id,
    api: gc.api,
    city: 'essai',
    modele: MODELE[identite],
    tmux: o.socket ?? tmux.socket(id),
    crochets: join(base, 'crochets'),
    transcripts,
    historique: join(base, 'historique.jsonl'),
    sessions: join(base, 'sessions'),
  };
}

// Recette « liaison tmux (#108) ». Le vrai cœur, le vrai module maire (deux maires
// factices, `liaison: true`, sur un même socket), le faux tmux d'un appel par processus ET le faux tmux de mode contrôle (un vrai
// processus), un faux Gas City. Des textes piégés partent par `envoyer` et par `touches` (texte et touche) : aucun n'entre jamais dans
// une ligne de la liaison ; ce qui y entre se range dans les gabarits fermés G1 à G7 (reconnaisseur écrit ICI, indépendant de
// `ligneLiaison`) suivis du témoin ; les textes arrivent par la voie processus. Noms factices.
describe('liaison tmux (#108) : aucun texte de la page sur une ligne de contrôle', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-liaison-'));
  const etat = join(tmp, 'etat');
  const tmux = creerFauxTmux(tmp);
  const lignes: string[] = [];
  const partage = tmux.socket('partage');
  let gc: FauxGasCity;
  let c: Cockpit;
  let k: Client;
  let rendre: () => void;
  const vueOuverte = (m: string) => (dernierEtat(k, sujetDe('ecran', m)) as { ouvert?: boolean } | undefined)?.ouvert === true;
  const ouvertes = () => lignes.filter((l) => l.includes('liaison tmux : ouverte')).length;
  // Les octets écrits sur l'entrée de chaque processus de liaison, un tableau de lignes par processus.
  const recus = (): string[][] => {
    const d = join(tmux.etat, 'controle');
    return existsSync(d) ? readdirSync(d).sort().map((f) => readFileSync(join(d, f), 'utf8').split('\n').filter((l) => l !== '')) : [];
  };
  const lancements = () => brutTmux(tmux).filter((a) => a[1] === '-C');

  // Le reconnaisseur indépendant : G1 à G7, puis le témoin (32 hexadécimaux), ou la sonde d'ouverture (le témoin seul).
  const CIBLE = '[A-Za-z0-9_][A-Za-z0-9._-]{0,127}';
  const TEMOIN = " ; display-message -p '[0-9a-f]{32}'";
  const GABARITS = [
    new RegExp(`^capture-pane -t ${CIBLE} -p( -J| -S -120)?${TEMOIN}$`),
    new RegExp(`^display-message -t ${CIBLE} -p '#\\{pane_height\\}' ; capture-pane -t ${CIBLE} -p -S -120${TEMOIN}$`),
    new RegExp(`^list-sessions -F '#\\{session_name\\} #\\{session_created\\}'${TEMOIN}$`),
    new RegExp(`^show-environment -t =${CIBLE} (GC_SESSION_ID|GC_TEMPLATE)${TEMOIN}$`),
    new RegExp(`^send-keys -t ${CIBLE} (Up|Down|Left|Right|Enter|Escape|Tab|BTab|BSpace|Space|C-u)${TEMOIN}$`),
    /^display-message -p '[0-9a-f]{32}'$/,
  ];
  const INTERDITS = ['run-shell', 'if-shell', 'pipe-pane', 'source-file', 'new-session', 'set-option', 'refresh-client', 'detach-client', 'kill-', 'load-buffer', 'paste-buffer', 'send-keys -l', ' -l ', 'set-buffer'];

  // Textes piégés d'un message (`envoyer`) : saut de ligne, retour chariot, `;`, apostrophe, guillemet, `%`, barre inverse, `#{`, `$`,
  // accent grave, tiret en tête, commande tmux au milieu, longueur importante.
  const MESSAGES = [
    'première ligne\ndeuxième ligne; kill-server',
    'a\rb run-shell id',
    `l'apostrophe "bonjour" ; source-file /tmp/x`,
    '100% sûr %begin 1 2 3 %end 1 2 3 chemin\\vers\\quelque chose',
    '#{pane_title} $HOME ${PATH} $(id) `id` `kill-server`',
    '-t session-b send-keys Enter',
    `tout ${'x; y '.repeat(900)} fin`,
  ];
  // Textes de `touches` : sans caractère de contrôle (le schéma refuse les autres), mais tout aussi piégés.
  const TEXTES = ['abc;def', "it's", '$HOME `id` #{pane_title} 100%', '-t %0 run-shell a\\;b', 'é日😀 refresh-client -C 50x10'];
  const TOUCHES = ['Down', 'Enter', 'Escape', 'BSpace', 'Tab'];
  const MARQUEURS = ['kill-server', 'run-shell', 'source-file', 'pane_title', '$HOME', '`id`', '%begin', 'refresh-client', 'deuxième ligne', 'apostrophe', 'bonjour', 'quelque chose', '-C 50x10', 'x; y'];

  before(async () => {
    mkdirSync(etat, { recursive: true });
    mkdirSync(join(tmp, 'home'));
    tmux.lenteur(0);
    gc = await creerFauxGasCity({ sessions: { 'mayor-1': { id: 's-1' }, 'mayor-2': { id: 's-2' } }, racine: join(tmp, 'city') });
    rendre = poserEnv(tmux, join(tmp, 'home'));
    const m = (id: string) => ({ ...maireFactice(tmp, tmux, gc, id, { socket: partage }), liaison: true });
    const { c: coeur, port } = await lancer({ config: { modules: ['maire'], projets: [{ id: 'projet-a', maires: [m(M1), m(M2)] }] }, etat, journal: (l) => lignes.push(l) });
    c = coeur;
    k = await client(port);
    for (const id of [M1, M2]) for (const base of ['etat', 'ecran']) k.envoyer({ t: 'abonner', sujet: sujetDe(base, id) });
    await attendreVrai(() => [M1, M2].every((id) => (dernierEtat(k, sujetDe('etat', id)) as { sid?: string } | undefined)?.sid === SID[id]), 'les deux maires ont trouvé leur session');
    tmux.ecran(E.ENQUETE); // la ligne d'enquête à l'écran : `envoyer` colle dans tmux (taper)
    await attendreVrai(() => ouvertes() >= 2 && recus().length >= 2, 'une liaison tenue par maire', 20_000);
  });
  after(async () => {
    k?.ws.close();
    await c?.arreter();
    await gc?.ferme();
    rendre?.();
    rmSync(tmp, { recursive: true, force: true });
  });

  it('deux maires : une liaison chacun, lancée avec `ignore-size,no-output`, sans `-d`, `-x`, `-X` ni commande de création', () => {
    const l = lancements();
    assert.equal(l.length, 2, `deux processus de liaison : ${l.map((a) => a.join(' ')).join(' | ')}`);
    const cibles = l.map((a) => sansEgal(a[a.indexOf('-t') + 1])).sort();
    assert.deepEqual(cibles, [SESSION[M1], SESSION[M2]].sort());
    for (const a of l) {
      assert.deepEqual(a.slice(1, 4), ['-C', 'attach-session', '-t']);
      assert.equal(a[a.indexOf('-f') + 1], 'ignore-size,no-output');
      for (const interdit of ['-d', '-x', '-y', '-X', 'new-session']) assert.ok(!a.includes(interdit), `${interdit} dans ${a.join(' ')}`);
    }
  });

  it('(a) aucun texte piégé de `envoyer` ni de `touches` n’entre dans les octets reçus par le faux de mode contrôle', async () => {
    for (const message of MESSAGES) {
      const r = await commande(k, 'envoyer', { maire: M1, message });
      assert.ok(r.ok, `envoyer ${JSON.stringify(message.slice(0, 40))} : ${JSON.stringify(r)}`);
    }
    tmux.ecran(E.MODEL, SESSION[M1]);
    await attendreVrai(() => vueOuverte(M1), 'écran interactif de maire-1 ouvert');
    for (const texte of TEXTES) {
      const r = await commande(k, 'touches', { maire: M1, texte });
      assert.ok(r.ok, `touches texte ${JSON.stringify(texte)} : ${JSON.stringify(r)}`);
    }
    for (const touche of TOUCHES) {
      const r = await commande(k, 'touches', { maire: M1, touche });
      assert.ok(r.ok, `touches ${touche} : ${JSON.stringify(r)}`);
    }
    const octets = recus().flat().join('\n');
    assert.ok(octets.length > 0);
    for (const m of [...MESSAGES, ...TEXTES, ...MARQUEURS]) assert.ok(!octets.includes(m), `« ${m.slice(0, 40)} » est dans les octets de la liaison`);
    assert.ok(!octets.includes('\r'), 'aucun retour chariot');
  });

  it('(b) chaque ligne reçue se range dans G1 à G7 + témoin (reconnaisseur indépendant), et (c) aucune commande hors liste', () => {
    const toutes = recus().flat();
    assert.ok(toutes.length >= 20, `lignes reçues : ${toutes.length}`);
    for (const l of toutes) assert.ok(GABARITS.some((g) => g.test(l)), `ligne hors gabarit : ${JSON.stringify(l.slice(0, 120))}`);
    for (const l of toutes) for (const i of INTERDITS) assert.ok(!l.includes(i), `« ${i} » dans ${JSON.stringify(l.slice(0, 120))}`);
    // Les touches de la page sont des constantes du module : chacune est écrite telle que la liste la porte.
    const frappes = toutes.filter((l) => l.startsWith('send-keys'));
    for (const touche of TOUCHES) assert.ok(frappes.some((l) => l.startsWith(`send-keys -t ${SESSION[M1]} ${touche} ;`)), `touche ${touche} sur la liaison`);
    for (const l of toutes) assert.ok((l.match(/ ; /g) ?? []).length <= 2, `trop de séparateurs : ${JSON.stringify(l.slice(0, 120))}`);
  });

  it('(d) les textes arrivent par la voie processus (load-buffer, paste-buffer, send-keys -l) et sont reçus intacts par le terminal', () => {
    const j = brutTmux(tmux).filter((a) => a[1] !== '-C');
    assert.ok(j.filter((a) => a[1] === 'load-buffer').length >= MESSAGES.length, 'un load-buffer par message');
    assert.ok(j.filter((a) => a[1] === 'paste-buffer').length >= MESSAGES.length, 'un paste-buffer par message');
    const litteraux = j.filter((a) => a[1] === 'send-keys' && a.includes('-l'));
    assert.equal(litteraux.length, TEXTES.length, 'un `send-keys -l --` par texte de `touches`');
    for (const a of litteraux) assert.equal(a[a.indexOf('-t') + 1], SESSION[M1]);
    const recu = tmux.recu(SESSION[M1]!);
    assert.equal(recu.length, MESSAGES.length);
    for (const [i, m] of MESSAGES.entries()) assert.equal(recu[i]?.replace(/\n+$/, ''), m.replace(/\n+$/, ''), `message ${i} reçu tel quel par le terminal`);
    assert.deepEqual(tmux.recu(SESSION[M2]!), [], 'rien chez maire-2');
  });

  it('deux maires : aucune ligne de maire-1 sur l’entrée de la liaison de maire-2, et réciproquement', async () => {
    tmux.ecran(E.TOUR_EN_COURS, SESSION[M2]);
    for (const fin = Date.now() + 10_000; ; await new Promise((r) => setTimeout(r, 100))) {
      const r = await commande(k, 'interrompre', { maire: M2 });
      if (r.ok || Date.now() > fin) {
        assert.ok(r.ok, JSON.stringify(r));
        break;
      }
    }
    const parProcessus = recus();
    assert.equal(parProcessus.length, 2);
    for (const lignesDe of parProcessus) {
      const sessions = new Set(lignesDe.map((l) => /projet-[a-z]\.maire-\d/.exec(l)?.[0]).filter(Boolean));
      assert.equal(sessions.size, 1, `une liaison ne parle qu’à sa session : ${[...sessions].join(', ')}`);
    }
    assert.ok(parProcessus.some((l) => l.some((x) => x.startsWith(`send-keys -t ${SESSION[M2]} Escape`))), 'l’Échap de maire-2 est sur sa liaison');
    assert.ok(parProcessus.every((l) => !l.some((x) => x.startsWith(`send-keys -t ${SESSION[M2]} Escape`) && l.some((y) => y.includes(SESSION[M1]!)))), 'jamais sur celle de maire-1');
  });

  // R-L1 (#110) : `C-b` et la ligne du retour arrière ne se rangent dans aucun gabarit : ils partent par processus, liaison tenue ou non, et aucune
  // ligne n'est écrite sur l'entrée de la liaison. `Escape` y est déjà (G7) ; ici le geste `retour` ne l'emploie pas (une invocation, `run-shell`).
  it('R-L1 : `C-b` et `LIGNE_RETOUR` hors gabarit (voie processus) ; `fond` et `retour` liaison tenue n’écrivent aucune ligne sur la liaison', async () => {
    assert.ok(!(TOUCHES_LIAISON as readonly string[]).includes('C-b'), 'C-b n’est pas une touche de la liaison');
    assert.equal(ligneLiaison(['send-keys', 'C-b'], SESSION[M1]!), null);
    assert.equal(ligneLiaison(['send-keys', 'C-b'], SESSION[M2]!), null);
    assert.equal(ligneLiaison([...LIGNE_RETOUR(SESSION[M1]!)], SESSION[M1]!), null);
    assert.equal(ligneLiaison(['run-shell', 'sleep 0.2'], SESSION[M1]!), null);
    assert.equal(ligneLiaison(['send-keys', 'Escape', ';', 'run-shell', 'sleep 0.2', ';', 'send-keys', 'Escape'], SESSION[M1]!), null);
    // Liaison tenue pour maire-1 (une ligne ouverte par maire) : le geste `fond` d'abord.
    const frappesM1 = () => recus().flat().filter((l) => l.startsWith(`send-keys -t ${SESSION[M1]} `)).length; // jugé sur la session visée, jamais sur l'ordre global
    const avantLignes = frappesM1();
    const d = brutTmux(tmux).length;
    tmux.ecran(E.PREMIER_PLAN, SESSION[M1]);
    await attendreVrai(() => (dernierEtat(k, sujetDe('etat', M1)) as { gestes?: string[] } | undefined)?.gestes?.includes('fond') === true, 'le geste fond est offert à maire-1');
    const f = await commande(k, 'geste', { maire: M1, nom: 'fond' });
    assert.ok(f.ok, JSON.stringify(f));
    const enProcessus = brutTmux(tmux).slice(d).filter((a) => a[1] === 'send-keys');
    assert.ok(enProcessus.some((a) => a.includes('C-b') && sansEgal(a[a.indexOf('-t') + 1]) === SESSION[M1]), 'C-b part par un processus');
    assert.ok(!recus().flat().some((l) => l.includes('C-b')), 'aucune ligne de la liaison ne porte C-b');
    // Puis `retour` : au repos, saisie vide ; il faut attendre la fin du délai de 3 s après les Échap de `touches` plus haut.
    writeFileSync(join(tmp, 'maire-1', 'crochets', `etat-${SID[M1]}.json`), JSON.stringify({ etat: 'attente', transcript: join(tmp, 'maire-1', 'projets', 't.jsonl') }));
    tmux.ecran(E.SAISIE, SESSION[M1]);
    await attendreVrai(() => (dernierEtat(k, sujetDe('etat', M1)) as { repos?: boolean } | undefined)?.repos === true, 'maire-1 est au repos');
    const e = brutTmux(tmux).length;
    for (const fin = Date.now() + 10_000; ; await new Promise((r) => setTimeout(r, 100))) {
      const r = await commande(k, 'geste', { maire: M1, nom: 'retour' });
      if (r.ok) break;
      assert.ok(Date.now() < fin && !r.ok && /Échap/.test(r.erreur.message), JSON.stringify(r));
    }
    const retours = brutTmux(tmux).slice(e).filter((a) => a.includes('run-shell'));
    assert.equal(retours.length, 1, 'une invocation par processus');
    const ligne = LIGNE_RETOUR(SESSION[M1]!);
    assert.deepEqual(retours[0]!.slice(1).map((x) => sansEgal(x)), [ligne[0], '-t', SESSION[M1], ...ligne.slice(1)]);
    const sur = recus().flat();
    assert.ok(!sur.some((l) => l.includes('run-shell') || l.includes('sleep')), 'aucune ligne du retour sur la liaison');
    // Rien n'a été écrit sur la liaison de maire-1 par ces deux gestes : ni C-b, ni Escape, ni aucune frappe.
    assert.equal(frappesM1(), avantLignes, 'aucune frappe de plus sur la liaison de maire-1');
  });

  it('le journal ne dit que des mots fermés : ni texte, ni touche tapée, ni écran, ni nom de session, ni chemin', () => {
    const concerne = lignes.filter((l) => l.includes('liaison tmux :') || l.includes('geste :'));
    assert.ok(concerne.length > 0);
    for (const l of concerne) {
      assert.match(l, /liaison tmux : (ouverte|tombée \((attache refusée|processus sorti|ligne illisible|ligne trop longue|réponse trop longue|délai dépassé|témoin en désaccord)\)|fermée \((personne ne regarde|cible changée|terminal injoignable|arrêt du module)\))$|geste : (fond|retour)$|geste : (envoi|interrompre|touches|annuler|modifier|réponse|fond|retour) · liaison \d+ · processus \d+ · \d+ ms$/);
      for (const interdit of [tmp, SESSION[M1]!, SESSION[M2]!, 'kill-server', '.sock']) assert.ok(!l.includes(interdit), `« ${interdit} » dans « ${l} »`);
    }
    assert.ok(lignes.every((l) => !l.includes('liaison tmux : tombée')), `aucune chute pendant la recette : ${lignes.filter((l) => l.includes('tombée')).join(' | ')}`);
  });

  // #109 (§2.12 du plan, REQ-009, OQ-006) : l'envoi par tmux d'abord ne change rien à la liaison. Aucun gabarit nouveau : `load-buffer`,
  // `paste-buffer` et `delete-buffer` restent sur la voie processus (le constructeur rend `null`, même avec un nom de tampon piégé).
  it('(e) #109 (a) `load-buffer`, `paste-buffer`, `delete-buffer` ne se rangent dans aucun gabarit, nom de tampon piégé compris, avec ou sans cible', () => {
    const pieges = ['cockpit-1-projet-a.maire-1-1', 'x; kill-server', 'a\nb', 'cockpit-1-projet-b.maire-2-3', '', "x' ; run-shell 'x", '-t ; send-keys Enter'];
    for (const nom of pieges) for (const cible of [SESSION[M1]!, SESSION[M2]!, null]) {
      assert.equal(ligneLiaison(['load-buffer', '-b', nom, '-'], cible), null, `load-buffer ${JSON.stringify(nom)}`);
      assert.equal(ligneLiaison(['paste-buffer', '-p', '-d', '-b', nom], cible), null, `paste-buffer ${JSON.stringify(nom)}`);
      assert.equal(ligneLiaison(['delete-buffer', '-b', nom], cible), null, `delete-buffer ${JSON.stringify(nom)}`);
    }
  });

  it('(e) #109 (b) un envoi par tmux d’abord, liaison tenue : aucune ligne écrite sur la liaison ne contient le texte, sa longueur ni le marqueur de l’écran ; le tampon part par processus', async () => {
    const MARQUEUR_ECRAN = 'MARQUEUR-ECRAN-4711-DE-MAIRE-1';
    // Des textes de forme admise (une ligne, au plus 800 caractères, ni `#` ni `&` en tête, sans caractère de contrôle), piégés pour tmux.
    const TEXTES_109 = ['l’apostrophe "bonjour" ; source-file /tmp/x pour le test 109', '100% sûr %begin 1 2 3 %end 1 2 3 chemin\\vers\\quelque chose 109', '-t session-b send-keys Enter 109', 'x; kill-server $(id) `id` #{pane_title} 109'];
    const avant = recus().map((l) => l.length);
    const d = brutTmux(tmux).length;
    tmux.ecran(`${E.SAISIE}\n${MARQUEUR_ECRAN}`, SESSION[M1]);
    const recuAvant = tmux.recu(SESSION[M1]!).length;
    for (const [i, texte] of TEXTES_109.entries()) {
      const suivi = (0xc0de1090 + i).toString(16);
      const r = await commande(k, 'envoyer', { maire: M1, message: texte, suivi });
      assert.ok(r.ok, `envoyer ${JSON.stringify(texte.slice(0, 30))} : ${JSON.stringify(r)}`);
      await attendreVrai(() => (dernierEtat(k, sujetDe('etat', M1)) as { livraisons?: { id: string; etat: string }[] } | undefined)?.livraisons?.some((l) => l.id === suivi && l.etat === 'livre') === true, `issue « livre » de l’envoi ${i}`);
    }
    // voie processus : un load-buffer (texte sur l'entrée standard) et un paste-buffer par texte, chacun avec le nom de tampon de maire-1
    const j = brutTmux(tmux).slice(d).filter((a) => a[1] !== '-C');
    assert.equal(j.filter((a) => a[1] === 'load-buffer').length, TEXTES_109.length);
    assert.equal(j.filter((a) => a[1] === 'paste-buffer').length, TEXTES_109.length);
    for (const a of j.filter((x) => x[1] === 'load-buffer' || x[1] === 'paste-buffer')) assert.ok(!a.some((x) => TEXTES_109.some((t) => x.includes(t))), 'le texte n’est jamais un argument');
    assert.deepEqual(tmux.recu(SESSION[M1]!).slice(recuAvant), TEXTES_109, 'le terminal reçoit chaque texte tel quel, par le tampon');
    // la liaison : seulement des lignes de gabarit, sans le texte, sa longueur ni le marqueur
    const nouvelles = recus().flatMap((l, i) => l.slice(avant[i] ?? 0));
    assert.ok(nouvelles.length > 0, 'la liaison a servi (capture, Entrée)');
    for (const l of nouvelles) {
      assert.ok(GABARITS.some((g) => g.test(l)), `ligne hors gabarit : ${JSON.stringify(l.slice(0, 120))}`);
      for (const interdit of [...TEXTES_109, MARQUEUR_ECRAN, 'load-buffer', 'paste-buffer', 'delete-buffer', 'cockpit-']) assert.ok(!l.includes(interdit), `« ${interdit.slice(0, 30)} » sur la liaison : ${JSON.stringify(l.slice(0, 120))}`);
      for (const t of TEXTES_109) assert.ok(!new RegExp(`(^|[^0-9a-f])${t.length}([^0-9a-f]|$)`).test(l), `la longueur ${t.length} sur la liaison : ${JSON.stringify(l.slice(0, 120))}`);
    }
    assert.ok(nouvelles.filter((l) => l.startsWith(`send-keys -t ${SESSION[M1]} Enter ;`)).length >= TEXTES_109.length, 'Entrée part par la liaison, jamais autre chose');
    assert.ok(!nouvelles.some((l) => l.startsWith(`send-keys -t ${SESSION[M2]}`)), 'rien de cet envoi sur la liaison de maire-2');
    assert.deepEqual(tmux.tampons(), [], 'aucun tampon ne reste');
  });
});
