// La liaison tmux (gc-cockpit#108, WI-1) : le constructeur de lignes fermées, l'analyseur du mode contrôle et son appariement (C-1 :
// un `%error` termine la ligne ; C-2 : hors bloc, seule la liste fermée des notifications est ignorée), les bornes, le recul, la
// fermeture. Deux familles d'essais : un processus FACTICE en mémoire (octets scriptés un à un, horloge injectée) et le faux de
// mode contrôle (`faux-tmux-controle.mjs`, vrai processus). Noms factices seulement : `session-a`, `session-b`.
import assert from 'node:assert/strict';
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ChuteLiaison,
  DELAI_LIAISON_MS,
  ErreurCommandeLiaison,
  Liaison,
  LigneFermee,
  MAX_EN_VOL_LIAISON,
  MAX_LIGNE_LIAISON,
  MAX_REPONSE_LIAISON,
  NOTIFICATIONS_TMUX,
  RECUL_LIAISON_MS,
  RECUL_MAX_LIAISON_MS,
  TENUE_STABLE_MS,
  TOUCHES_LIAISON,
  ligneLiaison,
  type ChangementLiaison,
} from '../liaison.ts';

const ICI = dirname(fileURLToPath(import.meta.url));
const FAUX_CONTROLE = join(ICI, 'fixtures', 'faux-tmux-controle.mjs');
const FAUX_SH = join(ICI, 'fixtures', 'faux-tmux.sh');
const TMP = mkdtempSync(join(tmpdir(), 'maire-liaison-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

const tick = () => new Promise<void>((r) => setImmediate(r));
const attendre = async (ok: () => boolean, quoi: string, ms = 10_000): Promise<void> => {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > fin) throw new Error(`attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 5));
  }
};

// ── Le constructeur de lignes ─────────────────────────────────────────────────

describe('ligneLiaison : les gabarits G1 à G7', () => {
  const T = (args: string[], cible: string | null = 'session-a') => ligneLiaison(args, cible);
  it('chaque gabarit rend sa ligne fermée et son nombre de commandes', () => {
    const cas: [string[], string, number, boolean][] = [
      [['capture-pane', '-p'], 'capture-pane -t session-a -p', 1, false],
      [['capture-pane', '-p', '-J'], 'capture-pane -t session-a -p -J', 1, false],
      [['capture-pane', '-p', '-S', '-120'], 'capture-pane -t session-a -p -S -120', 1, false],
      [
        ['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', 'session-a', '-p', '-S', '-120'],
        "display-message -t session-a -p '#{pane_height}' ; capture-pane -t session-a -p -S -120",
        2,
        false,
      ],
      [['list-sessions', '-F', '#{session_name} #{session_created}'], "list-sessions -F '#{session_name} #{session_created}'", 1, false],
      [['show-environment', '-t', '=session-b', 'GC_SESSION_ID'], 'show-environment -t =session-b GC_SESSION_ID', 1, false],
      [['show-environment', '-t', '=session-b', 'GC_TEMPLATE'], 'show-environment -t =session-b GC_TEMPLATE', 1, false],
      [['send-keys', 'Enter'], 'send-keys -t session-a Enter', 1, true],
      [['send-keys', 'C-u'], 'send-keys -t session-a C-u', 1, true],
    ];
    for (const [args, texte, k, ecriture] of cas) {
      const l = T(args);
      assert.ok(l instanceof LigneFermee, args.join(' '));
      assert.equal(l.texte, texte);
      assert.equal(l.commandes, k);
      assert.equal(l.ecriture, ecriture);
    }
  });
  it('toute touche de la liste fermée passe, et la ligne porte la constante du module', () => {
    for (const k of TOUCHES_LIAISON) assert.equal(T(['send-keys', k])?.texte, `send-keys -t session-a ${k}`);
    assert.deepEqual([...TOUCHES_LIAISON].sort(), ['BSpace', 'BTab', 'C-u', 'Down', 'Enter', 'Escape', 'Left', 'Right', 'Space', 'Tab', 'Up'].sort());
  });
  it('tout le reste rend null : la voie processus', () => {
    const non: [string[], (string | null)?][] = [
      [['load-buffer', '-b', 'cockpit-1', '-']],
      [['paste-buffer', '-p', '-d', '-b', 'cockpit-1']],
      [['send-keys', '-l', '1']],
      [['send-keys', '-l', '--', 'texte; run-shell id']],
      [['send-keys', 'a']],
      [['send-keys', 'Enter', 'Enter']],
      [['send-keys']],
      [['send-keys', 'enter']],
      [['send-keys', 'C-c']],
      [['refresh-client', '-C', '50x10']],
      [['run-shell', 'id']],
      [['if-shell', 'true', 'kill-server']],
      [['pipe-pane', 'cat']],
      [['source-file', '/x']],
      [['new-session']],
      [['set-option', 'x', 'y']],
      [['detach-client']],
      [['kill-session']],
      [['capture-pane']],
      [['capture-pane', '-p', '-S', '-1']],
      [['capture-pane', '-p', '-J', '-S', '-120']],
      [['capture-pane', '-p', '-t', 'session-a']],
      [['capture-pane', '-p', ';', 'kill-server']],
      [['display-message', '-p', '#{pane_height}']],
      [['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', 'session-b', '-p', '-S', '-120']], // autre cible que celle de la ligne
      [['display-message', '-p', 'x', ';', 'capture-pane', '-t', 'session-a', '-p', '-S', '-120']],
      [['list-sessions']],
      [['list-sessions', '-F', '#{session_name}']],
      [['show-environment', '-t', 'session-b', 'GC_SESSION_ID']], // sans `=`
      [['show-environment', '-t', '=session-b', 'PATH']],
      [['show-environment', '-t', '=session-b']],
      [['show-environment', '-t', '=session-b', 'GC_TEMPLATE', 'x']],
      [[]],
    ];
    for (const [args] of non) assert.equal(T(args), null, args.join(' '));
  });
  it('sans cible (null, vide, hors motif), plus aucune ligne ciblée ; list-sessions et show-environment n’en ont pas besoin', () => {
    for (const c of [null, '', ' ']) {
      assert.equal(T(['capture-pane', '-p'], c), null);
      assert.equal(T(['send-keys', 'Enter'], c), null);
      assert.equal(T(['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', 'session-a', '-p', '-S', '-120'], c), null);
    }
    assert.ok(T(['list-sessions', '-F', '#{session_name} #{session_created}'], null));
    assert.ok(T(['show-environment', '-t', '=session-b', 'GC_TEMPLATE'], null));
  });
  // Un essai par caractère que l'analyse de tmux interpréterait : refusé dans la cible comme dans le nom de G6.
  const INTERDITS: [string, string][] = [
    [' ', 'espace'], [';', 'point-virgule'], ["'", 'apostrophe'], ['"', 'guillemet'], ['\\', 'barre inverse'], ['$', 'dollar'], ['#', 'dièse'],
    ['%', 'pour cent'], ['~', 'tilde'], ['{', 'accolade ouvrante'], ['}', 'accolade fermante'], ['\n', 'saut de ligne'], ['\r', 'retour chariot'],
    ['\t', 'tabulation'], ['\x00', 'nul'], ['\x1b', 'échappement'], ['\x7f', 'suppression'], ['`', 'accent grave'], ['=', 'égal'], [':', 'deux-points'],
    ['/', 'barre'], ['*', 'étoile'], ['?', 'point d’interrogation'], ['!', 'exclamation'], ['(', 'parenthèse'], ['&', 'esperluette'], ['|', 'barre verticale'], ['<', 'inférieur'],
  ];
  for (const [c, nom] of INTERDITS) {
    it(`le caractère « ${nom} » est refusé dans la cible et dans le nom de G6`, () => {
      for (const v of [`a${c}b`, `${c}ab`, `ab${c}`]) {
        assert.equal(T(['capture-pane', '-p'], v), null);
        assert.equal(T(['send-keys', 'Enter'], v), null);
        assert.equal(T(['show-environment', '-t', `=${v}`, 'GC_TEMPLATE'], null), null);
        assert.equal(T(['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', v, '-p', '-S', '-120'], v), null);
      }
    });
  }
  it('une cible qui commence par « - » ou « . », ou qui dépasse 128 caractères, est refusée ; 128 passe', () => {
    for (const v of ['-t', '.a', '--', 'a'.repeat(129)]) assert.equal(T(['capture-pane', '-p'], v), null);
    assert.ok(T(['capture-pane', '-p'], 'a'.repeat(128)));
    assert.ok(T(['capture-pane', '-p'], 'a.b-c_d'));
  });
  it('aucune ligne ne porte de saut de ligne, et le seul « ; » est le séparateur constant de G4', () => {
    for (const k of TOUCHES_LIAISON) assert.ok(!T(['send-keys', k])!.texte.includes('\n'));
    assert.equal(T(['capture-pane', '-p', '-J'])!.texte.includes(';'), false);
    assert.equal(T(['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', 'session-a', '-p', '-S', '-120'])!.texte.split(';').length, 2);
  });
  it('on ne fabrique pas de LigneFermee à la main, et `envoyer` n’accepte rien d’autre', async () => {
    assert.throws(() => new LigneFermee(Symbol('x'), 'run-shell id', 1, false));
    const m = monde();
    await m.tenir();
    const faux = { texte: 'run-shell id', commandes: 1, ecriture: false } as unknown as LigneFermee;
    await assert.rejects(m.l.envoyer(faux), ChuteLiaison);
    assert.equal(m.p().ecrit, `display-message -p 'w1'\n`, 'rien d’autre n’a été écrit');
  });
});

