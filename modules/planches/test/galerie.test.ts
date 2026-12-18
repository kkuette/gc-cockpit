// Tests de la galerie en cartes (gc-cockpit#51) : options de `publier` (description, icône), épinglage,
// ordre de la liste, champs additifs du JSON de `lister`, et rendu des cartes sous node.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ReactElement } from 'react';
import { ICONES, iconeValide, NOMS_ICONES } from '../icones.ts';
import planches, { idEpinglee } from '../serveur.ts';
import { epingler, lister, MAX_DESCRIPTION, meta, principal, publier } from '../planche.ts';

const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-galerie-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const html = Buffer.from('<!doctype html><html><head></head><body><p>x</p></body></html>');
let n = 0;
const racine = () => join(TMP, `r${++n}`, 'planches');
const brut = (r: string, id: string) => JSON.parse(readFileSync(join(r, id, 'meta.json'), 'utf8')) as Record<string, unknown>;
const ecrireMeta = (r: string, id: string, m: Record<string, unknown>) => writeFileSync(join(r, id, 'meta.json'), JSON.stringify(m));
// Date de publication imposée (les tests ne dorment pas).
const dater = (r: string, id: string, maj: number) => ecrireMeta(r, id, { ...brut(r, id), maj });
function cli(r: string, ...argv: string[]) {
  const sortie: string[] = [];
  const err: string[] = [];
  const ecrit = process.stderr.write;
  process.stderr.write = ((s: string) => (err.push(String(s)), true)) as typeof process.stderr.write;
  let code: number;
  try {
    code = principal(argv, { racine: r, lien: 'http://x/#planches/{id}', epinglee: 'aujourdhui' }, (s) => sortie.push(s));
  } finally {
    process.stderr.write = ecrit;
  }
  return { code, sortie, err: err.join('') };
}

describe('publier : description et icône', () => {
  it('les options se posent, et republier sans elles garde les valeurs', () => {
    const r = racine();
    const m = publier(r, html, 'A', 'a', { description: 'Point du jour', icone: 'graphe' });
    assert.deepEqual([m.description, m.icone], ['Point du jour', 'graphe']);
    const m2 = publier(r, html, 'A bis', 'a');
    assert.deepEqual([m2.description, m2.icone, m2.rev, m2.titre], ['Point du jour', 'graphe', 2, 'A bis']);
    assert.deepEqual(brut(r, 'a').description, 'Point du jour');
    const m3 = publier(r, html, 'A', 'a', { description: 'Autre' });
    assert.deepEqual([m3.description, m3.icone], ['Autre', 'graphe'], 'une option donnée ne change pas l’autre');
  });

  it('une description ou une icône vide les retire ; un mot inconnu est ignoré, l’icône d’avant reste', () => {
    const r = racine();
    publier(r, html, 'A', 'a', { description: 'd', icone: 'code' });
    assert.equal(publier(r, html, 'A', 'a', { icone: 'inconnue' }).icone, 'code');
    assert.equal(publier(r, html, 'A', 'a', { icone: 'CODE ' }).icone, 'code', 'casse et blancs ignorés');
    const m = publier(r, html, 'A', 'a', { description: '  ', icone: '' });
    assert.ok(!('description' in m) && !('icone' in m));
    assert.deepEqual(Object.keys(brut(r, 'a')), ['id', 'titre', 'cree', 'maj', 'rev']);
    assert.equal(publier(racine(), html, 'B', 'b', { icone: 'inconnue' }).icone, undefined, 'sans icône d’avant : aucune');
  });

  it('description : une ligne, 200 caractères au plus', () => {
    const r = racine();
    const m = publier(r, html, 'A', 'a', { description: `ligne un\n\tligne deux ${'x'.repeat(300)}` });
    assert.ok(m.description!.length <= MAX_DESCRIPTION && MAX_DESCRIPTION === 200);
    assert.match(m.description!, /^ligne un {1,2}ligne deux x+$/, 'les retours à la ligne deviennent des espaces');
    assert.doesNotMatch(m.description!, /[\x00-\x1f]/);
  });

  it('la CLI : --description, --icone, republier garde, icône inconnue signalée sur stderr sans bloquer', () => {
    const r = racine();
    const f = join(TMP, 'p.html');
    writeFileSync(f, html);
    assert.equal(cli(r, 'publier', f, '--titre', 'Mon titre', '--id', 'm', '--description', 'La situation', '--icone', 'horloge').code, 0);
    assert.deepEqual([meta(r, 'm')?.description, meta(r, 'm')?.icone], ['La situation', 'horloge']);
    const rep = cli(r, 'publier', f, '--titre', 'Mon titre', '--id', 'm');
    assert.deepEqual([rep.code, meta(r, 'm')?.description, meta(r, 'm')?.icone, meta(r, 'm')?.rev], [0, 'La situation', 'horloge', 2]);
    assert.equal(rep.err, '');
    const mauvaise = cli(r, 'publier', f, '--titre', 'Mon titre', '--id', 'm', '--icone', 'licorne');
    assert.equal(mauvaise.code, 0);
    assert.match(mauvaise.err, /icône inconnue « licorne » \(ignorée\).*graphe/);
    assert.equal(meta(r, 'm')?.icone, 'horloge');
  });

  it('la liste fermée : un tracé par mot, des mots simples, et iconeValide ne laisse passer que ceux-là', () => {
    assert.ok(NOMS_ICONES.length >= 10);
    for (const [mot, d] of Object.entries(ICONES)) {
      assert.match(mot, /^[a-z]+$/);
      assert.match(d, /^[MmLlHhVvCcSsAaZz0-9 .,-]+$/, `tracé de ${mot}`);
      assert.equal(iconeValide(mot), mot);
    }
    for (const v of ['', 'constructor', '__proto__', 'toString', 'hasOwnProperty', undefined, 3, null, {}]) assert.equal(iconeValide(v), undefined, String(v));
  });
});

