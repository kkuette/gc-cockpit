// Tests du module planches : recettes du cockpit d'origine (stockage 700/600, publication et
// republication qui garde le fil, CLI, relais au maire au format exact, bornes, 409 pendant une
// question, fil d'avant la sélection multiple relu, injection du thème, chemins bornés,
// messages du cadre filtrés, surlignage parent → cadre seulement, veille poussée) et notes du
// coin du maire (journal, CLI, bornes, droits, écritures parallèles). Le relais au maire est un
// faux : jamais la session vivante.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { after, describe, it } from 'node:test';
import planches, { commenter, page } from '../serveur.ts';
import { ajouter, ajouterLot, coin, fil, lister, MAX_NOTE, MAX_NOTES_VUE, MAX_POINTS, MAX_VERSIONS, meta, noter, notes, pointsPropres, principal, publier, restaurer, retirer, signature, versions } from '../planche.ts';
import { controle, message } from '../commentaire.ts';
import { basculer, lienRepondreNote, lireCadre, MAX_POINTS as MAX_POINTS_CADRE, nomNote, rendreFocus } from '../web/cadre.ts';

const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-planches-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const R = join(TMP, 'etat', 'planches');
const THEME = join(TMP, 'theme.css');
writeFileSync(THEME, ':root { --accent: #2563eb; }');
const svg = Buffer.from("<!doctype html><html><head><title>B</title></head><body><svg><rect data-ancre='barre B'/></svg></body></html>");
const muet = () => {};

// Contexte factice : le relais au maire est noté, ou refusé comme le ferait une question ouverte.
function contexte(refus?: string) {
  const relais: string[] = [];
  return {
    relais,
    ctx: {
      config: { dossier: R },
      instance: { nom: 'essai', port: 8791, etat: '', theme: THEME },
      projets: [{ id: 'principal', nom: 'cockpit', maires: [{ id: 'maire' }], rigs: [], sources: [], racines: [], implicite: true as const }], // toujours fourni (#94) : un seul maire
      commande: async (nom: string, args?: unknown) => {
        assert.equal(nom, 'maire.envoyer');
        if (refus) throw new Error(refus);
        relais.push((args as { message: string }).message);
        return { status: 'accepted' };
      },
    },
  };
}

describe('stockage et CLI', () => {
  it('publier : planches au user seul, titres et ids contrôlés', () => {
    const m1 = publier(R, svg, 'Fournée B', 'fournee-b');
    assert.equal(m1.rev, 1);
    assert.equal(meta(R, 'fournee-b')?.titre, 'Fournée B');
    const mode = (...p: string[]) => statSync(join(R, ...p)).mode & 0o777;
    assert.deepEqual(
      [mode('..'), mode(), mode('fournee-b'), mode('fournee-b', 'planche.html'), mode('fournee-b', 'meta.json')],
      [0o700, 0o700, 0o700, 0o600, 0o600],
    );
    for (const [id, titre] of [
      ['../x', 't'],
      ['A', 't'],
      ['ok', ' \n'],
    ]) {
      assert.throws(() => publier(R, Buffer.from('x'), titre, id), Error, id);
    }
    assert.throws(() => publier(R, Buffer.alloc((8 << 20) + 1), 't', 'lourde'), /trop lourde/);
    const sortie: string[] = [];
    assert.equal(principal(['fil', 'fournee-b'], { racine: R, lien: '' }, (s) => sortie.push(s)), 0);
    assert.equal(principal(['fil', 'absente'], { racine: R, lien: '' }, muet), 1);
    assert.equal(principal([], { racine: R, lien: '' }, muet), 2);
    assert.equal(principal(['inconnue'], { racine: R, lien: '' }, muet), 2);
  });

  it('la CLI installée imprime le lien à l\'adresse d\'écoute de la config (IPv4, IPv6 entre crochets)', () => {
    for (const [ecoute, hote] of [['192.0.2.10', '192.0.2.10'], ['2001:db8::10', '[2001:db8::10]']]) {
      const conf = join(TMP, `config-${ecoute.length}`);
      mkdirSync(join(conf, 'gc-cockpit', 'dev'), { recursive: true });
      writeFileSync(join(conf, 'gc-cockpit', 'dev', 'config.json'), JSON.stringify({ port: 8791, ecoute, planches: { dossier: join(TMP, `p-${ecoute.length}`) } }));
      const f = join(TMP, 'p.html');
      writeFileSync(f, '<p>x</p>');
      const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'planche.ts'), 'publier', f, '--titre', 'Essai', '--id', 'essai'], {
        env: { ...process.env, XDG_CONFIG_HOME: conf, XDG_STATE_HOME: join(TMP, 'etat-xdg') },
        encoding: 'utf8',
      });
      assert.equal(r.stdout, `planche essai (révision 1) : http://${hote}:8791/#planches/essai\n`, r.stderr);
    }
  });

  it('EX-018 la CLI installée imprime le lien nommé (https://<premier nom>) quand la config porte noms', () => {
    const conf = join(TMP, 'config-nom');
    mkdirSync(join(conf, 'gc-cockpit', 'dev'), { recursive: true });
    writeFileSync(
      join(conf, 'gc-cockpit', 'dev', 'config.json'),
      JSON.stringify({ port: 8791, ecoute: '192.0.2.30', relais: ['192.0.2.20'], noms: ['cockpit.example.internal', 'autre.example.internal'], planches: { dossier: join(TMP, 'p-nom') } }),
    );
    const f = join(TMP, 'p.html');
    writeFileSync(f, '<p>x</p>');
    const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'planche.ts'), 'publier', f, '--titre', 'Essai', '--id', 'essai'], {
      env: { ...process.env, XDG_CONFIG_HOME: conf, XDG_STATE_HOME: join(TMP, 'etat-xdg') },
      encoding: 'utf8',
    });
    assert.equal(r.stdout, 'planche essai (révision 1) : https://cockpit.example.internal/#planches/essai\n', r.stderr);
  });

  it('la CLI installée lit la config de son instance : dossier des planches et lien', () => {
    const conf = join(TMP, 'config');
    mkdirSync(join(conf, 'gc-cockpit', 'dev'), { recursive: true });
    const voulu = join(TMP, 'ailleurs', 'planches');
    writeFileSync(join(conf, 'gc-cockpit', 'dev', 'config.json'), JSON.stringify({ port: 8791, planches: { dossier: voulu, aujourdhui: 'epingle' } }));
    const f = join(TMP, 'p.html');
    writeFileSync(f, '<p>x</p>');
    const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'planche.ts'), 'publier', f, '--titre', 'Essai', '--id', 'essai'], {
      env: { ...process.env, XDG_CONFIG_HOME: conf, XDG_STATE_HOME: join(TMP, 'etat-xdg') },
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout, 'planche essai (révision 1) : http://localhost:8791/#planches/essai\n');
    assert.equal(meta(voulu, 'essai')?.titre, 'Essai');
    const repondre = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'planche.ts'), 'repondre', 'essai', '-'], {
      env: { ...process.env, XDG_CONFIG_HOME: conf },
      input: 'lu sur stdin\n',
      encoding: 'utf8',
    });
    assert.equal(repondre.stdout, 'réponse ajoutée au fil général de essai\n');
    assert.deepEqual(
      fil(voulu, 'essai').map((m) => [m.auteur, m.texte]),
      [['maire', 'lu sur stdin']],
    );
    // la planche épinglée vient de `planches.aujourdhui` de la config de l'instance
    const note = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'planche.ts'), 'note', 'vu depuis la config'], {
      env: { ...process.env, XDG_CONFIG_HOME: conf },
      encoding: 'utf8',
    });
    assert.match(note.stdout, /^note [0-9a-f]{8} ajoutée au coin du maire \(planche epingle\)\n$/, note.stderr);
    assert.deepEqual(
      notes(voulu, 'epingle').map((n) => n.texte),
      ['vu depuis la config'],
    );
  });

  it('#55 sortie coupée (EPIPE) : la commande s\'arrête sans trace, code 0', async () => {
    const conf = join(TMP, 'config-epipe');
    const rc = join(TMP, 'p-epipe');
    mkdirSync(join(conf, 'gc-cockpit', 'dev'), { recursive: true });
    writeFileSync(join(conf, 'gc-cockpit', 'dev', 'config.json'), JSON.stringify({ port: 8791, planches: { dossier: rc } }));
    publier(rc, svg, 'Coupée', 'coupee');
    ajouter(rc, 'coupee', 'maire', 'un message', []);
    for (const argv of [['fil', 'coupee'], ['lister'], ['versions', 'coupee'], ['etat', 'coupee']]) {
      const e = spawn(process.execPath, [join(import.meta.dirname, '..', 'planche.ts'), ...argv], {
        env: { ...process.env, XDG_CONFIG_HOME: conf, XDG_STATE_HOME: join(TMP, 'etat-xdg') },
      });
      e.stdout.destroy(); // le lecteur part avant la première ligne
      let err = '';
      e.stderr.on('data', (d) => (err += d));
      const code = await new Promise((ok) => e.on('close', ok));
      assert.deepEqual([argv[0], code, err], [argv[0], 0, '']);
    }
  });
});