// ── Un processus factice en mémoire, une horloge injectée ───────────────────────────────

class ProcFaux extends EventEmitter {
  ecrit = '';
  stdinFerme = false;
  signaux: string[] = [];
  exitCode: number | null = null;
  signalCode: string | null = null;
  pid = 4242;
  stdout = Object.assign(new EventEmitter(), { setEncoding: () => undefined });
  stderr = new EventEmitter();
  stdin = {
    write: (s: string) => {
      this.ecrit += s;
      return true;
    },
    end: () => {
      this.stdinFerme = true;
    },
    on: () => undefined,
  };
  kill(sig: string) {
    this.signaux.push(sig);
    return true;
  }
  feed(s: string) {
    this.stdout.emit('data', s);
  }
  sortir(code = 0) {
    this.exitCode = code;
    this.emit('exit', code, null);
  }
  get lignes(): string[] {
    return this.ecrit.split('\n').filter(Boolean);
  }
}

function horloge() {
  let t = 1000;
  let id = 0;
  const q: { at: number; f: () => void; id: number }[] = [];
  return {
    maintenant: () => t,
    planifier: (f: () => void, ms: number) => {
      const x = { at: t + ms, f, id: id++ };
      q.push(x);
      return () => {
        const i = q.indexOf(x);
        if (i >= 0) q.splice(i, 1);
      };
    },
    avancer(ms: number) {
      const fin = t + ms;
      for (;;) {
        q.sort((a, b) => a.at - b.at || a.id - b.id);
        const x = q[0];
        if (!x || x.at > fin) break;
        q.shift();
        t = Math.max(t, x.at);
        x.f();
      }
      t = fin;
    },
    get pendantes() {
      return q.length;
    },
  };
}

function monde(opts: { lancerEchoue?: boolean } = {}) {
  const h = horloge();
  const procs: ProcFaux[] = [];
  const evts: ChangementLiaison[] = [];
  const lancements: string[] = [];
  let w = 0;
  let n = 100;
  const l = new Liaison({
    lancer: (cible) => {
      lancements.push(cible);
      if (opts.lancerEchoue) throw new Error('lancement impossible');
      const p = new ProcFaux();
      procs.push(p);
      return p as unknown as ChildProcessWithoutNullStreams;
    },
    maintenant: h.maintenant,
    planifier: h.planifier,
    auChangement: (c) => evts.push(c),
    temoin: () => `w${++w}`,
  });
  const p = () => procs[procs.length - 1] as ProcFaux;
  // Un bloc complet ; le numéro croît de 1 à 4 (jamais consécutif).
  const bloc = (donnees: string[], fin: 'end' | 'error' = 'end', num?: number) => {
    n += num === undefined ? 1 + (n % 4) : 0;
    const k = num ?? n;
    return `%begin 5 ${k} 1\n${donnees.map((d) => `${d}\n`).join('')}%${fin} 5 ${k} 1\n`;
  };
  const attache = () => {
    n += 2;
    return `%begin 5 ${n} 0\n%end 5 ${n} 0\n%session-changed $0 session-a\n`;
  };
  const tenir = async (cible = 'session-a') => {
    assert.equal(l.ouvrir(cible), true);
    p().feed(attache());
    p().feed(bloc([`w${w}`]));
    assert.equal(l.etat, 'tenue');
    await tick();
  };
  return { l, h, procs, evts, lancements, p, bloc, attache, tenir, temoin: () => `w${w}`, numero: () => n };
}
const G1 = () => ligneLiaison(['capture-pane', '-p'], 'session-a')!;
const G4 = () => ligneLiaison(['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', 'session-a', '-p', '-S', '-120'], 'session-a')!;
const G3 = () => ligneLiaison(['capture-pane', '-p', '-S', '-120'], 'session-a')!;
const G7 = (k = 'Down') => ligneLiaison(['send-keys', k], 'session-a')!;
const reste = (p: Promise<unknown>) => p.then(() => 'ok', (e: Error) => e);

