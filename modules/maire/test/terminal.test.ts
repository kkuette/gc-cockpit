// La session tmux du maire introuvable (gc-cockpit#113) : la cible est vérifiée (jamais le nom de l'API tel quel, jamais vide), corrigée
// sans `reset`, et l'état « terminal » est dit en un mot fermé. Un faux tmux EN PROCESSUS (`execTmux` remplacé) qui échoue sur toute
// cible qu'il ne liste pas, cible vide comprise, note chaque appel et le geste dont il descend (#112) ; trois scripts pour classer les
// vraies erreurs du vrai `execTmux`. Noms factices seulement : `session-a`, `session-b`, `main`, `maire-1`, `maire-2`.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { Maire, type ConfigMaire } from '../maire.ts';
import { reperTerminal } from '../web/fil.ts';
import * as E from './fixtures-ecrans.ts';
import { attendre } from './fixtures-envoi.ts';
import { creerFauxGasCity, type FauxGasCity } from './fixtures-plusieurs.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-terminal-'));
const BIN = join(TMP, 'bin');
const JOURNAL = join(TMP, 'lancements');
const SOCKET = join(TMP, 'socket-temoin-7f3a.sock');
const TEMOIN = 'stderr-temoin-5b2c';
mkdirSync(BIN);
const script = (nom: string, corps: string) => {
  const f = join(BIN, nom);
  writeFileSync(f, `#!/bin/bash\n${corps}\n`);
  chmodSync(f, 0o755);
  return f;
};
// Un `tmux` sans serveur (stderr comme celui de tmux, avec un témoin) ; trois accès : en échec muet, qui relaie « no server running »,
// et un `tmux` qui n'est jamais lancé quand la cible manque (il note ses lancements).
script('tmux', `printf 'x\\n' >> "${JOURNAL}"\necho "no server running on ${TEMOIN}" >&2\nexit 1`);
const ACCES_MUET = script('acces-muet', 'exit 1');
const ACCES_SANS_SERVEUR = script('acces-sans-serveur', `echo "no server running on ${TEMOIN}" >&2\nexit 1`);
const ancienPath = process.env.PATH;
process.env.PATH = `${BIN}${delimiter}${process.env.PATH ?? ''}`;
after(() => {
  process.env.PATH = ancienPath;
  rmSync(TMP, { recursive: true, force: true });
});

const GESTE = new AsyncLocalStorage<string>();
const SANS_CIBLE = new Set(['load-buffer', 'list-sessions', 'show-environment']);

// Un serveur tmux simulé, partagé par les maires d'un essai : nom de session → variables d'environnement de session.
interface Monde {
  serveur: boolean;
  sessions: Map<string, Record<string, string>>;
}
const monde = (): Monde => ({ serveur: true, sessions: new Map() });

class MaireMonde extends Maire {
  appels: { geste: string | null; args: string[]; cible: string | null }[] = [];
  private barriere: { pred: (a: string[]) => boolean; promesse: Promise<void> } | null = null;
  tmuxMonde: Monde;
  constructor(cfg: ConfigMaire, sortie: ConstructorParameters<typeof Maire>[1], w: Monde) {
    super(cfg, sortie);
    this.tmuxMonde = w;
  }
  // Tient le prochain appel qui répond au prédicat jusqu'à l'appel de la fonction rendue.
  retenir(pred: (a: string[]) => boolean): () => void {
    let lever!: () => void;
    this.barriere = { pred, promesse: new Promise<void>((ok) => (lever = ok)) };
    return () => {
      this.barriere = null;
      lever();
    };
  }
  protected override async execTmux(args: string[], stdin?: string): Promise<string> {
    const cible = SANS_CIBLE.has(args[0]) ? null : this.state.tmux; // lue avant tout `await`, comme le vrai
    // Une ligne de journal = une écriture (#112).
    this.appels.push({ geste: GESTE.getStore() ?? null, args: [...args], cible });
    const w = this.tmuxMonde;
    if (args[0] === 'list-sessions') {
      if (!w.serveur) throw new Error(`tmux list-sessions : no server running on ${TEMOIN}`);
      return [...w.sessions.keys()].map((n, i) => `${n} ${i + 1}`).join('\n') + '\n';
    }
    if (args[0] === 'show-environment') {
      const nom = args[2].replace(/^=/, '');
      const s = w.sessions.get(nom);
      if (!w.serveur || !s) throw new Error(`tmux show-environment : can't find session ${nom}`);
      const v = args[3];
      return s[v] === undefined ? `-${v}\n` : `${v}=${s[v]}\n`;
    }
    // Toute autre commande vise une cible : elle échoue si le serveur n'a pas cette session (cible vide comprise).
    if (args[0] === 'load-buffer') {
      await this.tenue(args);
      return '';
    }
    const visees = [cible, ...args.flatMap((a, i) => (args[i - 1] === '-t' ? [a] : []))];
    for (const v of visees) if (!w.serveur || !v || !w.sessions.has(v)) throw new Error(`tmux ${args[0]} : can't find session ${v ?? ''}`);
    let sortie = '';
    if (args[0] === 'display-message') sortie = `20\n${[...Array<string>(20).fill(''), ...E.SAISIE.split('\n')].slice(-20).join('\n')}\n`;
    else if (args[0] === 'capture-pane') sortie = `${E.TOUR_EN_COURS}\n`;
    await this.tenue(args);
    void stdin;
    return sortie;
  }
  private async tenue(args: string[]): Promise<void> {
    const b = this.barriere;
    if (b?.pred(args)) await b.promesse;
  }
  tapes = (): string[][] => this.appels.map((a) => a.args).filter((a) => ['send-keys', 'paste-buffer'].includes(a[0]));
}