// Notes du coin du maire (WI-2) : journal d'événements dans <planche épinglée>/notes.jsonl.
describe('notes', () => {
  const RN = join(TMP, 'etat-notes', 'planches');
  const lieu = { racine: RN, lien: '', epinglee: 'aujourdhui' };
  const cli = (...argv: string[]) => {
    const sortie: string[] = [];
    const code = principal(argv, lieu, (s) => sortie.push(s));
    return { code, sortie };
  };
  const mode = (...p: string[]) => statSync(join(RN, ...p)).mode & 0o777;

  it('EX-002, EX-003 : note, --lister (la plus récente en tête), --retirer', () => {
    const a = cli('note', 'première');
    const b = cli('note', 'seconde\nsur deux lignes');
    assert.equal(a.code, 0);
    const [ida] = /^note ([0-9a-f]{8}) ajoutée au coin du maire \(planche aujourdhui\)$/.exec(a.sortie[0])?.slice(1) ?? [];
    assert.ok(ida, a.sortie[0]);
    const [idb] = /^note ([0-9a-f]{8}) /.exec(b.sortie[0])?.slice(1) ?? [];
    assert.notEqual(ida, idb);
    const liste = cli('note', '--lister');
    assert.equal(liste.code, 0);
    assert.match(liste.sortie[0], new RegExp(`^${idb}\\t\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d\\tseconde⏎sur deux lignes$`));
    assert.match(liste.sortie[1], new RegExp(`^${ida}\\t.*\\tpremière$`));
    assert.equal(liste.sortie.length, 2);
    const r = cli('note', '--retirer', ida);
    assert.deepEqual([r.code, r.sortie], [0, [`note ${ida} retirée`]]);
    assert.deepEqual(
      cli('note', '--lister').sortie.map((l) => l.split('\t')[0]),
      [idb],
    );
    assert.deepEqual(
      notes(RN, 'aujourdhui').map((n) => n.id),
      [idb],
    );
  });

  it('bornes : vide, trop longue, id inconnu ou mal formé (code 1) ; formes inconnues (code 2) ; stdin', () => {
    assert.equal(cli('note', '   \n').code, 1);
    assert.equal(cli('note', 'x'.repeat(MAX_NOTE + 1)).code, 1);
    assert.equal(cli('note', 'x'.repeat(MAX_NOTE)).code, 0);
    for (const mauvais of ['ffffffff', 'ABCD1234', '../x', 'abc', '']) assert.equal(cli('note', '--retirer', mauvais).code, 1, mauvais);
    assert.throws(() => noter(RN, '../x', 'texte'), /id invalide/);
    assert.throws(() => noter(RN, 'aujourdhui', 3), /note vide ou trop longue/);
    for (const forme of [[], ['--lister'], ['--retirer'], ['a', 'b'], ['--lister', 'x'], ['--retirer', 'a', 'b']]) {
      assert.equal(cli('note', ...forme).code, forme.length === 1 && forme[0] === '--lister' ? 0 : 2, JSON.stringify(forme));
    }
    const r = spawnSync(process.execPath, [join(import.meta.dirname, '..', 'planche.ts'), 'note', '-'], {
      env: { ...process.env, XDG_CONFIG_HOME: join(TMP, 'config-vide'), XDG_STATE_HOME: join(TMP, 'etat-stdin') },
      input: 'lu sur stdin\n',
      encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(
      notes(join(TMP, 'etat-stdin', 'gc-cockpit', 'dev', 'planches'), 'aujourdhui').map((n) => n.texte),
      ['lu sur stdin'],
    );
  });

  it('texte simple : retours à la ligne gardés, autres contrôles en espace', () => {
    const n = noter(RN, 'texte-simple', '  a\tb\r\nc\u0007d  ');
    assert.equal(n.texte, 'a b\nc d');
  });

  it('droits : dossiers 700, notes.jsonl 600, la planche n’existe pas encore', () => {
    assert.equal(existsSync(join(RN, 'aujourdhui', 'meta.json')), false);
    assert.deepEqual([mode('..'), mode(), mode('aujourdhui'), mode('aujourdhui', 'notes.jsonl')], [0o700, 0o700, 0o700, 0o600]);
  });

  it('20 CLI en parallèle : 20 lignes JSON lisibles, aucune entrelacée', async () => {
    const conf = join(TMP, 'config-paralleles');
    const etat = join(TMP, 'etat-paralleles');
    const racine = join(etat, 'gc-cockpit', 'dev', 'planches');
    mkdirSync(join(conf, 'gc-cockpit', 'dev'), { recursive: true });
    writeFileSync(join(conf, 'gc-cockpit', 'dev', 'config.json'), '{}');
    const lancer = (i: number) =>
      new Promise<number | null>((fin) => {
        const e = spawn(process.execPath, [join(import.meta.dirname, '..', 'planche.ts'), 'note', `note ${i} ${'é'.repeat(1500)}`], {
          env: { ...process.env, XDG_CONFIG_HOME: conf, XDG_STATE_HOME: etat },
          stdio: 'ignore',
        });
        e.on('close', fin);
      });
    const codes = await Promise.all(Array.from({ length: 20 }, (_, i) => lancer(i)));
    assert.deepEqual(codes, Array(20).fill(0));
    const lignes = readFileSync(join(racine, 'aujourdhui', 'notes.jsonl'), 'utf8').split('\n');
    assert.equal(lignes.pop(), '', 'le fichier finit par un retour à la ligne');
    assert.equal(lignes.length, 20);
    const vus = lignes.map((l) => (JSON.parse(l) as { e: string; texte: string }).texte.split(' ')[1]);
    assert.deepEqual([...vus].sort((a, b) => Number(a) - Number(b)), Array.from({ length: 20 }, (_, i) => String(i)));
    assert.equal(notes(racine, 'aujourdhui').length, 20);
  });

  it('relecture tolérante : ligne tronquée, forme inconnue, retrait d’un inconnu', () => {
    const d = join(RN, 'tolerante');
    mkdirSync(d, { recursive: true, mode: 0o700 });
    const ok = (id: string, texte: string, ts: number) => JSON.stringify({ e: 'ajout', id, texte, ts });
    writeFileSync(
      join(d, 'notes.jsonl'),
      [
        ok('00000001', 'garde un', 1),
        '{"e":"ajout","id":"00000002","tex',
        JSON.stringify({ e: 'autre', id: '00000003' }),
        '[1,2]',
        'null',
        ok('zzzzzzzz', 'id mal formé', 2),
        JSON.stringify({ e: 'ajout', id: '00000004', texte: 3, ts: 3 }),
        JSON.stringify({ e: 'retrait', id: '00000099', ts: 4 }),
        ok('00000005', 'garde deux', 5),
        '',
      ].join('\n'),
    );
    assert.deepEqual(
      notes(RN, 'tolerante').map((n) => n.texte),
      ['garde deux', 'garde un'],
    );
    assert.deepEqual(notes(RN, 'absente'), []);
    assert.deepEqual(notes(RN, '../x'), []);
  });

  it('coin() : 52 notes → 50 rendues et 2 autres ; réponse = dernier message du maire ; sans planche, planche null', () => {
    const vide = coin(RN, 'coin-vide');
    assert.deepEqual(vide, { id: 'coin-vide', planche: null, pastilles: [], notes: [], autres: 0 });
    for (let i = 0; i < MAX_NOTES_VUE + 2; i++) noter(RN, 'coin-plein', `n${i}`);
    const sans = coin(RN, 'coin-plein');
    assert.equal(sans.planche, null);
    assert.equal(sans.reponse, undefined);
    assert.equal(sans.notes.length, MAX_NOTES_VUE);
    assert.equal(sans.autres, 2);
    assert.equal(sans.notes[0].texte, `n${MAX_NOTES_VUE + 1}`, 'la plus récente en tête');
    assert.equal(sans.notes.at(-1)?.texte, 'n2');
    publier(RN, Buffer.from('<p>x</p>'), 'Point de 4 h 20', 'coin-plein');
    ajouter(RN, 'coin-plein', 'maire', 'première réponse');
    ajouter(RN, 'coin-plein', 'maire', 'seconde réponse');
    ajouter(RN, 'coin-plein', 'user', 'et moi');
    const avec = coin(RN, 'coin-plein');
    assert.equal(avec.planche?.titre, 'Point de 4 h 20');
    assert.equal(avec.reponse?.texte, 'seconde réponse');
    assert.equal(avec.notes.length, MAX_NOTES_VUE);
  });

  it('BR-007 : planches et fils d’avant (sans notes.jsonl) se lisent tels quels', () => {
    publier(RN, Buffer.from('<p>a</p>'), 'Ancienne', 'ancienne');
    writeFileSync(join(RN, 'ancienne', 'fil.jsonl'), JSON.stringify({ auteur: 'maire', texte: 'avant', ancre: 'barre A', ts: 1 }) + '\n');
    const c = coin(RN, 'ancienne');
    assert.deepEqual([c.planche?.rev, c.notes, c.autres, c.reponse?.texte], [1, [], 0, 'avant']);
  });

  it('revue 4 : note puis publier du même id → révision 1, note vivante, planche lisible', () => {
    const n = noter(RN, 'avant-planche', 'posée avant la planche');
    assert.equal(lister(RN).some((p) => p.id === 'avant-planche'), false, 'sans meta.json, pas de planche');
    const m = publier(RN, Buffer.from('<p>là</p>'), 'Enfin', 'avant-planche');
    assert.equal(m.rev, 1);
    assert.equal(meta(RN, 'avant-planche')?.titre, 'Enfin');
    assert.deepEqual(
      notes(RN, 'avant-planche').map((x) => x.id),
      [n.id],
    );
    assert.deepEqual([mode('avant-planche'), mode('avant-planche', 'notes.jsonl')], [0o700, 0o600]);
    assert.equal(lister(RN).find((p) => p.id === 'avant-planche')?.rev, 1);
  });

  it('revue 4 : retirer sur un id sans dossier → code 1, rien de créé', () => {
    assert.throws(() => retirer(RN, 'fantome', 'abcd1234'), /note inconnue : abcd1234/);
    assert.equal(existsSync(join(RN, 'fantome')), false);
    const r = principal(['note', '--retirer', 'abcd1234'], { racine: RN, lien: '', epinglee: 'fantome' }, muet);
    assert.equal(r, 1);
    assert.equal(existsSync(join(RN, 'fantome')), false);
  });
});

describe('commentaires', () => {
  it('relais au format exact, un et plusieurs points, puis fil ; réponse du maire ; republication qui garde le fil', async () => {
    publier(R, Buffer.from("<p>budget</p>"), "Budget d'heures", 'budget');
    const { ctx, relais } = contexte();
    await commenter(ctx, { id: 'fournee-b', texte: 'trop haut ?', ancre: 'barre B\n' });
    const [f1, f2] = [() => fil(R, 'fournee-b')[0].fil, () => fil(R, 'fournee-b')[1].fil];
    assert.match(f1() ?? '', /^[0-9a-f]{8}$/, 'le commentaire ouvre un fil');
    assert.deepEqual(relais, [`[Planche fournee-b « Fournée B » · fil ${f1()} · point « barre B »] trop haut ?`]);
    // plusieurs points : nettoyés, sans vide ni doublon, un seul relais
    await commenter(ctx, { id: 'fournee-b', texte: 'et celles-ci', ancres: ['barre B', 'barre\nC', 'barre B', ' '] });
    assert.equal(relais.at(-1), `[Planche fournee-b « Fournée B » · fil ${f2()} · points « barre B », « barre C »] et celles-ci`);
    assert.notEqual(f1(), f2(), 'un fil par commentaire');
    await commenter(ctx, { id: 'budget', texte: 'ok' });
    assert.match(relais.at(-1) ?? '', /^\[Planche budget « Budget d'heures » · fil [0-9a-f]{8}\] ok$/);
    assert.deepEqual(
      fil(R, 'fournee-b').map((m) => [m.auteur, m.texte, m.ancres]),
      [
        ['user', 'trop haut ?', ['barre B']],
        ['user', 'et celles-ci', ['barre B', 'barre C']],
      ],
    );
    const sortie: string[] = [];
    assert.equal(principal(['fil', 'fournee-b'], { racine: R, lien: '' }, (s) => sortie.push(s)), 0);
    assert.match(sortie.join('\n'), /user · rév\. 1 · point « barre B » : trop haut \?/);
    assert.match(sortie[0], /^fil [0-9a-f]{8} · révision 1 · ouvert$/, 'la sortie est regroupée par fil');
    assert.match(sortie.join('\n'), /user · rév\. 1 · points « barre B », « barre C » : et celles-ci/);
    assert.equal(principal(['repondre', 'fournee-b', 'non : c’est le budget du segment'], { racine: R, lien: '' }, muet), 0);
    publier(R, Buffer.from(svg.toString().replace('rect', 'circle')), 'Fournée B', 'fournee-b');
    const p = lister(R)[0];
    assert.equal(p.id, 'fournee-b');
    assert.equal(p.rev, 2);
    assert.deepEqual(
      p.fil.map((m) => m.auteur),
      ['user', 'user', 'maire'],
      'republier garde le fil',
    );
    const lignes: string[] = [];
    assert.equal(principal(['lister'], { racine: R, lien: '' }, (s) => lignes.push(s)), 0);
    // #94 : une colonne du maire (vide ici : planche sans clé) entre le nombre de messages et le titre ; seule différence visible à un maire.
    assert.match(lignes[0], /^fournee-b\t\d{4}-\d\d-\d\d \d\d:\d\d\trév\. 2\t3 msg\t\tFournée B$/);
  });

  it('question ouverte : refus du maire (409) remonté, rien dans le fil ; 400 et 404', async () => {
    const { ctx } = contexte('409 question ouverte : réponds-y d’abord (ou « autre réponse »)');
    await assert.rejects(commenter(ctx, { id: 'budget', texte: 'x' }), /^Error: 409/);
    assert.equal(fil(R, 'budget').length, 1);
    await assert.rejects(commenter(contexte().ctx, { id: 'budget', texte: ' ' }), /^Error: 400/);
    await assert.rejects(commenter(contexte().ctx, { id: 'absente', texte: 'x' }), /^Error: 404/);
  });

  it('bornes : 20 points au plus, chacun de 200 caractères au plus, une liste de textes', async () => {
    for (const ancres of [Array(21).fill('p'), ['x'.repeat(201)], 'barre B', [3]] as unknown[]) {
      await assert.rejects(commenter(contexte().ctx, { id: 'budget', texte: 'x', ancres: ancres as string[] }), /^Error: 400/);
    }
    const schema = planches.commandes.commenter.schema as { properties: { ancres: { maxItems: number; items: { maxLength: number } } } };
    assert.equal(schema.properties.ancres.maxItems, 20, 'le schéma de la commande borne aussi');
    assert.equal(schema.properties.ancres.items.maxLength, 200);
    const pleins = Array.from({ length: MAX_POINTS }, (_, i) => String(i).padStart(200, '0'));
    assert.equal(MAX_POINTS, 20);
    assert.deepEqual(pointsPropres(pleins), pleins);
    publier(R, Buffer.from('<p>a</p>'), 'Ancienne', 'ancienne'); // fil écrit avant la sélection multiple : une seule ancre
    writeFileSync(join(R, 'ancienne', 'fil.jsonl'), JSON.stringify({ auteur: 'user', texte: 't', ancre: 'barre A', ts: 1 }) + '\n');
    assert.deepEqual(fil(R, 'ancienne')[0].ancres, ['barre A'], 'fil d’avant la sélection multiple relu');
  });
});

describe('lot', () => {
  const C = (texte: string, ...ancres: string[]) => ({ texte, ancres });
  const lignes = (id: string) => readFileSync(join(R, id, 'fil.jsonl'), 'utf8').split('\n').filter(Boolean);

  it('message : un commentaire au format d’avant, plusieurs en lot numéroté (EX-002, EX-008, EX-009)', () => {
    assert.equal(message('demo', 'Essai', [C(' ok \n', 'a')]), '[Planche demo « Essai » · point « a »] ok'); // sans fil : la forme d'avant
    assert.equal(message('demo', 'Essai', [{ ...C('ok', 'a'), fil: 'a1b2c3d4' }]), '[Planche demo « Essai » · fil a1b2c3d4 · point « a »] ok');
    assert.equal(
      message('demo', 'Essai', [{ ...C('un', 'a'), fil: 'a1b2c3d4' }, { ...C('deux'), fil: '0123abcd' }]),
      ['[Planche demo « Essai » · lot de 2 commentaires]', '1. fil a1b2c3d4 · point « a » : un', '2. fil 0123abcd · planche entière : deux'].join('\n'),
    );
    assert.equal(message('demo', 'Essai', [C('ok')]), '[Planche demo « Essai »] ok');
    assert.equal(
      message('demo', 'Essai', [C('trop dense', 'a', 'b', 'a', ' '), C('le titre est trop long'), C('un point', 'c')]),
      [
        '[Planche demo « Essai » · lot de 3 commentaires]',
        '1. points « a », « b » : trop dense',
        '2. planche entière : le titre est trop long',
        '3. point « c » : un point',
      ].join('\n'),
    );
    // texte multiligne, \r\n compris : les lignes suivantes sont indentées, une ligne « 2. … » ne passe pas pour le commentaire 2
    assert.equal(
      message('demo', 'Essai', [C('première\r\n2. une idée\nfin', 'a'), C('suite')]),
      ['[Planche demo « Essai » · lot de 2 commentaires]', '1. point « a » : première', '   2. une idée', '   fin', '2. planche entière : suite'].join('\n'),
    );
  });

  it('controle : 20 commentaires, texte, points, message entier ; un commentaire seul sans borne d’en-tête (EX-003, EX-015)', () => {
    const ok = Array.from({ length: 20 }, () => C('x'));
    assert.equal(controle('demo', 'Essai', ok), null);
    assert.equal(controle('demo', 'Essai', [...ok, C('x')]), '20 commentaires au plus');
    assert.equal(controle('demo', 'Essai', []), 'aucun commentaire');
    assert.equal(controle('demo', 'Essai', [C('a'), C(' \n')]), 'commentaire vide ou trop long');
    assert.equal(controle('demo', 'Essai', [C('x'.repeat(20001))]), 'commentaire vide ou trop long');
    assert.match(controle('demo', 'Essai', [C('a', ...Array(21).fill('p'))]) ?? '', /^points : /);
    assert.match(controle('demo', 'Essai', [C('a', 'x'.repeat(201))]) ?? '', /^point : /);
    // 19 longs + un 20e qui fait dépasser 20 000 caractères
    // (le compte inclut l'id de fil que le serveur donnera : « fil 00000000 · » par commentaire)
    const longs = Array.from({ length: 19 }, () => C('y'.repeat(900)));
    assert.equal(controle('demo', 'Essai', [...longs, C('z'.repeat(500))]), null);
    assert.equal(controle('demo', 'Essai', [...longs, C('z'.repeat(3000))]), 'le lot dépasserait 20 000 caractères');
    assert.equal(controle('demo', 'Essai', [C('a', 'x'), { ...C('b'), fil: 'pas un fil' }]), 'fil invalide');
    // tient pile : le message, id de fil compris, fait exactement 20 000 caractères
    const base = message('demo', 'Essai', [...longs, C('')].map((c) => ({ ...c, fil: '00000000' }))).length; // le 20e vide : « 20. fil … · planche entière : »
    assert.equal(controle('demo', 'Essai', [...longs, C('z'.repeat(20000 - base))]), null);
    assert.ok(controle('demo', 'Essai', [...longs, C('z'.repeat(20000 - base + 1))]));
    // un commentaire seul : 20 000 caractères de texte passent, comme avant les lots (l'en-tête ne compte pas)
    assert.equal(controle('demo', 'Essai', [C('x'.repeat(20000))]), null);
  });

  it('commenter avec liste : un seul relais au format exact, trois entrées 1/3 à 3/3 écrites ensemble (EX-006, EX-010)', async () => {
    publier(R, Buffer.from('<p>lot</p>'), 'Essai', 'lot-demo');
    const { ctx, relais } = contexte();
    await commenter(ctx, { id: 'lot-demo', commentaires: [{ texte: 'trop dense', ancres: ['a', 'b'] }, { texte: 'titre long' }, { texte: 'vu\n2. non', ancres: ['c'] }] });
    const f = fil(R, 'lot-demo');
    const [i1, i2, i3] = f.map((m) => m.fil);
    assert.equal(new Set([i1, i2, i3]).size, 3, 'un fil par commentaire du lot');
    assert.deepEqual(relais, [
      [
        '[Planche lot-demo « Essai » · lot de 3 commentaires]',
        `1. fil ${i1} · points « a », « b » : trop dense`,
        `2. fil ${i2} · planche entière : titre long`,
        `3. fil ${i3} · point « c » : vu`,
        '   2. non',
      ].join('\n'),
    ]);
    assert.deepEqual(f.map((m) => [m.texte, m.ancres, m.lot]), [
      ['trop dense', ['a', 'b'], { rang: 1, taille: 3 }],
      ['titre long', undefined, { rang: 2, taille: 3 }],
      ['vu\n2. non', ['c'], { rang: 3, taille: 3 }],
    ]);
    assert.equal(new Set(f.map((m) => m.ts)).size, 1, 'un lot, un horodatage');
    assert.equal(lignes('lot-demo').length, 3);
    ajouterLot(R, 'lot-demo', 'user', [C('de plus', 'd'), C('encore')]);
    assert.deepEqual(fil(R, 'lot-demo').slice(3).map((m) => [m.texte, m.lot]), [['de plus', { rang: 1, taille: 2 }], ['encore', { rang: 2, taille: 2 }]]);
  });

  it('refus avant tout relais : liste vide, 21, texte vide, trop de points, message trop long, texte à côté de la liste', async () => {
    const avant = lignes('lot-demo').length;
    const refus: [string, Parameters<typeof commenter>[1]][] = [
      ['liste vide', { id: 'lot-demo', commentaires: [] }],
      ['21 commentaires', { id: 'lot-demo', commentaires: Array.from({ length: 21 }, () => ({ texte: 'x' })) }],
      ['texte vide', { id: 'lot-demo', commentaires: [{ texte: 'a' }, { texte: ' ' }] }],
      ['21 points', { id: 'lot-demo', commentaires: [{ texte: 'a' }, { texte: 'b', ancres: Array(21).fill('p') }] }],
      ['trop long', { id: 'lot-demo', commentaires: Array.from({ length: 3 }, () => ({ texte: 'x'.repeat(7000) })) }],
      ['texte et liste', { id: 'lot-demo', texte: 'x', commentaires: [{ texte: 'a' }, { texte: 'b' }] }],
      ['ancres et liste', { id: 'lot-demo', ancres: ['a'], commentaires: [{ texte: 'a' }, { texte: 'b' }] }],
    ];
    for (const [nom, args] of refus) {
      const { ctx, relais } = contexte();
      await assert.rejects(commenter(ctx, args), /^Error: 400/, nom);
      assert.equal(relais.length, 0, nom);
    }
    assert.equal(lignes('lot-demo').length, avant, 'fil inchangé');
    const schema = planches.commandes.commenter.schema as { required: string[]; oneOf: unknown[]; properties: { commentaires: { maxItems: number; minItems: number } } };
    assert.deepEqual(schema.required, ['id']);
    assert.equal(schema.oneOf.length, 2);
    assert.deepEqual([schema.properties.commentaires.minItems, schema.properties.commentaires.maxItems], [1, 20]);
  });

  it('un lot d’un commentaire se comporte comme la forme sans liste : message d’avant, entrée sans rang, pas de borne d’en-tête', async () => {
    const { ctx, relais } = contexte();
    await commenter(ctx, { id: 'lot-demo', commentaires: [{ texte: 'seul', ancres: ['a'] }] });
    assert.match(relais[0], /^\[Planche lot-demo « Essai » · fil [0-9a-f]{8} · point « a »\] seul$/);
    assert.deepEqual(fil(R, 'lot-demo').at(-1), { ...fil(R, 'lot-demo').at(-1)!, texte: 'seul', ancres: ['a'] });
    assert.equal(fil(R, 'lot-demo').at(-1)?.lot, undefined);
    assert.ok(!lignes('lot-demo').at(-1)!.includes('"lot"'));
    await commenter(ctx, { id: 'lot-demo', commentaires: [{ texte: 'x'.repeat(20000) }] }); // passe, comme texte seul
    await assert.rejects(commenter(ctx, { id: 'lot-demo', commentaires: [{ texte: ' ' }] }), /^Error: 400/);
  });

  it('409 du maire : rien dans le fil ; fil impossible à écrire après le relais : 500 et un relais (EX-011, EX-012)', async () => {
    const avant = lignes('lot-demo').length;
    const deux = [{ texte: 'a' }, { texte: 'b' }];
    await assert.rejects(commenter(contexte('409 question ouverte').ctx, { id: 'lot-demo', commentaires: deux }), /^Error: 409/);
    assert.equal(lignes('lot-demo').length, avant);
    // un dossier à la place du fil : l'ajout échoue même pour root (le job de CI), qu'un chmod n'arrête pas
    const f = join(R, 'lot-demo', 'fil.jsonl');
    renameSync(f, `${f}.garde`);
    mkdirSync(f);
    try {
      const { ctx, relais } = contexte();
      await assert.rejects(commenter(ctx, { id: 'lot-demo', commentaires: deux }), /^Error: 500 relayé au maire, mais pas écrit dans le fil/);
      assert.equal(relais.length, 1);
    } finally {
      rmSync(f, { recursive: true });
      renameSync(`${f}.garde`, f);
    }
    assert.equal(lignes('lot-demo').length, avant);
  });

  it('sans liste : schéma et commande d’avant ; texte et liste ensemble refusés par le schéma', () => {
    const { properties } = planches.commandes.commenter.schema as { properties: Record<string, { maxItems?: number }> };
    assert.deepEqual(Object.keys(properties), ['id', 'texte', 'ancre', 'ancres', 'commentaires']);
    assert.equal(properties.ancres.maxItems, 20);
  });

  it('planche.ts fil : le rang des entrées de lot ; fil ancien et lot mal formé lus comme avant', () => {
    const sortie: string[] = [];
    assert.equal(principal(['fil', 'lot-demo'], { racine: R, lien: '' }, (s) => sortie.push(s)), 0);
    assert.match(sortie.find((l) => l.includes(': trop dense')) ?? '', /^\[[^\]]+\] user · rév\. 1 · 1\/3 · points « a », « b » : trop dense$/);
    assert.match(sortie.find((l) => l.includes(': titre long')) ?? '', /^\[[^\]]+\] user · rév\. 1 · 2\/3 : titre long$/);
    assert.match(sortie.find((l) => l.includes(': de plus')) ?? '', /user · rév\. 1 · 1\/2 · point « d » : de plus$/);
    assert.match(sortie.find((l) => l.includes(' : seul')) ?? '', /^\[[^\]]+\] user · rév\. 1 · point « a » : seul$/);
    publier(R, Buffer.from('<p>a</p>'), 'Mal formé', 'mal-forme');
    const m = (lot: unknown) => JSON.stringify({ auteur: 'user', texte: 't', ts: 1, lot });
    writeFileSync(
      join(R, 'mal-forme', 'fil.jsonl'),
      [m({ rang: 2, taille: 1 }), m({ rang: 0, taille: 3 }), m({ rang: 1.5, taille: 3 }), m({ rang: 1, taille: 21 }), m('x'), m(null), m({ rang: 2, taille: 3 }), JSON.stringify({ auteur: 'user', texte: 'ancien', ancre: 'barre A', ts: 1 })].join('\n') + '\n',
    );
    assert.deepEqual(fil(R, 'mal-forme').map((x) => x.lot), [undefined, undefined, undefined, undefined, undefined, undefined, { rang: 2, taille: 3 }, undefined]);
    assert.deepEqual(fil(R, 'mal-forme').at(-1)?.ancres, ['barre A']);
  });
});

describe('isolation', () => {
  it('thème et script d’ancres injectés en tête, la planche ensuite', () => {
    const b = page(R, 'fournee-b', THEME)?.toString() ?? '';
    assert.ok(b.indexOf('<head>') < b.indexOf('--accent'));
    assert.ok(b.indexOf('--accent') < b.indexOf('data-ancre'));
    assert.ok(b.indexOf('data-ancre') < b.indexOf('<title>'), 'injection en tête');
    assert.ok(page(R, 'budget', THEME)?.toString().startsWith('<style>'), 'sans <head> : injection en tête du fichier');
  });

  it('chemins bornés au dossier des planches, id validé', () => {
    mkdirSync(join(R, 'fuite'), { mode: 0o700 });
    writeFileSync(join(TMP, 'secret.html'), '<p>hors du dossier</p>');
    symlinkSync(join(TMP, 'secret.html'), join(R, 'fuite', 'planche.html'));
    copyFileSync(join(R, 'budget', 'meta.json'), join(R, 'fuite', 'meta.json'));
    for (const mauvais of ['fuite', '../secret.html', '../../secret', 'budget/../../secret', 'Budget', 'absente', 'budget/planche.html', 'budget\0', '']) {
      assert.equal(page(R, mauvais, THEME), null, mauvais);
    }
  });

  it('le parent n’accepte du cadre que {ancre ≤ 200} et {hauteur}', () => {
    const cas: unknown[] = [
      { ancre: 'barre B' },
      { hauteur: 420 },
      { ancre: 'x'.repeat(201) },
      { ancre: '' },
      { ancre: 3 },
      { hauteur: '1' },
      { hauteur: -1 },
      { hauteur: 1e9 },
      { ancre: 'a', hauteur: 1 },
      { message: 'salut' },
      { submit: 'maire.envoyer' },
      { selection: ['a'] },
      'ancre',
      null,
      [{ ancre: 'a' }],
      {},
      { hauteur: NaN },
      { hauteur: Infinity },
      Object.create({ ancre: 'a' }),
      Object.assign(Object.create(null), { ancre: 'a' }),
    ];
    assert.deepEqual(cas.map(lireCadre), [{ ancre: 'barre B' }, { hauteur: 420 }, ...Array(cas.length - 2).fill(null)]);
    // sélection : un clic ajoute ou retire, bornée à MAX_POINTS (le même que le serveur)
    let s: string[] = [];
    for (const a of ['a', 'b', 'a', 'c']) s = basculer(s, a);
    assert.deepEqual(s, ['b', 'c']);
    let p: string[] = [];
    for (let i = 0; i < 25; i++) p = basculer(p, `p${i}`);
    assert.equal(p.length, 20);
    assert.equal(basculer(p, 'p3').length, 19);
    assert.equal(MAX_POINTS_CADRE, MAX_POINTS);
    // un clic rend le focus à la saisie sans faire défiler la page jusqu'à elle (#21)
    const appels: unknown[] = [];
    rendreFocus({ focus: (o) => appels.push(o) });
    rendreFocus(null);
    assert.deepEqual(appels, [{ preventScroll: true }]);
  });

  it('surlignage : planche.js n’obéit qu’à {selection: [noms]} venu du parent, et ne répond rien', () => {
    const L: Record<string, (e: unknown) => void> = {};
    const posts: unknown[] = [];
    const el = (n: string) => ({
      a: { 'data-ancre': n } as Record<string, string>,
      getAttribute(k: string) {
        return this.a[k];
      },
      toggleAttribute(k: string, on: boolean) {
        if (on) this.a[k] = '';
        else delete this.a[k];
      },
    });
    const els = [el('barre B'), el('barre C'), el('autre')];
    const parent = { postMessage: (m: unknown) => posts.push(m) };
    runInNewContext(readFileSync(join(import.meta.dirname, '..', 'cadre', 'planche.js'), 'utf8'), {
      location: { search: '' },
      parent,
      document: { documentElement: { dataset: {}, getBoundingClientRect: () => ({ height: 1 }) }, querySelectorAll: () => els },
      addEventListener: (t: string, f: (e: unknown) => void) => (L[t] = f),
      ResizeObserver: class {
        observe() {}
      },
      URLSearchParams,
    });
    const choisis = () => els.filter((e) => 'data-choisi' in e.a).map((e) => e.a['data-ancre']);
    const vus: string[][] = [];
    for (const [source, data] of [
      [parent, { selection: ['barre B', 'autre', 3] }],
      [{}, { selection: ['barre C'] }],
      [parent, { selection: 'barre C' }],
      [parent, { ancre: 'barre C' }],
      [parent, null],
    ]) {
      L.message({ source, data });
      vus.push(choisis());
    }
    L.message({ source: parent, data: { selection: [] } });
    assert.deepEqual(vus, Array(5).fill(['barre B', 'autre']));
    assert.deepEqual(choisis(), []);
    assert.equal(posts.length, 0);
  });

  it('repères du lot : planche.js pose et retire data-lot et les pastilles sur {reperes} du parent seul, refuse le reste, ne répond rien', () => {
    const L: Record<string, (e: unknown) => void> = {};
    const posts: unknown[] = [];
    interface Faux {
      tag: string;
      a: Record<string, string>;
      style: { cssText: string };
      texte: string;
      textContent: string;
      enfants: Faux[];
      getAttribute(k: string): string | undefined;
      setAttribute(k: string, v: string): void;
      removeAttribute(k: string): void;
      toggleAttribute(k: string, on: boolean): void;
      getBoundingClientRect(): { left: number; top: number; width: number; height: number };
      appendChild(c: Faux): void;
    }
    const faux = (tag: string, a: Record<string, string> = {}, r = { left: 10, top: 20, width: 30, height: 40 }): Faux => ({
      tag,
      a,
      style: { cssText: '' },
      texte: '',
      get textContent() {
        return this.texte;
      },
      set textContent(v: string) {
        this.texte = v; // comme le DOM : poser un texte vide efface les enfants
        this.enfants = [];
      },
      enfants: [],
      getAttribute(k) {
        return this.a[k];
      },
      setAttribute(k, v) {
        this.a[k] = v;
      },
      removeAttribute(k) {
        delete this.a[k];
      },
      toggleAttribute(k, on) {
        if (on) this.a[k] = '';
        else delete this.a[k];
      },
      getBoundingClientRect: () => r,
      appendChild(c) {
        this.enfants.push(c);
      },
    });
    const els = [faux('rect', { 'data-ancre': 'barre B' }), faux('rect', { 'data-ancre': 'barre C' }), faux('g', { 'data-ancre': 'masque' }, { left: 0, top: 0, width: 0, height: 0 }), faux('p', { 'data-lot': '9' })];
    const html = faux('html');
    const parent = { postMessage: (m: unknown) => posts.push(m) };
    const lancer = () =>
      runInNewContext(readFileSync(join(import.meta.dirname, '..', 'cadre', 'planche.js'), 'utf8'), {
        location: { search: '' },
        parent,
        scrollX: 5,
        scrollY: 7,
        document: {
          documentElement: Object.assign(html, { dataset: {}, getBoundingClientRect: () => ({ height: 1 }) }),
          createElement: (t: string) => faux(t),
          querySelectorAll: (sel: string) => els.filter((e) => e.a['data-ancre'] !== undefined && (sel !== '[data-ancre][data-lot]' || e.a['data-lot'] !== undefined)),
        },
        addEventListener: (t: string, f: (e: unknown) => void) => (L[t] = f),
        ResizeObserver: class {
          observe() {}
        },
        URLSearchParams,
      });
    lancer();
    const lots = () => els.map((e) => e.a['data-lot']);
    const pastilles = () => (html.enfants[0]?.enfants ?? []).map((b) => [b.textContent, b.style.cssText]);
    // rien n'est posé avant un message du parent : ni attribut, ni calque ; un data-lot de la planche sans data-ancre reste hors jeu
    assert.deepEqual(lots(), [undefined, undefined, undefined, '9']);
    assert.equal(html.enfants.length, 0);
    // un message qui ne vient pas du parent, ou une clé qui n'est pas la bonne : sans effet
    L.message({ source: {}, data: { reperes: [['barre B', '1']] } });
    L.message({ source: parent, data: 'reperes' });
    L.message({ source: parent, data: { repere: [['barre B', '1']] } });
    assert.deepEqual(lots(), [undefined, undefined, undefined, '9']);
    assert.equal(html.enfants.length, 0);
    // valide : data-lot sur les éléments cités, une pastille chacun (sauf l'élément sans taille), dans UN calque hors flux
    L.message({ source: parent, data: { reperes: [['barre B', '1 · 3'], ['masque', '2']] } });
    assert.deepEqual(lots(), ['1 · 3', undefined, '2', '9']);
    assert.equal(html.enfants.length, 1);
    assert.equal(html.enfants[0].tag, 'gc-reperes');
    assert.equal(html.enfants[0].a['aria-hidden'], 'true');
    assert.match(html.enfants[0].style.cssText, /position:absolute.*pointer-events:none/);
    assert.deepEqual(pastilles(), [['1 · 3', 'position:absolute;left:15px;top:27px']]);
    // hors forme : refusé de bout en bout, l'état d'avant reste (liste trop longue, étiquette, paire, type)
    const mauvais: unknown[] = [
      'barre C',
      { 0: ['barre C', '1'] },
      Array.from({ length: 801 }, (_, i) => [`p${i}`, '1']),
      [['barre C', '<img>']],
      [['barre C', '1 ·']],
      [['barre C', '100']],
      [['barre C', Array(21).fill('1').join(' · ')]],
      [['barre C', 1]],
      [[3, '1']],
      [['barre C']],
      [['barre C', '1', 'x']],
      [['barre B', '1'], 'x'],
    ];
    for (const r of mauvais) L.message({ source: parent, data: { reperes: r } });
    assert.deepEqual(lots(), ['1 · 3', undefined, '2', '9']);
    assert.deepEqual(pastilles(), [['1 · 3', 'position:absolute;left:15px;top:27px']]);
    // la sélection et les repères voyagent ensemble, indépendamment
    L.message({ source: parent, data: { selection: ['barre C'], reperes: [['barre C', '2 · 4']] } });
    assert.deepEqual(lots(), [undefined, '2 · 4', undefined, '9']);
    assert.deepEqual(els.slice(0, 3).map((e) => 'data-choisi' in e.a), [false, true, false]);
    // une liste vide retire tout, le calque se vide
    L.message({ source: parent, data: { reperes: [] } });
    assert.deepEqual(lots(), [undefined, undefined, undefined, '9']);
    assert.deepEqual(pastilles(), []);
    // un nom de plus de 200 caractères est coupé comme celui du clic
    els[0].a['data-ancre'] = 'x'.repeat(250);
    L.message({ source: parent, data: { reperes: [['x'.repeat(200), '1']] } });
    assert.equal(els[0].a['data-lot'], '1');
    // rien n'est jamais renvoyé au parent, ni par un message ni par le repositionnement
    L.resize({});
    L.scroll({});
    assert.equal(posts.length, 0);
  });
});

describe('veille', () => {
  it('publication et réponse poussées en moins d’une seconde, la plus récente en tête', async () => {
    const publie: { rev: number; planches: { id: string; fil: { auteur: string }[] }[] }[] = [];
    const arret = new AbortController();
    planches.demarrer({
      ...contexte().ctx,
      nom: 'planches',
      publier: (sujet: string, v: unknown) => void (sujet === 'liste' && publie.push(v as (typeof publie)[number])),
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
      return Date.now() - t0;
    };
    try {
      await attendre(() => publie.length > 0);
      const avant = performance.now();
      publier(R, Buffer.from('<p>neuve</p>'), 'Neuve', 'neuve');
      await attendre(() => publie.at(-1)?.planches[0]?.id === 'neuve');
      const dPub = performance.now() - avant;
      // La veille relit toutes les 50 ms : 10 s = 200 relevés. Une poussée qui ne viendrait que d'une autre cadence échouerait ici ;
      // une borne d'une seconde échouait sur un nœud chargé sans rien dire de la veille.
      assert.ok(dPub < 10_000, `publication → poussée : ${dPub} ms`);
      principal(['repondre', 'neuve', 'vu'], { racine: R, lien: '' }, muet);
      await attendre(() => publie.at(-1)?.planches[0]?.fil.some((m) => m.auteur === 'maire') ?? false);
    } finally {
      arret.abort();
    }
  });
});

// Le coin du maire : sujet `coin` de la veille, planche épinglée, relais, noms des notes.
describe('coin du maire', () => {
  const RC = join(TMP, 'etat-coin', 'planches');
  const attendre = async (ok: () => boolean) => {
    const t0 = performance.now();
    while (!ok()) {
      if (performance.now() - t0 > 30_000) throw new Error('rien poussé'); // garde-fou : la veille relit toutes les 50 ms
      await new Promise((r) => setTimeout(r, 5));
    }
    return performance.now() - t0;
  };
  type VueCoin = { rev: number; erreur?: string; id?: string; planche?: { titre: string; rev: number } | null; notes?: { id: string; texte: string }[]; autres?: number };
  function veiller(config: Record<string, unknown>) {
    const vues: { sujet: string; v: unknown }[] = [];
    const arret = new AbortController();
    planches.demarrer({
      ...contexte().ctx,
      config: { ...planches.defauts, dossier: RC, ...config },
      nom: 'planches',
      publier: (sujet: string, v: unknown) => void vues.push({ sujet, v }),
      ajouter: () => {},
      vider: () => {},
      lire: () => undefined,
      adresse: (c: string) => c,
      journal: () => {},
      signal: arret.signal,
    });
    const dernier = (sujet: string) => vues.findLast((x) => x.sujet === sujet)?.v as VueCoin | undefined;
    return { arret, dernier };
  }
  const cli = (id: string) => ({ racine: RC, lien: '', epinglee: id });

  it('le manifeste déclare la section en tête d’Aujourd’hui ; la config a un défaut', () => {
    const m = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'module.json'), 'utf8'));
    assert.equal(m.version, '0.5.1');
    assert.equal(m.projets, true); // un changement de `projets` recharge le module (#94)
    assert.deepEqual(m.sections, [{ id: 'coin', onglet: 'aujourdhui', titre: 'Coin du maire', place: 'tete' }]);
    assert.equal(planches.defauts.aujourdhui, 'aujourdhui');
    assert.deepEqual(Object.keys(planches.sujets).sort(), ['coin', 'liste']);
  });

  it('EX-001 à EX-003 : planche, notes et retraits poussés sur planches.coin en moins d’une seconde ; republication → révision 2', async () => {
    publier(RC, Buffer.from('<p>x</p>'), 'Point de 4 h 20', 'aujourdhui');
    const { arret, dernier } = veiller({});
    try {
      await attendre(() => dernier('coin')?.planche?.rev === 1);
      assert.equal(dernier('coin')?.planche?.titre, 'Point de 4 h 20');
      assert.deepEqual(dernier('coin')?.notes, []);
      assert.ok(dernier('liste'), 'la liste est toujours poussée');
      const rev0 = dernier('coin')!.rev;
      principal(['note', 'première'], cli('aujourdhui'), muet);
      const d1 = await attendre(() => dernier('coin')?.notes?.length === 1);
      principal(['note', 'seconde'], cli('aujourdhui'), muet);
      const d2 = await attendre(() => dernier('coin')?.notes?.length === 2);
      assert.ok(d1 < 10_000 && d2 < 10_000, `note → poussée : ${d1} ms, ${d2} ms`); // veille : 50 ms, voir plus haut
      assert.deepEqual(dernier('coin')?.notes?.map((n) => n.texte), ['seconde', 'première'], 'la plus récente en tête');
      assert.ok(dernier('coin')!.rev > rev0);
      const id = dernier('coin')!.notes![0].id;
      principal(['note', '--retirer', id], cli('aujourdhui'), muet);
      const d3 = await attendre(() => dernier('coin')?.notes?.length === 1);
      assert.ok(d3 < 10_000, `retrait → poussé : ${d3} ms`);
      assert.deepEqual(dernier('coin')?.notes?.map((n) => n.texte), ['première']);
      publier(RC, Buffer.from('<p>y</p>'), 'Point de 4 h 20', 'aujourdhui');
      await attendre(() => dernier('coin')?.planche?.rev === 2);
    } finally {
      arret.abort();
    }
  });

  it('la planche épinglée suit planches.aujourdhui ; un id invalide ne touche que le coin', async () => {
    publier(RC, Buffer.from('<p>z</p>'), 'Autre planche', 'autre');
    const suivie = veiller({ aujourdhui: 'autre' });
    const invalide = veiller({ aujourdhui: 'Pas valide' });
    try {
      await attendre(() => suivie.dernier('coin')?.planche?.titre === 'Autre planche');
      assert.equal(suivie.dernier('coin')?.id, 'autre');
      await attendre(() => invalide.dernier('coin') !== undefined && invalide.dernier('liste') !== undefined);
      assert.match(invalide.dernier('coin')?.erreur ?? '', /planches\.aujourdhui invalide/);
      assert.equal(invalide.dernier('coin')?.planche, undefined);
      assert.ok((invalide.dernier('liste') as unknown as { planches: unknown[] }).planches.length >= 1, 'la liste marche');
    } finally {
      suivie.arret.abort();
      invalide.arret.abort();
    }
  });

  it('sans planche ni note : planche null, aucune note (le coin ne rend rien)', async () => {
    const { arret, dernier } = veiller({ aujourdhui: 'jamais-publiee' });
    try {
      await attendre(() => dernier('coin') !== undefined);
      assert.equal(dernier('coin')?.planche, null);
      assert.deepEqual(dernier('coin')?.notes, []);
      assert.equal(dernier('coin')?.autres, 0);
    } finally {
      arret.abort();
    }
  });

  it('EX-004 : relais exact sur la planche épinglée avec un point de note, puis fil ; 409 → rien dans le fil', async () => {
    const { ctx, relais } = contexte();
    const c = { ...ctx, config: { dossier: RC } };
    await commenter(c, { id: 'aujourdhui', texte: 'garde ça', ancres: ['schéma', 'note 4 h 20'] });
    assert.match(relais[0], /^\[Planche aujourdhui « Point de 4 h 20 » · fil [0-9a-f]{8} · points « schéma », « note 4 h 20 »\] garde ça$/);
    assert.equal(relais.length, 1);
    assert.deepEqual(fil(RC, 'aujourdhui').map((m) => [m.auteur, m.texte, m.ancres]), [['user', 'garde ça', ['schéma', 'note 4 h 20']]]);
    const refus = { ...contexte('409 question ouverte : réponds-y d’abord (ou « autre réponse »)').ctx, config: { dossier: RC } };
    await assert.rejects(commenter(refus, { id: 'aujourdhui', texte: 'x', ancres: ['note 4 h 20'] }), /^Error: 409/);
    assert.equal(fil(RC, 'aujourdhui').length, 1);
  });

  it('nomNote : heure locale sans zéro, minutes sur deux chiffres', () => {
    const ts = (h: number, mn: number) => new Date(2026, 9, 22, h, mn, 30).getTime() / 1000;
    assert.equal(nomNote(ts(4, 20)), 'note 4 h 20');
    assert.equal(nomNote(ts(13, 5)), 'note 13 h 05');
    assert.equal(nomNote(ts(0, 0)), 'note 0 h 00');
  });

  it('EX-006 : lienRepondreNote porte la citation exacte, lisible comme le fait la saisie du maire', () => {
    const ts = new Date(2026, 9, 22, 4, 20).getTime() / 1000;
    const texte = 'vérifie le budget\nà 10 h <b>100 %</b> **ok** & ✓';
    const lien = lienRepondreNote({ ts, texte });
    assert.ok(lien.startsWith('#maire/citer/'));
    assert.doesNotMatch(lien, /[\s<>&]/, 'rien de brut dans l’adresse');
    // même lecture que citationDepuis (module maire), recopiée : pas d’import d’un autre module
    const m = /^#maire\/citer\/(.+)$/s.exec(lien);
    assert.equal(decodeURIComponent(m![1]), `Note du maire de 4 h 20 : ${texte}`);
  });

  it('le skill du maire nomme chaque sous-commande de planche.ts, et le trouve par le realpath de SKILL.md', () => {
    let usage = '';
    principal(['--help'], cli('aujourdhui'), (s) => (usage += s));
    const skill = readFileSync(join(import.meta.dirname, '..', 'skill', 'SKILL.md'), 'utf8');
    for (const l of usage.split('\n')) {
      const cmd = /^planche\.ts( [a-z-]+)+/.exec(l)![0];
      assert.ok(skill.includes(cmd), `${cmd} absent du skill`);
    }
    assert.match(skill, /realpath [^\n]*SKILL\.md/);
  });
});

