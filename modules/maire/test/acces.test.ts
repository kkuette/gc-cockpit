// Commande d'accès au tmux du maire (gc-cockpit#76) : `maire.acces`, une liste d'arguments placée devant `tmux`, lancée sans
// shell, quand le tmux du maire vit dans un autre conteneur. Éteinte par défaut : sans la clé (ou vide), l'appel est celui
// d'avant, à l'octet près. Le vrai Maire.tmux() lance ici un faux tmux (script du dossier de test, en tête du PATH) et de
// faux scripts d'accès, qui notent leur argv : jamais la session vivante du maire.
import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { lireAcces, Maire, MAX_ACCES, MAX_ARG_ACCES, type ConfigMaire, type VueEcran } from '../maire.ts';
import module from '../serveur.ts';
import * as E from './fixtures-ecrans.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-acces-'));
const BIN = join(TMP, 'bin');
const SOCK = join(TMP, 'tmux.sock');
const JOURNAL = join(TMP, 'appels');
const ECRAN = join(TMP, 'ecran');
const SID = join(TMP, 'sid');
const US = '\x1f';
mkdirSync(BIN);
const script = (nom: string, corps: string) => {
  const f = join(BIN, nom);
  writeFileSync(f, `#!/bin/bash\n${corps}\n`);
  chmodSync(f, 0o755);
  return f;
};
// Une ligne du journal = UNE écriture (#112) : la vue de l'écran lance des captures en même temps que le geste, et plusieurs `printf`
// par ligne se mêlaient (« tmuxacces… », ligne qui commence par le séparateur) : un appel du geste disparaissait du filtre.
const noter = (qui: string) => `l='${qui}'; for a in "$@"; do l+=$'\\x1f'"$a"; done; printf '%s\\n' "$l" >> "$FAUX_JOURNAL"`;
// Faux tmux : argv `-S <socket> <commande> …` ; l'écran est le fichier posé par le test, la session celle du fichier SID.
script(
  'tmux',
  [
    noter('tmux'),
    'case "$3" in',
    '  capture-pane) cat "$FAUX_ECRAN" ;;',
    "  list-sessions) echo 'mayor 1' ;;",
    '  show-environment) if [ "${@: -1}" = GC_TEMPLATE ]; then echo GC_TEMPLATE=mayor; else echo "GC_SESSION_ID=$(cat "$FAUX_SID")"; fi ;;',
    '  load-buffer) cat > "$FAUX_JOURNAL.entree" ;;',
    'esac',
  ].join('\n'),
);
// Accès qui transmet son argv tel quel, comme `kubectl exec -i … --` : tout ce qui suit `--` est exécuté, entrée comprise.
const ACCES = script('acces', `${noter('acces')}\nwhile [ "$1" != "--" ]; do shift; done; shift\nexec "$@"`);
// Accès qui perd l'entrée standard (comme `kubectl exec` sans -i).
const SANS_ENTREE = script('acces-sans-entree', `${noter('acces')}\nwhile [ "$1" != "--" ]; do shift; done; shift\nexec "$@" < /dev/null`);
// Accès en échec : une chaîne témoin sur stderr (comme un message qui nommerait un pod), code 1.
const TEMOIN = 'pod-temoin-acces-3c9e';
const EN_ECHEC = script('acces-echec', `${noter('acces')}\necho "error: ${TEMOIN} not found" >&2\nexit 1`);