describe('ouverture, sonde, lignes écrites', () => {
  it('attache puis sonde : tenue seulement quand le témoin de la sonde est revenu ; un seul processus ; une ligne « ouverte »', async () => {
    const m = monde();
    assert.equal(m.l.ouvrir('session-a'), true);
    assert.equal(m.l.etat, 'ouverture');
    assert.equal(m.l.tenuePour('session-a'), false);
    assert.equal(m.p().ecrit, '', 'aucune ligne avant le bloc d’attache');
    assert.equal(m.l.ouvrir('session-a'), false, 'pas un second processus');
    m.p().feed(m.attache());
    assert.equal(m.p().ecrit, `display-message -p 'w1'\n`, 'la sonde : le témoin seul');
    assert.equal(m.l.etat, 'ouverture');
    m.p().feed(m.bloc(['w1']));
    assert.equal(m.l.etat, 'tenue');
    assert.equal(m.l.tenuePour('session-a'), true);
    assert.equal(m.l.tenuePour('session-b'), false, 'attachée à une cible, pas à une autre');
    assert.equal(m.l.tenuePour(null), false);
    assert.deepEqual(m.evts, [{ etat: 'ouverte' }]);
    assert.equal(m.lancements.length, 1);
  });
  it('une cible nulle ou hors motif : aucun lancement', () => {
    const m = monde();
    for (const c of [null, '', 'a b', 'a;b', "a'b"]) assert.equal(m.l.ouvrir(c), false);
    assert.equal(m.lancements.length, 0);
    assert.equal(m.l.etat, 'fermee');
  });
  it('une ligne : la ligne fermée, puis un témoin ; la réponse est celle du bloc (lignes jointes par \\n, \\n final)', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G1());
    assert.equal(m.p().ecrit.endsWith(`capture-pane -t session-a -p ; display-message -p 'w2'\n`), true, 'écrite de façon synchrone');
    m.p().feed(m.bloc(['ligne un', '', 'ligne trois']));
    m.p().feed(m.bloc(['w2']));
    assert.equal(await r, 'ligne un\n\nligne trois\n');
  });
  it('un bloc vide donne une chaîne vide, un bloc d’une ligne vide donne « \\n »', async () => {
    const m = monde();
    await m.tenir();
    let r = m.l.envoyer(G1());
    m.p().feed(m.bloc([]));
    m.p().feed(m.bloc(['w2']));
    assert.equal(await r, '');
    r = m.l.envoyer(G1());
    m.p().feed(m.bloc(['']));
    m.p().feed(m.bloc(['w3']));
    assert.equal(await r, '\n');
  });
  it('G4 : deux blocs de commande puis le témoin ; la réponse est leur concaténation, comme la sortie d’un processus', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G4());
    assert.match(m.p().lignes.at(-1) as string, /^display-message -t session-a -p '#\{pane_height\}' ; capture-pane -t session-a -p -S -120 ; display-message -p 'w2'$/);
    m.p().feed(m.bloc(['40']));
    m.p().feed(m.bloc(['a', 'b']));
    m.p().feed(m.bloc(['w2']));
    assert.equal(await r, '40\na\nb\n');
  });
  it('les blocs peuvent arriver en morceaux quelconques, octet par octet', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G4());
    const flux = m.bloc(['40']) + '%output %0 bruit\n' + m.bloc(['x', 'y']) + m.bloc(['w2']);
    for (const c of flux) m.p().feed(c);
    assert.equal(await r, '40\nx\ny\n');
  });
  it('plusieurs lignes en vol : chaque réponse va à sa ligne, par l’ordre', async () => {
    const m = monde();
    await m.tenir();
    const a = m.l.envoyer(G1());
    const b = m.l.envoyer(G7('Enter'));
    const c = m.l.envoyer(G4());
    m.p().feed(m.bloc(['A']) + m.bloc(['w2']) + m.bloc([]) + m.bloc(['w3']) + m.bloc(['H']) + m.bloc(['C']) + m.bloc(['w4']));
    assert.deepEqual(await Promise.all([a, b, c]), ['A\n', '', 'H\nC\n']);
  });
  it('un écran qui contient un %end d’un autre numéro, ou un %begin, reste de la donnée', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G1());
    m.p().feed(m.bloc(['avant', '%end 5 1 1', '%begin 5 999 1', '%error 5 3 1', '%exit', 'après']));
    m.p().feed(m.bloc(['w2']));
    assert.equal(await r, 'avant\n%end 5 1 1\n%begin 5 999 1\n%error 5 3 1\n%exit\naprès\n');
    assert.equal(m.l.etat, 'tenue');
  });
});

describe('C-1 : un %error termine la ligne (tmux abandonne le reste de la liste)', () => {
  it('%error en première position : erreur fermée sans le texte de tmux, aucun bloc de témoin, aucune chute', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G1());
    m.p().feed(m.bloc(["can't find pane: /secret/chemin"], 'error'));
    const e = await reste(r);
    assert.ok(e instanceof ErreurCommandeLiaison);
    assert.doesNotMatch((e as Error).message, /secret|pane/);
    assert.equal(m.l.etat, 'tenue');
    assert.equal(m.l.enVol, 0, 'la ligne n’attend plus rien');
    assert.deepEqual(m.evts, [{ etat: 'ouverte' }], 'aucune ligne d’état');
  });
  it('%error en deuxième position de G4 : les données de la première sont jetées, pas de témoin attendu', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G4());
    m.p().feed(m.bloc(['40']));
    m.p().feed(m.bloc(["can't find pane: nonexist"], 'error'));
    assert.ok((await reste(r)) instanceof ErreurCommandeLiaison);
    assert.equal(m.l.etat, 'tenue');
    assert.equal(m.l.enVol, 0);
  });
  it('un %error sur une écriture (send-keys) : même erreur, jamais rejouée (une seule ligne écrite)', async () => {
    const m = monde();
    await m.tenir();
    const avant = m.p().lignes.length;
    const r = m.l.envoyer(G7('Escape'));
    m.p().feed(m.bloc(['x'], 'error'));
    assert.ok((await reste(r)) instanceof ErreurCommandeLiaison);
    assert.equal(m.p().lignes.length, avant + 1);
    assert.equal(m.lancements.length, 1);
  });
  it('le délai écoulé ensuite ne fait pas tomber la liaison : une erreur de tmux ne devient jamais un délai', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G1());
    m.p().feed(m.bloc(['x'], 'error'));
    await reste(r);
    m.h.avancer(DELAI_LIAISON_MS * 3);
    assert.equal(m.l.etat, 'tenue');
    assert.deepEqual(m.evts, [{ etat: 'ouverte' }]);
  });
  it('la ligne suivante, déjà en file, est appariée à ses propres blocs', async () => {
    const m = monde();
    await m.tenir();
    const a = m.l.envoyer(G1());
    const b = m.l.envoyer(G1());
    m.p().feed(m.bloc(['boum'], 'error') + m.bloc(['B']) + m.bloc(['w3']));
    assert.ok((await reste(a)) instanceof ErreurCommandeLiaison);
    assert.equal(await b, 'B\n');
  });
  it('20 lignes en erreur alternées avec des lignes réussies : aucune chute, chaque réponse à sa ligne', async () => {
    const m = monde();
    await m.tenir();
    for (let i = 0; i < 20; i++) {
      const erreur = i % 2 === 0;
      const deux = i % 4 === 0; // G4 (deux commandes) ou G1
      const r = m.l.envoyer(deux ? G4() : G1());
      const w = /display-message -p '(w\d+)'$/.exec(m.p().lignes.at(-1) as string)![1] as string;
      if (erreur) m.p().feed(deux ? m.bloc(['40']) + m.bloc(['non'], 'error') : m.bloc(['non'], 'error'));
      else m.p().feed(m.bloc([`réponse ${i}`]) + m.bloc([w]));
      if (erreur) assert.ok((await reste(r)) instanceof ErreurCommandeLiaison, `ligne ${i}`);
      else assert.equal(await r, `réponse ${i}\n`);
      assert.equal(m.l.etat, 'tenue', `ligne ${i}`);
    }
    assert.deepEqual(m.evts, [{ etat: 'ouverte' }]);
  });
  it('le bloc du témoin fermé par %error, ou contenant autre chose : chute « témoin en désaccord »', async () => {
    for (const faux of [(m: ReturnType<typeof monde>) => m.bloc(['w2'], 'error'), (m: ReturnType<typeof monde>) => m.bloc(['autre']), (m: ReturnType<typeof monde>) => m.bloc(['w2', 'w2']), (m: ReturnType<typeof monde>) => m.bloc([])]) {
      const m = monde();
      await m.tenir();
      const r = m.l.envoyer(G1());
      m.p().feed(m.bloc(['A']));
      m.p().feed(faux(m));
      const e = await reste(r);
      assert.ok(e instanceof ChuteLiaison);
      assert.equal((e as ChuteLiaison).raison, 'témoin en désaccord');
      assert.equal(m.l.etat, 'recul');
      assert.deepEqual(m.evts.at(-1), { etat: 'tombée', raison: 'témoin en désaccord' });
    }
  });
  it('la sonde fermée par %error : « témoin en désaccord »', () => {
    const m = monde();
    m.l.ouvrir('session-a');
    m.p().feed(m.attache());
    m.p().feed(m.bloc(['w1'], 'error'));
    assert.equal(m.l.etat, 'recul');
    assert.deepEqual(m.evts, [{ etat: 'tombée', raison: 'témoin en désaccord' }]);
  });
  it('le bloc d’attache fermé par %error : « attache refusée »', () => {
    const m = monde();
    m.l.ouvrir('session-a');
    m.p().feed(m.bloc(["can't find session"], 'error'));
    assert.deepEqual(m.evts, [{ etat: 'tombée', raison: 'attache refusée' }]);
    assert.equal(m.p().signaux.length, 0);
    assert.equal(m.p().stdinFerme, true);
  });
});