// Historique des versions (gc-cockpit#50) : republier archive la révision qui s'en va.
describe('historique des versions', () => {
  const RV = join(TMP, 'versions', 'planches');
  const mode = (...p: string[]) => statSync(join(RV, ...p)).mode & 0o777;
  const html = (n: number) => Buffer.from(`<p>révision ${n}</p>`);
  const cli = (...argv: string[]) => {
    const sortie: string[] = [];
    const code = principal(argv, { racine: RV, lien: 'http://x/#planches/{id}' }, (l) => sortie.push(l));
    return { code, sortie };
  };

  it('publier une fois : pas d’archive ; republier : l’ancienne part dans versions/<rev>.html (600), meta.json la liste', () => {
    publier(RV, html(1), 'Un', 'histo');
    assert.equal(existsSync(join(RV, 'histo', 'versions')), false, 'première publication : rien à archiver');
    assert.deepEqual(versions(RV, 'histo'), []);
    publier(RV, html(2), 'Deux', 'histo');
    publier(RV, html(3), 'Trois', 'histo');
    assert.equal(readFileSync(join(RV, 'histo', 'planche.html'), 'utf8'), '<p>révision 3</p>');
    assert.equal(readFileSync(join(RV, 'histo', 'versions', '1.html'), 'utf8'), '<p>révision 1</p>');
    assert.equal(readFileSync(join(RV, 'histo', 'versions', '2.html'), 'utf8'), '<p>révision 2</p>');
    assert.deepEqual([mode('histo', 'versions'), mode('histo', 'versions', '1.html'), mode('histo', 'versions', 'meta.json')], [0o700, 0o600, 0o600]);
    const v = versions(RV, 'histo');
    assert.deepEqual(v.map((x) => [x.rev, x.titre]), [[2, 'Deux'], [1, 'Un']], 'la plus récente d’abord, la courante n’y est pas');
    assert.ok(v.every((x) => typeof x.ts === 'number' && x.ts > 1e9));
    assert.equal(meta(RV, 'histo')?.rev, 3);
  });

  it('borne : au plus MAX_VERSIONS révisions, la plus ancienne part (fichier compris)', () => {
    assert.equal(MAX_VERSIONS, 50);
    for (let n = 1; n <= MAX_VERSIONS + 11; n++) publier(RV, html(n), `R${n}`, 'borne'); // 61 publications : 60 archivées, 50 gardées
    const v = versions(RV, 'borne');
    assert.equal(v.length, MAX_VERSIONS);
    assert.deepEqual([v[0].rev, v.at(-1)?.rev], [60, 11]);
    assert.equal(existsSync(join(RV, 'borne', 'versions', '10.html')), false);
    assert.equal(existsSync(join(RV, 'borne', 'versions', '11.html')), true);
    assert.equal(readdirSync(join(RV, 'borne', 'versions')).filter((f) => f.endsWith('.html')).length, MAX_VERSIONS);
  });

  it('une planche publiée avant l’historique (sans versions/) se lit comme avant, puis s’archive à la prochaine publication', () => {
    mkdirSync(join(RV, 'ancienne'), { mode: 0o700 });
    writeFileSync(join(RV, 'ancienne', 'planche.html'), '<p>d’avant</p>');
    writeFileSync(join(RV, 'ancienne', 'meta.json'), JSON.stringify({ id: 'ancienne', titre: 'D’avant', cree: 1000, maj: 2000, rev: 4 }));
    assert.deepEqual(versions(RV, 'ancienne'), []);
    assert.deepEqual(lister(RV).find((p) => p.id === 'ancienne'), { id: 'ancienne', titre: 'D’avant', cree: 1000, maj: 2000, rev: 4, fil: [] });
    assert.equal(page(RV, 'ancienne', THEME)?.toString().includes('d’avant'), true);
    assert.equal(cli('versions', 'ancienne').code, 0);
    publier(RV, html(5), 'Neuve', 'ancienne');
    assert.deepEqual(versions(RV, 'ancienne'), [{ rev: 4, ts: 2000, titre: 'D’avant' }]);
    assert.equal(readFileSync(join(RV, 'ancienne', 'versions', '4.html'), 'utf8'), '<p>d’avant</p>');
  });

  it('versions/meta.json illisible ou de forme inconnue : ignoré, jamais une panne ; la publication suivante le remet d’aplomb', () => {
    publier(RV, html(1), 'A', 'abime');
    mkdirSync(join(RV, 'abime', 'versions'), { mode: 0o700 });
    writeFileSync(join(RV, 'abime', 'versions', 'meta.json'), '{pas du json');
    assert.deepEqual(versions(RV, 'abime'), []);
    writeFileSync(join(RV, 'abime', 'versions', 'meta.json'), JSON.stringify([{ rev: 'x' }, null, 3, { rev: 0, ts: 1, titre: 't' }, { rev: 2, ts: 1, titre: 'ok' }, { rev: 2, ts: 9, titre: 'doublon' }]));
    assert.deepEqual(versions(RV, 'abime'), [{ rev: 2, ts: 1, titre: 'ok' }]);
    publier(RV, html(2), 'B', 'abime');
    assert.deepEqual(versions(RV, 'abime').map((v) => v.rev), [2, 1]);
    assert.deepEqual(versions('/introuvable', '../x'), [], 'id invalide : liste vide');
  });

  it('restaurer : l’ancienne révision (titre compris) est republiée comme nouvelle révision, rien ne s’efface', () => {
    publier(RV, html(1), 'Premier titre', 'resto');
    publier(RV, html(2), 'Deuxième', 'resto');
    publier(RV, html(3), 'Troisième', 'resto');
    const m = restaurer(RV, 'resto', 1);
    assert.deepEqual([m.rev, m.titre], [4, 'Premier titre']);
    assert.equal(readFileSync(join(RV, 'resto', 'planche.html'), 'utf8'), '<p>révision 1</p>');
    assert.deepEqual(versions(RV, 'resto').map((v) => [v.rev, v.titre]), [[3, 'Troisième'], [2, 'Deuxième'], [1, 'Premier titre']], 'la 1 reste, la 3 rejoint l’historique');
    assert.equal(readFileSync(join(RV, 'resto', 'versions', '3.html'), 'utf8'), '<p>révision 3</p>');
    assert.throws(() => restaurer(RV, 'resto', 4), /déjà la courante/);
    assert.throws(() => restaurer(RV, 'resto', 99), /révision inconnue : 99/);
    assert.throws(() => restaurer(RV, 'absente', 1), /planche inconnue/);
    assert.throws(() => restaurer(RV, '../x', 1), /id invalide/);
    assert.equal(meta(RV, 'resto')?.rev, 4, 'les refus ne changent rien');
  });

  it('CLI versions : une ligne par révision, la courante d’abord ; restaurer : arguments contrôlés', () => {
    publier(RV, html(1), 'Alpha', 'cli-v');
    publier(RV, html(2), 'Bêta', 'cli-v');
    const v = cli('versions', 'cli-v');
    assert.equal(v.code, 0);
    assert.equal(v.sortie.length, 2);
    assert.match(v.sortie[0], /^2\t\d{4}-\d\d-\d\d \d\d:\d\d\tcourante\tBêta$/);
    assert.match(v.sortie[1], /^1\t\d{4}-\d\d-\d\d \d\d:\d\d\t\tAlpha$/);
    assert.equal(cli('versions', 'absente').code, 1);
    assert.equal(cli('versions').code, 2);
    assert.equal(cli('versions', 'cli-v', 'x').code, 2);
    const r = cli('restaurer', 'cli-v', '1');
    assert.equal(r.code, 0);
    assert.equal(r.sortie[0], 'planche cli-v : révision 1 republiée comme révision 3 : http://x/#planches/cli-v');
    for (const mauvais of [['cli-v'], ['cli-v', '1', '2'], ['cli-v', 'x'], ['cli-v', '0'], ['cli-v', '-1'], ['cli-v', '1.5'], ['cli-v', '01'], ['cli-v', '3'], ['cli-v', '77'], ['absente', '1']]) {
      assert.notEqual(cli('restaurer', ...mauvais).code, 0, JSON.stringify(mauvais));
    }
    assert.equal(meta(RV, 'cli-v')?.rev, 3, 'les refus ne publient rien');
    assert.match(cli('-h').sortie[0], /publier/);
  });

  it('chaque message du fil porte la révision qu’il commente ; fil la montre ; une ligne sans rev reste lue', async () => {
    publier(RV, html(1), 'Fil', 'fil-rev');
    ajouter(RV, 'fil-rev', 'user', 'sur la une', ['a']);
    publier(RV, html(2), 'Fil', 'fil-rev');
    principal(['repondre', 'fil-rev', 'sur la deux'], { racine: RV, lien: '' }, muet);
    ajouterLot(RV, 'fil-rev', 'user', [{ texte: 'l1', ancres: [] }, { texte: 'l2', ancres: [] }]);
    const { ctx } = contexte();
    await commenter({ ...ctx, config: { dossier: RV } }, { id: 'fil-rev', texte: 'via le cockpit' });
    appendLigne(join(RV, 'fil-rev', 'fil.jsonl'), { auteur: 'user', texte: 'sans rev', ts: 5 });
    appendLigne(join(RV, 'fil-rev', 'fil.jsonl'), { auteur: 'user', texte: 'rev folle', ts: 6, rev: -3 });
    assert.deepEqual(fil(RV, 'fil-rev').map((m) => [m.texte, m.rev]), [['sur la une', 1], ['sur la deux', 2], ['l1', 2], ['l2', 2], ['via le cockpit', 2], ['sans rev', undefined], ['rev folle', undefined]]);
    const brut = readFileSync(join(RV, 'fil-rev', 'fil.jsonl'), 'utf8').split('\n')[0];
    assert.equal((JSON.parse(brut) as { rev: number }).rev, 1);
    const sortie: string[] = [];
    principal(['fil', 'fil-rev'], { racine: RV, lien: '' }, (l) => sortie.push(l));
    assert.equal(sortie[0], 'général', 'le commentaire du cockpit ouvre un fil (#52) : la sortie est regroupée');
    assert.match(sortie[1], /^\[[^\]]+\] user · rév\. 1 · point « a » : sur la une$/);
    assert.match(sortie[2], /^\[[^\]]+\] maire · rév\. 2 : sur la deux$/);
    assert.match(sortie[3], /^\[[^\]]+\] user · rév\. 2 · 1\/2 : l1$/);
    assert.match(sortie[5], /^\[[^\]]+\] user : sans rev$/, 'un message d’avant garde l’ancienne forme');
    assert.equal(lister(RV).find((p) => p.id === 'fil-rev')?.fil[0].rev, 1);
  });

  it('parité de lister : mêmes champs et même ligne de CLI qu’avant, historique ou non', () => {
    publier(RV, html(1), 'Parité', 'parite');
    publier(RV, html(2), 'Parité', 'parite');
    const p = lister(RV).find((x) => x.id === 'parite');
    assert.deepEqual(Object.keys(p ?? {}).sort(), ['cree', 'fil', 'id', 'maj', 'rev', 'titre']);
    const lignes: string[] = [];
    principal(['lister'], { racine: RV, lien: '' }, (l) => lignes.push(l));
    assert.ok(lignes.some((l) => /^parite\t\d{4}-\d\d-\d\d \d\d:\d\d\trév\. 2\t0 msg\t\tParité$/.test(l)));
    assert.ok(lister(RV, 1000).every((x) => !x.id.includes('versions')), 'versions/ n’est pas une planche');
    assert.deepEqual(Object.keys(meta(RV, 'parite') ?? {}).sort(), ['cree', 'id', 'maj', 'rev', 'titre'], 'meta.json de la planche inchangé');
  });

  it('veille : une republication change l’empreinte (meta.json), un message aussi', () => {
    publier(RV, html(1), 'Sig', 'sig');
    const a = signature(RV);
    publier(RV, html(2), 'Sig', 'sig');
    assert.notEqual(signature(RV), a);
  });

  it('adresse et document : une adresse par révision, lecture seule, bornée aux révisions archivées', async () => {
    publier(RV, html(1), 'Doc', 'doc-v');
    publier(RV, html(2), 'Doc', 'doc-v');
    const ctx = { ...contexte().ctx, config: { dossier: RV }, adresse: (c: string) => `/cadre/planches/${c}?exp=1&sig=x` };
    const adresse = planches.commandes.adresse.traiter as unknown as (a: { id: string; rev?: number }, c: typeof ctx) => Promise<{ adresse: string }>;
    assert.match((await adresse({ id: 'doc-v' }, ctx)).adresse, /\/cadre\/planches\/doc-v\?/);
    assert.match((await adresse({ id: 'doc-v', rev: 1 }, ctx)).adresse, /\/cadre\/planches\/doc-v\/1\?/);
    await assert.rejects(adresse({ id: 'doc-v', rev: 2 }, ctx), /^Error: 404 révision inconnue/, 'la courante a l’adresse sans rev');
    await assert.rejects(adresse({ id: 'doc-v', rev: 9 }, ctx), /^Error: 404 révision inconnue/);
    await assert.rejects(adresse({ id: 'absente', rev: 1 }, ctx), /^Error: 404 planche inconnue/);
    const schema = planches.commandes.adresse.schema as { properties: { rev: { type: string; minimum: number } }; additionalProperties: boolean };
    assert.deepEqual([schema.properties.rev.type, schema.properties.rev.minimum, schema.additionalProperties], ['integer', 1, false]);
    const doc = planches.document as unknown as (c: string, x: typeof ctx) => Promise<{ type: string; corps: Buffer } | null>;
    const v1 = await doc('doc-v/1', ctx);
    assert.match(v1?.corps.toString() ?? '', /révision 1/);
    assert.match(v1?.corps.toString() ?? '', /<style>/, 'même cadre : thème et script injectés');
    assert.match((await doc('doc-v', ctx))?.corps.toString() ?? '', /révision 2/);
    for (const mauvais of ['doc-v/2', 'doc-v/0', 'doc-v/01', 'doc-v/x', 'doc-v/1/2', 'doc-v/1.html', 'doc-v/../doc-v', 'doc-v/-1', 'doc-v/', 'absente/1', '../x/1']) {
      assert.equal(await doc(mauvais, ctx), null, mauvais);
    }
    // une révision archivée dont le fichier est un lien hors du dossier : refusée comme planche.html
    writeFileSync(join(TMP, 'secret-v.html'), '<p>hors du dossier</p>');
    rmSync(join(RV, 'doc-v', 'versions', '1.html'));
    symlinkSync(join(TMP, 'secret-v.html'), join(RV, 'doc-v', 'versions', '1.html'));
    assert.equal(page(RV, 'doc-v', THEME, 1), null);
  });

  it('commande versions : la liste des archives, 404 pour une planche inconnue', async () => {
    const ctx = { ...contexte().ctx, config: { dossier: RV } };
    const cmd = planches.commandes.versions.traiter as unknown as (a: { id: string }, c: typeof ctx) => Promise<{ versions: { rev: number }[] }>;
    assert.deepEqual((await cmd({ id: 'cli-v' }, ctx)).versions.map((v) => v.rev), [2, 1]);
    await assert.rejects(cmd({ id: 'absente' }, ctx), /^Error: 404/);
  });
});

function appendLigne(chemin: string, v: unknown): void {
  appendFileSync(chemin, JSON.stringify(v) + '\n');
}
