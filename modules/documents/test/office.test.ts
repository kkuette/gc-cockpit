// Conversion d'Office (office.ts, conversion.ts) sur des docx, xlsx et pptx minimaux fabriqués par le test : titres, liste,
// tableau, image ; deux feuilles, chaînes partagées, valeurs en cache ; ordre des diapositives ; délai ; archive piégée ;
// message d'erreur fixe, et ce qui passe par le module (ouvrir, adresse, document).
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import type { Commande, Contexte, ModuleServeur } from '../../../serveur/src/contrat.ts';
import { MAX_COLONNES, MAX_LIGNES, MAX_REPONSE, MAX_TEXTE_DIAPO, MAX_TITRE, MAX_TITRES } from '../bornes.ts';
import { convertir, type Diapo, type Titre } from '../conversion.ts';
import { convertirOffice, numeroter } from '../office.ts';
import { disqueReel } from '../racines.ts';
import { bornerDiapos, creer } from '../serveur.ts';
import { ErreurZip, Zip } from '../zip.ts';
import { docx, imageDocx, paraDocx, PNG, pptx, xlsx, zip } from './fixtures/fabrique.ts';

const motDe = async (b: Buffer) => (await convertirOffice(b, 'word')) as { html: string; titres: Titre[] };
const htmlDe = async (b: Buffer) => (await motDe(b)).html;
const diaposDe = async (b: Buffer) => ((await convertirOffice(b, 'powerpoint')) as { diapos: Diapo[] }).diapos;
const feuillesDe = async (b: Buffer) => ((await convertirOffice(b, 'excel')) as { feuilles: { nom: string; lignes: string[][]; coupe: boolean }[] }).feuilles;

describe('Word', () => {
  it('titres, paragraphe échappé, liste, tableau, image en data:', async () => {
    const h = await htmlDe(docx());
    assert.match(h, /<h1 id="t1">Titre<\/h1>/);
    assert.match(h, /<p>Un paragraphe &lt;&amp;&gt; sûr<\/p>/);
    assert.match(h, /<ul><li>un<\/li><li>deux<\/li><\/ul>/);
    assert.match(h, /<table><tr><td><p>A1<\/p><\/td><td><p>B1<\/p><\/td><\/tr><\/table>/);
    assert.match(h, new RegExp(`<img src="data:image/png;base64,${PNG.toString('base64').replace(/[+/=]/g, '\\$&')}"`));
  });
  it('un lien hypertexte perd son adresse (lecture seule : rien n’emmène le cadre ailleurs)', async () => {
    const corps = '<w:p><w:hyperlink w:anchor="x"><w:r><w:t>lien</w:t></w:r></w:hyperlink></w:p>';
    const h = await htmlDe(docx({ corps }));
    assert.ok(!h.includes('href'), h);
  });
});

describe('Word : liste des titres (gc-cockpit#75)', () => {
  const titre = (t: string, n: 1 | 2 | 3) => paraDocx(t, `Heading${n}`);
  it('niveau, texte et id de chaque titre ; entités décodées', async () => {
    const r = await motDe(docx({ corps: `${titre('Intro &amp; contexte', 1)}${paraDocx('corps')}${titre('Détail', 2)}${titre('Fin &lt;b&gt;', 3)}` }));
    assert.deepEqual(r.titres, [{ id: 't1', niveau: 1, texte: 'Intro & contexte' }, { id: 't2', niveau: 2, texte: 'Détail' }, { id: 't3', niveau: 3, texte: 'Fin <b>' }]);
    assert.match(r.html, /<h1 id="t1">Intro &amp; contexte<\/h1>/);
    assert.match(r.html, /<h3 id="t3">/);
  });
  it('un titre sans texte (image seule) garde son numéro : les `id` suivants restent justes', async () => {
    const r = await motDe(docx({ corps: `${titre('Avant', 1)}${imageDocx('Heading2')}${titre('Après', 2)}` }));
    assert.deepEqual(r.titres, [{ id: 't1', niveau: 1, texte: 'Avant' }, { id: 't3', niveau: 2, texte: 'Après' }]);
    assert.match(r.html, /<h2 id="t2"><img /);
    assert.match(r.html, /<h2 id="t3">Après<\/h2>/);
  });
  it('au-delà de MAX_TITRES, la liste est coupée mais le HTML numérote toujours ; un titre trop long est borné', async () => {
    const corps = Array.from({ length: MAX_TITRES + 50 }, (_, i) => titre(i === 0 ? 'x'.repeat(MAX_TITRE + 100) : `T${i}`, 2)).join('');
    const r = await motDe(docx({ corps }));
    assert.equal(r.titres.length, MAX_TITRES);
    assert.equal(r.titres[0]?.texte.length, MAX_TITRE);
    assert.equal(r.titres[MAX_TITRES - 1]?.id, `t${MAX_TITRES}`);
    assert.match(r.html, new RegExp(`<h2 id="t${MAX_TITRES + 50}">`));
  });
  it('numeroter : h1 à h3 seulement, balises retirées du texte, espaces réduits, sans `id` forgé par un titre', () => {
    const r = numeroter('<h1>a <em>b</em>\n c</h1><h4>pas</h4><h2></h2><h3>&#233;t&#xe9;</h3><p id="t9">x</p>');
    assert.deepEqual(r.titres, [{ id: 't1', niveau: 1, texte: 'a b c' }, { id: 't3', niveau: 3, texte: 'été' }]);
    assert.ok(r.html.includes('<h4>pas</h4>'));
  });
});