describe('C-2 : hors bloc, rien d’inconnu n’est toléré', () => {
  const chute = async (feed: (m: ReturnType<typeof monde>) => string, raison = 'ligne illisible') => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G1());
    m.p().feed(feed(m));
    const e = await reste(r);
    assert.ok(e instanceof ChuteLiaison, String(e));
    assert.equal((e as ChuteLiaison).raison, raison);
    assert.equal(m.l.etat, 'recul');
    assert.deepEqual(m.evts.at(-1), { etat: 'tombée', raison });
  };
  it('%end hors bloc', () => chute(() => '%end 5 999 1\n'));
  it('%error hors bloc', () => chute(() => '%error 5 999 1\n'));
  it('%begin sans ligne en attente (bloc en surnombre)', async () => {
    const m = monde();
    await m.tenir();
    m.p().feed(m.bloc(['x']));
    assert.equal(m.l.etat, 'recul');
    assert.deepEqual(m.evts.at(-1), { etat: 'tombée', raison: 'ligne illisible' });
  });
  it('%begin dont le numéro ne croît pas (égal, ou plus petit)', async () => {
    for (const delta of [0, -1, -50]) {
      const m = monde();
      await m.tenir();
      const r = m.l.envoyer(G1());
      m.p().feed(m.bloc(['x'], 'end', m.numero() + delta)); // jamais strictement plus grand que le bloc précédent
      const e = await reste(r);
      assert.ok(e instanceof ChuteLiaison, `delta ${delta}`);
      assert.equal((e as ChuteLiaison).raison, 'ligne illisible');
    }
  });
  it('une notification inconnue, ou une ligne sans « % »', async () => {
    await chute(() => '%foo bar\n');
    await chute(() => 'du texte\n');
    await chute(() => '\n');
    await chute(() => '%\n');
    await chute(() => ' %output %0 x\n');
  });
  it('chaque nom de NOTIFICATIONS_TMUX est ignoré, avec ou sans donnée, entre deux blocs comme avant le premier', async () => {
    assert.equal(NOTIFICATIONS_TMUX.includes('begin'), false);
    assert.equal(NOTIFICATIONS_TMUX.includes('end'), false);
    assert.equal(NOTIFICATIONS_TMUX.includes('error'), false);
    assert.equal(NOTIFICATIONS_TMUX.includes('exit'), false);
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G1());
    for (const nom of NOTIFICATIONS_TMUX) m.p().feed(`%${nom}\n%${nom} $0 donnée %end 1 2 3\n`);
    m.p().feed(m.bloc(['ok']) + m.bloc(['w2']));
    assert.equal(await r, 'ok\n');
    assert.equal(m.l.etat, 'tenue');
  });
  it('%exit (seul ou suivi d’une raison) : « processus sorti »', async () => {
    await chute(() => '%exit\n', 'processus sorti');
    await chute(() => '%exit server exited\n', 'processus sorti');
  });
  it('un écran dont toutes les lignes après un faux %end commencent par « % » : chute, aucune réponse', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G1());
    const n = 100 + 9;
    // Le vrai bloc s'ouvre (n), l'écran imite sa fin exacte, puis des lignes qui commencent toutes par « % », noms de la liste compris.
    m.p().feed(`%begin 5 ${n} 1\navant\n%end 5 ${n} 1\n`);
    // si ce n'est pas le numéro attendu, le bloc est déjà fermé par le vrai : ce qui suit est « hors bloc »
    for (const nom of ['%output %0 a', '%layout-change @0', '%message x', '%end 5 1 1', '%foo']) m.p().feed(`${nom}\n`);
    const e = await reste(r);
    assert.ok(e instanceof ChuteLiaison);
    assert.equal(m.l.etat, 'recul');
  });
  it('un faux %error dans un écran : la ligne rend une erreur sans donnée, puis chute « ligne illisible »', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G1());
    const n = 109;
    m.p().feed(`%begin 5 ${n} 1\navant\n%error 5 ${n} 1\n`); // le faux %error exact termine la ligne en erreur
    assert.ok((await reste(r)) instanceof ErreurCommandeLiaison);
    assert.equal(m.l.etat, 'tenue');
    m.p().feed('le reste de l’écran\n%end 5 109 1\n'); // la suite réelle, hors bloc
    assert.equal(m.l.etat, 'recul');
    assert.deepEqual(m.evts.at(-1), { etat: 'tombée', raison: 'ligne illisible' });
  });
  it('un faux %error suivi d’un faux bloc qui absorbe la suite : les blocs restent décalés, « témoin en désaccord » sur la ligne suivante', async () => {
    const m = monde();
    await m.tenir();
    const a = m.l.envoyer(G1());
    const b = m.l.envoyer(G1());
    // écran de la première ligne : faux %error, puis un faux bloc ouvert qui avale la suite réelle (dont le vrai %end de a)
    m.p().feed(`%begin 5 109 1\nx\n%error 5 109 1\n%begin 5 110 1\nreste\n%end 5 109 1\n`);
    assert.ok((await reste(a)) instanceof ErreurCommandeLiaison);
    assert.equal(m.l.etat, 'tenue');
    m.p().feed(`%end 5 110 1\n`); // le faux bloc se ferme : c'est le « bloc de commande » de b
    m.p().feed(m.bloc(['B'], 'end', 112)); // le vrai bloc de commande de b arrive à la place du témoin
    const e = await reste(b);
    assert.ok(e instanceof ChuteLiaison);
    assert.equal((e as ChuteLiaison).raison, 'témoin en désaccord');
  });
  it('aucune réponse n’est rendue sans le vrai témoin de sa ligne (faux %end exact après des données)', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G1());
    const n = 109;
    m.p().feed(`%begin 5 ${n} 1\nécran tronqué\n%end 5 ${n} 1\n`); // fin imitée : le bloc de commande est « fermé » trop tôt
    m.p().feed(`la suite de l’écran\n`); // hors bloc : chute
    const e = await reste(r);
    assert.ok(e instanceof ChuteLiaison);
    assert.notEqual(e, 'écran tronqué\n');
  });
});

