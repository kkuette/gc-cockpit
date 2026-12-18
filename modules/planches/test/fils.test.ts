// Recettes des commentaires en fils (gc-cockpit#52) : un commentaire ouvre un fil (id, révision), la
// réponse du maire s'y rattache (`repondre --fil`), un fil se résout et se rouvre, les lignes d'avant
// les fils forment le fil « général », les pastilles du cadre n'obéissent qu'au parent et ne parlent
// que par {fil} validé. Le relais au maire est un faux : jamais la session vivante.
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { after, describe, it } from 'node:test';
import planches, { commenter } from '../serveur.ts';
import { ajouter, coin, fil, lister, principal, publier, resolus, resoudre } from '../planche.ts';
import { RE_FIL } from '../commentaire.ts';
import { grouper, pastilles } from '../fils.ts';
import { lireCadre } from '../web/cadre.ts';

const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-fils-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const R = join(TMP, 'planches');
const lieu = { racine: R, lien: '' };
const html = Buffer.from("<p data-ancre='a'>a</p>");

function contexte() {
  const relais: string[] = [];
  return {
    relais,
    ctx: {
      config: { dossier: R },
      instance: { nom: 'essai', port: 8791, etat: '', theme: join(TMP, 'theme.css') },
      commande: async (_nom: string, args?: unknown) => {
        relais.push((args as { message: string }).message);
        return { status: 'accepted' };
      },
    },
  };
}
const cli = (...argv: string[]) => {
  const sortie: string[] = [];
  const err: string[] = [];
  const ecrite = process.stderr.write;
  process.stderr.write = ((s: string) => (err.push(s), true)) as typeof process.stderr.write; // l'usage d'une erreur ne pollue pas le TAP
  try {
    return { code: principal(argv, lieu, (s) => sortie.push(s)), sortie, err: err.join('') };
  } finally {
    process.stderr.write = ecrite;
  }
};

