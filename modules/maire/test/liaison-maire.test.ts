// Liaison tmux permanente branchée dans `Maire` (gc-cockpit#108, WI-2). Le vrai `Maire` (`tmux()`, `jugerLiaison`, gestes compris) contre le
// faux tmux de mode contrôle (`faux-tmux-controle.mjs`, un VRAI processus lancé par `faux-tmux.sh`) et le faux tmux d'un appel par
// processus. Les gestes se jugent par leur contexte (ligne `geste :` du journal, journal du faux), jamais par l'ordre global d'un journal
// que d'autres fils écrivent aussi (#112). Noms factices seulement : `session-a`, `session-b`, `maire-1`, `maire-2`.
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import { lireLiaison, Maire, type ConfigMaire, type VueEcran } from '../maire.ts';
import * as E from './fixtures-ecrans.ts';
import { creerFauxTmux } from './fixtures-plusieurs.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-liaison-'));
const tmux = creerFauxTmux(TMP);
const SOCK = tmux.socket('liaison');

// Deux accès absolus (bash, hors liste d'interdits) devant tmux : l'un échoue sur `send-keys` quand `echec-send-keys` existe (et rend le
// code 1 que rend tmux sur une erreur de commande), l'autre attend 300 ms avant chaque exécution (le coût d'un `exec` à distance).
const BIN_ACCES = join(TMP, 'acces');
mkdirSync(BIN_ACCES);
const script = (nom: string, corps: string) => {
  const f = join(BIN_ACCES, nom);
  writeFileSync(f, `#!/bin/bash\n${corps}\n`);
  chmodSync(f, 0o755);
  return f;
};
const ACCES_DROIT = script('acces-droit', 'if [ "$4" = "send-keys" ] && [ -e "$FAUX_ETAT/echec-send-keys" ]; then exit 1; fi\nexec "$@"');
const ACCES_LENT = script('acces-lent', 'sleep 0.3\nexec "$@"');