const ouverts: { gc: FauxGasCity; arret: AbortController; marche: Promise<void> }[] = [];
after(async () => {
  for (const o of ouverts) {
    o.arret.abort();
    await o.gc.ferme();
    await o.marche;
  }
});

function sortie() {
  const s = { journal: [] as string[], etats: [] as unknown[], vides: 0 };
  return { s, publier: (v: unknown) => void s.etats.push(v), ajouter: () => undefined, vider: () => void s.vides++, journal: (m: string) => void s.journal.push(m) };
}
const config = (api: string, o: Partial<ConfigMaire> = {}): ConfigMaire => ({
  api,
  city: 'essai',
  modele: 'mayor',
  tmux: SOCKET,
  crochets: join(TMP, 'crochets'),
  transcripts: join(TMP, 'projets'),
  ...o,
});
const VARIABLES = (id: string, gabarit = 'mayor') => ({ GC_TEMPLATE: gabarit, GC_SESSION_ID: id });

// Un maire qui suit un faux Gas City (session `s-a`, nommée `session-a` par l'API) sur le serveur tmux simulé `w`.
async function demarrer(w: Monde, o: { gabarit?: string; id?: string; nom?: string; cfg?: Partial<ConfigMaire> } = {}) {
  const gabarit = o.gabarit ?? 'mayor';
  const id = o.id ?? 's-a';
  const gc = await creerFauxGasCity({ sessions: { [gabarit]: { id, session_name: o.nom ?? 'session-a' } } });
  const x = sortie();
  const m = new MaireMonde(config(gc.api, { modele: gabarit, ...o.cfg }), x, w);
  m.reevaluationMs = 0;
  const arret = new AbortController();
  const marche = m.run(arret.signal);
  ouverts.push({ gc, arret, marche });
  await attendre(() => gc.ouverts() >= 1 && m.state.sid === id, 'flux ouvert et session suivie');
  return { m, gc, x };
}
const lignesTerminal = (journal: string[]) => journal.filter((l) => l.includes('session tmux du maire'));
const mesures = (journal: string[]) => journal.filter((l) => l.startsWith('envoi : '));