describe('bornes', () => {
  it('un flot de 10 Mio de %output : mémoire bornée, liaison toujours tenue, aucune réponse inventée', async () => {
    const m = monde();
    await m.tenir();
    const l = `%output %0 ${'x'.repeat(1000)}\n`;
    const avant = process.memoryUsage().heapUsed;
    for (let o = 0; o < 10 * 1024 * 1024; o += l.length) m.p().feed(l);
    const apres = process.memoryUsage().heapUsed;
    assert.equal(m.l.etat, 'tenue');
    assert.equal(m.l.enVol, 0);
    assert.ok(apres - avant < 64 * 1024 * 1024, `le tas a grossi de ${((apres - avant) / 1048576).toFixed(0)} Mio`);
  });
  it('un flot en morceaux qui coupent les lignes en deux reste borné et ignoré', async () => {
    const m = monde();
    await m.tenir();
    const flux = `%output %0 ${'y'.repeat(5000)}\n`.repeat(40);
    for (let i = 0; i < flux.length; i += 777) m.p().feed(flux.slice(i, i + 777));
    assert.equal(m.l.etat, 'tenue');
  });
  it('une ligne sans fin au-delà de MAX_LIGNE_LIAISON : chute « ligne trop longue »', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G1());
    m.p().feed('z'.repeat(MAX_LIGNE_LIAISON + 1));
    const e = await reste(r);
    assert.ok(e instanceof ChuteLiaison);
    assert.equal((e as ChuteLiaison).raison, 'ligne trop longue');
  });
  it('une ligne terminée mais trop longue : chute « ligne trop longue »', async () => {
    const m = monde();
    await m.tenir();
    m.p().feed(`%output %0 ${'z'.repeat(MAX_LIGNE_LIAISON)}\n`);
    assert.deepEqual(m.evts.at(-1), { etat: 'tombée', raison: 'ligne trop longue' });
  });
  it('une réponse au-delà de MAX_REPONSE_LIAISON : chute « réponse trop longue »', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G1());
    m.p().feed(`%begin 5 150 1\n`);
    const ligne = `${'a'.repeat(1023)}\n`;
    for (let o = 0; o <= MAX_REPONSE_LIAISON; o += ligne.length) m.p().feed(ligne);
    const e = await reste(r);
    assert.ok(e instanceof ChuteLiaison);
    assert.equal((e as ChuteLiaison).raison, 'réponse trop longue');
  });
  it('file pleine : tenuePour rend faux (voie processus), envoyer ne dépasse jamais MAX_EN_VOL_LIAISON', async () => {
    const m = monde();
    await m.tenir();
    const vol = [];
    for (let i = 0; i < MAX_EN_VOL_LIAISON; i++) {
      assert.equal(m.l.tenuePour('session-a'), true, `ligne ${i}`);
      vol.push(m.l.envoyer(G1()));
    }
    assert.equal(m.l.tenuePour('session-a'), false);
    assert.equal(m.l.etat, 'tenue', 'file pleine n’est pas une chute');
    const e = await reste(m.l.envoyer(G1()));
    assert.ok(e instanceof ChuteLiaison);
    assert.equal(m.l.enVol, MAX_EN_VOL_LIAISON);
    // la première répond : une place se libère
    m.p().feed(m.bloc(['A']) + m.bloc([`w2`]));
    assert.equal(await vol[0], 'A\n');
    assert.equal(m.l.tenuePour('session-a'), true);
    m.l.fermer('arrêt du module');
    for (const v of vol.slice(1)) await reste(v);
  });
  it('délai : la plus ancienne ligne sans réponse après DELAI_LIAISON_MS fait tomber la liaison, toutes les lignes rejetées', async () => {
    const m = monde();
    await m.tenir();
    const a = m.l.envoyer(G1());
    m.h.avancer(DELAI_LIAISON_MS / 2);
    const b = m.l.envoyer(G1());
    m.h.avancer(DELAI_LIAISON_MS / 2 - 1);
    assert.equal(m.l.etat, 'tenue');
    m.h.avancer(1);
    for (const r of [a, b]) {
      const e = await reste(r);
      assert.ok(e instanceof ChuteLiaison);
      assert.equal((e as ChuteLiaison).raison, 'délai dépassé');
    }
    assert.deepEqual(m.evts.at(-1), { etat: 'tombée', raison: 'délai dépassé' });
  });
  it('délai à l’ouverture : sans bloc d’attache, ou sans retour de la sonde', () => {
    const m = monde();
    m.l.ouvrir('session-a');
    m.h.avancer(DELAI_LIAISON_MS);
    assert.deepEqual(m.evts.at(-1), { etat: 'tombée', raison: 'délai dépassé' });
    const m2 = monde();
    m2.l.ouvrir('session-a');
    m2.h.avancer(DELAI_LIAISON_MS - 1);
    m2.p().feed(m2.attache());
    m2.h.avancer(DELAI_LIAISON_MS - 1);
    assert.equal(m2.l.etat, 'ouverture', 'la sonde a son propre délai');
    m2.h.avancer(1);
    assert.deepEqual(m2.evts.at(-1), { etat: 'tombée', raison: 'délai dépassé' });
  });
});