const ancien: Record<string, string | undefined> = {};
before(() => {
  for (const [k, v] of Object.entries(tmux.env())) {
    ancien[k] = process.env[k];
    process.env[k] = v;
  }
});
after(async () => {
  for (const [k, v] of Object.entries(ancien)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  // #131 : attendre la fin des processus du faux tmux avant de retirer le dossier. Le faux de mode contrôle écrit encore son
  // `controle/<pid>.recu` en sortant ; un `rmSync` pendant qu'il vit rendait ENOTEMPTY. `afterEach` a déjà fermé liaisons et vues ;
  // ici, plus aucun processus enfant (état observé, borne large).
  await attendre(() => enfants(process.pid).length === 0, 'fin des processus du faux tmux avant le retrait du dossier', 15_000);
  rmSync(TMP, { recursive: true, force: true });
});

const maires: Maire[] = [];
beforeEach(async () => {
  // #131 : l'essai précédent a fermé ses liaisons dans `afterEach` ; attendre la sortie de ses processus du faux avant de vider
  // `controle` (un faux qui écrit encore pendant le retrait rendrait ENOTEMPTY).
  await attendre(() => enfants(process.pid).length === 0, 'fin des processus du faux tmux avant de vider le dossier', 15_000);
  tmux.vider();
  tmux.lenteur(0);
  process.env.FAUX_LOAD_BUFFER_S = '0';
  rmSync(join(tmux.etat, 'controle'), { recursive: true, force: true });
  rmSync(join(tmux.etat, 'mode-controle.json'), { force: true });
  rmSync(join(tmux.etat, 'echec-send-keys'), { force: true });
});
// Après chaque test, vert ou rouge : chaque liaison est fermée (aucun processus du faux ne survit au test).
afterEach(() => {
  for (const m of maires.splice(0)) {
    m.fermerLiaison();
    m.fermerVue(); // #109 : un essai qui a ouvert la vue (« touches ») ne la refermait pas, et sa veille gardait le processus de test en vie (le fichier ne se terminait jamais, vu aussi sur origin/main)
    // Sans cible, plus aucune commande tmux ne part : une capture encore en vol au moment de `fermerVue()` (300 ms derrière l'accès
    // lent) rendait son écran de commande, rouvrait la vue et relançait des captures sans fin ; l'attente « plus aucun processus
    // enfant » de l'essai suivant ne pouvait alors pas aboutir (vu en CI et reproduit).
    m.reset('', null);
  }
});

const mode = (o: Record<string, unknown>) => writeFileSync(join(tmux.etat, 'mode-controle.json'), JSON.stringify(o));
// Pids des enfants directs du processus de test (Linux : /proc/<pid>/task/*/children) : les processus du faux tmux.
function enfants(pid: number): number[] {
  try {
    return readdirSync(`/proc/${pid}/task`).flatMap((t) => readFileSync(`/proc/${pid}/task/${t}/children`, 'utf8').trim().split(/\s+/).filter(Boolean).map(Number));
  } catch {
    return [];
  }
}
const WIT = / ; display-message -p '[0-9a-f]{32}'$/;
const SONDE = /^display-message -p '[0-9a-f]{32}'$/;
// Ce que le faux de mode contrôle a reçu, un tableau de lignes par processus (le témoin retiré, la sonde d'ouverture écartée).
function recus(): string[][] {
  const d = join(tmux.etat, 'controle');
  if (!existsSync(d)) return [];
  return readdirSync(d)
    .sort()
    .map((f) =>
      readFileSync(join(d, f), 'utf8')
        .split('\n')
        .filter((l) => l !== '' && !SONDE.test(l))
        .map((l) => l.replace(WIT, '')),
    );
}
const toutRecu = () => recus().flat();
// Les appels du faux d'un appel par processus (hors lancements de la liaison : `-C`).
const processus = () => tmux.journal().filter((a) => a[0] !== '-C');
const lancements = () => tmux.journal().filter((a) => a[0] === '-C');

const config = (o: Partial<ConfigMaire> = {}): ConfigMaire => ({
  api: 'http://127.0.0.1:9',
  city: 'essai',
  modele: 'mayor',
  tmux: SOCK,
  crochets: join(TMP, 'crochets'),
  transcripts: join(TMP, 'projets'),
  ...o,
});
async function attendre(ok: () => boolean, quoi: string, ms = 10_000): Promise<void> {
  const fin = Date.now() + ms;
  while (!ok()) {
    assert.ok(Date.now() < fin, `attente vaine : ${quoi}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
const sansTexte = (e: unknown, ...textes: string[]) => textes.every((t) => !String((e as Error).message).includes(t));

interface Horloge {
  t: number;
}
function unMaire(o: { cfg?: Partial<ConfigMaire>; session?: string; sid?: string; identite?: string; regarde?: () => boolean; horloge?: Horloge; ecran?: string } = {}) {
  const session = o.session ?? 'session-a';
  const sid = o.sid ?? 's-1';
  if (!existsSync(join(tmux.etat, 'env', session))) tmux.session(session, { id: sid });
  const journal: string[] = [];
  const vues: VueEcran[] = [];
  const h = o.horloge;
  const m = new Maire(
    config({ liaison: true, ...o.cfg }),
    { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: (s) => void journal.push(s), ecran: (v) => void vues.push(v) },
    '',
    undefined,
    { identite: o.identite, regarde: o.regarde, liaison: h ? { maintenant: () => h.t } : undefined },
  );
  if (h) m.horloge = () => h.t;
  m.reset(sid, session);
  m.live = { etat: 'travail' };
  m.interruptionMs = 0;
  m.calmeMs = 0;
  m.confirmeMs = 5;
  m.ecranMs = 5;
  m.toucheEcranMs = 0;
  tmux.ecran(o.ecran ?? E.TOUR_EN_COURS);
  maires.push(m);
  return { m, journal, vues };
}
const etatLiaison = (m: Maire) => (m as unknown as { liaison: { etat: string; recul: number; cible: string | null } | null }).liaison;
const lignesEtat = (j: string[]) => j.filter((l) => l.startsWith('liaison tmux :'));
const lignesGeste = (j: string[]) => j.filter((l) => l.startsWith('geste : '));
// Ouvre la liaison et attend qu'elle soit tenue (la sonde est revenue de bout en bout).
async function tenue(m: Maire, journal: string[], n = 1): Promise<void> {
  m.jugerLiaison();
  await attendre(() => journal.filter((l) => l === 'liaison tmux : ouverte').length >= n && etatLiaison(m)?.etat === 'tenue', 'liaison tenue');
}
const RE_GESTE = /^geste : (\S+) · liaison (\d+) · processus (\d+) · (\d+) ms$/;
const geste = (j: string[], nom: string) => {
  const l = lignesGeste(j).filter((x) => x.startsWith(`geste : ${nom} `)).at(-1);
  const r = l ? RE_GESTE.exec(l) : null;
  assert.ok(r, `ligne de geste « ${nom} » attendue, vues : ${JSON.stringify(lignesGeste(j))}`);
  return { liaison: Number(r[2]), processus: Number(r[3]), ms: Number(r[4]) };
};

describe('clé de config `liaison` (BR-17, BR-26)', () => {
  it('« oui », 1 et null sont refusés au chargement ; le message nomme le maire et la clé, jamais la valeur', () => {
    for (const v of ['oui-valeur-secrete', 1, null, [], {}, 'true']) {
      assert.throws(() => lireLiaison(v), (e: Error) => e.message === '`maire.liaison` doit être un booléen (true ou false)' && sansTexte(e, 'secrete'));
      assert.throws(() => new Maire(config({ liaison: v as never }), { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined }), /^Error: `maire\.liaison` doit être un booléen/);
      assert.throws(
        () => new Maire(config({ liaison: v as never }), { publier: () => undefined, ajouter: () => undefined, vider: () => undefined, journal: () => undefined }, '', undefined, { identite: 'projet-a/maire-1' }),
        (e: Error) => e.message === '`liaison` du maire projet-a/maire-1 doit être un booléen (true ou false)' && sansTexte(e, 'secrete'),
      );
    }
    assert.equal(lireLiaison(undefined), false);
    assert.equal(lireLiaison(true), true);
    assert.equal(lireLiaison(false), false);
  });

  it('`liaison` sans `acces` est permise ; clé absente ou fausse : aucune liaison', () => {
    const { m } = unMaire();
    assert.notEqual(etatLiaison(m), null);
    for (const cfg of [{ liaison: undefined }, { liaison: false }]) assert.equal(etatLiaison(unMaire({ cfg, session: `s-${String(cfg.liaison)}` }).m), null);
  });
});

describe('clé éteinte : rien de nouveau (BR-17)', () => {
  it('aucun processus -C, aucune ligne `liaison tmux :` ni `geste :`, et la voie processus est celle d’avant', async () => {
    const { m, journal } = unMaire({ cfg: { liaison: undefined } });
    m.jugerLiaison();
    m.reveiller();
    await m.majInvite();
    await m.interrompre();
    assert.equal(lancements().length, 0, 'aucun `tmux -C`');
    assert.deepEqual(lignesEtat(journal), []);
    assert.deepEqual(lignesGeste(journal), []);
    assert.ok(processus().some((a) => a[0] === 'send-keys' && a.includes('Escape')), 'l’Échap part par un processus');
    assert.deepEqual(toutRecu(), []);
  });
});

describe('voie de la liaison (BR-2, BR-6, BR-21)', () => {
  it('geste pendant l’ouverture : il part par processus, sans attendre ; une fois tenue, le même geste ne lance plus rien', async () => {
    const { m, journal } = unMaire();
    await m.interrompre(); // jamais ouverte : processus
    const avant = geste(journal, 'interrompre');
    assert.equal(avant.liaison, 0);
    assert.ok(avant.processus >= 2, 'captures, vérification de session et Échap : par processus');
    assert.equal(lancements().length, 0);
    m.jugerLiaison();
    assert.equal(etatLiaison(m)?.etat, 'ouverture');
    await m.tmux(['capture-pane', '-p']); // l'ouverture n'est jamais attendue
    assert.ok(processus().some((a) => a[0] === 'capture-pane'), 'la capture pendant l’ouverture est un processus');
    await attendre(() => etatLiaison(m)?.etat === 'tenue', 'liaison tenue');
    assert.deepEqual(lignesEtat(journal), ['liaison tmux : ouverte']);
    const n = processus().length;
    await m.interrompre();
    const apres = geste(journal, 'interrompre');
    assert.equal(apres.processus, 0, 'plus aucun lancement');
    assert.ok(apres.liaison >= 3, `les commandes du geste passent par la liaison (${apres.liaison})`);
    assert.equal(processus().length, n, 'le faux d’un appel par processus n’a rien reçu de plus');
    assert.ok(toutRecu().includes('send-keys -t session-a Escape'), 'l’Échap est une ligne fermée de la liaison');
    assert.equal(lancements().length, 1, 'un seul processus de liaison');
    assert.ok(RE_GESTE.test(lignesGeste(journal).at(-1) as string));
  });

  it('une lecture par la liaison rend le texte de l’écran, comme la voie processus', async () => {
    const { m, journal } = unMaire();
    const parProcessus = await m.tmux(['capture-pane', '-p']);
    await tenue(m, journal);
    const parLiaison = await m.tmux(['capture-pane', '-p']);
    assert.equal(parLiaison.trimEnd(), parProcessus.trimEnd());
    assert.ok(parLiaison.endsWith('\n'));
  });

  it('une entrée standard (load-buffer), send-keys -l et paste-buffer restent sur la voie processus', async () => {
    const { m, journal } = unMaire();
    await tenue(m, journal);
    await m.tmux(['load-buffer', '-b', 'cockpit-t', '-'], 'texte\nde; "test" \'x\' #{y} $z %w');
    await m.tmux(['send-keys', '-l', '--', 'a;b']).catch(() => undefined);
    await m.tmux(['paste-buffer', '-p', '-d', '-b', 'cockpit-t']);
    assert.deepEqual(processus().map((a) => a[0]), ['load-buffer', 'send-keys', 'paste-buffer']);
    assert.deepEqual(toutRecu(), [], 'rien de tout cela n’entre sur la liaison');
  });
});

describe('chute, recul et reprise (BR-4, BR-6, BR-7)', () => {
  it('une lecture en vol est refaite par processus ; recul 1 s, puis 2 s, remis à zéro après une liaison stable', async () => {
    const h: Horloge = { t: 1_000_000 };
    const { m, journal } = unMaire({ horloge: h });
    await tenue(m, journal);
    mode({ tomberSur: 'capture-pane' });
    const ecran = await m.tmux(['capture-pane', '-p']); // le faux sort sans répondre : la lecture est refaite
    assert.ok(ecran.includes('Réflexion'), 'la lecture refaite rend l’écran');
    assert.ok(processus().some((a) => a[0] === 'capture-pane'));
    assert.deepEqual(lignesEtat(journal), ['liaison tmux : ouverte', 'liaison tmux : tombée (processus sorti)']);
    assert.equal(etatLiaison(m)?.etat, 'recul');
    // Recul : aucune tentative avant l'échéance, et une seule ligne d'état quoi qu'il arrive.
    mode({});
    m.jugerLiaison();
    m.jugerLiaison();
    h.t += 999;
    m.jugerLiaison();
    assert.equal(lancements().length, 1, 'recul de 1 s non échu : aucun lancement');
    h.t += 1;
    m.jugerLiaison();
    await attendre(() => etatLiaison(m)?.etat === 'tenue', 'reprise');
    assert.equal(lancements().length, 2);
    assert.equal(lignesEtat(journal).at(-1), 'liaison tmux : ouverte');
    // Deuxième chute : recul doublé.
    mode({ tomberSur: 'capture-pane' });
    await m.tmux(['capture-pane', '-p']);
    mode({});
    h.t += 1999;
    m.jugerLiaison();
    assert.equal(lancements().length, 2, 'recul de 2 s non échu');
    h.t += 1;
    m.jugerLiaison();
    await attendre(() => etatLiaison(m)?.etat === 'tenue', 'deuxième reprise');
    assert.equal(lancements().length, 3);
    // Tenue assez longtemps : le recul repart de son premier délai.
    h.t += 60_000;
    mode({ tomberSur: 'capture-pane' });
    await m.tmux(['capture-pane', '-p']);
    mode({});
    h.t += 1000;
    m.jugerLiaison();
    await attendre(() => etatLiaison(m)?.etat === 'tenue', 'reprise après une tenue stable');
    assert.equal(lancements().length, 4);
  });

  it('écriture en vol, coupure (C-4 ii) : jamais rejouée, texte fermé, une ligne `tombée`, le geste suivant part par processus', async () => {
    const { m, journal } = unMaire();
    await tenue(m, journal);
    mode({ tomberSur: 'send-keys' });
    await assert.rejects(m.interrompre(), (e: Error) => e.message === 'tmux send-keys : liaison coupée pendant la frappe');
    assert.equal(toutRecu().filter((l) => l === 'send-keys -t session-a Escape').length, 1, 'la ligne a été écrite une seule fois : aucun rejeu');
    assert.equal(processus().filter((a) => a[0] === 'send-keys').length, 0, 'aucun rejeu par processus');
    assert.deepEqual(lignesEtat(journal), ['liaison tmux : ouverte', 'liaison tmux : tombée (processus sorti)']);
    mode({});
    await m.interrompre(); // la liaison est en recul : voie processus
    assert.ok(processus().some((a) => a[0] === 'send-keys' && a.includes('Escape')), 'le geste suivant part par processus');
    const g = geste(journal, 'interrompre');
    assert.equal(g.liaison, 0);
  });

  it('écriture en vol, %error (C-4 i) : la même erreur fermée que la voie processus, aucun rejeu, liaison toujours tenue', async () => {
    // Sans accès : `tmux send-keys : erreur`, jamais le texte du faux.
    const a = unMaire();
    await tenue(a.m, a.journal);
    mode({ echec: ['send-keys'] });
    await assert.rejects(a.m.interrompre(), (e: Error) => e.message === 'tmux send-keys : erreur' && sansTexte(e, 'forced failure', 'secret'));
    assert.equal(etatLiaison(a.m)?.etat, 'tenue');
    assert.deepEqual(lignesEtat(a.journal), ['liaison tmux : ouverte'], 'une erreur de commande n’est pas une chute');
    assert.equal(toutRecu().filter((l) => l === 'send-keys -t session-a Escape').length, 1, 'une seule ligne send-keys reçue : aucun rejeu');
    assert.equal(processus().filter((x) => x[0] === 'send-keys').length, 0, 'aucun send-keys au journal du faux d’un appel par processus');
    // Le geste suivant repart par la liaison, toujours tenue.
    mode({});
    await a.m.interrompre();
    assert.equal(geste(a.journal, 'interrompre').processus, 0);
  });

  it('avec accès : l’erreur est identique à l’octet à celle de la voie processus (clé éteinte, même échec)', async () => {
    const parLiaison = unMaire({ cfg: { acces: [ACCES_DROIT] }, session: 'session-a' });
    await tenue(parLiaison.m, parLiaison.journal);
    mode({ echec: ['send-keys'] });
    const e1 = await parLiaison.m.interrompre().then(() => null, (e: Error) => e);
    assert.ok(e1);
    assert.equal(e1.message, 'commande d’accès : code 1');
    assert.equal(etatLiaison(parLiaison.m)?.etat, 'tenue');
    assert.equal(toutRecu().filter((l) => l === 'send-keys -t session-a Escape').length, 1);
    assert.equal(processus().filter((x) => x[0] === 'send-keys').length, 0);
    // La même commande, clé éteinte : le faux d'accès échoue de même sur `send-keys`.
    writeFileSync(join(tmux.etat, 'echec-send-keys'), '');
    const parProcessus = unMaire({ cfg: { acces: [ACCES_DROIT], liaison: false }, session: 'session-a' });
    const e2 = await parProcessus.m.interrompre().then(() => null, (e: Error) => e);
    assert.ok(e2);
    assert.equal(e2.message, e1.message);
    assert.equal(e2.constructor.name, e1.constructor.name, 'même classe d’erreur');
  });

  it('une lecture en %error : « rien trouvé » pour `explorer` (variable absente), 502 pour une capture, sans chute ni délai', async () => {
    tmux.session('session-b', { id: 's-9' });
    rmSync(join(tmux.etat, 'env', 'session-b', 'GC_TEMPLATE'));
    rmSync(join(tmux.etat, 'env', 'session-b', 'GC_SESSION_ID')); // sans quoi `explorer` reconnaît la session suivie du premier coup
    const { m, journal } = unMaire({ session: 'session-b', sid: 's-9' });
    await tenue(m, journal);
    const t0 = Date.now();
    const ex = await (m as unknown as { explorer(): Promise<{ trouvee: unknown; noms: Set<string> | null }> }).explorer();
    assert.equal(ex.trouvee, null);
    assert.ok(ex.noms?.has('session-b'));
    assert.ok(Date.now() - t0 < 5000, 'aucun délai');
    assert.equal(etatLiaison(m)?.etat, 'tenue');
    mode({ echec: ['capture-pane'] });
    await assert.rejects(m.touchesEcran({ touche: 'Down' }), /^Error: 409 aucun écran interactif/);
    await assert.rejects(m.tmux(['capture-pane', '-p']), (e: Error) => e.message === 'tmux capture-pane : erreur');
    assert.equal(etatLiaison(m)?.etat, 'tenue');
    assert.deepEqual(lignesEtat(journal), ['liaison tmux : ouverte']);
  });
});

describe('pause, cible, fraîcheur (BR-3, BR-7, BR-11, BR-12, BR-21)', () => {
  it('pause : fermée après INVITE_MS sans regard ni rétention, aucune tentative en pause, réouverture au regard, premier geste par processus', async () => {
    const h: Horloge = { t: 50_000 };
    let regarde = true;
    const { m, journal } = unMaire({ horloge: h, regarde: () => regarde });
    await tenue(m, journal);
    regarde = false;
    m.jugerLiaison();
    assert.equal(etatLiaison(m)?.etat, 'tenue', 'pas fermée tout de suite');
    h.t += 1999;
    m.jugerLiaison();
    assert.equal(etatLiaison(m)?.etat, 'tenue');
    h.t += 1;
    m.jugerLiaison();
    assert.equal(etatLiaison(m)?.etat, 'fermee');
    assert.equal(lignesEtat(journal).at(-1), 'liaison tmux : fermée (personne ne regarde)');
    for (let i = 0; i < 5; i++) {
      h.t += 5000;
      m.jugerLiaison();
      await m.majInvite();
    }
    assert.equal(lancements().length, 1, 'aucune tentative tant que dure la pause');
    regarde = true;
    m.reveiller(); // le regard revient
    assert.equal(etatLiaison(m)?.etat, 'ouverture');
    await m.tmux(['capture-pane', '-p']); // le premier geste ne l'attend pas
    assert.ok(processus().some((a) => a[0] === 'capture-pane'));
    await attendre(() => etatLiaison(m)?.etat === 'tenue', 'réouverture');
    assert.equal(lancements().length, 2);
  });

  it('une commande retient la liaison pendant la pause (`tenir`)', async () => {
    const h: Horloge = { t: 1000 };
    const { m, journal } = unMaire({ horloge: h, regarde: () => false });
    await m.tenir(async () => {
      m.jugerLiaison(); // retenu : actif
      await attendre(() => etatLiaison(m)?.etat === 'tenue', 'ouverte par une commande');
      h.t += 10_000;
      m.jugerLiaison();
      assert.equal(etatLiaison(m)?.etat, 'tenue', 'retenue tant que la commande court');
    });
    assert.deepEqual(lignesEtat(journal), ['liaison tmux : ouverte']);
  });

  it('cible changée (reset) : fermeture synchrone, lecture en vol jamais servie pour l’ancienne cible, réouverture sur la nouvelle', async () => {
    tmux.session('session-b', { id: 's-2' });
    const { m, journal } = unMaire();
    await tenue(m, journal);
    mode({ muet: true }); // le faux ne répond jamais : la lecture reste en vol jusqu'à `reset`, sans fenêtre de temps
    const enVol = m.tmux(['capture-pane', '-p']);
    await attendre(() => toutRecu().length >= 1, 'ligne écrite');
    m.reset('s-2', 'session-b');
    assert.equal(etatLiaison(m)?.etat, 'fermee', 'fermée avant que reset ne rende');
    await assert.rejects(enVol, (e: Error) => e.message === 'tmux capture-pane : erreur', 'rien servi de l’ancienne cible, ni relu pour la nouvelle');
    assert.equal(lignesEtat(journal).at(-1), 'liaison tmux : fermée (cible changée)');
    mode({});
    await tenue(m, journal, 2);
    assert.equal(etatLiaison(m)?.cible, 'session-b');
    assert.ok(lancements().some((a) => a.includes('=session-b')));
  });

  it('cible nulle : fermeture, aucune tentative', async () => {
    const { m, journal } = unMaire();
    await tenue(m, journal);
    m.reset('s-1', null);
    assert.equal(etatLiaison(m)?.etat, 'fermee');
    m.jugerLiaison();
    m.reveiller();
    assert.equal(lancements().length, 1);
    assert.equal(lignesEtat(journal).at(-1), 'liaison tmux : fermée (cible changée)');
  });

  it('frapper() : 409 quand la cible change entre le jugement et l’écriture, rien n’est écrit', async () => {
    tmux.session('session-b', { id: 's-2' });
    const { m, journal } = unMaire();
    await tenue(m, journal);
    m.reset('s-2', 'session-b');
    const avant = toutRecu().length;
    await assert.rejects((m as unknown as { frapper(a: string[], c: string): Promise<string> }).frapper(['send-keys', 'Escape'], 'session-a'), /^Error: 409 /);
    assert.equal(toutRecu().length, avant);
    assert.equal(processus().filter((a) => a[0] === 'send-keys').length, 0);
  });

  it('fraîcheur : liaison tenue, la capture réutilisable est nulle même derrière un accès (la veille passe par la liaison)', async () => {
    const reutilisable = (m: Maire) => (m as unknown as { captureReutilisable(): unknown }).captureReutilisable();
    const { m, journal } = unMaire({ cfg: { acces: [ACCES_DROIT] }, session: 'session-b', sid: 's-2' });
    await tenue(m, journal);
    await m.majInvite();
    assert.equal(reutilisable(m), null, 'liaison tenue : la capture d’avant envoi est toujours neuve');
    assert.ok(toutRecu().some((l) => l.startsWith("display-message -t session-b -p '#{pane_height}' ; capture-pane -t session-b -p -S -120")), 'la veille passe par la liaison (G4)');
  });

  it('aucune frappe sur un écran plus vieux que la borne : la capture d’avant la touche est neuve (une par geste)', async () => {
    const { m, journal } = unMaire();
    await tenue(m, journal);
    await m.interrompre();
    const captures = () => toutRecu().filter((l) => l === 'capture-pane -t session-a -p').length;
    const n = captures();
    await m.interrompre();
    assert.equal(captures() - n, 1, 'une capture neuve juste avant de taper');
  });
});

describe('envoi : l’ordre entre les deux voies (R-5)', () => {
  it('load-buffer et paste-buffer par processus, puis Entrée par la liaison, dans cet ordre', async () => {
    const { m, journal } = unMaire({ ecran: E.ENQUETE });
    await tenue(m, journal);
    // `taper` est ce que fait `envoyer` quand l'enquête est à l'écran ; le geste est mesuré sous le nom « envoi ».
    await (m as unknown as { taper(t: string): Promise<unknown> }).taper('bonjour projet-a');
    const p = processus().map((a) => a[0]);
    assert.ok(p.includes('load-buffer') && p.includes('paste-buffer'), `processus : ${p.join(',')}`);
    assert.ok(!p.includes('send-keys'), 'Entrée ne part pas par un processus');
    assert.ok(toutRecu().includes('send-keys -t session-a Enter'));
    assert.ok(!toutRecu().some((l) => l.includes('bonjour')), 'le texte du message ne passe jamais par la liaison');
  });
});

describe('envoi par tmux d’abord, liaison tenue (#109, plan §2.12, REQ-009)', () => {
  it('load-buffer et paste-buffer par processus ; capture (G1), show-environment (G6) et Entrée (G7) par la liaison ; le texte n’y passe jamais, ni sa longueur', async () => {
    const { m, journal } = unMaire({ ecran: E.SAISIE });
    await tenue(m, journal);
    const texte = 'bonjour projet-a, un message qui ne doit jamais passer par la liaison';
    await m.envoyer(texte, [], 'a1b2c3d4');
    await attendre(() => (m.etat().livraisons as { etat: string }[] | undefined)?.[0]?.etat === 'livre', 'issue livre');
    const p = processus().map((a) => a[0]);
    assert.ok(p.includes('load-buffer') && p.includes('paste-buffer'), `processus : ${p.join(',')}`);
    assert.ok(!p.includes('send-keys'), 'Entrée ne part pas par un processus');
    const lignes = toutRecu();
    assert.ok(lignes.includes('send-keys -t session-a Enter'));
    assert.ok(lignes.some((l) => l.startsWith('capture-pane -t session-a -p')), 'la vérification du collage passe par la liaison');
    assert.ok(!lignes.some((l) => l.includes('bonjour') || l.includes(String(texte.length)) || l.includes('load-buffer') || l.includes('paste-buffer') || l.includes('delete-buffer')), 'ni texte, ni longueur, ni commande de tampon sur la liaison');
    assert.ok(journal.filter((l) => l.startsWith('envoi : ')).every((l) => !/liaison|bonjour/.test(l)));
  });
});

describe('deux maires (BR-15, BR-18)', () => {
  it('maire-1 allumé, maire-2 éteint, puis les deux allumés : une liaison chacun, aucune ligne de l’un chez l’autre', async () => {
    const un = unMaire({ session: 'session-a', sid: 's-1', identite: 'projet-a/maire-1' });
    const deux = unMaire({ cfg: { liaison: false }, session: 'session-b', sid: 's-2', identite: 'projet-a/maire-2' });
    await tenue(un.m, un.journal);
    await deux.m.interrompre();
    assert.equal(lancements().length, 1);
    assert.equal(etatLiaison(deux.m), null);
    // Le second est allumé à son tour (autre instance, même faux partagé).
    const trois = unMaire({ session: 'session-c', sid: 's-3', identite: 'projet-b/maire-3' });
    await tenue(trois.m, trois.journal);
    await un.m.interrompre();
    await trois.m.interrompre();
    assert.equal(lancements().length, 2, 'deux processus distincts');
    const fichiers = recus();
    assert.equal(fichiers.length, 2);
    for (const lignes of fichiers) {
      const sessions = new Set(lignes.map((l) => /session-[a-z]/.exec(l)?.[0]).filter(Boolean));
      assert.equal(sessions.size, 1, `une liaison ne parle qu’à sa session : ${[...sessions].join(',')}`);
    }
    assert.deepEqual(new Set(fichiers.flatMap((f) => f.map((l) => /session-[a-z]/.exec(l)?.[0]).filter(Boolean))), new Set(['session-a', 'session-c']));
    assert.ok(!toutRecu().some((l) => l.includes('session-b')), 'le maire éteint n’a aucune ligne');
  });

  it('avec un accès propre à chaque maire : l’accès de l’un n’enveloppe jamais l’appel de l’autre', async () => {
    const lent = unMaire({ cfg: { acces: [ACCES_LENT] }, session: 'session-a', sid: 's-1', identite: 'projet-a/maire-1' });
    const droit = unMaire({ cfg: { acces: [ACCES_DROIT] }, session: 'session-b', sid: 's-2', identite: 'projet-a/maire-2' });
    await tenue(lent.m, lent.journal);
    await tenue(droit.m, droit.journal);
    await droit.m.interrompre();
    assert.equal(geste(droit.journal, 'interrompre').processus, 0, 'le geste du maire sans délai ne lance aucun processus : il ne paie pas l’accès de l’autre');
  });
});

describe('mesure avant/après (BR-19, BR-23, BR-24, C-3)', () => {
  it('`touches {touche:\'Down\'}` derrière un accès de 300 ms : par processus ≥ 2 × 300 ms ; par liaison, processus 0 ; rien de plus au journal', async (t) => {
    const mesure = async (liaison: boolean) => {
      // « Avant » : la clé est allumée (la ligne `geste :` n'existe qu'ainsi) mais la liaison n'est jamais ouverte : tout part par processus.
      const { m, journal, vues } = unMaire({ cfg: { acces: [ACCES_LENT] }, ecran: E.MODEL, session: liaison ? 'session-b' : 'session-a', sid: liaison ? 's-2' : 's-1' });
      if (liaison) await tenue(m, journal);
      else m.jugerLiaison = () => undefined;
      await m.majInvite();
      await attendre(() => vues.some((v) => v.ouvert), 'vue ouverte');
      journal.length = 0;
      const n = toutRecu().length;
      await m.touchesEcran({ touche: 'Down' });
      return { journal, g: geste(journal, 'touches'), lignes: toutRecu().slice(n) };
    };
    const sans = await mesure(false);
    const avec = await mesure(true);
    assert.ok(sans.g.processus >= 2, `processus : ${sans.g.processus}`);
    assert.ok(sans.g.ms >= 2 * 300, `par processus : ${sans.g.ms} ms`);
    assert.equal(avec.g.processus, 0);
    assert.ok(avec.g.liaison >= 3, `par liaison : ${avec.g.liaison} commandes`);
    // La comparaison de durées reste (#131) : elle seule voit une liaison ralentie sans que ses comptes changent (mutation « 400 ms
    // de plus par commande de la liaison » : verte sans cette ligne). Les deux durées sont lues au journal du module, sous la même
    // charge, et la voie processus paie au moins 2 × 300 ms par construction.
    assert.ok(avec.g.ms < sans.g.ms, `la liaison est plus rapide : ${avec.g.ms} < ${sans.g.ms}`);
    // Répartition par gabarit (relevée dans les octets du faux), consignée pour le résumé du lot : aucun gain n'est attribué à G5 ni G6.
    const gabarit = (l: string) => (l.startsWith('capture-pane') ? (l.includes('-J') ? 'G2' : l.includes('-S') ? 'G3' : 'G1') : l.startsWith('show-environment') ? 'G6' : l.startsWith('list-sessions') ? 'G5' : l.startsWith('send-keys') ? 'G7' : l.startsWith('display-message') ? 'G4' : '?');
    const parGabarit: Record<string, number> = {};
    for (const l of avec.lignes) parGabarit[gabarit(l)] = (parGabarit[gabarit(l)] ?? 0) + 1;
    t.diagnostic(`touches Down, accès 300 ms : processus ${sans.g.ms} ms (${sans.g.processus} commandes) ; liaison ${avec.g.ms} ms (${avec.g.liaison} commandes : ${JSON.stringify(parGabarit)})`);
    // Rien d'autre au journal que les lignes fermées du geste et de l'état : ni touche tapée en clair (hors « touches : touche Down »), ni écran.
    for (const l of avec.journal) assert.ok(RE_GESTE.test(l) || l === 'touches : touche Down' || l.startsWith('liaison tmux :'), `ligne inattendue : ${l}`);
    assert.ok(lignesGeste(avec.journal).every((l) => l.length <= 300));
  });

  it('la ligne d’envoi de #106 ne change pas, clé allumée ou non : même grammaire fermée, aucun mot de la liaison', async () => {
    const { m, journal } = unMaire({ ecran: E.ENQUETE });
    await tenue(m, journal);
    await (m as unknown as { taper(t: string): Promise<unknown> }).taper('bonjour');
    assert.ok(lignesGeste(journal).every((l) => RE_GESTE.test(l)));
    assert.ok(journal.filter((l) => l.startsWith('envoi : ')).every((l) => !/liaison|processus \d/.test(l)));
  });

  // #110, R-L1 : `fond` (C-b) et `retour` (LIGNE_RETOUR) ne se rangent dans aucun gabarit : ils partent par processus, liaison tenue ou non, avec les
  // mêmes appels et la même réponse ; aucune frappe n'est écrite sur la liaison.
  for (const [nom, ecran, attente] of [['fond', E.PREMIER_PLAN, 'travail'], ['retour', E.SAISIE, 'attente']] as const) {
    it(`geste « ${nom} » : mêmes appels de frappe et même réponse, liaison éteinte ou tenue ; rien sur la liaison`, async () => {
      const frappes = () => processus().filter((a) => a[0] === 'send-keys');
      const lance = async (liaison: boolean) => {
        tmux.vider();
        tmux.lenteur(0);
        const { m, journal } = unMaire({ cfg: { liaison }, ecran, session: `session-${nom}-${liaison}` });
        m.live = { etat: attente };
        if (liaison) await tenue(m, journal);
        const n = toutRecu().length;
        const avant = frappes().length;
        const reponse = await m.gesteNomme(nom);
        return { reponse, appels: frappes().slice(avant).map((a) => a.map((x) => x.replace(/session-\w+-(true|false)/, 'S'))), recu: toutRecu().slice(n), journal };
      };
      const sans = await lance(false);
      const avec = await lance(true);
      assert.deepEqual(avec.reponse, sans.reponse);
      assert.deepEqual(avec.reponse, { ok: true });
      assert.equal(sans.appels.length, 1, 'une seule invocation de frappe');
      assert.deepEqual(avec.appels, sans.appels, 'les mêmes appels, par processus dans les deux cas');
      assert.ok(!avec.recu.some((l) => l.startsWith('send-keys') || l.includes('run-shell') || l.includes('C-b')), `aucune frappe sur la liaison : ${avec.recu.join(' | ')}`);
      assert.ok(avec.journal.includes(`geste : ${nom}`));
      assert.ok(sans.journal.includes(`geste : ${nom}`) && !sans.journal.some((l) => l.includes('liaison')), 'clé éteinte : aucune ligne de mesure ni de liaison');
      const mesure = lignesGeste(avec.journal).filter((l) => l.startsWith(`geste : ${nom} · `));
      assert.equal(mesure.length, 1);
      assert.match(mesure[0]!, /^geste : \S+ · liaison \d+ · processus [1-9]\d* · \d+ ms$/, 'au moins une commande, la frappe, par processus');
    });
  }
});