describe('cible vérifiée, jamais vide : le nom de l’API n’est pas un nom de session tmux (BR-5, BR-6, BR-24)', () => {
  it('session sans variables, API qui donne session-a : aucune cible, aucun appel à cible, une ligne de journal, envois « sans terminal », gestes refusés', async () => {
    const w = monde();
    w.sessions.set('main', {}); // une session que tmux liste, sans les variables du maire
    const { m, x } = await demarrer(w);
    assert.equal(m.state.tmux, null);
    assert.equal(m.state.terminal, 'variables-absentes');
    for (let i = 0; i < 3; i++) await m.envoyer(`message ${i}`);
    m.live = { etat: 'travail' };
    const refus = async (p: Promise<unknown>) => assert.rejects(p, /^Error: 503 terminal du maire injoignable \(rien n’est tapé\)$/);
    await refus(m.touchesEcran({ touche: 'Down' }));
    await refus(m.interrompre());
    await m.majInvite(); // la veille ne capture rien sans cible
    assert.deepEqual(m.appels.filter((a) => a.cible !== null), [], 'aucune commande à cible');
    assert.deepEqual(m.tapes(), [], 'rien n’est tapé');
    assert.equal(m.appels.filter((a) => ['load-buffer', 'capture-pane', 'display-message'].includes(a.args[0])).length, 0);
    assert.deepEqual(lignesTerminal(x.s.journal), ['session tmux du maire introuvable : variables absentes de la session'], 'un seul message, rien par envoi ni par geste');
    assert.equal(mesures(x.s.journal).length, 3);
    for (const l of mesures(x.s.journal)) assert.match(l, /^envoi : envoi · sans terminal · gc \d+ ms · total \d+ ms · livré$/);
    // balayage (BR-28) : aucun nom de session, chemin ni stderr dans l'état publié, le journal ni un refus
    const publie = JSON.stringify([m.etat(), x.s.journal]);
    for (const interdit of ['session-a', 'main', SOCKET, TEMOIN]) assert.ok(!publie.includes(interdit), `« ${interdit} » ne sort pas`);
    // `show-environment` toujours avec un nom de session et un nom de variable, jamais `-g`
    for (const a of m.appels.filter((c) => c.args[0] === 'show-environment')) {
      assert.match(a.args.join(' '), /^show-environment -t =[\w.-]+ GC_(TEMPLATE|SESSION_ID)$/);
    }
  });

  it('aucun serveur tmux : « aucune session », cible nulle, l’API ne donne que le sid', async () => {
    const w = monde();
    w.serveur = false;
    const { m, x } = await demarrer(w);
    assert.equal(m.state.tmux, null);
    assert.equal(m.state.terminal, 'aucune-session');
    assert.deepEqual(lignesTerminal(x.s.journal), ['session tmux du maire introuvable : aucune session']);
    assert.ok(!JSON.stringify([m.etat(), x.s.journal]).includes(TEMOIN), 'le stderr de tmux ne sort pas');
  });

  it('le nom de l’API listé par tmux est retenu comme cible (sans variables : lecture seule, les gestes exigent toujours les variables)', async () => {
    const w = monde();
    w.sessions.set('session-a', {});
    const { m } = await demarrer(w);
    assert.equal(m.state.tmux, 'session-a');
    assert.equal(m.state.terminal, 'variables-absentes');
    // sans variables, rien n'est reconnu dans tmux : « terminal du maire injoignable », jamais « réessaie dans un instant » (BR-10, F-1)
    m.live = { etat: 'travail' };
    // (`touchesEcran` juge d'abord l'écran lu : sans écran interactif son refus vient avant le contrôle de session)
    await assert.rejects(m.touchesEcran({ touche: 'Down' }), /^Error: 409 aucun écran interactif/);
    await assert.rejects(m.interrompre(), /^Error: 503 terminal du maire injoignable \(rien n’est tapé\)$/);
    assert.deepEqual(m.tapes(), []);
  });

  it('la raison vient d’une liste fermée : trois mots, leurs trois textes au journal', () => {
    const lignes: string[] = [];
    for (const raison of ['variables-absentes', 'aucune-session', 'acces-en-echec'] as const) {
      const n = sortie();
      const k = new Maire(config('http://127.0.0.1:9'), n);
      k.reset('s-a', null);
      k['poserTerminal'](raison);
      assert.equal(k.state.terminal, raison);
      lignes.push(...n.s.journal);
    }
    assert.deepEqual(lignes, ['session tmux du maire introuvable : variables absentes de la session', 'session tmux du maire introuvable : aucune session', 'session tmux du maire introuvable : commande d’accès en échec']);
  });
});