describe('cycle de vie : chute, recul, fermeture', () => {
  it('le processus sort : « processus sorti », lignes en vol rejetées, une seule ligne d’état', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G7());
    m.p().sortir(1);
    const e = await reste(r);
    assert.ok(e instanceof ChuteLiaison);
    assert.equal((e as ChuteLiaison).raison, 'processus sorti');
    assert.deepEqual(m.evts, [{ etat: 'ouverte' }, { etat: 'tombée', raison: 'processus sorti' }]);
  });
  it('échec de lancement (exception, ou événement error) : « attache refusée »', () => {
    const m = monde({ lancerEchoue: true });
    assert.equal(m.l.ouvrir('session-a'), true);
    assert.deepEqual(m.evts, [{ etat: 'tombée', raison: 'attache refusée' }]);
    const m2 = monde();
    m2.l.ouvrir('session-a');
    m2.p().emit('error', new Error('ENOENT'));
    assert.deepEqual(m2.evts, [{ etat: 'tombée', raison: 'attache refusée' }]);
  });
  it('recul : aucune tentative avant l’échéance, premier délai 1 s, doublé jusqu’au plafond de 60 s, une seule ligne d’état', () => {
    const m = monde();
    let attendu = RECUL_LIAISON_MS;
    for (let i = 0; i < 9; i++) {
      assert.equal(m.l.ouvrir('session-a'), true, `tentative ${i}`);
      m.p().feed(m.bloc(['non'], 'error')); // attache refusée
      assert.equal(m.l.etat, 'recul');
      assert.equal(m.l.echeance - m.h.maintenant(), attendu, `recul ${i}`);
      m.h.avancer(attendu - 1);
      assert.equal(m.l.ouvrir('session-a'), false, 'recul non échu');
      assert.equal(m.lancements.length, i + 1);
      m.h.avancer(1);
      attendu = Math.min(attendu * 2, RECUL_MAX_LIAISON_MS);
    }
    assert.equal(attendu, RECUL_MAX_LIAISON_MS);
    assert.deepEqual(m.evts, [{ etat: 'tombée', raison: 'attache refusée' }], 'une suite d’échecs d’attache = une ligne');
  });
  it('un seul essai à la fois : ouvrir pendant l’ouverture ne lance rien', () => {
    const m = monde();
    assert.equal(m.l.ouvrir('session-a'), true);
    assert.equal(m.l.ouvrir('session-a'), false);
    assert.equal(m.lancements.length, 1);
  });
  it('le recul revient à 1 s après TENUE_STABLE_MS de liaison tenue, pas avant', async () => {
    const m = monde();
    for (let i = 0; i < 3; i++) {
      m.l.ouvrir('session-a');
      m.p().feed(m.bloc(['non'], 'error'));
      m.h.avancer(m.l.echeance - m.h.maintenant());
    }
    assert.equal(m.l.recul, 8000);
    await m.tenir();
    m.h.avancer(TENUE_STABLE_MS - 1);
    m.p().sortir(1);
    assert.equal(m.l.echeance - m.h.maintenant(), 8000, 'tenue trop brève : le recul continue');
    m.h.avancer(8000);
    await m.tenir();
    m.h.avancer(TENUE_STABLE_MS);
    m.p().sortir(1);
    assert.equal(m.l.echeance - m.h.maintenant(), RECUL_LIAISON_MS, 'tenue stable : premier délai');
  });
  it('ouvrir sur une autre cible ferme l’ancienne (lignes en vol rejetées « cible changée »), sans pénalité de recul', async () => {
    const m = monde();
    await m.tenir('session-a');
    const r = m.l.envoyer(G1());
    const premier = m.p();
    assert.equal(m.l.ouvrir('session-b'), true);
    const e = await reste(r);
    assert.ok(e instanceof ChuteLiaison);
    assert.equal((e as ChuteLiaison).raison, 'cible changée');
    assert.equal(premier.stdinFerme, true);
    assert.equal(m.l.cible, 'session-b');
    assert.equal(m.l.etat, 'ouverture');
    assert.equal(m.l.tenuePour('session-a'), false);
    assert.deepEqual(m.lancements, ['session-a', 'session-b']);
    assert.deepEqual(m.evts, [{ etat: 'ouverte' }, { etat: 'fermée', raison: 'cible changée' }]);
    assert.equal(m.l.recul, RECUL_LIAISON_MS);
  });
  it('ce que le processus fermé écrit encore n’est plus lu', async () => {
    const m = monde();
    await m.tenir('session-a');
    const vieux = m.p();
    m.l.ouvrir('session-b');
    vieux.feed('%exit\n');
    vieux.sortir(0);
    assert.equal(m.l.etat, 'ouverture', 'le nouveau processus n’est pas touché par l’ancien');
  });
  it('fermer : entrée fermée, lignes rejetées avec la raison, SIGTERM après 1 s puis SIGKILL après 1 s de plus', async () => {
    const m = monde();
    await m.tenir();
    const r = m.l.envoyer(G7());
    const p = m.p();
    m.l.fermer('personne ne regarde');
    assert.equal(m.l.etat, 'fermee');
    assert.equal(p.stdinFerme, true);
    const e = await reste(r);
    assert.ok(e instanceof ChuteLiaison);
    assert.equal((e as ChuteLiaison).raison, 'personne ne regarde');
    assert.deepEqual(p.signaux, []);
    m.h.avancer(999);
    assert.deepEqual(p.signaux, []);
    m.h.avancer(1);
    assert.deepEqual(p.signaux, ['SIGTERM']);
    m.h.avancer(999);
    assert.deepEqual(p.signaux, ['SIGTERM']);
    m.h.avancer(1);
    assert.deepEqual(p.signaux, ['SIGTERM', 'SIGKILL']);
    assert.deepEqual(m.evts.at(-1), { etat: 'fermée', raison: 'personne ne regarde' });
  });
  it('fermer : un processus qui sort de lui-même n’est jamais tué', async () => {
    const m = monde();
    await m.tenir();
    const p = m.p();
    m.l.fermer('arrêt du module');
    p.sortir(0);
    m.h.avancer(5000);
    assert.deepEqual(p.signaux, []);
  });
  it('fermer deux fois, ou fermée : sans effet ; après fermeture, plus d’écriture', async () => {
    const m = monde();
    m.l.fermer('arrêt du module');
    assert.deepEqual(m.evts, []);
    await m.tenir();
    m.l.fermer('terminal injoignable');
    m.l.fermer('terminal injoignable');
    assert.equal((m.evts as ChangementLiaison[]).filter((e) => e.etat === 'fermée').length, 1);
    const e = await reste(m.l.envoyer(G1()));
    assert.ok(e instanceof ChuteLiaison);
  });
  it('fermer pendant le recul : aucune tentative ensuite sans ouvrir', () => {
    const m = monde();
    m.l.ouvrir('session-a');
    m.p().feed(m.bloc(['x'], 'error'));
    m.l.fermer('terminal injoignable');
    m.h.avancer(RECUL_MAX_LIAISON_MS);
    assert.equal(m.lancements.length, 1);
    assert.equal(m.l.etat, 'fermee');
  });
  it('les raisons de chute et de fermeture viennent de listes fermées, sans nombre ni nom', async () => {
    const m = monde();
    await m.tenir();
    m.l.fermer('cible changée');
    for (const e of m.evts) assert.match(JSON.stringify(e), /^\{"etat":"(ouverte|fermée|tombée)"(,"raison":"[a-zéèêà ’]+")?\}$/u);
  });
});