describe('fils : création, réponse, résolution', () => {
  it('un commentaire ouvre un fil (id de 8 chiffres hexadécimaux, ancres, révision commentée) ; un lot, un fil par commentaire', async () => {
    publier(R, html, 'Essai', 'essai');
    const { ctx, relais } = contexte();
    await commenter(ctx, { id: 'essai', texte: 'un', ancres: ['a'] });
    publier(R, html, 'Essai', 'essai'); // révision 2
    await commenter(ctx, { id: 'essai', commentaires: [{ texte: 'deux', ancres: ['a', 'b'] }, { texte: 'trois' }] });
    const f = fil(R, 'essai');
    assert.equal(f.length, 3);
    for (const m of f) assert.match(m.fil ?? '', RE_FIL);
    assert.equal(new Set(f.map((m) => m.fil)).size, 3);
    assert.deepEqual(f.map((m) => m.rev), [1, 2, 2], 'la révision commentée');
    assert.deepEqual(f.map((m) => m.ancres), [['a'], ['a', 'b'], undefined]);
    assert.equal(relais[0], `[Planche essai « Essai » · fil ${f[0].fil} · point « a »] un`);
    assert.ok(relais[1].includes(`1. fil ${f[1].fil} · points « a », « b » : deux`) && relais[1].includes(`2. fil ${f[2].fil} · planche entière : trois`));
  });

  it('repondre --fil rattache la réponse au fil ; sans --fil elle reste générale ; fil inconnu ou mal formé : code 1, rien d’écrit', () => {
    const [f1, f2] = fil(R, 'essai').map((m) => m.fil as string);
    assert.equal(cli('repondre', 'essai', '--fil', f1, 'retenu').code, 0);
    assert.equal(cli('repondre', 'essai', 'une note générale').code, 0);
    const [, , , r1, r2] = fil(R, 'essai');
    assert.deepEqual([r1.auteur, r1.fil, r1.rev], ['maire', f1, 2], 'une réponse porte la révision courante, comme tout message (#50)');
    assert.deepEqual([r2.auteur, r2.fil], ['maire', undefined], 'sans --fil : générale, comme avant');
    const avant = fil(R, 'essai').length;
    for (const mauvais of ['00000000', 'ABCDEF01', 'zz', f2.slice(1)]) {
      const r = cli('repondre', 'essai', '--fil', mauvais, 'x');
      assert.equal(r.code, 1, mauvais);
      assert.match(r.err, /fil (inconnu|invalide)/);
    }
    assert.equal(cli('repondre', 'essai', '--fil', f1).code, 2, '--fil sans texte : l’usage');
    assert.equal(fil(R, 'essai').length, avant, 'aucun refus n’écrit');
    assert.throws(() => ajouter(R, 'essai', 'maire', 'x', [], '12345678'), /fil inconnu/);
  });

  it('resoudre et rouvrir : l’état suit le dernier événement, idempotent, fil inconnu refusé ; fil de la planche absent de la vue sans effet', () => {
    const [f1, f2] = fil(R, 'essai').map((m) => m.fil as string);
    assert.deepEqual(resolus(R, 'essai'), []);
    assert.deepEqual(cli('resoudre', 'essai', f1).sortie, [`fil ${f1} résolu`]);
    assert.deepEqual(cli('resoudre', 'essai', f1).sortie, [`fil ${f1} déjà résolu`]);
    assert.deepEqual(resolus(R, 'essai'), [f1]);
    assert.deepEqual(lister(R).find((p) => p.id === 'essai')?.resolus, [f1]);
    const lignes = readFileSync(join(R, 'essai', 'fil.jsonl'), 'utf8').split('\n').filter((l) => l.includes('"e":"resolu"'));
    assert.equal(lignes.length, 1, 'le second resoudre n’écrit rien');
    assert.deepEqual(cli('rouvrir', 'essai', f1).sortie, [`fil ${f1} rouvert`]);
    assert.deepEqual(resolus(R, 'essai'), []);
    assert.equal(resoudre(R, 'essai', f2, true, 'user'), true);
    assert.equal(cli('resoudre', 'essai', '12345678').code, 1);
    assert.equal(cli('resoudre', 'absente', f1).code, 1);
    assert.equal(cli('resoudre', 'essai').code, 2);
    // un événement sur un fil que personne n'a ouvert, ou mal formé, ne compte pas ; la planche reste lisible
    appendFileSync(join(R, 'essai', 'fil.jsonl'), [{ e: 'resolu', fil: '99999999', resolu: true }, { e: 'resolu', fil: f1, resolu: 'oui' }, { e: 'autre' }].map((l) => JSON.stringify(l) + '\n').join(''));
    assert.deepEqual(resolus(R, 'essai'), [f2]);
    assert.equal(fil(R, 'essai').length, 5, 'les événements ne sont pas des messages');
  });

  it('la commande du cockpit planches.resoudre : bascule, 404 sur planche ou fil inconnus, schéma strict', async () => {
    const [f1] = fil(R, 'essai').map((m) => m.fil as string);
    const { ctx, relais } = contexte();
    const { schema, traiter } = planches.commandes.resoudre as { schema: { properties: Record<string, { pattern?: string }>; required: string[]; additionalProperties: boolean }; traiter: (a: unknown, c: unknown) => Promise<unknown> };
    assert.deepEqual(await traiter({ id: 'essai', fil: f1, resolu: true }, ctx), { resolu: true });
    assert.ok(resolus(R, 'essai').includes(f1));
    assert.deepEqual(await traiter({ id: 'essai', fil: f1, resolu: false }, ctx), { resolu: false });
    assert.ok(!resolus(R, 'essai').includes(f1));
    await assert.rejects(traiter({ id: 'essai', fil: '12345678', resolu: true }, ctx), /^Error: 404/);
    await assert.rejects(traiter({ id: 'absente', fil: f1, resolu: true }, ctx), /^Error: 404/);
    assert.equal(relais.length, 0, 'résoudre ne relaie rien au maire');
    assert.deepEqual(schema.required, ['id', 'fil', 'resolu']);
    assert.equal(schema.additionalProperties, false);
    assert.equal(new RegExp(schema.properties.fil.pattern as string).test('a1b2c3d4'), true);
    assert.equal(new RegExp(schema.properties.fil.pattern as string).test('a1b2c3d45'), false);
  });

  it('planche.ts fil regroupe par fil, le général en tête ; sans fil ouvert, la sortie d’avant', () => {
    publier(R, html, 'Ancienne', 'ancienne');
    writeFileSync(join(R, 'ancienne', 'fil.jsonl'), JSON.stringify({ auteur: 'user', texte: 'avant', ancre: 'a', ts: 1 }) + '\n' + JSON.stringify({ auteur: 'maire', texte: 'réponse', ts: 2 }) + '\n');
    const vieux = cli('fil', 'ancienne').sortie;
    assert.equal(vieux.length, 2);
    assert.match(vieux[0], /^\[[^\]]+\] user · point « a » : avant$/, 'aucun titre quand il n’y a aucun fil');
    const [f1] = fil(R, 'essai').map((m) => m.fil as string);
    const sortie = cli('fil', 'essai').sortie;
    assert.equal(sortie[0], 'général');
    const t = sortie.indexOf(`fil ${f1} · révision 1 · ouvert`);
    assert.ok(t > 0);
    assert.match(sortie[t + 1], /user · rév\. 1 · point « a » : un$/);
    assert.match(sortie[t + 2], /maire · rév\. \d+ : retenu$/, 'la réponse suit son commentaire');
    assert.ok(sortie.some((l) => /^fil [0-9a-f]{8} · révision 2 · résolu$/.test(l)));
  });
});