describe('la cible se prend et se corrige sans relance, sans reset (BR-7, BR-8, BR-25, BR-26)', () => {
  it('les variables apparaissent à chaud : la session est reprise sans reset, « retrouvée » une fois, les gestes et les envois reviennent', async () => {
    const w = monde();
    w.sessions.set('main', {});
    const { m, x } = await demarrer(w);
    assert.equal(m.state.terminal, 'variables-absentes');
    const epoch = m.state.epoch;
    const vides = x.s.vides;
    w.sessions.set('main', VARIABLES('s-a')); // la ville pose les variables
    await m.majInvite(); // la veille de 2 s, jouée à la main : elle réévalue (période de 0 ms ici)
    assert.equal(m.state.tmux, 'main');
    assert.equal(m.state.terminal, undefined, 'champ omis quand la session est reconnue');
    assert.equal(m.state.epoch, epoch, 'pas de reset : le fil n’est pas rejoué');
    assert.equal(x.s.vides, vides);
    assert.deepEqual(lignesTerminal(x.s.journal), ['session tmux du maire introuvable : variables absentes de la session', 'session tmux du maire retrouvée']);
    // un geste passe avec toutes ses gardes : relecture de la session, capture, puis la frappe sur `main`
    m.live = { etat: 'travail' };
    await GESTE.run('echap', () => m.interrompre());
    const geste = m.appels.filter((a) => a.geste === 'echap');
    assert.deepEqual(geste.map((a) => a.args[0]), ['show-environment', 'capture-pane', 'send-keys']);
    assert.deepEqual(geste.at(-1)?.args, ['send-keys', 'Escape']);
    assert.equal(geste.at(-1)?.cible, 'main');
    // un envoi capture de nouveau
    await m.envoyer('bonjour');
    assert.match(mesures(x.s.journal).at(-1) ?? '', /^envoi : envoi · capture \d+ ms · gc \d+ ms/);
  });

  it('la session est renommée : la cible suit sans reset, l’écran gardé est oublié ; un geste jugé sur l’ancien nom ne tape rien (409) ; puis elle disparaît', async () => {
    const w = monde();
    w.sessions.set('main', VARIABLES('s-a'));
    const { m, x } = await demarrer(w);
    assert.equal(m.state.tmux, 'main');
    assert.equal(m.state.terminal, undefined);
    await m.majInvite(); // une capture du guet est gardée
    assert.notEqual(m['ecranGuet'], null);
    const epoch = m.state.epoch;
    const vides = x.s.vides;
    m.live = { etat: 'travail' };
    m.interruptionMs = 0; // le second `interrompre` de l’essai n’est pas refusé par le délai de 3 s
    // le geste a jugé `main` ; sa capture est retenue pendant que la session change de nom
    const lever = m.retenir((a) => a[0] === 'capture-pane' && !a.includes('-S'));
    try {
      const geste = GESTE.run('echap', () => m.interrompre());
      const arrive = geste.then(() => 'fini', () => 'refuse');
      await attendre(() => m.appels.some((a) => a.geste === 'echap' && a.args[0] === 'capture-pane'), 'capture du geste retenue');
      w.sessions.delete('main');
      w.sessions.set('session-b', VARIABLES('s-a'));
      await m.majInvite().catch(() => undefined); // la capture du guet vise `main` : elle échoue, le nom devient douteux
      assert.equal(m['cibleDouteuse'], true);
      await m['reevaluer']();
      assert.equal(m.state.tmux, 'session-b', 'la cible suit le renommage');
      assert.equal(m['ecranGuet'], null, 'la capture d’avant n’est plus celle de cette cible');
      assert.equal(m.state.epoch, epoch, 'sans reset');
      assert.equal(x.s.vides, vides);
      lever();
      assert.equal(await arrive, 'refuse');
      await assert.rejects(geste, /^Error: 409 la session tmux du maire a changé pendant le geste \(rien n’est tapé\)$/);
    } finally {
      lever();
    }
    assert.deepEqual(m.tapes(), [], 'aucune frappe, ni sur l’ancien nom ni sur le nouveau');
    // la session disparaît : cible nulle et mot « aucune session »
    w.sessions.delete('session-b');
    await m['reevaluer']();
    assert.equal(m.state.tmux, null);
    assert.equal(m.state.terminal, 'aucune-session');
    assert.deepEqual(lignesTerminal(x.s.journal), ['session tmux du maire introuvable : aucune session']);
    await assert.rejects(m.interrompre(), /^Error: 503 terminal du maire injoignable \(rien n’est tapé\)$/);
  });

  it('cible changée entre load-buffer et paste-buffer : aucun paste-buffer ne part (le collage tape autant qu’une touche)', async () => {
    const w = monde();
    w.sessions.set('main', VARIABLES('s-a'));
    const { m } = await demarrer(w);
    const lever = m.retenir((a) => a[0] === 'load-buffer');
    try {
      const collage = GESTE.run('collage', () => m.taper('message factice'));
      const fin = collage.then(() => 'fini', () => 'refuse');
      await attendre(() => m.appels.some((a) => a.geste === 'collage' && a.args[0] === 'load-buffer'), 'load-buffer retenu');
      w.sessions.delete('main');
      w.sessions.set('session-b', VARIABLES('s-a'));
      m['cibleDouteuse'] = true;
      await m['reevaluer']();
      assert.equal(m.state.tmux, 'session-b');
      lever();
      assert.equal(await fin, 'refuse');
      await assert.rejects(collage, /^Error: 409 la session tmux du maire a changé pendant le geste/);
    } finally {
      lever();
    }
    // #109 : PROUVAIT « ['load-buffer'] » (le tampon chargé restait sur le serveur tmux : constat F-3 de #113). PROUVE : le tampon nommé est supprimé
    // (`delete-buffer`) quand le collage refuse ; toujours ni paste-buffer ni send-keys.
    assert.deepEqual(m.appels.filter((a) => a.geste === 'collage').map((a) => a.args[0]), ['load-buffer', 'delete-buffer'], 'ni paste-buffer ni send-keys ; le tampon est supprimé');
  });

  it('cible changée pendant la capture qui juge l’invite (envoi sans superviseur) : le collage refuse, rien ne part sur la nouvelle session (F-2)', async () => {
    const w = monde();
    w.sessions.set('main', VARIABLES('s-a'));
    const { m } = await demarrer(w);
    const lever = m.retenir((a) => a[0] === 'capture-pane' && a.includes('-S'));
    try {
      const envoi = GESTE.run('sans-superviseur', () => m['taperSansSuperviseur']('message factice'));
      const fin = envoi.then(() => 'fini', () => 'refuse');
      await attendre(() => m.appels.some((a) => a.geste === 'sans-superviseur' && a.args[0] === 'capture-pane'), 'capture de l’invite retenue');
      w.sessions.delete('main');
      w.sessions.set('session-b', VARIABLES('s-a'));
      m['cibleDouteuse'] = true;
      await m['reevaluer']();
      assert.equal(m.state.tmux, 'session-b');
      lever();
      assert.equal(await fin, 'refuse');
      await assert.rejects(envoi, /^Error: 409 la session tmux du maire a changé pendant le geste \(rien n’est tapé\)$/);
    } finally {
      lever();
    }
    assert.deepEqual(m.tapes(), [], 'aucune frappe, ni sur l’ancien nom ni sur le nouveau');
    assert.equal(m.appels.filter((a) => a.geste === 'sans-superviseur' && a.args[0] === 'load-buffer').length, 0, 'aucun tampon chargé');
  });

  it('un geste qui voit le même identifiant sous un autre nom refuse (409) et demande la réévaluation, il n’adopte jamais la cible', async () => {
    const w = monde();
    w.sessions.set('main', VARIABLES('s-a'));
    const { m } = await demarrer(w);
    m.live = { etat: 'travail' };
    w.sessions.delete('main');
    w.sessions.set('session-b', VARIABLES('s-a'));
    await assert.rejects(m.interrompre(), /^Error: 409 la session tmux n’est plus celle que suit le panneau : réessaie dans un instant \(rien n’est tapé\)$/);
    assert.equal(m.state.tmux, 'main', 'le geste ne corrige pas la cible');
    assert.equal(m['cibleDouteuse'], true);
    await m['reevaluer']();
    assert.equal(m.state.tmux, 'session-b');
    assert.deepEqual(m.tapes(), []);
  });

  it('cible connue, la session disparaît avant toute réévaluation : le geste dit « terminal du maire injoignable » (503), rien n’est tapé, la veille cherche de nouveau', async () => {
    const w = monde();
    w.sessions.set('main', VARIABLES('s-a'));
    const { m } = await demarrer(w);
    assert.equal(m.state.tmux, 'main');
    m.live = { etat: 'travail' };
    w.sessions.delete('main');
    await assert.rejects(m.interrompre(), /^Error: 503 terminal du maire injoignable \(rien n’est tapé\)$/);
    assert.equal(m['cibleDouteuse'], true);
    assert.deepEqual(m.tapes(), []);
    await m['reevaluer']();
    assert.equal(m.state.tmux, null);
    assert.equal(m.state.terminal, 'aucune-session');
  });

  it('la réévaluation ne tourne pas si personne ne regarde ni ne retient (pause), et au plus une fois par période', async () => {
    const w = monde();
    w.sessions.set('main', {});
    const { m } = await demarrer(w);
    const listes = () => m.appels.filter((a) => a.args[0] === 'list-sessions').length;
    m.reevaluationMs = 60_000;
    await m.majInvite();
    await m.majInvite();
    const n = listes();
    await m.majInvite();
    assert.equal(listes(), n, 'dans la période : pas d’exploration de plus');
  });
});