// ── Avec le vrai processus faux (faux-tmux-controle.mjs) ─────────────────────────────

interface Etat {
  dir: string;
  mode: (m: object) => void;
}
const etats: string[] = [];
function nouvelEtat(): Etat {
  const dir = mkdtempSync(join(TMP, 'etat-'));
  etats.push(dir);
  writeFileSync(join(dir, 'sessions'), 'session-a 1700000000\nsession-b 1700000001\n');
  writeFileSync(join(dir, 'ecran-defaut'), 'ligne défaut 1\nligne défaut 2\n');
  mkdirSync(join(dir, 'ecrans'));
  mkdirSync(join(dir, 'env', 'session-a'), { recursive: true });
  writeFileSync(join(dir, 'env', 'session-a', 'GC_SESSION_ID'), 'sid-factice');
  writeFileSync(join(dir, 'journal'), '');
  return { dir, mode: (m) => writeFileSync(join(dir, 'mode-controle.json'), JSON.stringify(m)) };
}
const vrai = (etat: Etat, opts: { evts?: ChangementLiaison[]; temoins?: string[]; maintenant?: () => number } = {}) => {
  const procs: ChildProcessWithoutNullStreams[] = [];
  const l = new Liaison({
    lancer: (cible) => {
      const p = spawn(process.execPath, [FAUX_CONTROLE, '-S', join(etat.dir, 'sock'), '-C', 'attach-session', '-t', `=${cible}`, '-f', 'ignore-size,no-output'], {
        env: { ...process.env, FAUX_ETAT: etat.dir },
      });
      procs.push(p);
      return p;
    },
    auChangement: (c) => opts.evts?.push(c), maintenant: opts.maintenant,
  });
  return { l, procs };
};
const recu = (etat: Etat, p: ChildProcessWithoutNullStreams) => {
  const f = join(etat.dir, 'controle', `${p.pid}.recu`);
  return existsSync(f) ? readFileSync(f, 'utf8') : '';
};