describe('épinglage', () => {
  it('epingler et desepingler posent et retirent `epinglee` sans toucher à la révision ni à la date', () => {
    const r = racine();
    publier(r, html, 'A', 'a', { description: 'd' });
    const avant = brut(r, 'a');
    const e = cli(r, 'epingler', 'a');
    assert.deepEqual([e.code, e.sortie], [0, ['planche a épinglée']]);
    assert.deepEqual(brut(r, 'a'), { ...avant, epinglee: true });
    assert.equal(publier(r, html, 'A', 'a').epinglee, true, 'republier garde l’épinglage');
    assert.equal(brut(r, 'a').description, 'd');
    const d = cli(r, 'desepingler', 'a');
    assert.deepEqual([d.code, d.sortie], [0, ['planche a désépinglée']]);
    assert.ok(!('epinglee' in brut(r, 'a')));
    assert.equal(brut(r, 'a').rev, 2);
  });

  it('un état déjà voulu ne réécrit rien ; planche ou id invalides : erreur', () => {
    const r = racine();
    publier(r, html, 'A', 'a');
    epingler(r, 'a', true);
    const t = statSync(join(r, 'a', 'meta.json'), { bigint: true }).mtimeNs;
    epingler(r, 'a', true);
    assert.equal(statSync(join(r, 'a', 'meta.json'), { bigint: true }).mtimeNs, t);
    for (const id of ['absente', '../a', 'A']) {
      const x = cli(r, 'epingler', id);
      assert.deepEqual([x.code, /planche : /.test(x.err)], [1, true], id);
    }
    assert.equal(cli(r, 'epingler').code, 2);
    assert.equal(cli(r, 'desepingler', 'a', 'b').code, 2);
  });

  it('la planche de planches.aujourdhui est toujours épinglée dans la galerie ; desepingler le dit', () => {
    const r = racine();
    publier(r, html, 'Point', 'aujourdhui');
    const d = cli(r, 'desepingler', 'aujourdhui');
    assert.equal(d.code, 0);
    assert.match(d.sortie[0], /reste épinglée/);
    assert.equal(lister(r, 50, { aujourdhui: 'aujourdhui' })[0].epinglee, true);
    assert.equal(lister(r)[0].epinglee, undefined, 'sans galerie : seul le meta.json compte');
    assert.equal(idEpinglee({ config: { aujourdhui: 'a b' } }), '');
    assert.equal(idEpinglee({ config: {} }), 'aujourdhui');
  });
});