const ancien = { PATH: process.env.PATH, FAUX_JOURNAL: process.env.FAUX_JOURNAL, FAUX_ECRAN: process.env.FAUX_ECRAN, FAUX_SID: process.env.FAUX_SID };
process.env.PATH = `${BIN}${delimiter}${process.env.PATH ?? ''}`;
Object.assign(process.env, { FAUX_JOURNAL: JOURNAL, FAUX_ECRAN: ECRAN, FAUX_SID: SID });
after(() => {
  for (const [k, v] of Object.entries(ancien)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
  rmSync(TMP, { recursive: true, force: true });
});
beforeEach(() => {
  rmSync(JOURNAL, { force: true });
  rmSync(`${JOURNAL}.entree`, { force: true });
  writeFileSync(ECRAN, E.SAISIE);
  writeFileSync(SID, 's1');
});

// Les appels notés : [qui, ...argv], dans l'ordre.
const appels = (): string[][] => (existsSync(JOURNAL) ? readFileSync(JOURNAL, 'utf8').split('\n').filter(Boolean).map((l) => l.split(US)) : []);
const deTmux = () => appels().filter((a) => a[0] === 'tmux').map((a) => a.slice(1));

const config = (o: Partial<ConfigMaire> = {}): ConfigMaire => ({
  api: 'http://127.0.0.1:9',
  city: 'essai',
  modele: 'mayor',
  tmux: SOCK,
  crochets: join(TMP, 'crochets'),
  transcripts: join(TMP, 'projets'),
  ...o,
});
// Les appels tmux du geste (#112) : `execTmux` est la couture que les essais remplacent déjà (fixtures-envoi.ts). Chaque appel est
// rangé avec le geste dont il descend (AsyncLocalStorage) : les captures de la vue, lancées par une minuterie posée hors du geste,
// n'en descendent pas, donc ne brouillent pas le jugement.
const GESTE = new AsyncLocalStorage<string>();
class MaireNote extends Maire {
  appels: { geste: string | null; args: string[] }[] = [];
  protected override async execTmux(args: string[], stdin?: string): Promise<string> {
    this.appels.push({ geste: GESTE.getStore() ?? null, args: [...args] });
    return super.execTmux(args, stdin);
  }
}
function maire(o: Partial<ConfigMaire> = {}, Classe: typeof Maire = Maire) {
  const journal: string[] = [];
  const vues: VueEcran[] = [];
  const publie: unknown[] = [];
  const m = new Classe(config(o), {
    publier: (v) => void publie.push(v),
    ajouter: () => undefined,
    vider: () => undefined,
    journal: (s) => void journal.push(s),
    ecran: (v) => void vues.push(v),
  });
  m.reset('s1', 'mayor');
  m.confirmeMs = 5;
  m.ecranMs = 5;
  m.toucheEcranMs = 0;
  return { m, journal, vues, publie };
}
async function attendre(ok: () => boolean, quoi: string, ms = 5000): Promise<void> {
  const fin = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > fin) throw new Error(`attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}

describe('maire.acces absente ou vide : l’appel d’avant, à l’octet près (gc-cockpit#76)', () => {
  const cas: [string, Partial<ConfigMaire>][] = [['absente', {}], ['vide', { acces: [] }]];
  for (const [cas_, o] of cas) {
    it(`${cas_} : le binaire lancé est tmux, argv -S <socket> <commande> -t <session> …`, async () => {
      const { m } = maire(o);
      await m.tmux(['capture-pane', '-p', '-J']);
      await m.tmux(['send-keys', 'Down']);
      await m.tmux(['load-buffer', '-b', 'tampon', '-'], 'bonjour');
      await m.tmux(['list-sessions', '-F', '#{session_name}']);
      assert.deepEqual(appels().map((a) => a[0]), ['tmux', 'tmux', 'tmux', 'tmux'], 'aucun script d’accès');
      assert.deepEqual(deTmux(), [
        ['-S', SOCK, 'capture-pane', '-t', 'mayor', '-p', '-J'],
        ['-S', SOCK, 'send-keys', '-t', 'mayor', 'Down'],
        ['-S', SOCK, 'load-buffer', '-b', 'tampon', '-'],
        ['-S', SOCK, 'list-sessions', '-F', '#{session_name}'],
      ]);
      assert.equal(readFileSync(`${JOURNAL}.entree`, 'utf8'), 'bonjour');
    });
  }
});

describe('maire.acces posée : chaque commande tmux passe par elle, sans shell (gc-cockpit#76)', () => {
  const acces = [ACCES, '--contexte', 'essai', '--'];

  it('capture-pane, send-keys, load-buffer (entrée transmise), list-sessions et show-environment : argv = acces ++ tmux -S <socket> …', async () => {
    const { m } = maire({ acces });
    await m.tmux(['capture-pane', '-p', '-J']);
    await m.tmux(['send-keys', '-l', '--', 'a b;c $(x) `y` "z"']);
    await m.tmux(['load-buffer', '-b', 'tampon', '-'], 'message collé');
    await m.tmux(['list-sessions', '-F', '#{session_name} #{session_created}']);
    await m.tmux(['show-environment', '-t', '=mayor', 'GC_SESSION_ID']);
    const tous = appels();
    assert.equal(tous.length, 10);
    const attendus = [
      ['-S', SOCK, 'capture-pane', '-t', 'mayor', '-p', '-J'],
      ['-S', SOCK, 'send-keys', '-t', 'mayor', '-l', '--', 'a b;c $(x) `y` "z"'],
      ['-S', SOCK, 'load-buffer', '-b', 'tampon', '-'],
      ['-S', SOCK, 'list-sessions', '-F', '#{session_name} #{session_created}'],
      ['-S', SOCK, 'show-environment', '-t', '=mayor', 'GC_SESSION_ID'],
    ];
    attendus.forEach((argv, i) => {
      assert.deepEqual(tous[2 * i], ['acces', '--contexte', 'essai', '--', 'tmux', ...argv], `accès ${i}`);
      assert.deepEqual(tous[2 * i + 1], ['tmux', ...argv], `tmux ${i} : l’argument arrive tel quel, sans shell`);
    });
    assert.equal(readFileSync(`${JOURNAL}.entree`, 'utf8'), 'message collé');
  });

  it('les gardes des touches tiennent à travers l’accès : liste fermée, session du maire, capture juste avant de taper, rien au journal', async () => {
    writeFileSync(ECRAN, E.MODEL);
    const { m, journal, vues, publie } = maire({ acces }, MaireNote);
    const note = m as MaireNote;
    try {
      await m.majInvite();
      await attendre(() => vues.at(-1)?.ouvert === true, 'vue ouverte');
      // touche hors liste : 400, rien de tapé
      await assert.rejects(m.touchesEcran({ touche: 'C-c' }), /^Error: 400\b/);
      assert.equal(deTmux().filter((a) => a[2] === 'send-keys').length, 0);
      // une touche admise : la capture DU GESTE est refaite juste avant de taper (dernier appel du geste avant send-keys). La vue de
      // l'écran continue de capturer toutes les 5 ms pendant le geste : ses appels ne sont pas ceux du geste.
      rmSync(JOURNAL, { force: true });
      await GESTE.run('down', () => m.touchesEcran({ touche: 'Down' }));
      const geste = note.appels.filter((x) => x.geste === 'down').map((x) => x.args[0]);
      const i = geste.indexOf('send-keys');
      assert.ok(i >= 0, 'le geste a tapé');
      assert.deepEqual(geste.slice(0, i + 1), ['show-environment', 'capture-pane', 'send-keys'], 'capture du geste juste avant de taper, après sa relecture de session');
      const frappes = deTmux().filter((a) => a[2] === 'send-keys');
      assert.deepEqual(frappes, [['-S', SOCK, 'send-keys', '-t', 'mayor', 'Down']], 'une frappe, argv exact, à travers l’accès');
      // un texte : tapé littéralement ; le journal ne note que sa longueur
      const SECRET = 'texte-temoin-touches-91d2';
      await m.touchesEcran({ texte: SECRET });
      assert.ok(deTmux().some((a) => a.join(' ') === ['-S', SOCK, 'send-keys', '-t', 'mayor', '-l', '--', SECRET].join(' ')));
      assert.deepEqual(journal, ['touches : touche Down', `touches : texte (${SECRET.length} caractères)`]);
      assert.ok(!JSON.stringify([journal, vues, publie]).includes(SECRET));
      // la session tmux n'est plus celle du maire : 409, rien de tapé
      writeFileSync(SID, 'autre');
      rmSync(JOURNAL, { force: true });
      await assert.rejects(m.touchesEcran({ touche: 'Down' }), /^Error: 409\b/);
      assert.equal(deTmux().filter((a) => a[2] === 'send-keys').length, 0);
      // l'écran redevenu la saisie : 409, rien de tapé
      writeFileSync(SID, 's1');
      writeFileSync(ECRAN, E.SAISIE);
      await assert.rejects(m.touchesEcran({ touche: 'Enter' }), /^Error: 409\b/);
      assert.equal(deTmux().filter((a) => a[2] === 'send-keys').length, 0);
    } finally {
      m.fermerVue();
    }
  });

  it('accès en échec : un texte fermé (« commande d’accès : code 1 »), jamais son stderr ni son chemin, ni au journal ni dans ce qui est publié', async () => {
    writeFileSync(ECRAN, E.MODEL);
    const { m, journal, vues, publie } = maire({ acces: [EN_ECHEC, '--'] });
    try {
      await assert.rejects(m.tmux(['capture-pane', '-p']), (e: Error) => e.message === 'commande d’accès : code 1');
      await m.majInvite();
      const absent = join(TMP, 'absent', 'kubectl');
      const n = maire({ acces: [absent, 'exec', '--'] });
      await assert.rejects(n.m.tmux(['capture-pane', '-p']), (e: Error) => e.message === 'commande d’accès : lancement impossible');
      const tout = JSON.stringify([journal, vues, publie, n.journal, n.publie]);
      for (const interdit of [TEMOIN, EN_ECHEC, absent]) assert.ok(!tout.includes(interdit), interdit);
    } finally {
      m.fermerVue();
    }
  });

  // #78, point 2 (#109) : PROUVAIT : « le collage part vide, puis Entrée, et l'envoi se dit accepté » (limite connue : le message était
  // perdu sans erreur). PROUVE : le collage vide n'est jamais validé : la vérification de l'écran voit une saisie vide, aucune Entrée n'est
  // tapée, l'envoi est refusé (502, texte fermé) et rien n'est dit accepté. Même résultat sous les deux valeurs de la clé `envoi` (la
  // vérification de `taper` est une décision du user indépendante de la voie).
  for (const envoi of ['tmux', 'gascity'] as const) {
    it(`accès qui perd l’entrée standard (envoi: "${envoi}") : le collage part vide, Entrée n’est PAS tapée et l’envoi est refusé (#78 : prouvait « accepté »)`, async () => {
      const { m } = maire({ acces: [SANS_ENTREE, '--'], envoi });
      await assert.rejects(m.taper('message perdu'), (e: Error) => /^502 collage non vu à l’écran du maire : Entrée n’est pas tapée/.test(e.message));
      assert.equal(readFileSync(`${JOURNAL}.entree`, 'utf8'), '', 'le faux tmux n’a rien reçu');
      // ce qui part vers le terminal : un tampon vide collé, puis plus rien : aucune Entrée (le collage n'a jamais été vu)
      const commandes = deTmux().map((a) => a[2]).filter((c) => c !== 'capture-pane');
      assert.deepEqual(commandes, ['load-buffer', 'paste-buffer']);
      assert.equal(deTmux().filter((a) => a[2] === 'send-keys').length, 0);
    });
  }
});

