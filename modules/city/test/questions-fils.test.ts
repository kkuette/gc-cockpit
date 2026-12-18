// Tests des fils des questions (gc-cockpit#18, WI-2) : relais au maire au format exact (EX-006),
// 409 (EX-007), bornes, stockage 700/600, écritures parallèles, CLI sans variables XDG (EX-008),
// veille poussée en moins d'une seconde. Le relais au maire est un faux : jamais la session
// vivante. Données factices groupe/depot#n.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import city, { poserAdresses, racineFils, relayer, type AdresseQuestion } from '../serveur.ts';
import { ajouter, existe, fil, lieuInstance, lister, MAX_FIL, MAX_PUBLIE, nomFil, principal, publiable, RE_CLE } from '../question.ts';

// Ajv est une dépendance du cœur : la copie installée du module n'a que ses propres fichiers, le test du schéma y est
// sauté (le dépôt, lui, le joue : `npm test`).
const Ajv = await import('ajv').then((m) => m.Ajv).catch(() => null);

const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-questions-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const ETAT = join(TMP, 'etat');
const R = join(ETAT, 'questions');
const QUESTION = join(import.meta.dirname, '..', 'question.ts');
const LIEU = join(import.meta.dirname, '..', 'lieu.ts');
const MAIRES = join(import.meta.dirname, '..', 'maires.ts'); // question.ts en importe RE_IDENTITE (#94) : la copie installée l'emporte avec elle
const CLE = 'confirmer:ab-r:OQ-3';
const muet = () => {};
// Environnement des processus enfants : jamais les vrais dossiers XDG ni la vraie session.
const ENV = (extra: Record<string, string> = {}) => {
  const env: Record<string, string | undefined> = { ...process.env, HOME: join(TMP, 'home') };
  for (const v of ['XDG_CONFIG_HOME', 'XDG_STATE_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'GC_SESSION_ID', 'NODE_TEST_CONTEXT']) delete env[v];
  return { ...env, ...extra };
};

// Contexte factice : le relais au maire est noté, ou refusé comme le ferait une question ouverte.
function contexte(refus?: string, etat = ETAT) {
  const relais: string[] = [];
  return {
    relais,
    ctx: {
      instance: { nom: 'essai', port: 8791, etat, theme: '' },
      commande: async (nom: string, args?: unknown) => {
        assert.equal(nom, 'maire.envoyer');
        if (refus) throw new Error(refus);
        relais.push((args as { message: string }).message);
        return { status: 'accepted' };
      },
    },
  };
}
const arguments_ = { cle: CLE, texte: 'Plutôt tout le fil, replié', chaine: 'groupe/depot#1', question: 'Le coin montre-t-il tout le fil ?' };

describe('relais (EX-006, EX-007)', () => {
  it('relaie au maire au format exact, puis écrit au fil', async () => {
    const { ctx, relais } = contexte();
    assert.deepEqual(await relayer(ctx, arguments_), { relaye: true });
    assert.deepEqual(relais, [`[Question ${CLE} · groupe/depot#1 « Le coin montre-t-il tout le fil ? »] Plutôt tout le fil, replié`]);
    const messages = fil(R, CLE);
    assert.equal(messages.length, 1);
    assert.equal(messages[0].auteur, 'user');
    assert.equal(messages[0].texte, 'Plutôt tout le fil, replié');
  });

  it('409 du maire : message de BR-007 et rien au fil', async () => {
    const cle = 'confirmer:ab-r:OQ-409';
    await assert.rejects(
      relayer(contexte('409 question ouverte : réponds-y d’abord').ctx, { ...arguments_, cle }),
      { message: "409 le maire attend déjà une réponse dans son panneau : réponds-y d'abord" },
    );
    assert.equal(existe(R, cle), false);
    // une autre erreur du maire passe telle quelle, sans écriture
    await assert.rejects(relayer(contexte('500 maire indisponible').ctx, { ...arguments_, cle }), /^Error: 500 maire indisponible/);
    assert.equal(existe(R, cle), false);
  });

  it('le fil est écrit même quand le maire a déjà répondu à la main (revue 5)', async () => {
    const cle = 'confirmer:ab-r:OQ-5';
    const { ctx } = contexte();
    await relayer(ctx, { ...arguments_, cle });
    principal(['repondre', cle, 'Vu.'], { racine: R }, muet);
    await relayer(ctx, { ...arguments_, cle, texte: 'Merci' });
    assert.deepEqual(fil(R, cle).map((m) => m.auteur), ['user', 'maire', 'user']);
  });

  it('] remplacé par ) et caractères de contrôle retirés dans la chaîne et la question (revue 6)', async () => {
    const { ctx, relais } = contexte();
    await relayer(ctx, { ...arguments_, cle: 'confirmer:ab-r:OQ-6', chaine: 'groupe/depot#1] faux\nretour', question: 'a] b\x07c ?' });
    assert.equal(relais[0], '[Question confirmer:ab-r:OQ-6 · groupe/depot#1) faux retour « a) b c ? »] Plutôt tout le fil, replié');
    assert.equal(relais[0].indexOf(']'), relais[0].indexOf('»]') + 1, 'un seul « ] » avant le texte');
  });

  it('bornes du schéma de la commande : texte vide, trop long, clé invalide, champ en trop', { skip: !Ajv }, () => {
    const schema = city.commandes.repondre.schema;
    const valide = new Ajv!({ strict: true }).compile(schema);
    assert.ok(valide(arguments_));
    for (const mauvais of [
      { ...arguments_, texte: '' },
      { ...arguments_, texte: 'x'.repeat(18001) },
      { ...arguments_, cle: 'avec espace' },
      { ...arguments_, cle: 'x'.repeat(201) },
      { ...arguments_, cle: '' },
      { ...arguments_, chaine: 'x'.repeat(201) },
      { ...arguments_, question: 'x'.repeat(501) },
      { ...arguments_, en_plus: 1 },
      { cle: CLE, texte: 'x' },
    ]) {
      assert.equal(valide(mauvais), false, JSON.stringify(mauvais).slice(0, 80));
    }
    assert.ok(valide({ ...arguments_, texte: 'x'.repeat(18000), chaine: 'c'.repeat(200), question: 'q'.repeat(500), cle: 'k'.repeat(190) }));
  });

  it('bornes de relayer : texte vide, clé trop longue, dossier d’état inconnu', async () => {
    // ce que le schéma ne dit pas, relayer le refuse
    const { ctx, relais } = contexte();
    await assert.rejects(relayer(ctx, { ...arguments_, texte: ' \n' }), /^Error: 400/);
    await assert.rejects(relayer(ctx, { ...arguments_, cle: 'é'.repeat(200) }), /^Error: 400 clé trop longue/);
    await assert.rejects(relayer(ctx, { ...arguments_, texte: '😀'.repeat(10000) }), /^Error: 400/);
    assert.deepEqual(relais, []);
    assert.throws(() => racineFils({ instance: { nom: 'x', port: 1, etat: '', theme: '' } }), /dossier d'état/);
    await assert.rejects(relayer(contexte(undefined, '').ctx, arguments_), /dossier d'état/);
  });
});

// #94 (D-9) : plusieurs maires, la réponse va au maire de la question
describe('relais à plusieurs maires (#94, BR-30, BR-31)', () => {
  const DEUX = [
    { id: 'projet-a', nom: 'A', rigs: ['atelier'], maires: [{ id: 'maire-1', modele: 'mayor-1' }] },
    { id: 'projet-b', nom: 'B', rigs: [], maires: [{ id: 'maire-2', modele: 'mayor-2' }] },
  ];
  const UN = [DEUX[0]!];
  const M1 = 'projet-a/maire-1';
  const M2 = 'projet-b/maire-2';
  // contexte factice qui note les arguments reçus par maire.envoyer
  function ctxMaires(projets: unknown[], refus?: string) {
    const appels: Record<string, unknown>[] = [];
    return {
      appels,
      ctx: {
        instance: { nom: 'essai', port: 8791, etat: ETAT, theme: '' },
        projets: projets as never,
        commande: async (nom: string, args?: unknown) => {
          assert.equal(nom, 'maire.envoyer');
          if (refus) throw new Error(refus);
          appels.push(args as Record<string, unknown>);
          return { status: 'accepted' };
        },
      },
    };
  }
  const table = (e: Record<string, AdresseQuestion>) => new Map(Object.entries(e));
  const cleDe = (n: string) => `confirmer:ab-m:OQ-${n}`;

  it('l’identité de la page sert quand la table ne connaît pas la question ; elle part avec maire.envoyer et se trace au fil', async () => {
    const { ctx, appels } = ctxMaires(DEUX);
    const cle = cleDe('a1');
    await relayer(ctx, { ...arguments_, cle, maire: M2 }, table({}));
    assert.equal(appels.length, 1);
    assert.equal(appels[0]!.maire, M2);
    assert.match(String(appels[0]!.message), /^\[Question confirmer:ab-m:OQ-a1 /);
    const m = fil(R, cle);
    assert.deepEqual(m.map((x) => [x.auteur, x.maire]), [['user', M2]]);
  });

  it('la table fait foi : la page sans identité, ou avec la même, suit la table', async () => {
    const t = table({ [cleDe('a2')]: { maire: M1, maireParDefaut: true } });
    for (const maire of [undefined, M1]) {
      const { ctx, appels } = ctxMaires(DEUX);
      await relayer(ctx, { ...arguments_, cle: cleDe('a2'), ...(maire && { maire }) }, t);
      assert.equal(appels[0]!.maire, M1);
    }
    assert.equal(fil(R, cleDe('a2')).every((x) => x.maire === M1), true);
  });

  it('409 : la page désigne un autre maire que celui de la question ; rien n’est envoyé ni écrit', async () => {
    const { ctx, appels } = ctxMaires(DEUX);
    const cle = cleDe('a3');
    await assert.rejects(relayer(ctx, { ...arguments_, cle, maire: M2 }, table({ [cle]: { maire: M1, maireParDefaut: false } })), /^Error: 409 cette question est adressée à un autre maire$/);
    assert.deepEqual(appels, []);
    assert.equal(existe(R, cle), false);
  });

  // F-2 : la page fabrique `decision:<ref>:<id de chaîne>` ; le maire vient de la table `id de chaîne → maire` du serveur
  describe('décision de ticket (F-2)', () => {
    const CID = 'ab-m1';
    const cle = `decision:groupe/depot#7:${CID}`;
    const chaines = table({ [CID]: { maire: M2, maireParDefaut: false } });
    const aucune = table({});
    it('sans identité de page : adressée au maire de la chaîne, tracée au fil avec lui', async () => {
      const { ctx, appels } = ctxMaires(DEUX);
      await relayer(ctx, { ...arguments_, cle }, aucune, chaines);
      assert.equal(appels.length, 1);
      assert.equal(appels[0]!.maire, M2);
      assert.deepEqual(fil(R, cle).map((x) => [x.auteur, x.maire]), [['user', M2]]);
    });
    it('la page désigne un autre maire : 409, rien d’envoyé ni d’écrit ; le même maire passe', async () => {
      const { ctx, appels } = ctxMaires(DEUX);
      const autre = `decision:groupe/depot#8:${CID}`;
      await assert.rejects(relayer(ctx, { ...arguments_, cle: autre, maire: M1 }, aucune, chaines), /^Error: 409 cette question est adressée à un autre maire$/);
      assert.equal(appels.length, 0);
      assert.equal(existe(R, autre), false);
      await relayer(ctx, { ...arguments_, cle: autre, maire: M2 }, aucune, chaines);
      assert.equal(appels[0]!.maire, M2);
    });
    it('chaîne inconnue de la table : 400 inchangé sans identité de page ; avec une identité connue, celle de la page (comme avant)', async () => {
      const { ctx, appels } = ctxMaires(DEUX);
      const inconnue = 'decision:groupe/depot#9:ab-zz';
      await assert.rejects(relayer(ctx, { ...arguments_, cle: inconnue }, aucune, chaines), /^Error: 400 champ maire requis/);
      assert.equal(appels.length, 0);
      await relayer(ctx, { ...arguments_, cle: inconnue, maire: M1 }, aucune, chaines);
      assert.equal(appels[0]!.maire, M1);
    });
    it('une clé qui n’est pas une décision n’emprunte pas la table des chaînes ; maire retiré de la config : 404', async () => {
      const { ctx, appels } = ctxMaires(DEUX);
      await assert.rejects(relayer(ctx, { ...arguments_, cle: `confirmer:ab-m:${CID}` }, aucune, chaines), /^Error: 400 champ maire requis/);
      await assert.rejects(relayer(ctx, { ...arguments_, cle: `decision:groupe/depot#10:${CID}` }, aucune, table({ [CID]: { maire: 'projet-z/maire-9', maireParDefaut: false } })), /^Error: 404 maire inconnu$/);
      assert.deepEqual(appels, []);
    });
    it('un seul maire : maire.envoyer sans champ, comme avant', async () => {
      const { ctx, appels } = ctxMaires(UN);
      await relayer(ctx, { ...arguments_, cle: `decision:groupe/depot#11:${CID}` }, aucune, chaines);
      assert.deepEqual(Object.keys(appels[0]!), ['message']);
    });
  });

  it('404 : identité mal formée ou absente de la config ; la table elle-même est rejugée', async () => {
    const { ctx, appels } = ctxMaires(DEUX);
    const cle = cleDe('a4');
    for (const maire of ['projet-c/maire-9', 'pas une identité', '../x/y', 'projet-a/maire-2']) {
      await assert.rejects(relayer(ctx, { ...arguments_, cle, maire }, table({})), /^Error: 404 maire inconnu$/, maire);
    }
    // une entrée de table dont le maire n'est plus configuré (config rechargée) n'est jamais suivie
    await assert.rejects(relayer(ctx, { ...arguments_, cle, maire: undefined }, table({ [cle]: { maire: 'projet-z/maire-9', maireParDefaut: false } })), /^Error: 404 maire inconnu$/);
    assert.deepEqual(appels, []);
    assert.equal(existe(R, cle), false);
  });

  it('400 : plusieurs maires, ni table ni identité', async () => {
    const { ctx, appels } = ctxMaires(DEUX);
    await assert.rejects(relayer(ctx, { ...arguments_, cle: cleDe('a5') }, table({})), /^Error: 400 champ maire requis/);
    assert.deepEqual(appels, []);
  });

  it('le 409 du module maire reste « le maire attend déjà une réponse »', async () => {
    const { ctx } = ctxMaires(DEUX, '409 question ouverte');
    await assert.rejects(relayer(ctx, { ...arguments_, cle: cleDe('a6'), maire: M1 }, table({})), /^Error: 409 le maire attend déjà/);
    assert.equal(existe(R, cleDe('a6')), false);
  });

  it('un seul maire (ou aucun contexte de projets) : appel sans champ maire, fil sans champ maire ; une identité inconnue reste refusée', async () => {
    for (const projets of [UN, [], undefined]) {
      const { ctx, appels } = ctxMaires(projets as never);
      const cle = cleDe(`u${projets?.length ?? 'x'}`);
      await relayer(ctx, { ...arguments_, cle, ...(projets?.length === 1 && { maire: M1 }) }, table({ [cle]: { maire: M2, maireParDefaut: false } }));
      assert.deepEqual(Object.keys(appels[0]!), ['message'], 'maire.envoyer sans champ');
      assert.ok(fil(R, cle).every((x) => !('maire' in x)));
    }
    const { ctx, appels } = ctxMaires(UN);
    await assert.rejects(relayer(ctx, { ...arguments_, cle: cleDe('u9'), maire: M2 }, table({})), /^Error: 404 maire inconnu$/);
    assert.deepEqual(appels, []);
  });

  it('la table du module : poserAdresses la remplace en entier', async () => {
    const cle = cleDe('p1');
    poserAdresses(table({ [cle]: { maire: M2, maireParDefaut: false } }));
    const { ctx, appels } = ctxMaires(DEUX);
    await relayer(ctx, { ...arguments_, cle });
    assert.equal(appels[0]!.maire, M2);
    poserAdresses(new Map());
    await assert.rejects(relayer(ctx, { ...arguments_, cle }), /^Error: 400 champ maire requis/);
  });

  it('schéma : maire facultatif, borné à une identité', { skip: !Ajv }, () => {
    const valide = new Ajv!({ strict: true }).compile(city.commandes.repondre.schema);
    assert.ok(valide(arguments_));
    assert.ok(valide({ ...arguments_, maire: M1 }));
    for (const maire of ['', 'a', 'Projet-A/maire-1', 'projet-a/maire-1/x', '../x/y', 'p'.repeat(60), 42]) assert.equal(valide({ ...arguments_, maire }), false, String(maire));
  });

  it('fil lu : un champ maire absent ou mal formé est ignoré, le message reste lu', () => {
    const cle = cleDe('f1');
    ajouter(R, cle, 'user', 'bonjour', { maire: M1 });
    ajouter(R, cle, 'user', 'mal formé', { maire: 'n\'importe quoi' });
    ajouter(R, cle, 'maire', 'réponse');
    // ligne écrite à la main : champ maire non textuel, et ligne d'avant
    writeFileSync(join(R, nomFil(cle)), readFileSync(join(R, nomFil(cle)), 'utf8') + JSON.stringify({ auteur: 'user', texte: 'x', ts: 1, maire: 7 }) + '\n' + JSON.stringify({ auteur: 'user', texte: 'avant', ts: 2 }) + '\n');
    assert.deepEqual(fil(R, cle).map((x) => [x.texte, x.maire]), [['bonjour', M1], ['mal formé', undefined], ['réponse', undefined], ['x', undefined], ['avant', undefined]]);
    assert.ok(fil(R, cle).slice(1).every((x) => !('maire' in x)));
  });
});

describe('stockage', () => {
  it('droits 700 et 600, y compris quand le dossier d’état n’existe pas encore', () => {
    const base = join(TMP, 'neuf');
    const racine = join(base, 'etat', 'questions');
    ajouter(racine, 'decision:groupe/depot#1:ab-r', 'user', 'oui');
    const mode = (p: string) => statSync(p).mode & 0o777;
    assert.deepEqual([mode(join(base, 'etat')), mode(racine), mode(join(racine, readdirSync(racine)[0]))], [0o700, 0o700, 0o600]);
  });

  it('une clé reste dans le dossier, et lister la retrouve', () => {
    const cle = 'decision:groupe/depot#1:ab-r';
    assert.match(nomFil(cle), /^[A-Za-z0-9_-]+\.jsonl$/);
    assert.deepEqual(readdirSync(R).filter((n) => n.includes('/') || n.startsWith('.')), []);
    ajouter(R, cle, 'user', 'oui');
    assert.ok(lister(R).some((f) => f.cle === cle && f.n === 1));
    // « ../x » est une clé valide : le nom de fichier en base64url ne peut pas sortir du dossier
    assert.match(nomFil('../x'), /^[A-Za-z0-9_-]+\.jsonl$/);
    for (const mauvaise of ['a b', '', 'x'.repeat(201), 'tab\t', 3, null]) assert.throws(() => nomFil(mauvaise), Error, String(mauvaise));
    assert.equal(RE_CLE.test('a'.repeat(200)), true);
  });

  it('une ligne tronquée ou de forme inconnue est ignorée ; MAX_FIL derniers messages', () => {
    const cle = 'confirmer:ab-r:OQ-8';
    ajouter(R, cle, 'user', 'un');
    writeFileSync(join(R, nomFil(cle)), '{"auteur":"user","texte":"deux","ts":2}\n{"auteur":"user","tex\n{"auteur":"autre","texte":"x"}\n[]\n{"auteur":"maire","texte":"trois","ts":3}\n', { flag: 'a' });
    assert.deepEqual(fil(R, cle).map((m) => m.texte), ['un', 'deux', 'trois']);
    for (let i = 0; i < MAX_FIL + 5; i++) ajouter(R, cle, 'user', `m${i}`);
    const messages = fil(R, cle);
    assert.equal(messages.length, MAX_FIL);
    assert.equal(messages.at(-1)?.texte, `m${MAX_FIL + 4}`);
  });

  it('texte vide, trop long ou auteur inconnu : refusé', () => {
    assert.throws(() => ajouter(R, CLE, 'user', '  '), /vide ou trop long/);
    assert.throws(() => ajouter(R, CLE, 'user', 'x'.repeat(20001)), /vide ou trop long/);
    assert.throws(() => ajouter(R, CLE, 'autre', 'x'), /auteur/);
  });

  it('20 ajouts en parallèle, par des processus enfants, donnent 20 lignes lisibles', async () => {
    const cle = 'confirmer:ab-r:OQ-20';
    const script = `import { ajouter } from ${JSON.stringify(QUESTION)}; ajouter(process.argv[1], process.argv[2], 'user', 'x'.repeat(5000) + process.argv[3]);`;
    const codes = await Promise.all(
      Array.from({ length: 20 }, (_, i) => new Promise<number | null>((ok) => spawn(process.execPath, ['--input-type=module', '-e', script, R, cle, String(i)], { env: ENV(), stdio: 'ignore' }).on('close', ok))),
    );
    assert.deepEqual(codes, Array(20).fill(0));
    const lignes = readFileSync(join(R, nomFil(cle)), 'utf8').trim().split('\n');
    assert.equal(lignes.length, 20);
    assert.equal(new Set(lignes.map((l) => (JSON.parse(l) as { texte: string }).texte)).size, 20);
  });
});

describe('CLI (EX-008)', () => {
  const lieu = { racine: join(TMP, 'cli', 'questions') };
  const sortie: string[] = [];
  const noter = (s: string) => void sortie.push(s);

  it('repondre, fil, lister, et les codes de retour', () => {
    const cle = 'decision:groupe/depot#1:ab-r';
    assert.equal(principal(['repondre', cle, 'x'], lieu, muet), 1, 'clé sans fil : refusée');
    assert.equal(existe(lieu.racine, cle), false, 'aucun fil orphelin');
    ajouter(lieu.racine, cle, 'user', 'Plutôt tout le fil');
    assert.equal(principal(['repondre', cle, 'Noté, je le passe à la chaîne.'], lieu, noter), 0);
    assert.deepEqual(sortie.splice(0), [`réponse ajoutée au fil de la question ${cle}`]);
    assert.equal(principal(['fil', cle], lieu, noter), 0);
    assert.match(sortie.splice(0).join('\n'), /^\[\d{4}-\d\d-\d\d \d\d:\d\d:\d\d\] user : Plutôt tout le fil\n\[[^\]]+\] maire : Noté, je le passe à la chaîne\.$/);
    assert.equal(principal(['lister'], lieu, noter), 0);
    assert.match(sortie.splice(0).join('\n'), new RegExp(`^${cle}\\t\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d\\t2 msg$`));
    assert.equal(principal(['fil', 'confirmer:inconnue'], lieu, muet), 1);
    assert.equal(principal(['repondre', 'a b', 'x'], lieu, muet), 1);
    assert.equal(principal(['repondre', cle, ' '], lieu, muet), 1);
    assert.equal(principal([], lieu, muet), 2);
    assert.equal(principal(['inconnue'], lieu, muet), 2);
    assert.equal(principal(['repondre', cle], lieu, muet), 2);
    assert.equal(principal(['-h'], lieu, muet), 0);
  });

  it('lancée sans variables XDG : écrit sous HOME, dans l’instance dev ; « - » lit stdin', () => {
    const home = join(TMP, 'home');
    const dossier = join(home, '.local', 'state', 'gc-cockpit', 'dev', 'questions');
    ajouter(dossier, CLE, 'user', 'Plutôt tout le fil, replié');
    const r = spawnSync(process.execPath, [QUESTION, 'repondre', CLE, '-'], { env: ENV(), input: 'Noté, je le passe à la chaîne.\n', encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(fil(dossier, CLE).at(-1)?.texte, 'Noté, je le passe à la chaîne.');
    assert.equal(spawnSync(process.execPath, [QUESTION], { env: ENV(), encoding: 'utf8' }).status, 2);
    assert.equal(spawnSync(process.execPath, [QUESTION, 'repondre', 'sans-fil', 'x'], { env: ENV(), encoding: 'utf8' }).status, 1);
  });

  it('installée, elle lit l’instance du partage et son XDG_STATE_HOME', () => {
    const partage = join(TMP, 'partage');
    mkdirSync(join(partage, 'modules', 'city'), { recursive: true });
    copyFileSync(QUESTION, join(partage, 'modules', 'city', 'question.ts'));
    copyFileSync(LIEU, join(partage, 'modules', 'city', 'lieu.ts'));
    copyFileSync(MAIRES, join(partage, 'modules', 'city', 'maires.ts'));
    writeFileSync(join(partage, 'instance.json'), JSON.stringify({ instance: 'essai' }));
    const etat = join(TMP, 'etat-xdg');
    ajouter(join(etat, 'gc-cockpit', 'essai', 'questions'), CLE, 'user', 'oui');
    const r = spawnSync(process.execPath, [join(partage, 'modules', 'city', 'question.ts'), 'lister'], { env: ENV({ XDG_STATE_HOME: etat }), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, new RegExp(`^${CLE}\\t`));
  });
});

describe('question.ts : dossier d\u2019état retrouvé (#94, WI-3, AC-26 à AC-28)', () => {
  let n = 0;
  // Partage factice avec question.ts installé ; instance.json porte les dossiers donnés.
  function partageInstalle(instance: Record<string, unknown> | ((racine: string) => Record<string, unknown>)) {
    const racine = join(TMP, `lieu${++n}`);
    const dossier = join(racine, 'partage', 'modules', 'city');
    mkdirSync(dossier, { recursive: true });
    copyFileSync(QUESTION, join(dossier, 'question.ts'));
    copyFileSync(LIEU, join(dossier, 'lieu.ts'));
    copyFileSync(MAIRES, join(dossier, 'maires.ts'));
    writeFileSync(join(racine, 'partage', 'instance.json'), JSON.stringify(typeof instance === 'function' ? instance(racine) : instance));
    return { racine, fichier: join(dossier, 'question.ts') };
  }

  it('dossier d\u2019état consigné par l\u2019installeur : lu même si XDG_STATE_HOME pointe ailleurs ; aucune ligne sur stderr', () => {
    const { racine, fichier } = partageInstalle((r) => ({ instance: 'essai', config: join(r, 'conf'), etat: join(r, 'vrai-etat') }));
    mkdirSync(join(racine, 'conf'), { recursive: true });
    writeFileSync(join(racine, 'conf', 'config.json'), '{}');
    ajouter(join(racine, 'vrai-etat', 'questions'), CLE, 'user', 'oui');
    const r = spawnSync(process.execPath, [fichier, 'lister'], { env: ENV({ XDG_STATE_HOME: join(racine, 'ailleurs'), XDG_CONFIG_HOME: join(racine, 'ailleurs') }), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, '');
    assert.match(r.stdout, new RegExp(`^${CLE}\\t`));
  });

  it('dossiers consignés absents (instance.json recopié dans un autre conteneur) : l\u2019état et la config de l\u2019environnement sont retrouvés, sans ligne sur stderr (F-1)', () => {
    const { racine, fichier } = partageInstalle((r) => ({ instance: 'essai', config: join(r, 'absent-conf'), etat: join(r, 'absent-etat') }));
    const conf = join(racine, 'env-conf', 'gc-cockpit', 'essai');
    mkdirSync(conf, { recursive: true });
    writeFileSync(join(conf, 'config.json'), '{}');
    const etat = join(racine, 'env-etat', 'gc-cockpit', 'essai', 'questions');
    ajouter(etat, CLE, 'user', 'oui');
    const env = { XDG_CONFIG_HOME: join(racine, 'env-conf'), XDG_STATE_HOME: join(racine, 'env-etat') };
    const lieu = lieuInstance(fichier, env, join(racine, 'home'), () => assert.fail('aucune ligne attendue'));
    assert.equal(lieu.racine, etat);
    const r = spawnSync(process.execPath, [fichier, 'lister'], { env: ENV(env), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, '');
    assert.match(r.stdout, new RegExp(`^${CLE}\\t`));
  });

  it('copie installée d\u2019avant ({ instance } seulement), XDG_STATE_HOME vers un dossier vide : l\u2019état sous ~/.local/state est retrouvé', () => {
    const { racine, fichier } = partageInstalle({ instance: 'essai' });
    const home = join(racine, 'home');
    mkdirSync(join(home, '.config', 'gc-cockpit', 'essai'), { recursive: true });
    writeFileSync(join(home, '.config', 'gc-cockpit', 'essai', 'config.json'), '{}');
    ajouter(join(home, '.local', 'state', 'gc-cockpit', 'essai', 'questions'), CLE, 'user', 'oui');
    const lieu = lieuInstance(fichier, { XDG_STATE_HOME: join(racine, 'vide'), XDG_CONFIG_HOME: join(racine, 'vide') }, home, () => assert.fail('aucune ligne attendue'));
    assert.equal(lieu.racine, join(home, '.local', 'state', 'gc-cockpit', 'essai', 'questions'));
  });

  it('aucune config nulle part : une seule ligne, sans chemin, et les défauts d\u2019avant', () => {
    const { racine, fichier } = partageInstalle({ instance: 'essai' });
    const lignes: string[] = [];
    const lieu = lieuInstance(fichier, { XDG_STATE_HOME: join(racine, 'etat') }, join(racine, 'home'), (s) => lignes.push(s));
    assert.equal(lieu.racine, join(racine, 'etat', 'gc-cockpit', 'essai', 'questions'));
    assert.deepEqual(lignes, ["question : aucune config trouvée pour l'instance essai (réglages par défaut)"]);
    const r = spawnSync(process.execPath, [fichier, 'lister'], { env: ENV({ XDG_STATE_HOME: join(racine, 'etat'), XDG_CONFIG_HOME: join(racine, 'vide') }), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr.trim().split('\n').length, 1);
    assert.doesNotMatch(r.stderr, new RegExp(racine));
  });

  it('sans instance.json (lancement depuis le dépôt) : comportement d\u2019avant, rien sur stderr', () => {
    const lignes: string[] = [];
    const lieu = lieuInstance(QUESTION, { XDG_STATE_HOME: '/x/etat' }, '/home/agent', (s) => lignes.push(s));
    assert.equal(lieu.racine, '/x/etat/gc-cockpit/dev/questions');
    assert.deepEqual(lignes, []);
  });
});

describe('publication', () => {
  it('le total publié est borné : les fils les plus récents gardent leurs derniers messages', () => {
    const racine = join(TMP, 'gros', 'questions');
    const gros = 'x'.repeat(19000);
    for (let i = 0; i < 80; i++) ajouter(racine, `confirmer:ab-r:OQ-${i}`, 'user', gros + i); // 80 × 19 Ko > MAX_PUBLIE
    ajouter(racine, 'confirmer:ab-r:OQ-0', 'maire', 'le plus récent');
    const sortie = publiable(racine);
    const total = Object.values(sortie).flat().reduce((n, m) => n + m.texte.length, 0);
    assert.ok(total <= MAX_PUBLIE, `${total} > ${MAX_PUBLIE}`);
    assert.ok(Object.keys(sortie).length < 80, 'des fils anciens ne sont pas publiés');
    assert.ok(Object.keys(sortie).length > 10);
    assert.equal(sortie['confirmer:ab-r:OQ-0']?.at(-1)?.texte, 'le plus récent');
  });
});

describe('veille', () => {
  it('une réponse de la CLI est poussée sur `fils` en moins d’une seconde (total publié borné, voir « publication »)', async () => {
    const etat = join(TMP, 'veille');
    const racine = join(etat, 'questions');
    const publie: { rev: number; fils: Record<string, { auteur: string; texte: string }[]>; erreur?: string }[] = [];
    const arret = new AbortController();
    city.demarrer({
      ...contexte(undefined, etat).ctx,
      nom: 'city',
      config: {},
      publier: (sujet: string, v: unknown) => {
        assert.equal(sujet, 'fils');
        publie.push(v as (typeof publie)[number]);
      },
      ajouter: () => {},
      vider: () => {},
      lire: () => undefined,
      adresse: (c: string) => c,
      journal: () => {},
      signal: arret.signal,
    });
    const attendre = async (ok: () => boolean) => {
      const t0 = Date.now();
      while (!ok()) {
        if (Date.now() - t0 > 30_000) throw new Error('rien poussé'); // garde-fou : la veille relit toutes les 50 ms
        await new Promise((r) => setTimeout(r, 5));
      }
    };
    try {
      await attendre(() => publie.length > 0);
      assert.deepEqual(publie.at(-1)?.fils, {});
      ajouter(racine, CLE, 'user', 'Plutôt tout le fil, replié');
      await attendre(() => publie.at(-1)?.fils[CLE]?.length === 1);
      const avant = performance.now();
      assert.equal(principal(['repondre', CLE, 'Noté'], { racine }, muet), 0);
      await attendre(() => publie.at(-1)?.fils[CLE]?.some((m) => m.auteur === 'maire') ?? false);
      assert.ok(performance.now() - avant < 10_000, `réponse → poussée : ${performance.now() - avant} ms`); // veille : 50 ms (200 relevés)
      const revs = publie.map((p) => p.rev);
      assert.deepEqual(revs, [...revs].sort((a, b) => a - b));
    } finally {
      arret.abort();
    }
  });

  it('sans dossier d’état, la veille publie l’erreur une seule fois', async () => {
    const publie: unknown[] = [];
    const arret = new AbortController();
    city.demarrer({
      ...contexte(undefined, '').ctx,
      nom: 'city',
      config: {},
      publier: (_s: string, v: unknown) => void publie.push(v),
      ajouter: () => {},
      vider: () => {},
      lire: () => undefined,
      adresse: (c: string) => c,
      journal: () => {},
      signal: arret.signal,
    });
    await new Promise((r) => setTimeout(r, 200));
    arret.abort();
    assert.equal(publie.length, 1);
    assert.match(String((publie[0] as { erreur: string }).erreur), /dossier d'état/);
  });
});

describe('skill questions du maire (gc-cockpit#20)', () => {
  const skill = readFileSync(join(import.meta.dirname, '..', 'skill', 'SKILL.md'), 'utf8');

  it('nomme chaque sous-commande de question.ts, et le trouve par le realpath de SKILL.md', () => {
    let usage = '';
    principal(['--help'], { racine: R }, (s) => (usage += s));
    for (const l of usage.split('\n')) {
      const cmd = /^question\.ts( [a-z-]+)+/.exec(l)![0];
      assert.ok(skill.includes(cmd), `${cmd} absent du skill`);
    }
    assert.match(skill, /realpath [^\n]*SKILL\.md/);
  });

  it('décrit chaque sorte de clé de question que produit le module', () => {
    const sources = ['chaines.ts', join('web', 'chaines.ts')].map((f) => readFileSync(join(import.meta.dirname, '..', f), 'utf8')).join('\n');
    const sortes = new Set([...sources.matchAll(/(?:base\(c, '\w+', [^`]*|cle: )`([a-z-]+):\$\{/g)].map((m) => m[1]));
    assert.ok(sortes.size >= 7, `sortes relevées : ${[...sortes].join(', ')}`);
    for (const s of sortes) assert.ok(skill.includes(`\`${s}:`), `clé ${s}: absente du skill`);
  });
});