describe('Excel', () => {
  it('deux feuilles dans l’ordre, chaînes partagées (dont riches), valeur en cache d’une formule, booléen, texte en ligne, trous', async () => {
    const f = await feuillesDe(xlsx());
    assert.deepEqual(f.map((x) => x.nom), ['Premier', 'Second & fin']);
    assert.deepEqual(f[0]?.lignes, [['Nom', '', 'Valeur'], [], ['42', '84', 'VRAI', 'en ligne']]);
    assert.deepEqual(f[1]?.lignes, [['seul']]);
    assert.equal(f[0]?.coupe, false);
  });
  it('borne de lignes : coupe', async () => {
    const f = await feuillesDe(xlsx({ lignes: MAX_LIGNES + 50 }));
    assert.equal(f[1]?.lignes.length, MAX_LIGNES);
    assert.equal(f[1]?.coupe, true);
    assert.ok(MAX_COLONNES > 0);
  });
});

describe('PowerPoint : diapositives en données', () => {
  it('ordre de sldIdLst, titre, texte brut (non échappé), image PNG en data:, aucun HTML', async () => {
    const d = await diaposDe(pptx());
    assert.deepEqual(d.map((x) => x.titre), ['Deuxième titre', 'Premier titre']);
    assert.deepEqual(d[1]?.elements, [{ t: 'Texte <un> & deux' }]);
    assert.deepEqual(d[0]?.elements[0], { t: 'Avec image' });
    assert.equal((d[0]?.elements[1] as { img: string }).img, `data:image/png;base64,${PNG.toString('base64')}`);
    assert.ok(!('html' in ((await convertirOffice(pptx(), 'powerpoint')) as object)));
  });
  it('un format que la page ne montre pas (EMF) : `{ img: null }` ; un texte trop long est borné', async () => {
    const d = await diaposDe(pptx({ extension: 'emf' }));
    assert.deepEqual(d[0]?.elements[1], { img: null });
    const g = await diaposDe(pptx({ diapos: 1, paras: 1, longueur: MAX_TEXTE_DIAPO + 500 }));
    assert.equal(((g[0]?.elements[0]) as { t: string }).t.length, MAX_TEXTE_DIAPO);
  });
});

describe('archives refusées', () => {
  it('un docx piégé est refusé par le lecteur zip avant que mammoth ne le voie', async () => {
    const piege = zip([{ nom: 'word/document.xml', data: '<x/>' }, { nom: 'word/bombe.bin', data: Buffer.alloc(150 * 1024 * 1024), declare: 5 }]);
    assert.throws(() => new Zip(piege).tout(), ErreurZip);
    await assert.rejects(convertirOffice(piege, 'word'), ErreurZip);
    await assert.rejects(convertir(piege, 'word'), (e) => e === 'conversion impossible');
  });
  it('pas un zip, XML avec DOCTYPE : message fixe', async () => {
    await assert.rejects(convertir(Buffer.from('PK ceci est quasarsecretmot'), 'excel'), (e) => e === 'conversion impossible');
    const mauvais = zip([{ nom: 'xl/workbook.xml', data: '<!DOCTYPE x [<!ENTITY a "quasarsecretmot">]><workbook/>' }]);
    await assert.rejects(convertir(mauvais, 'excel'), (e) => e === 'conversion impossible');
  });
  it('un docx incomplet : l’erreur de mammoth n’est jamais relayée', async () => {
    const sans = zip([{ nom: '[Content_Types].xml', data: '<Types>quasarsecretmot</Types>' }]);
    await assert.rejects(convertir(sans, 'word'), (e) => e === 'conversion impossible');
  });
});