describe('deux maires, deux états (BR-15, BR-27)', () => {
  it('maire-1 sans variables et maire-2 avec : chacun son mot, sa cible, ses lignes de mesure', async () => {
    const w = monde();
    w.sessions.set('session-1', {}); // une session sans les variables du maire-1
    w.sessions.set('session-2', VARIABLES('s-2', 'modele-2'));
    const un = await demarrer(w, { gabarit: 'modele-1', id: 's-1', nom: 'api-1' }); // l’API dit `api-1`, que tmux ne liste pas
    const deux = await demarrer(w, { gabarit: 'modele-2', id: 's-2', nom: 'session-2' });
    assert.equal(un.m.state.terminal, 'variables-absentes');
    assert.equal(deux.m.state.terminal, undefined);
    assert.equal(deux.m.state.tmux, 'session-2');
    await un.m.envoyer('un');
    await deux.m.envoyer('deux');
    assert.match(mesures(un.x.s.journal)[0], /sans terminal/);
    assert.match(mesures(deux.x.s.journal)[0], /^envoi : envoi · capture \d+ ms · gc/);
    assert.deepEqual(lignesTerminal(deux.x.s.journal), [], 'rien dans le journal du maire qui va bien');
    assert.deepEqual(un.m.tapes(), []);
  });
});