describe('lister', () => {
  function jeu() {
    const r = racine();
    for (const [id, maj] of [['vieille', 100], ['milieu', 200], ['recente', 300], ['aujourdhui', 150], ['epi-vieille', 50], ['epi-recente', 250]] as const) {
      publier(r, html, `T ${id}`, id);
      dater(r, id, maj);
    }
    epingler(r, 'epi-vieille', true);
    epingler(r, 'epi-recente', true);
    return r;
  }

  it('la galerie : épinglées en tête (celle d’aujourdhui comprise), chaque groupe du plus récent au plus ancien', () => {
    const r = jeu();
    assert.deepEqual(lister(r, 50, { aujourdhui: 'aujourdhui' }).map((p) => p.id), ['epi-recente', 'aujourdhui', 'epi-vieille', 'recente', 'milieu', 'vieille']);
    assert.deepEqual(lister(r, 50, { aujourdhui: 'aujourdhui' }).map((p) => !!p.epinglee), [true, true, true, false, false, false]);
  });

  it('la coupe à n se fait après le tri : une épinglée ancienne ne tombe pas', () => {
    const r = jeu();
    assert.deepEqual(lister(r, 3, { aujourdhui: 'aujourdhui' }).map((p) => p.id), ['epi-recente', 'aujourdhui', 'epi-vieille']);
  });

  it('sans galerie, l’ordre d’avant : la date de publication seule', () => {
    const r = jeu();
    assert.deepEqual(lister(r).map((p) => p.id), ['recente', 'epi-recente', 'milieu', 'aujourdhui', 'vieille', 'epi-vieille']);
  });

  it('la ligne texte de `lister` ne dépend pas de description, icône et épinglage', () => {
    const r = racine();
    publier(r, html, 'Titre', 't');
    const avant = cli(r, 'lister').sortie;
    publier(r, html, 'Titre', 't', { description: 'une description', icone: 'etoile' });
    epingler(r, 't', true);
    const apres = cli(r, 'lister').sortie;
    // #94 : la colonne du maire (vide ici : planche sans clé) s'insère avant le titre, seule différence visible à un maire.
    assert.match(avant[0], /^t\t\d{4}-\d\d-\d\d \d\d:\d\d\trév\. 1\t0 msg\t\tTitre$/);
    assert.equal(apres[0], avant[0].replace('rév. 1', 'rév. 2'));
  });

  it('le JSON : les champs neufs s’ajoutent seulement quand ils servent ; les autres clés sont celles d’avant', () => {
    const r = racine();
    publier(r, html, 'Nue', 'nue');
    publier(r, html, 'Garnie', 'garnie', { description: 'd', icone: 'liste' });
    epingler(r, 'garnie', true);
    const par = Object.fromEntries(lister(r).map((p) => [p.id, p]));
    assert.deepEqual(Object.keys(par['nue']), ['id', 'titre', 'cree', 'maj', 'rev', 'fil']);
    assert.deepEqual(Object.keys(par['garnie']), ['id', 'titre', 'cree', 'maj', 'rev', 'description', 'icone', 'epinglee', 'fil']);
  });

  it('un meta.json édité à la main : description coupée, icône inconnue et épinglage non booléen écartés', () => {
    const r = racine();
    publier(r, html, 'A', 'a');
    ecrireMeta(r, 'a', { ...brut(r, 'a'), description: `${'y'.repeat(500)}`, icone: 'constructor', epinglee: 'oui' });
    const p = lister(r)[0];
    assert.deepEqual([p.description?.length, p.icone, p.epinglee], [200, undefined, undefined]);
    ecrireMeta(r, 'a', { ...brut(r, 'a'), description: 7, icone: 7, epinglee: 1 });
    assert.deepEqual(Object.keys(lister(r)[0]), ['id', 'titre', 'cree', 'maj', 'rev', 'fil']);
    assert.equal(publier(r, html, 'A', 'a').description, undefined);
  });

  it('le sujet planches.liste suit l’ordre de la galerie, planche d’aujourdhui comprise', async () => {
    const r = jeu();
    const vues: { planches: { id: string }[] }[] = [];
    const arret = new AbortController();
    planches.demarrer({
      config: { ...planches.defauts, dossier: r },
      instance: { nom: 'essai', port: 8791, etat: '', theme: '' },
      nom: 'planches',
      publier: (sujet: string, v: unknown) => void (sujet === 'liste' && vues.push(v as (typeof vues)[number])),
      ajouter: () => {},
      vider: () => {},
      lire: () => undefined,
      adresse: (c: string) => c,
      journal: () => {},
      signal: arret.signal,
      commande: async () => ({}),
      projets: [{ id: 'principal', nom: 'cockpit', maires: [{ id: 'maire' }], rigs: [], implicite: true }],
    } as unknown as Parameters<typeof planches.demarrer>[0]);
    try {
      const t0 = Date.now();
      while (!vues.length && Date.now() - t0 < 30_000) await new Promise((x) => setTimeout(x, 5));
      assert.deepEqual(vues.at(-1)?.planches.map((p) => p.id), ['epi-recente', 'aujourdhui', 'epi-vieille', 'recente', 'milieu', 'vieille']);
    } finally {
      arret.abort();
    }
  });
});

