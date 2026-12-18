// Recettes de gc-cockpit#74, volet 1 : tous les outils s'affichent. Serveur : argument principal, forme du résultat (ToolSearch, images,
// refus, interruption), images gardées en mémoire bornée, lignes de plus d'une tranche. Fixtures inventées (fixtures-outils.ts).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { argPrincipal, documentImage, MAX_IMAGE, MAX_IMAGES, Maire, toursBruts, type ConfigMaire, type Tour } from '../maire.ts';
import { MAX_TRANCHE, tranche } from '../taches.ts';
import { appel, FIXTURES, image, JPEG_FAUX, lignes, PNG_1X1, resultat } from './fixtures-outils.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-outils-'));
after(() => rmSync(TMP, { recursive: true, force: true }));

const garde = () => {
  const m = new Map<string, { type: string; corps: Buffer }>();
  return { m, image: (c: string, type: string, corps: Buffer) => void m.set(c, { type, corps }) };
};
const tours = (f: (typeof FIXTURES)[number], i: number, g = garde()) => lignes(f, i).flatMap((l) => toursBruts(l, { image: g.image }));

describe('maire#74 : l’appel d’un outil', () => {
  it('aucun appel du relevé n’est sans texte ni argument, sauf une entrée vide (le nom seul)', () => {
    FIXTURES.forEach((f, i) => {
      const [a] = tours(f, i);
      assert.ok(a.text.length > f.nom.length + 2 || Object.keys(f.entree).length === 0, `${f.nom} : ligne [Nom] sans argument`);
      assert.equal(typeof a.outil?.arg, 'string', f.nom);
      assert.equal(a.outil?.arg === '', Object.keys(f.entree).length === 0, `${f.nom} ${f.forme} : arg vide seulement pour une entrée vide`);
      assert.ok(!(a.outil?.arg ?? '').includes('\n') && (a.outil?.arg ?? '').length <= 201, `${f.nom} : une ligne, 200 caractères`);
    });
  });

  it('argument principal : table des outils courants', () => {
    const attendu: Record<string, [Record<string, unknown>, string]> = {
      Bash: [{ command: 'ls -l', description: 'liste' }, 'ls -l'],
      Read: [{ file_path: '/exemple/a' }, '/exemple/a'],
      Edit: [{ file_path: '/exemple/a', old_string: 'x', new_string: 'y' }, '/exemple/a'],
      Grep: [{ pattern: 'mot', path: '/exemple' }, 'mot'],
      Glob: [{ pattern: '*.ts' }, '*.ts'],
      Agent: [{ description: 'Chercher', prompt: 'long texte' }, 'Chercher'],
      Skill: [{ skill: 'un-skill' }, 'un-skill'],
      ToolSearch: [{ query: 'select:Alpha' }, 'select:Alpha'],
      WebFetch: [{ url: 'https://exemple.invalid/', prompt: 'p' }, 'https://exemple.invalid/'],
      WebSearch: [{ query: 'requête' }, 'requête'],
      TaskStop: [{ task_id: 'abc' }, 'abc'],
      CronCreate: [{ cron: '*/5 * * * *', prompt: 'x' }, '*/5 * * * *'],
      SendMessage: [{ to: 'quelqu’un', message: 'm' }, 'quelqu’un'],
      Artifact: [{ action: 'publish', file_path: '/exemple/p.html' }, 'publish /exemple/p.html'],
    };
    for (const [nom, [entree, arg]] of Object.entries(attendu)) assert.equal(argPrincipal(nom, entree), arg, nom);
  });

  it('un nom jamais vu a le rendu générique : 1er champ usuel, sinon 1er champ texte, sinon JSON compact, sinon rien', () => {
    assert.equal(argPrincipal('OutilDuFutur', { n: 1, query: 'q', alpha: 'a' }), 'q');
    assert.equal(argPrincipal('OutilDuFutur', { n: 1, alpha: 'premier' }), 'premier');
    assert.equal(argPrincipal('mcp__exemple__neuf', { n: 3, ok: true }), '{"n":3,"ok":true}');
    assert.equal(argPrincipal('mcp__exemple__neuf', {}), '');
    assert.equal(argPrincipal('mcp__exemple__neuf', null), '');
    assert.equal(argPrincipal('Bash', {}), '', 'un outil connu sans son champ : générique, ici rien');
  });

  it('première ligne seulement, 200 caractères, « … » quand il y a plus', () => {
    assert.equal(argPrincipal('Bash', { command: '\n  echo a\nSECRET suite' }), 'echo a…');
    assert.equal(argPrincipal('Bash', { command: 'x'.repeat(300) }), 'x'.repeat(200) + '…');
    assert.equal(argPrincipal('Bash', { command: 'court' }), 'court');
  });
});