describe('maire.acces : la forme, refusée au chargement sans citer la valeur (gc-cockpit#76)', () => {
  it('bornes et forme : liste de 1 à 16 chaînes de 1 à 256 caractères, sans caractère de contrôle, la première absolue ; vide = éteinte', () => {
    assert.deepEqual(lireAcces(undefined), []);
    assert.deepEqual(lireAcces([]), []);
    assert.deepEqual(lireAcces([ACCES, '--']), [ACCES, '--']);
    const kubectl = ['/usr/bin/kubectl', '--context', 'essai', 'exec', '-i', '-n', 'espace', 'pod-maire', '-c', 'maire', '--'];
    assert.deepEqual(lireAcces(kubectl), kubectl);
    assert.equal(MAX_ACCES, 16);
    assert.equal(MAX_ARG_ACCES, 256);
    lireAcces(Array.from({ length: 16 }, (_, i) => (i ? 'x' : '/a')));
    lireAcces(['/' + 'a'.repeat(255)]);
  });

  // Chaque valeur porte un témoin (`temoin`, ou un chemin absolu) : le message ne doit en citer aucun.
  const mauvais: [string, unknown][] = [
    ['pas une liste', '/usr/bin/kubectl exec temoin'],
    ['un objet', { cmd: '/usr/bin/kubectl-temoin' }],
    ['plus de 16 éléments', Array.from({ length: 17 }, (_, i) => (i ? 'temoin' : '/a-temoin'))],
    ['un élément vide', ['/usr/bin/kubectl-temoin', '']],
    ['un élément qui n’est pas une chaîne', ['/usr/bin/kubectl-temoin', 3]],
    ['plus de 256 caractères', ['/usr/bin/kubectl', 'temoin'.repeat(43)]],
    ['un saut de ligne', ['/usr/bin/kubectl', 'exec\ntemoin']],
    ['un octet nul', ['/usr/bin/kubectl', 'a\0temoin']],
    ['un caractère de contrôle C1', ['/usr/bin/kubectl', 'a\x9btemoin']],
    ['un premier élément relatif', ['kubectl-temoin', 'exec', '--']],
    ['ssh', ['/usr/bin/ssh', 'hote-temoin', '--']],
    ['un shell', ['/bin/sh', '-c', 'temoin']],
    ['bash', ['/usr/bin/bash', '-c', 'temoin']],
    ['env devant ssh', ['/usr/bin/env', 'ssh', 'hote-temoin']],
    ['timeout devant ssh', ['/usr/bin/timeout', '5', 'ssh', 'hote-temoin']],
    ['busybox sh', ['/bin/busybox', 'sh', 'temoin']],
    ['su', ['/bin/su', 'compte-temoin', '-c']],
    ['runuser', ['/sbin/runuser', '-u', 'compte-temoin', '--']],
  ];
  const temoins = (v: unknown): string[] => (typeof v === 'string' ? [v] : Array.isArray(v) ? v : Object.values(v as object)).filter((x): x is string => typeof x === 'string' && (x.includes('temoin') || x.includes('/')));
  for (const [cas, valeur] of mauvais) {
    it(`refus : ${cas}, sans la valeur dans le message`, () => {
      assert.throws(
        () => lireAcces(valeur),
        (e: Error) => /^`maire\.acces` /.test(e.message) && !e.message.includes('temoin') && !temoins(valeur).some((v) => e.message.includes(v)),
      );
    });
  }

  it('module : une clé invalide fait échouer le démarrage, sans la valeur, et rien n’est lancé', async () => {
    const msgs: string[] = [];
    const ctx = {
      config: { ...module.defauts, acces: ['relatif', 'pod-temoin-config'] },
      instance: { nom: 'essai', port: 0, etat: '', theme: '' },
      publier: () => undefined,
      ajouter: () => undefined,
      vider: () => undefined,
      journal: (s: string) => void msgs.push(s),
      signal: new AbortController().signal,
    };
    assert.throws(() => module.demarrer(ctx as never), (e: Error) => /^`maire\.acces` /.test(e.message) && !e.message.includes('pod-temoin-config') && !e.message.includes('relatif'));
    assert.deepEqual(appels(), [], 'aucun processus lancé');
  });

  it('aucun défaut n’allume la capacité, et aucune commande n’admet un argument `acces` (la valeur ne vient que de la config)', () => {
    assert.equal((module.defauts as Record<string, unknown>).acces, undefined);
    for (const [nom, c] of Object.entries(module.commandes)) {
      const s = c.schema as { additionalProperties?: unknown; properties?: Record<string, unknown> };
      assert.equal(s.additionalProperties, false, nom);
      assert.ok(!('acces' in (s.properties ?? {})), nom);
    }
  });
});