describe('fils : lecture et vue', () => {
  it('les lignes d’avant les fils se lisent comme le fil « général » ; un id de fil mal formé aussi', () => {
    const g = grouper(fil(R, 'ancienne'), []);
    assert.equal(g.general.length, 2);
    assert.deepEqual(g.fils, []);
    writeFileSync(join(R, 'ancienne', 'fil.jsonl'), JSON.stringify({ auteur: 'user', texte: 'x', ts: 1, fil: 'PAS-UN-ID', rev: 2 }) + '\n');
    const [m] = fil(R, 'ancienne');
    assert.equal(m.fil, undefined);
    assert.equal(m.rev, 2, 'une révision sans fil reste lue (#50)');
  });

  it('grouper : fils dans l’ordre d’ouverture, rang stable, réponses rangées, résolus marqués ; pastilles : fils ouverts seulement', () => {
    const m = (fil: string | undefined, texte: string, extra: object = {}) => ({ fil, texte, ...extra });
    const g = grouper([m('aaaaaaaa', 'o1', { ancres: ['x', 'y'], rev: 3 }), m(undefined, 'général'), m('bbbbbbbb', 'o2', { ancres: ['x'] }), m('aaaaaaaa', 'r1')], ['aaaaaaaa']);
    assert.deepEqual(g.general.map((x) => x.texte), ['général']);
    assert.deepEqual(g.fils.map((f) => [f.id, f.rang, f.rev, f.resolu, f.messages.map((x) => x.texte)]), [
      ['aaaaaaaa', 1, 3, true, ['o1', 'r1']],
      ['bbbbbbbb', 2, undefined, false, ['o2']],
    ]);
    assert.deepEqual(pastilles(g.fils), [['x', '#2', 'bbbbbbbb']], 'résolu : pas de pastille ; rang gardé');
    const sans = grouper([m('cccccccc', 'planche entière')], []);
    assert.deepEqual(pastilles(sans.fils), [], 'sans point, pas de pastille');
    const beaucoup = grouper(Array.from({ length: 400 }, (_, i) => m(i.toString(16).padStart(8, '0'), 't', { ancres: ['p'] })), []);
    assert.equal(pastilles(beaucoup.fils).length, 300);
    assert.equal(pastilles(beaucoup.fils).at(-1)?.[2], (399).toString(16).padStart(8, '0'), 'les plus récents l’emportent');
  });

  it('coin() porte les pastilles de la planche épinglée', () => {
    publier(R, html, 'Point', 'epingle');
    ajouter(R, 'epingle', 'user', 'à voir', ['a'], '0a0a0a0a');
    ajouter(R, 'epingle', 'user', 'vu', ['a'], '0b0b0b0b');
    resoudre(R, 'epingle', '0b0b0b0b', true, 'user');
    assert.deepEqual(coin(R, 'epingle').pastilles, [['a', '#1', '0a0a0a0a']]);
    assert.deepEqual(coin(R, 'absente').pastilles, []);
  });
});