describe('maire#74 : le résultat d’un outil', () => {
  const f = (nom: string, forme: string) => {
    const i = FIXTURES.findIndex((x) => x.nom === nom && x.forme === forme);
    assert.ok(i >= 0, `${nom} / ${forme}`);
    return { fx: FIXTURES[i], i };
  };

  it('ToolSearch : les tool_reference sont nommés au lieu d’un résultat vide', () => {
    const { fx, i } = f('ToolSearch', 'blocs[tool_reference]');
    const [, r] = tours(fx, i);
    assert.equal(r.text, '[result] 2 outils chargés : Alpha, mcp__exemple__beta');
    assert.deepEqual(r.res?.outils, ['Alpha', 'mcp__exemple__beta']);
  });

  it('image seule : texte non vide, métadonnées, octets gardés sous une clé <id>-<rang>', () => {
    const { fx, i } = f('Read', 'blocs[image png]');
    const g = garde();
    const [a, r] = tours(fx, i, g);
    assert.match(r.text, /^\[result\] \[image png, 1 Ko\]$/);
    const id = a.outil?.id;
    assert.deepEqual(r.res?.images, [{ cle: `${id}-0`, type: 'image/png', octets: Buffer.from(PNG_1X1, 'base64').length }]);
    assert.equal(g.m.get(`${id}-0`)?.corps.toString('base64'), PNG_1X1);
  });

  it('image et texte : le texte est gardé, trois images ont trois clés', () => {
    const un = f('mcp__exemple__capturer', 'blocs[image jpeg, text]');
    const [, r1] = tours(un.fx, un.i);
    assert.equal(r1.text, '[result] Capture prise\n[image jpeg, 1 Ko]');
    assert.equal(r1.res?.images?.length, 1);
    const trois = f('mcp__exemple__lot', 'blocs[image ×3, text]');
    const g = garde();
    const [a, r3] = tours(trois.fx, trois.i, g);
    assert.deepEqual(
      r3.res?.images?.map((x) => x.cle),
      [0, 1, 2].map((k) => `${a.outil?.id}-${k}`),
    );
    assert.equal(g.m.size, 3);
  });

  it('sans le crochet de garde (sous-agent) : métadonnées sans clé, rien gardé', () => {
    const { fx, i } = f('Read', 'blocs[image png]');
    const [, r] = lignes(fx, i).flatMap((l) => toursBruts(l));
    assert.equal(r.res?.images?.[0].cle, undefined);
    assert.equal(r.res?.images?.[0].type, 'image/png');
  });

  it('image trop grosse ou d’un type hors liste : jamais gardée ni servie, la taille reste dite', () => {
    const g = garde();
    const grosse = 'A'.repeat(Math.ceil(((MAX_IMAGE + 4) * 4) / 3));
    const [, r] = [appel('t9', 'Read', { file_path: '/exemple/x.png' }), resultat('t9', [image('image/png', grosse), image('image/svg+xml', PNG_1X1), image('image/x', PNG_1X1), image('image/webp', PNG_1X1)])].flatMap((l) => toursBruts(l, { image: g.image }));
    assert.deepEqual(
      r.res?.images?.map((x) => [x.cle, x.type]),
      [[undefined, 'image/png'], [undefined, 'image/svg+xml'], [undefined, 'image/x'], ['t9-3', 'image/webp']],
    );
    assert.ok((r.res?.images?.[0].octets ?? 0) > MAX_IMAGE);
    assert.deepEqual([...g.m.keys()], ['t9-3']);
  });

  it('une source qui n’est pas du base64 n’est jamais gardée', () => {
    const g = garde();
    const [, r] = [appel('t8', 'Read', { file_path: '/exemple/x.png' }), resultat('t8', [{ type: 'image', source: { type: 'url', url: 'https://exemple.invalid/x.png' } }])].flatMap((l) => toursBruts(l, { image: g.image }));
    assert.equal(g.m.size, 0);
    assert.equal(r.res?.images?.[0].cle, undefined);
  });

  it('refus (user, contrôle) et interruption : issue posée ; une erreur ordinaire n’en a pas ; un texte pareil sans is_error non plus', () => {
    const issue = (forme: string) => {
      const { fx, i } = f('Bash', forme);
      return tours(fx, i)[1].res?.issue;
    };
    assert.equal(issue('refus par le user'), 'refus');
    assert.equal(issue('refus par un contrôle'), 'refus');
    assert.equal(issue('interruption (session finie)'), 'interrompu');
    assert.equal(issue('erreur'), undefined);
    assert.equal(issue('texte'), undefined);
    const [, r] = [appel('t7', 'Bash', { command: 'x' }), resultat('t7', "The user doesn't want to proceed with this tool use. The tool use was rejected", false)].flatMap((l) => toursBruts(l));
    assert.equal(r.res?.issue, undefined, 'sans is_error, ce n’est qu’un texte');
    const [, b] = [appel('t6', 'Bash', { command: 'x' }), resultat('t6', [{ type: 'text', text: 'Permission for this action was denied by un contrôle' }], true)].flatMap((l) => toursBruts(l));
    assert.equal(b.res?.issue, 'refus', 'refus dans un bloc de texte');
  });

  it('résultat vide : texte `[result] ` seul, l’appel garde son nom et son argument', () => {
    for (const forme of ['résultat vide (liste)', 'résultat vide (texte)']) {
      const i = FIXTURES.findIndex((x) => x.forme === forme);
      const [a, r] = tours(FIXTURES[i], i);
      assert.equal(r.text, '[result] ');
      assert.ok(a.outil?.nom && a.outil.arg, forme);
    }
  });

  it('tout appel et tout résultat des fixtures passent sans exception et donnent un tour de chaque', () => {
    FIXTURES.forEach((fx, i) => {
      const t = tours(fx, i);
      assert.equal(t.length, fx.contenu === undefined ? 1 : 2, `${fx.nom} ${fx.forme}`);
      assert.ok(t[0].outil && t[0].tool);
      if (t[1]) assert.ok(t[1].res?.id === t[0].outil.id);
    });
  });
});