describe('avec le faux de mode contrôle (vrai processus)', () => {
  it('attache, sonde, G4 à deux blocs : même texte que le faux processus d’aujourd’hui pour une capture', async () => {
    const etat = nouvelEtat();
    writeFileSync(join(etat.dir, 'ecrans', 'session-a'), 'un\n\ntrois\n');
    const evts: ChangementLiaison[] = [];
    const { l, procs } = vrai(etat, { evts });
    try {
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      assert.deepEqual(evts, [{ etat: 'ouverte' }]);
      const g4 = await l.envoyer(G4());
      assert.equal(g4, '40\nun\n\ntrois\n');
      const par_liaison = await l.envoyer(G3());
      const par_processus = await new Promise<string>((ok) => {
        const p = spawn('bash', [FAUX_SH, '-S', 'sock', 'capture-pane', '-t', 'session-a', '-p', '-S', '-120'], { env: { ...process.env, FAUX_ETAT: etat.dir } });
        let s = '';
        p.stdout.on('data', (d) => (s += d));
        p.on('close', () => ok(s));
      });
      assert.equal(par_liaison, par_processus, 'mêmes octets par les deux voies');
      const sessions = await l.envoyer(ligneLiaison(['list-sessions', '-F', '#{session_name} #{session_created}'], null)!);
      assert.equal(sessions, 'session-a 1700000000\nsession-b 1700000001\n');
      const env = await l.envoyer(ligneLiaison(['show-environment', '-t', '=session-a', 'GC_SESSION_ID'], null)!);
      assert.equal(env, 'GC_SESSION_ID=sid-factice\n');
      // chaque ligne reçue : constante + témoin de 32 hexadécimaux, une ligne par envoi
      const lignes = recu(etat, procs[0] as ChildProcessWithoutNullStreams).split('\n').filter(Boolean);
      assert.equal(lignes.length, 5, 'sonde + quatre lignes');
      for (const x of lignes) assert.match(x, / ?display-message -p '[0-9a-f]{32}'$/);
      const journal = readFileSync(join(etat.dir, 'journal'), 'utf8');
      assert.match(journal, /-C\x1fattach-session\x1f-t\x1f=session-a\x1f-f\x1fignore-size,no-output/);
    } finally {
      l.fermer('arrêt du module');
    }
    await attendre(() => (procs[0] as ChildProcessWithoutNullStreams).exitCode !== null, 'sortie du faux');
  });
  it('les numéros de bloc du faux croissent sans être consécutifs : la liaison n’y compte pas', async () => {
    const etat = nouvelEtat();
    const { l, procs } = vrai(etat);
    try {
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      for (let i = 0; i < 10; i++) assert.equal(await l.envoyer(G1()), 'ligne défaut 1\nligne défaut 2\n');
    } finally {
      l.fermer('arrêt du module');
    }
    await attendre(() => (procs[0] as ChildProcessWithoutNullStreams).exitCode !== null, 'sortie du faux');
  });
  it('C-1 avec le faux : cible absente en première puis en deuxième position, variable absente, ligne illisible : un %error, liaison tenue, ligne suivante appariée', async () => {
    const etat = nouvelEtat();
    const evts: ChangementLiaison[] = [];
    const { l, procs } = vrai(etat, { evts });
    try {
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      const absente = (args: string[]) => ligneLiaison(args, 'session-zz')!;
      for (const ligne of [
        absente(['capture-pane', '-p', '-S', '-120']),
        absente(['send-keys', 'Enter']),
        absente(['display-message', '-p', '#{pane_height}', ';', 'capture-pane', '-t', 'session-zz', '-p', '-S', '-120']), // display-message sans erreur, capture en erreur
        ligneLiaison(['show-environment', '-t', '=session-a', 'GC_TEMPLATE'], null)!,
      ]) {
        const e = await reste(l.envoyer(ligne));
        assert.ok(e instanceof ErreurCommandeLiaison, ligne.texte);
        assert.doesNotMatch((e as Error).message, /session-zz|can't|unknown/);
        assert.equal(l.etat, 'tenue');
        assert.equal(await l.envoyer(G1()), 'ligne défaut 1\nligne défaut 2\n', 'la ligne suivante est bien appariée');
      }
      assert.deepEqual(evts, [{ etat: 'ouverte' }]);
    } finally {
      l.fermer('arrêt du module');
    }
    await attendre(() => (procs[0] as ChildProcessWithoutNullStreams).exitCode !== null, 'sortie du faux');
  });
  it('le texte d’une erreur forcée (chemin secret) n’est jamais rendu', async () => {
    const etat = nouvelEtat();
    etat.mode({ echec: ['send-keys'] });
    const { l, procs } = vrai(etat);
    try {
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      const e = await reste(l.envoyer(G7('Escape')));
      assert.ok(e instanceof ErreurCommandeLiaison);
      assert.doesNotMatch((e as Error).message, /secret|chemin|forced/);
      assert.equal(recu(etat, procs[0] as ChildProcessWithoutNullStreams).split('\n').filter((x) => x.startsWith('send-keys')).length, 1, 'une seule ligne send-keys, jamais rejouée');
    } finally {
      l.fermer('arrêt du module');
    }
  });
  it('un écran qui imite un %end exact (temps et numéro du bloc en cours) : chute, aucune réponse tronquée', async () => {
    const etat = nouvelEtat();
    writeFileSync(join(etat.dir, 'ecrans', 'session-a'), 'avant\n%end @T@ @N@ 1\n%output %0 reste\n%end 1 2 3\n');
    const evts: ChangementLiaison[] = [];
    const { l, procs } = vrai(etat, { evts });
    try {
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      const e = await reste(l.envoyer(G1()));
      assert.ok(e instanceof ChuteLiaison, String(e));
      assert.equal(evts.at(-1)?.etat, 'tombée');
    } finally {
      l.fermer('arrêt du module');
    }
    await attendre(() => (procs[0] as ChildProcessWithoutNullStreams).exitCode !== null, 'sortie du faux');
  });
  it('un écran dont toutes les lignes après le faux %end commencent par « % » : chute, aucune réponse', async () => {
    const etat = nouvelEtat();
    writeFileSync(join(etat.dir, 'ecrans', 'session-a'), 'avant\n%end @T@ @N@ 1\n%output %0 a\n%layout-change @0\n%message x\n');
    const { l, procs } = vrai(etat);
    try {
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      const e = await reste(l.envoyer(G1()));
      assert.ok(e instanceof ChuteLiaison, String(e));
    } finally {
      l.fermer('arrêt du module');
    }
    await attendre(() => (procs[0] as ChildProcessWithoutNullStreams).exitCode !== null, 'sortie du faux');
  });
  it('un écran qui imite un %error exact : erreur sans donnée, puis chute « ligne illisible »', async () => {
    const etat = nouvelEtat();
    writeFileSync(join(etat.dir, 'ecrans', 'session-a'), 'avant\n%error @T@ @N@ 1\nsuite\n');
    const evts: ChangementLiaison[] = [];
    const { l, procs } = vrai(etat, { evts });
    try {
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      const e = await reste(l.envoyer(G1()));
      assert.ok(e instanceof ErreurCommandeLiaison, String(e));
      await attendre(() => l.etat === 'recul', 'chute');
      assert.deepEqual(evts.at(-1), { etat: 'tombée', raison: 'ligne illisible' });
    } finally {
      l.fermer('arrêt du module');
    }
    await attendre(() => (procs[0] as ChildProcessWithoutNullStreams).exitCode !== null, 'sortie du faux');
  });
  it('attache refusée par le faux : « attache refusée », recul, une seule ligne', async () => {
    const etat = nouvelEtat();
    etat.mode({ refuser: true });
    const evts: ChangementLiaison[] = [];
    const { l } = vrai(etat, { evts, maintenant: () => 1000 }); // horloge figée : le recul ne s'échoit jamais pendant l'essai
    l.ouvrir('session-a');
    await attendre(() => l.etat === 'recul', 'recul');
    assert.deepEqual(evts, [{ etat: 'tombée', raison: 'attache refusée' }]);
    assert.equal(l.ouvrir('session-a'), false, 'recul non échu');
  });
  it('cible non listée : attache refusée, aucune session créée', async () => {
    const etat = nouvelEtat();
    const evts: ChangementLiaison[] = [];
    const { l } = vrai(etat, { evts });
    l.ouvrir('session-zz');
    await attendre(() => l.etat === 'recul', 'recul');
    assert.deepEqual(evts, [{ etat: 'tombée', raison: 'attache refusée' }]);
    assert.equal(readFileSync(join(etat.dir, 'sessions'), 'utf8').includes('session-zz'), false);
  });
  it('le faux tombe après N lignes : « processus sorti », ligne en vol rejetée, jamais rejouée', async () => {
    const etat = nouvelEtat();
    etat.mode({ tomberApres: 2 }); // la sonde, puis une ligne ; la troisième le fait tomber
    const evts: ChangementLiaison[] = [];
    const { l, procs } = vrai(etat, { evts });
    l.ouvrir('session-a');
    await attendre(() => l.etat === 'tenue', 'tenue');
    assert.equal(await l.envoyer(G1()), 'ligne défaut 1\nligne défaut 2\n');
    const e = await reste(l.envoyer(G7('Down')));
    assert.ok(e instanceof ChuteLiaison);
    assert.equal((e as ChuteLiaison).raison, 'processus sorti');
    assert.deepEqual(evts.at(-1), { etat: 'tombée', raison: 'processus sorti' });
    assert.equal(procs.length, 1);
  });
  it('un faux qui répond avec un flot de %output (3 Mio) et une réponse : la réponse arrive, mémoire bornée', async () => {
    const etat = nouvelEtat();
    etat.mode({ flot: { octets: 3 * 1024 * 1024 } });
    const { l, procs } = vrai(etat);
    try {
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      assert.equal(await l.envoyer(G1()), 'ligne défaut 1\nligne défaut 2\n');
      assert.equal(l.etat, 'tenue');
    } finally {
      l.fermer('arrêt du module');
    }
    await attendre(() => (procs[0] as ChildProcessWithoutNullStreams).exitCode !== null, 'sortie du faux');
  });
  it('une ligne démesurée du faux : « ligne trop longue »', async () => {
    const etat = nouvelEtat();
    const evts: ChangementLiaison[] = [];
    const { l } = vrai(etat, { evts });
    l.ouvrir('session-a');
    await attendre(() => l.etat === 'tenue', 'tenue');
    etat.mode({ ligneDemesuree: MAX_LIGNE_LIAISON + 10 });
    const e = await reste(l.envoyer(G1()));
    assert.ok(e instanceof ChuteLiaison);
    assert.equal((e as ChuteLiaison).raison, 'ligne trop longue');
  });
  it('fermer : fin d’entrée, le faux sort tout seul ; s’il fait le sourd, SIGTERM puis SIGKILL, aucun processus vivant', async () => {
    for (const sourd of [0, 1, 2]) {
      const etat = nouvelEtat();
      if (sourd) etat.mode({ sourd });
      const { l, procs } = vrai(etat);
      l.ouvrir('session-a');
      await attendre(() => l.etat === 'tenue', 'tenue');
      const p = procs[0] as ChildProcessWithoutNullStreams;
      const pid = p.pid as number;
      l.fermer('arrêt du module');
      await attendre(() => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      }, `plus de processus (sourd ${sourd})`, 8000);
    }
  });
});