describe('fils : le cadre', () => {
  it('lireCadre : {fil} est un id de 8 chiffres hexadécimaux, rien d’autre ; les messages d’avant sont filtrés comme avant', () => {
    assert.deepEqual(lireCadre({ fil: 'a1b2c3d4' }), { fil: 'a1b2c3d4' });
    for (const mauvais of ['A1B2C3D4', 'a1b2c3d', 'a1b2c3d45', 'a1b2c3dg', '', 12345678, null, ['a1b2c3d4'], { x: 1 }]) assert.equal(lireCadre({ fil: mauvais }), null, String(mauvais));
    assert.equal(lireCadre({ fil: 'a1b2c3d4', ancre: 'x' }), null, 'une clé en plus');
    assert.equal(lireCadre({ fil: 'a1b2c3d4', hauteur: 1 }), null);
    assert.equal(lireCadre(Object.assign(Object.create({ fil: 'a1b2c3d4' }), {})), null, 'prototype trafiqué');
    assert.deepEqual(lireCadre({ ancre: 'x' }), { ancre: 'x' });
    assert.deepEqual(lireCadre({ hauteur: 10 }), { hauteur: 10 });
    assert.equal(lireCadre({ ancre: 'x'.repeat(201) }), null);
  });

  // Faux DOM minimal : de quoi poser les calques, lire les attributs et simuler un clic ou une touche.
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
    getBoundingClientRect(): { left: number; right: number; top: number; width: number; height: number };
    appendChild(c: Faux): void;
    closest(sel: string): Faux | null;
  }
  const faux = (tag: string, a: Record<string, string> = {}, r = { left: 10, right: 40, top: 20, width: 30, height: 40 }): Faux => ({
    tag,
    a,
    style: { cssText: '' },
    texte: '',
    get textContent() {
      return this.texte;
    },
    set textContent(v: string) {
      this.texte = v;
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
    closest(sel) {
      return sel === this.tag || (sel === '[data-ancre]' && this.a['data-ancre'] !== undefined) ? this : null;
    },
  });
  function monter() {
    const L: Record<string, (e: unknown) => void> = {};
    const posts: unknown[] = [];
    const els = [faux('rect', { 'data-ancre': 'barre B' }), faux('rect', { 'data-ancre': 'barre C' }), faux('g', { 'data-ancre': 'masque' }, { left: 0, right: 0, top: 0, width: 0, height: 0 })];
    const html = faux('html');
    const parent = { postMessage: (m: unknown) => posts.push(m) };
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
      addEventListener: (t: string, f: (e: unknown) => void) => {
        const avant = L[t];
        L[t] = avant ? (e) => (avant(e), f(e)) : f; // deux écouteurs sur click ou keydown : les deux tournent
      },
      ResizeObserver: class {
        observe() {}
      },
      URLSearchParams,
    });
    const calqueFils = () => html.enfants.find((c) => c.tag === 'gc-fils');
    const pastillesFils = () => (calqueFils()?.enfants ?? []).map((r) => [r.style.cssText, r.enfants.map((b) => [b.textContent, b.a['data-fil']])]);
    return { L, posts, els, html, parent, calqueFils, pastillesFils };
  }

  it('pastilles de fils : posées sur {reperes} du parent seul, dans un calque à part, au coin haut droit, plusieurs côte à côte ; le lot garde le sien', () => {
    const { L, html, parent, posts, els, calqueFils, pastillesFils } = monter();
    L.message({ source: {}, data: { reperes: [['barre B', '#1', 'a1b2c3d4']] } }); // pas du parent
    assert.equal(calqueFils(), undefined);
    L.message({ source: parent, data: { reperes: [['barre B', '1 · 3'], ['barre B', '#1', 'a1b2c3d4'], ['barre B', '#2', '0badcafe'], ['barre C', '#3', '11111111'], ['masque', '#4', '22222222'], ['absent', '#5', '33333333']] } });
    assert.equal(calqueFils()?.tag, 'gc-fils');
    assert.equal(calqueFils()?.a['aria-hidden'], undefined, 'les pastilles se prennent au clavier : le calque n’est pas masqué');
    assert.match(calqueFils()?.style.cssText ?? '', /pointer-events:none/, 'le calque ne capte rien ; seules les pastilles reçoivent');
    assert.deepEqual(pastillesFils(), [
      ['position:absolute;left:45px;top:27px', [['#1', 'a1b2c3d4'], ['#2', '0badcafe']]],
      ['position:absolute;left:45px;top:27px', [['#3', '11111111']]],
    ], 'une rangée par élément (masque sans taille et nom absent : aucune), au bord droit');
    assert.equal(els[0].a['data-lot'], '1 · 3', 'le repère du lot est posé comme avant');
    assert.equal(html.enfants.find((c) => c.tag === 'gc-reperes')?.enfants.length, 1);
    assert.equal(posts.length, 0, 'rien n’est renvoyé au parent par la pose');
    // une liste sans fil retire les pastilles
    L.message({ source: parent, data: { reperes: [] } });
    assert.deepEqual(pastillesFils(), []);
  });

  it('pastilles : une entrée hors forme refuse tout l’envoi (étiquette, id, longueur, type) et l’état d’avant reste', () => {
    const { L, parent, pastillesFils } = monter();
    L.message({ source: parent, data: { reperes: [['barre B', '#1', 'a1b2c3d4']] } });
    const attendu = pastillesFils();
    assert.equal(attendu.length, 1);
    const mauvais: unknown[] = [
      [['barre C', '#1', 'A1B2C3D4']],
      [['barre C', '#1', 'a1b2c3d']],
      [['barre C', '#1', 'a1b2c3d45']],
      [['barre C', '1', 'a1b2c3d4']], // étiquette de lot, pas de fil
      [['barre C', '#1000', 'a1b2c3d4']],
      [['barre C', '<img>', 'a1b2c3d4']],
      [['barre C', '#1', 12345678]],
      [['barre C', '#1', 'a1b2c3d4', 'x']],
      [['barre B', '#1', 'a1b2c3d4'], ['barre C', '#2']],
      Array.from({ length: 801 }, (_, i) => [`p${i}`, '#1', 'a1b2c3d4']),
    ];
    for (const r of mauvais) L.message({ source: parent, data: { reperes: r } });
    assert.deepEqual(pastillesFils(), attendu);
    L.message({ source: parent, data: { reperes: Array.from({ length: 800 }, (_, i) => [`p${i}`, '#1', 'a1b2c3d4']) } }); // 800 : la borne
    assert.deepEqual(pastillesFils(), [], 'aucun élément de ce nom : rien à poser, sans refus');
  });

  it('un clic ou Entrée sur une pastille ne dit que {fil: id} au parent ; un clic sur un élément dit {ancre} comme avant', () => {
    const { L, parent, posts: brut, pastillesFils, calqueFils } = monter();
    const posts = { get length() { return brut.length; }, at: (i: number) => JSON.parse(JSON.stringify(brut.at(i))) as unknown, all: () => JSON.parse(JSON.stringify(brut)) as unknown[] }; // clonés : le postMessage d'un navigateur livre des objets de l'autre monde
    L.message({ source: parent, data: { reperes: [['barre B', '#1', 'a1b2c3d4']] } });
    assert.equal(pastillesFils().length, 1);
    const pastille = calqueFils()!.enfants[0].enfants[0];
    L.click({ target: pastille });
    assert.deepEqual(posts.all(), [{ fil: 'a1b2c3d4' }]);
    L.keydown({ target: pastille, key: 'x', preventDefault() {} });
    assert.equal(posts.length, 1, 'une autre touche ne fait rien');
    let evite = 0;
    L.keydown({ target: pastille, key: 'Enter', preventDefault: () => evite++ });
    assert.deepEqual(posts.at(-1), { fil: 'a1b2c3d4' });
    assert.equal(evite, 1);
    L.click({ target: faux('rect', { 'data-ancre': 'barre B' }) });
    assert.deepEqual(posts.at(-1), { ancre: 'barre B' });
    assert.equal(posts.length, 3);
    for (const p of posts.all()) assert.notEqual(lireCadre(p), null, 'chaque message émis passe le filtre du parent');
  });
});