// Rendu des cartes : vite est une dépendance du dépôt ; la copie installée du module n'a que ses fichiers, le rendu y est sauté.
const build = await import('vite').then((m) => m.build).catch(() => null);
type Rendu = {
  createElement: (type: unknown, props?: unknown) => ReactElement;
  renderToStaticMarkup: (e: ReactElement) => string;
  Galerie: unknown;
};
const ici = (p: string) => fileURLToPath(new URL(p, import.meta.url));
let dossier = '';
let m: Rendu;
before(async () => {
  if (!build) return;
  const sortie = await build({
    configFile: false,
    logLevel: 'silent',
    root: ici('../../..'),
    define: { 'process.env.NODE_ENV': '"production"' },
    resolve: { alias: { '@gc-cockpit/coeur': ici('./fixtures/coeur-factice.tsx') } },
    build: { write: false, minify: false, lib: { entry: ici('./fixtures/entree-galerie.tsx'), formats: ['es'], fileName: () => 'rendu.js' } },
  });
  const res = Array.isArray(sortie) ? sortie[0] : sortie;
  assert.ok('output' in res, 'bundle de rendu');
  dossier = mkdtempSync(join(tmpdir(), 'galerie-web-'));
  for (const o of res.output) if (o.type === 'chunk') writeFileSync(join(dossier, o.fileName), o.code);
  // Le build navigateur de react-dom/server ouvre un MessageChannel à l'import : un faux le temps de l'import (voir city/test/orders-web.test.ts).
  const vrai = globalThis.MessageChannel;
  globalThis.MessageChannel = class {
    port1 = {};
    port2 = {};
  } as unknown as typeof MessageChannel;
  try {
    m = (await import(pathToFileURL(join(dossier, 'rendu.js')).href)) as Rendu;
  } finally {
    globalThis.MessageChannel = vrai;
  }
});
after(() => dossier && rmSync(dossier, { recursive: true, force: true }));