describe('les vraies erreurs de tmux et de l’accès, classées sans rien publier (BR-6, BR-13, BR-28)', () => {
  const classer = async (o: Partial<ConfigMaire>) => {
    const m = new Maire(config('http://127.0.0.1:9', o), sortie());
    m.reset('s-a', null);
    return m['explorer']();
  };

  it('tmux sans serveur : « aucune session » ; l’accès qui sort 1 sans rien dire : « commande d’accès en échec » ; l’accès qui relaie « no server running » : « aucune session »', async () => {
    assert.equal((await classer({})).raison, 'aucune-session');
    assert.equal((await classer({ acces: [ACCES_MUET] })).raison, 'acces-en-echec');
    assert.equal((await classer({ acces: [ACCES_SANS_SERVEUR] })).raison, 'aucune-session');
  });

  it('l’erreur d’une commande d’accès ne porte ni son stderr ni son chemin', async () => {
    const m = new Maire(config('http://127.0.0.1:9', { acces: [ACCES_SANS_SERVEUR] }), sortie());
    const e = await m.tmux(['list-sessions']).then(() => null, (x: Error) => x);
    assert.match(e?.message ?? '', /^commande d’accès : code 1$/);
  });

  it('sans cible : aucune commande à cible, aucun processus lancé (cible nulle ou vide)', async () => {
    rmSync(JOURNAL, { force: true });
    const m = new Maire(config('http://127.0.0.1:9'), sortie());
    for (const cible of [null, '']) {
      m.reset('s-a', cible);
      for (const cmd of [['capture-pane', '-p'], ['send-keys', 'Down'], ['paste-buffer', '-b', 'x'], ['display-message', '-p', 'x']]) {
        await assert.rejects(m.tmux(cmd), /^Error: 503 terminal du maire injoignable$/);
      }
    }
    assert.equal(existsSync(JOURNAL), false, 'aucun lancement de tmux');
    await assert.rejects(m.tmux(['list-sessions']), /no server running/); // une commande sans cible, elle, part
    assert.equal(readFileSync(JOURNAL, 'utf8'), 'x\n', 'un seul lancement : le list-sessions');
  });
});

describe('le repère de la page (BR-12)', () => {
  it('trois mots : texte fixe et titre en mots, sans nom ; champ absent ou mot inconnu : rien', () => {
    for (const [mot, raison] of [['variables-absentes', 'variables absentes de la session'], ['aucune-session', 'aucune session'], ['acces-en-echec', 'commande d’accès en échec']] as const) {
      const r = reperTerminal(mot);
      assert.equal(r?.texte, 'terminal du maire injoignable');
      assert.ok(r?.titre.includes(`(${raison})`));
      assert.ok(r?.titre.includes('Il la reprend seul'));
    }
    for (const x of [undefined, null, '', 'autre-mot', 42, true, { a: 1 }, 'constructor', '__proto__']) assert.equal(reperTerminal(x), null);
  });
});