// ── Le fil lu dans un fichier : images en mémoire, lignes de plus d'une tranche ──────────────────────────────────

let nMonde = 0;
function monde() {
  const racine = join(TMP, `m${++nMonde}`);
  const crochets = join(racine, 'crochets');
  const transcripts = join(racine, 'projets');
  mkdirSync(crochets, { recursive: true });
  mkdirSync(join(transcripts, 'p'), { recursive: true });
  const tp = join(transcripts, 'p', 'conv.jsonl');
  const config: ConfigMaire = { api: 'http://127.0.0.1:9', city: 'essai', modele: 'mayor', tmux: '/nulle/part', crochets, transcripts };
  const s = { fil: [] as Tour[], journal: [] as string[] };
  const sortie = { publier: () => undefined, ajouter: (...t: Tour[]) => void s.fil.push(...t), vider: () => undefined, journal: (x: string) => void s.journal.push(x) };
  const m = new Maire(config, sortie);
  m.reset('s1', 'mayor');
  writeFileSync(join(crochets, 'etat-s1.json'), JSON.stringify({ etat: 'attente', transcript: tp }));
  return { m, tp };
}
const jsonl = (ls: unknown[]) => ls.map((l) => JSON.stringify(l) + '\n').join('');
const texte = (i: number) => ({ type: 'user', uuid: `u${i}`, message: { content: `tour ${i}:` + 'x'.repeat(900) } });
const grosseImage = (id: string, octets: number) => resultat(id, [image('image/png', Buffer.alloc(octets, 1).toString('base64'))]);

describe('maire#74 : images en mémoire', () => {
  it('le 65e image chasse la 1re ; une clé inconnue ou mal formée donne null', () => {
    const { m, tp } = monde();
    const ls: unknown[] = [];
    for (let k = 0; k <= MAX_IMAGES; k++) ls.push(appel(`i${k}`, 'Read', { file_path: '/exemple/x.png' }), resultat(`i${k}`, [image('image/png', PNG_1X1)]));
    writeFileSync(tp, jsonl(ls));
    m.pollFiles();
    assert.equal(m.image('i0-0'), null, 'la plus ancienne est partie');
    assert.equal(m.image('i1-0')?.type, 'image/png');
    assert.equal(m.image(`i${MAX_IMAGES}-0`)?.corps.length, Buffer.from(PNG_1X1, 'base64').length);
    for (const mauvaise of ['', 'i1', 'i1-0/../x', '../i1-0', 'i1-0 ', 'i1-123']) assert.equal(m.image(mauvaise), null, JSON.stringify(mauvaise));
  });

  it('document(images/…) rend le type et les octets ; chemin hors motif, clé inconnue, module absent : null', () => {
    const { m, tp } = monde();
    writeFileSync(tp, jsonl([appel('d1', 'Read', { file_path: '/exemple/x.png' }), resultat('d1', [image('image/png', PNG_1X1)])]));
    m.pollFiles();
    const d = documentImage(m, 'images/d1-0');
    assert.equal(d?.type, 'image/png');
    assert.equal(d?.corps.toString('base64'), PNG_1X1);
    for (const mauvais of ['images/d1-1', 'images/../x', 'images/d1-0/x', 'images/', 'images//d1-0', 'pieces/2026-11-11/aaaaaaaaaaaaaaaa', 'images/D1-0 ']) assert.equal(documentImage(m, mauvais), null, mauvais);
    assert.equal(documentImage(undefined, 'images/d1-0'), null);
  });

  it('le fil rechargé relit les images ; un fil vidé les oublie', () => {
    const { m, tp } = monde();
    writeFileSync(tp, jsonl([appel('r1', 'Read', { file_path: '/exemple/x.png' }), resultat('r1', [image('image/jpeg', JPEG_FAUX)])]));
    m.pollFiles();
    assert.ok(m.image('r1-0'));
    m.reset('s1', 'mayor');
    assert.equal(m.image('r1-0'), null);
  });
});