describe('délai', () => {
  it('une conversion bloquante est tuée au délai, réglable ici', async () => {
    const t0 = Date.now();
    await assert.rejects(convertir(Buffer.alloc(1), 'word', { delaiMs: 300, script: new URL('./fixtures/worker-bloquant.ts', import.meta.url) }), (e) => e === 'conversion trop longue');
    assert.ok(Date.now() - t0 < 30_000, 'le worker est tué, le test n’attend pas'); // le script bloquant boucle sans fin : sans le délai de 300 ms, le test ne finirait pas
  });
});

describe('par le module', () => {
  const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'gc-documents-office-')));
  after(() => rmSync(TMP, { recursive: true, force: true }));
  const R = join(TMP, 'bureau');
  mkdirSync(R, { recursive: true });
  writeFileSync(join(R, 'note.docx'), docx());
  writeFileSync(join(R, 'chiffres.xlsx'), xlsx());
  writeFileSync(join(R, 'expose.pptx'), pptx());
  writeFileSync(join(R, 'casse.docx'), zip([{ nom: 'a', data: 'quasarsecretmot' }]));
  writeFileSync(join(R, 'ancien.doc'), Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]));
  const journal: string[] = [];
  const ctx = { nom: 'documents', config: { racines: [R] }, instance: { nom: 't', port: 0, etat: '', theme: '' }, journal: (m: string) => void journal.push(m), publier() {}, adresse: (c: string) => `/cadre/documents/${c}`, signal: new AbortController().signal } as unknown as Contexte;
  const mod: ModuleServeur = creer(disqueReel);
  const cmd = (n: string, a: unknown) => ((mod.commandes as Record<string, Commande>)[n] as { traiter(a: never, c: Contexte): Promise<unknown> }).traiter(a as never, ctx);
  const ouvrir = async (f: string) => (await cmd('ouvrir', { chemin: join(R, f) })) as Record<string, unknown>;
  const page = async (id: string, variante: string) => {
    const a = ((await cmd('adresse', { id, variante })) as { adresse: string }).adresse.replace('/cadre/documents/', '');
    return mod.document?.(a, ctx);
  };

  it('Excel : les feuilles ; PowerPoint : les diapositives ; Word : un id, ses titres et une page HTML dans le thème, sans lien ni script', async () => {
    const x = await ouvrir('chiffres.xlsx');
    assert.equal(x['type'], 'excel');
    assert.equal((x['feuilles'] as unknown[]).length, 2);
    const w = await ouvrir('note.docx');
    const d = await page(w['id'] as string, 'word');
    assert.equal(d?.type, 'text/html; charset=utf-8');
    const html = String(d?.corps);
    assert.match(html, /^<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="script-src 'none'">/);
    assert.match(html, /<main class="page"><h1 id="t1">Titre<\/h1>/);
    assert.ok(!/<script|href=/i.test(html));
    assert.deepEqual(w['titres'], [{ id: 't1', niveau: 1, texte: 'Titre' }]);
    const p = await ouvrir('expose.pptx');
    assert.equal(p['id'], undefined, 'plus de cadre pour PowerPoint');
    assert.deepEqual((p['diapos'] as Diapo[]).map((x) => x.titre), ['Deuxième titre', 'Premier titre']);
    assert.equal(await page(w['id'] as string, 'powerpoint'), null, 'la variante n’existe plus');
    const schema = ((mod.commandes as Record<string, Commande>)['adresse'] as { schema: { properties: { variante: { enum: string[] } } } }).schema;
    assert.ok(!schema.properties.variante.enum.includes('powerpoint'), 'refusée par le schéma');
    assert.ok(schema.properties.variante.enum.includes('word'));
  });

  it('un fichier qui ne se convertit pas : message fixe dans la réponse, ni contenu ni chemin dans le journal', async () => {
    const c = await ouvrir('casse.docx');
    assert.equal(c['erreur'], 'conversion impossible');
    assert.equal(c['id'], undefined);
    const tout = journal.join('\n');
    for (const interdit of ['quasarsecretmot', 'casse.docx', 'bureau', TMP]) assert.ok(!tout.includes(interdit), interdit);
    assert.match(tout, /conversion refusée/);
  });

  it('un ancien format (.doc) : type non pris en charge', async () => {
    const a = await ouvrir('ancien.doc');
    assert.equal(a['type'], 'autre');
    assert.equal(a['detecte'], 'document Office ancien');
  });

  it('délai : le module rend le message fixe', async () => {
    const lent: ModuleServeur = creer(disqueReel, { delaiMs: 200, script: new URL('./fixtures/worker-bloquant.ts', import.meta.url) });
    const r = (await ((lent.commandes as Record<string, Commande>)['ouvrir'] as { traiter(a: never, c: Contexte): Promise<unknown> }).traiter({ chemin: join(R, 'note.docx') } as never, ctx)) as Record<string, unknown>;
    assert.equal(r['erreur'], 'conversion trop longue');
  });
});