// ── Une commande d'accès par maire (#93, EX-006) ─────────────────────────────────────────────────
// `acces` est un champ de la config de CHAQUE maire : l'un peut passer par une commande, l'autre lancer `tmux` seul. Les deux
// instances partagent ici le faux tmux et le journal ; chacune a son socket, ce qui permet de lire à qui revient chaque appel.
describe('maire.acces par maire : un maire sans accès lance tmux seul, même si l’autre en a un (EX-006)', () => {
  const SOCK_A = join(TMP, 'projet-a.sock');
  const SOCK_B = join(TMP, 'projet-b.sock');

  it('maire-1 avec accès, maire-3 sans : chaque appel de maire-1 passe par son accès, aucun de maire-3 ; sockets jamais mélangés', async () => {
    const a = maire({ tmux: SOCK_A, acces: [ACCES, '--contexte', 'maire-un', '--'] });
    const b = maire({ tmux: SOCK_B });
    await a.m.tmux(['capture-pane', '-p', '-J']);
    await b.m.tmux(['capture-pane', '-p', '-J']);
    await a.m.tmux(['load-buffer', '-b', 'tampon-a', '-'], 'texte du maire un');
    await b.m.tmux(['load-buffer', '-b', 'tampon-b', '-'], 'texte du maire trois');
    await a.m.tmux(['list-sessions', '-F', '#{session_name}']);
    await b.m.tmux(['list-sessions', '-F', '#{session_name}']);
    const tous = appels();
    const parAcces = tous.filter((x) => x[0] === 'acces');
    assert.equal(parAcces.length, 3, 'un appel d’accès par appel de maire-1, aucun pour maire-3');
    for (const x of parAcces) {
      assert.deepEqual(x.slice(0, 5), ['acces', '--contexte', 'maire-un', '--', 'tmux']);
      assert.deepEqual(x.slice(5, 7), ['-S', SOCK_A], 'l’accès de maire-1 ne porte que le socket de maire-1');
      assert.ok(!x.includes(SOCK_B));
    }
    // les `tmux` de maire-3 ne suivent jamais une ligne d'accès : lancés seuls
    tous.forEach((x, i) => {
      if (x[0] === 'tmux' && x[2] === SOCK_B) assert.notEqual(tous[i - 1]?.[0], 'acces', `appel ${i} de maire-3 précédé d’un accès`);
      if (x[0] === 'tmux' && x[2] === SOCK_A) assert.equal(tous[i - 1]?.[0], 'acces', `appel ${i} de maire-1 sans accès`);
    });
    assert.equal(tous.filter((x) => x[0] === 'tmux' && x[2] === SOCK_B).length, 3);
    assert.equal(tous.filter((x) => x[0] === 'tmux' && x[2] === SOCK_A).length, 3);
  });

  it('l’accès d’un maire n’est jamais celui de l’autre : deux accès différents, chacun pour son maire seul', async () => {
    const a = maire({ tmux: SOCK_A, acces: [ACCES, '--contexte', 'maire-un', '--'] });
    const b = maire({ tmux: SOCK_B, acces: [ACCES, '--contexte', 'maire-trois', '--'] });
    await a.m.tmux(['capture-pane', '-p']);
    await b.m.tmux(['capture-pane', '-p']);
    await a.m.tmux(['capture-pane', '-p']);
    const parAcces = appels().filter((x) => x[0] === 'acces');
    assert.deepEqual(parAcces.map((x) => [x[2], x[6]]), [['maire-un', SOCK_A], ['maire-trois', SOCK_B], ['maire-un', SOCK_A]]);
  });

  it('module : `acces` est lu dans la config du maire visé ; une valeur invalide refuse tout le chargement en nommant `projet-b/maire-3`, sans la valeur', () => {
    const secret = 'pod-temoin-config-b3';
    const entree = (id: string, plus: Record<string, unknown> = {}) => ({ id, api: 'http://127.0.0.1:9', city: 'essai', modele: 'mayor', tmux: join(TMP, `${id}.sock`), crochets: join(TMP, 'crochets'), transcripts: join(TMP, 'projets'), ...plus });
    const projets = [
      { id: 'projet-a', nom: 'Projet A', maires: [entree('maire-1', { acces: [ACCES, '--'] }), entree('maire-2')], rigs: [], sources: [], racines: [] },
      { id: 'projet-b', nom: 'Projet B', maires: [entree('maire-3', { acces: ['relatif', secret] })], rigs: [], sources: [], racines: [] },
    ];
    const msgs: string[] = [];
    const ac = new AbortController();
    const ctx = {
      config: { ...module.defauts },
      projets,
      instance: { nom: 'essai', port: 0, etat: '', theme: '' },
      publier: () => undefined,
      ajouter: () => undefined,
      vider: () => undefined,
      journal: (s: string) => void msgs.push(s),
      signal: ac.signal,
    };
    assert.throws(
      () => module.demarrer(ctx as never),
      (e: Error) => /^`acces` du maire projet-b\/maire-3 \[0\] : chemin absolu attendu/.test(e.message) && !e.message.includes(secret) && !e.message.includes('relatif'),
    );
    assert.deepEqual(appels(), [], 'aucun processus lancé : ni maire-1, ni maire-2 ne démarrent');
    assert.deepEqual(msgs, [], 'rien au journal');
    ac.abort();
  });
});