describe('maire#74 : une ligne plus longue qu’une tranche', () => {
  // ~485 Kio de base64 : plus d'une tranche (256 Kio), moins que RETARD_MAX.
  const OCTETS = 360 << 10;
  const fichier = () => {
    const { m, tp } = monde();
    const avant = Array.from({ length: 8 }, (_, i) => texte(i));
    const apres = Array.from({ length: 40 }, (_, i) => texte(100 + i)); // le résultat est suivi de lignes courtes : la tranche de fin commence dans la ligne
    writeFileSync(tp, jsonl([...avant, appel('gros', 'mcp__exemple__capturer', { action: 'screenshot' }), grosseImage('gros', OCTETS), ...apres]));
    return { m, tp };
  };

  it('chargement initial : la ligne du résultat est lue entière, son image est en mémoire', () => {
    const { m, tp } = fichier();
    assert.ok(Buffer.byteLength(JSON.stringify(grosseImage('gros', OCTETS))) > MAX_TRANCHE, 'la ligne dépasse une tranche');
    m.pollFiles();
    const r = m.turns.find((t) => t.res?.id === 'gros');
    assert.ok(r, 'le résultat est au fil');
    assert.equal(r.res?.images?.[0].cle, 'gros-0');
    assert.equal(m.image('gros-0')?.corps.length, OCTETS);
    assert.equal(m.etat().trop, false);
    assert.ok(tp);
  });

  it('remontée par « charger plus » : la ligne est lue entière aussi quand elle est avant la fenêtre', async () => {
    const { m, tp } = monde();
    const apres = Array.from({ length: 700 }, (_, i) => texte(100 + i)); // ≈ 650 Kio de lignes courtes après l'image
    writeFileSync(tp, jsonl([appel('gros', 'mcp__exemple__capturer', {}), grosseImage('gros', OCTETS), ...apres]));
    m.pollFiles();
    assert.ok(!m.turns.some((t) => t.res?.id === 'gros'), 'hors de la première fenêtre');
    for (let k = 0; k < 20 && !m.turns.some((t) => t.res?.id === 'gros'); k++) await m.precedents(m.turns[0].n);
    const r = m.turns.find((t) => t.res?.id === 'gros');
    assert.ok(r, 'le résultat est atteint par la remontée');
    assert.equal(m.image('gros-0')?.corps.length, OCTETS);
    assert.equal(m.etat().trop, false);
  });

  it('ligne plus longue que la borne : sautée, et la tranche le dit (`trop`), le défaut garde le comportement d’avant', () => {
    const { tp } = monde();
    const ls = [texte(1), grosseImage('gros', 1 << 20), texte(2)]; // ~1,4 Mio sur une ligne
    const fin = Buffer.byteLength(jsonl(ls));
    writeFileSync(tp, jsonl([...ls, texte(3)]));
    const defaut = tranche(tp, { avant: fin });
    assert.ok(defaut && !defaut.trop && defaut.lignes.length === 1, 'défaut : la ligne est sautée sans drapeau, comme avant');
    const borne = tranche(tp, { avant: fin, ligneMax: 512 << 10 });
    assert.equal(borne?.trop, true, 'la ligne commence plus loin que la borne : sautée, dite');
    assert.equal(borne?.lignes.length, 1);
    const large = tranche(tp, { avant: fin, ligneMax: 2 << 20 });
    assert.ok(large && !large.trop && large.lignes.length === 2, 'borne assez large : la ligne est lue entière, avec celle qui la suit dans la tranche');
  });
});