describe('PowerPoint : le plafond d’une réponse `ouvrir` (gc-cockpit#75)', () => {
  const R = realpathSync(mkdtempSync(join(tmpdir(), 'gc-documents-diapos-')));
  after(() => rmSync(R, { recursive: true, force: true }));
  const journal: string[] = [];
  const ctx = { nom: 'documents', config: { racines: [R] }, instance: { nom: 't', port: 0, etat: '', theme: '' }, journal: (m: string) => void journal.push(m), publier() {}, adresse: (c: string) => `/cadre/documents/${c}`, signal: new AbortController().signal } as unknown as Contexte;
  const ouvrir = async (f: string) => {
    const mod: ModuleServeur = creer(disqueReel);
    return (await ((mod.commandes as Record<string, Commande>)['ouvrir'] as { traiter(a: never, c: Contexte): Promise<unknown> }).traiter({ chemin: join(R, f) } as never, ctx)) as Record<string, unknown> & { diapos: Diapo[]; coupe?: boolean };
  };

  it('beaucoup de texte : des diapositives en moins par la fin, `coupe`, réponse sous MAX_REPONSE', async () => {
    writeFileSync(join(R, 'gros.pptx'), pptx({ diapos: 200, paras: 5, longueur: MAX_TEXTE_DIAPO }));
    const r = await ouvrir('gros.pptx');
    assert.ok(JSON.stringify(r).length <= MAX_REPONSE, String(JSON.stringify(r).length));
    assert.equal(r.coupe, true);
    assert.ok(r.diapos.length > 10 && r.diapos.length < 200, String(r.diapos.length));
    assert.equal(r.diapos[0]?.titre, 'Diapo 1', 'les premières restent, dans l’ordre');
    assert.equal(r.diapos[r.diapos.length - 1]?.titre, `Diapo ${r.diapos.length}`);
  });

  it('une image trop grosse devient `null`, mais celles qui suivent et tiennent restent ; sans coupe', () => {
    const grosse = `data:image/png;base64,${'A'.repeat(MAX_REPONSE)}`;
    const petite = 'data:image/png;base64,AAAA';
    const diapos: Diapo[] = [{ titre: 'a', elements: [{ img: petite }, { img: grosse }, { img: petite }, { t: 'fin' }] }];
    const b = bornerDiapos({ nom: 'x' }, diapos);
    assert.deepEqual(b.diapos[0]?.elements, [{ img: petite }, { img: null }, { img: petite }, { t: 'fin' }]);
    assert.equal(b.coupe, false);
    assert.ok(JSON.stringify({ nom: 'x', ...b }).length <= MAX_REPONSE);
    assert.equal((diapos[0]?.elements[1] as { img: string }).img, grosse, 'le résultat en cache n’est pas modifié');
  });

  it('une image de 2,5 Mio de base : `{ img: null }` de bout en bout, réponse sous la borne', async () => {
    writeFileSync(join(R, 'image-grosse.pptx'), pptx({ image: Buffer.alloc(2_500_000, 7) }));
    const r = await ouvrir('image-grosse.pptx');
    assert.deepEqual(r.diapos[0]?.elements[1], { img: null });
    assert.equal(r.coupe, false);
    assert.ok(JSON.stringify(r).length <= MAX_REPONSE);
  });
});