describe('galerie : rendu des cartes', { skip: !build }, () => {
  const carte = (o: Record<string, unknown> = {}) => ({ id: 'a', titre: 'Titre A', maj: 1700000000, rev: 3, fil: [1, 2], ...o });
  // L'aperçu lit le thème sur <html> (useThemeCoque) : un document minimal, le temps du rendu.
  const rendre = (planches: unknown[], ouverte?: string) => {
    (globalThis as { document?: unknown }).document = { documentElement: { dataset: {} } };
    try {
      return m.renderToStaticMarkup(m.createElement(m.Galerie, { planches, ouverte }));
    } finally {
      delete (globalThis as { document?: unknown }).document;
    }
  };

  it('une carte : aperçu, titre en lien, date de publication, révision, messages ; sans description ni icône, aucun des deux', () => {
    const h = rendre([carte()]);
    assert.match(h, /<h2>Planches \(1\)<\/h2>/);
    assert.match(h, /class="galerie-apercu"/);
    assert.match(h, /<a href="#planches\/a">Titre A<\/a>/);
    assert.match(h, /publiée <time>1700000000000<\/time> · rév\. 3 · 2 messages/);
    assert.doesNotMatch(h, /galerie-desc|galerie-icone|galerie-pastille/);
  });

  it('description, icône et épinglage', () => {
    const h = rendre([carte({ description: 'Ce qui bouge aujourd’hui', icone: 'graphe', epinglee: true, fil: [1] })]);
    assert.match(h, /<p class="galerie-desc">Ce qui bouge aujourd’hui<\/p>/);
    assert.match(h, /<svg class="galerie-icone"[^>]*aria-hidden="true"[^>]*><path d="M4 20V4/);
    assert.match(h, /galerie-pastille">épinglée</);
    assert.match(h, /class="galerie-carte epinglee"/);
    assert.match(h, /1 message</);
  });

  it('plusieurs maires : l’étiquette `<maire> · <projet>` sur la carte, ou « maire retiré » ; un seul maire : aucune (BR-9)', () => {
    const h = rendre([carte({ maire: 'projet-a/maire-2' }), carte({ id: 'b', titre: 'B', maireRetire: true }), carte({ id: 'c', titre: 'C' })]);
    assert.match(h, /<span class="galerie-maire">maire-2 · projet-a<\/span>/);
    assert.match(h, /<span class="galerie-maire">maire retiré<\/span>/);
    assert.equal((h.match(/galerie-maire/g) ?? []).length, 2, 'la carte sans champ n’a pas d’étiquette');
    assert.doesNotMatch(rendre([carte()]), /galerie-maire/);
  });

  it('une identité douteuse ne s’affiche pas (jamais de texte brut de la valeur)', () => {
    const h = rendre([carte({ maire: '<script>x</script>' }), carte({ id: 'b', maire: 'a/b/c' })]);
    assert.doesNotMatch(h, /galerie-maire|<script/);
  });

  it('le texte reste du texte (jamais du HTML) ; une icône inconnue ne dessine rien', () => {
    const h = rendre([carte({ titre: '<img src=x onerror=alert(1)>', description: '<b>gras</b>', icone: '<script>' })]);
    assert.doesNotMatch(h, /<img|<b>|<script/);
    assert.match(h, /&lt;img src=x onerror=alert\(1\)&gt;/);
    assert.doesNotMatch(h, /galerie-icone/);
  });

  it('l’ordre reçu est gardé, et la planche ouverte est marquée', () => {
    const h = rendre([carte({ id: 'z', titre: 'Zed' }), carte({ id: 'b', titre: 'Bé' })], 'b');
    assert.ok(h.indexOf('Zed') < h.indexOf('Bé'));
    assert.match(h, /galerie-carte ouverte"[^>]*>.*<a href="#planches\/b" aria-current="true"/s);
    assert.equal(h.match(/aria-current/g)?.length, 1);
  });
});
