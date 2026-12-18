// Recettes de gc-cockpit#74, volet 1, côté page : en-tête façon CLI, résumé, états d'un appel sans résultat. Données inventées
// (fixtures-outils.ts). Logique pure : fil.ts sous node ; rangées : rendu statique (Vite réunit les composants, le cœur est factice).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ReactElement } from 'react';
import { toursBruts, vueDe } from '../maire.ts';
import * as E from './fixtures-ecrans.ts';
import { nomCourt, rangees, resumeResultat, titre, type Tour } from '../web/fil.ts';
import { appel, FIXTURES, lignes, PNG_1X1, resultat } from './fixtures-outils.ts';

const tours = (ls: unknown[]): Tour[] => ls.flatMap((l) => toursBruts(l as never, { image: () => undefined })).map((t, i) => ({ n: i + 1, ...t }) as Tour);
const serie = (f: (typeof FIXTURES)[number], i: number) => tours(lignes(f, i));
const un = (forme: string, nom?: string) => {
  const i = FIXTURES.findIndex((x) => x.forme === forme && (!nom || x.nom === nom));
  assert.ok(i >= 0, forme);
  return { f: FIXTURES[i], i };
};

describe('maire#74 : rangée d’un appel (fil.ts)', () => {
  it('nom court des outils MCP, nom tel quel sinon', () => {
    assert.equal(nomCourt('mcp__exemple__executer'), 'exemple · executer');
    assert.equal(nomCourt('mcp__a__b__c'), 'a · b__c');
    assert.equal(nomCourt('Bash'), 'Bash');
    assert.equal(nomCourt('mcp__seul'), 'mcp__seul');
  });

  it('chaque fixture : nom, argument et résumé ; le résumé n’est jamais vide, l’argument vide seulement pour une entrée vide', () => {
    FIXTURES.forEach((f, i) => {
      const [r] = rangees(serie(f, i), { enCours: false });
      assert.ok(r.nomCourt, `${f.nom} ${f.forme}`);
      assert.ok(r.resume.length > 0, `${f.nom} ${f.forme} : résumé`);
      assert.equal(r.arg === '', Object.keys(f.entree).length === 0, `${f.nom} ${f.forme} : argument`);
    });
  });

  it('résumés : 1re ligne, compte de lignes d’un Read, images, outils chargés, vide, refus, interruption', () => {
    const r = (forme: string, nom?: string) => {
      const { f, i } = un(forme, nom);
      return rangees(serie(f, i), { enCours: false })[0];
    };
    assert.equal(r('texte', 'Bash').resume, 'On branch exemple (+1 ligne)');
    assert.equal(r('texte', 'Read').resume, '2 lignes');
    assert.equal(r('blocs[image png]').resume, '1 image');
    assert.equal(r('blocs[image ×3, text]').resume, 'Actions faites (+3 lignes)', 'texte et images : la 1re ligne, pas « image »');
    assert.equal(r('blocs[tool_reference]').resume, '2 outils chargés : Alpha, mcp__exemple__beta');
    assert.equal(r('résultat vide (liste)').resume, '(vide)');
    assert.equal(r('résultat vide (texte)').resume, '(vide)');
    assert.equal(r('refus par le user').resume, 'refusé');
    assert.equal(r('refus par un contrôle').resume, 'refusé');
    assert.equal(r('interruption (session finie)').resume, 'interrompu');
    assert.equal(r('erreur', 'Bash').resume, 'Exit code 3 (+1 ligne)');
    assert.equal(resumeResultat('Bash', 'a'.repeat(300)).length, 120);
  });

  it('états : refusé, interrompu et erreur ordinaire sont distincts, une erreur ordinaire reste « erreur »', () => {
    const etat = (forme: string, nom?: string) => {
      const { f, i } = un(forme, nom);
      return rangees(serie(f, i), { enCours: false })[0].etat;
    };
    assert.equal(etat('refus par le user'), 'refuse');
    assert.equal(etat('refus par un contrôle'), 'refuse');
    assert.equal(etat('interruption (session finie)'), 'interrompu');
    assert.equal(etat('erreur', 'Bash'), 'erreur');
    assert.equal(etat('texte', 'Bash'), 'ok');
  });

  describe('appel sans résultat', () => {
    const nu = () => {
      const { f, i } = un('sans résultat');
      return serie(f, i);
    };
    it('le maire travaille, rien ne suit : en cours', () => {
      const [r] = rangees(nu(), { enCours: true });
      assert.deepEqual([r.etat, r.resume], ['en_cours', 'en cours']);
    });
    it('le maire est au repos : interrompu', () => {
      assert.equal(rangees(nu(), { enCours: false })[0].etat, 'interrompu');
    });
    it('un message suit la série : interrompu, même si le maire travaille (un autre tour)', () => {
      assert.equal(rangees(nu(), { enCours: true, apres: true })[0].etat, 'interrompu');
    });
    it('dernier appel de la fenêtre, maire au travail, rien après : en cours (jamais « interrompu » le temps d’un tic)', () => {
      assert.equal(rangees(nu(), { enCours: true, apres: false })[0].etat, 'en_cours');
    });
    it('le serveur a sauté une ligne trop grosse : non chargé, jamais interrompu', () => {
      for (const enCours of [true, false]) for (const apres of [true, false]) {
        const [r] = rangees(nu(), { enCours, apres, trop: true });
        assert.deepEqual([r.etat, r.resume], ['non_charge', 'résultat trop gros, non chargé']);
      }
    });
    it('contexte inconnu (conversation d’un sous-agent) : en attente, comme avant', () => {
      assert.equal(rangees(nu())[0].etat, 'attente');
    });
    it('un résultat arrivé hors ordre (appels parallèles) ne rend pas interrompu l’appel encore en cours', () => {
      const t = tours([appel('A', 'Bash', { command: 'sleep 9' }), appel('B', 'Bash', { command: 'true' }), resultat('B', 'ok')]);
      assert.deepEqual(rangees(t, { enCours: true }).map((r) => r.etat), ['en_cours', 'ok']);
    });
  });

  it('Edit et Write gardent leur titre de série et leur différence ; un refus ne compte pas parmi les erreurs de la série', () => {
    const { f, i } = un('texte', 'Edit');
    const t = serie(f, i);
    assert.equal(titre(t, rangees(t, { enCours: false })).texte, 'Modifié a.ts +1 −1');
    const { f: g, i: j } = un('refus par le user');
    assert.equal(titre(serie(g, j)).erreurs, 0);
    const { f: h, i: k } = un('erreur', 'Bash');
    assert.equal(titre(serie(h, k)).erreurs, 1);
  });
});

// ── Rendu : aucune rangée vide dans la page ──────────────────────────────────────────────────────────────────────
const build = await import('vite').then((m) => m.build).catch(() => null);
type Rendu = {
  createElement: (type: unknown, props?: unknown) => ReactElement;
  renderToStaticMarkup: (e: ReactElement) => string;
  Outils: unknown;
  RangeeOutil: unknown;
  VignetteImage: unknown;
  VueEcran: unknown;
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
    build: { write: false, minify: false, lib: { entry: ici('./fixtures/entree-outils.tsx'), formats: ['es'], fileName: () => 'rendu.js' } },
  });
  const res = Array.isArray(sortie) ? sortie[0] : sortie;
  assert.ok('output' in res, 'bundle de rendu');
  dossier = mkdtempSync(join(tmpdir(), 'maire-outils-page-'));
  for (const o of res.output) if (o.type === 'chunk') writeFileSync(join(dossier, o.fileName), o.code);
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

const html = (type: unknown, props: unknown) => m.renderToStaticMarkup(m.createElement(type, props));
const texteDe = (h: string) =>
  h
    .replace(/<[^>]*>/g, ' ')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();

describe('maire#74 : aucun appel n’est tu dans la page', { skip: !build }, () => {
  it('chaque fixture : la série repliée dit quelque chose, la rangée porte son nom, son résumé et son état', () => {
    FIXTURES.forEach((f, i) => {
      const items = serie(f, i);
      const serieHtml = html(m.Outils, { items, contexte: { enCours: false } });
      assert.ok(texteDe(serieHtml.slice(serieHtml.indexOf('<summary>'))).length > 3, `${f.nom} ${f.forme} : série vide`);
      const [r] = rangees(items, { enCours: false });
      const h = html(m.RangeeOutil, { r });
      const t = texteDe(h);
      assert.ok(t.includes(r.nomCourt), `${f.nom} ${f.forme} : nom`);
      assert.ok(t.includes(r.resume.slice(0, 20)), `${f.nom} ${f.forme} : résumé « ${r.resume} »`);
      if (r.arg) assert.ok(t.includes(`(${r.arg.slice(0, 20)}`), `${f.nom} ${f.forme} : argument`);
      assert.match(h, /class="etat (ok|erreur|refuse|interrompu|en_cours|non_charge|attente)"/);
    });
  });

  it('entrée vide (CronList), résultat vide : l’en-tête reste, le résumé dit « (vide) » plutôt que rien', () => {
    const { f, i } = un('texte (entrée vide)');
    const h = html(m.RangeeOutil, { r: rangees(serie(f, i), { enCours: false })[0] });
    assert.ok(texteDe(h).startsWith('CronList'));
    const { f: g, i: j } = un('résultat vide (liste)');
    assert.ok(texteDe(html(m.RangeeOutil, { r: rangees(serie(g, j), { enCours: false })[0] })).includes('⎿ (vide)'));
  });

  it('états rendus : en cours, interrompu, refusé et non chargé ont leur mot', () => {
    const rendu = (etat: string, ctx: object) => {
      const { f, i } = etat === 'refus' ? un('refus par le user') : un('sans résultat');
      return texteDe(html(m.RangeeOutil, { r: rangees(serie(f, i), ctx)[0] }));
    };
    assert.match(rendu('x', { enCours: true }), /● en cours/);
    assert.match(rendu('x', { enCours: false }), /■ interrompu/);
    assert.match(rendu('x', { enCours: true, trop: true }), /⋯ non chargé/);
    assert.match(rendu('refus', { enCours: false }), /⊘ refusé/);
  });

  it('la série en cours le dit dans sa ligne repliée', () => {
    const { f, i } = un('sans résultat');
    assert.match(texteDe(html(m.Outils, { items: serie(f, i), contexte: { enCours: true } })), /● en cours/);
    assert.doesNotMatch(texteDe(html(m.Outils, { items: serie(f, i), contexte: { enCours: false } })), /● en cours/);
  });

  it('vignette : image non servie → « non affichée », rendue sans adresse tant que le serveur n’a pas répondu', () => {
    const nonServie = html(m.VignetteImage, { im: { type: 'image/svg+xml', octets: 2048 }, nom: 'outil' });
    assert.match(texteDe(nonServie), /image \(2 Ko\) non affichée/);
    assert.ok(!nonServie.includes('<img'));
    const attente = html(m.VignetteImage, { im: { cle: 'x-0', type: 'image/png', octets: 70 }, nom: 'outil' });
    assert.ok(!attente.includes('<img') && !attente.includes('src='), 'aucune adresse inventée');
    assert.ok(PNG_1X1);
  });
});

describe('maire#74 : vue de l’écran interactif (rendu statique)', { skip: !build }, () => {
  const ouverte = () => html(m.VueEcran, { ecran: vueDe(E.LOGIN_LIEN) });

  it('fermée ou absente : rien dans la page', () => {
    assert.equal(html(m.VueEcran, { ecran: { ouvert: false, lignes: [], largeur: 0 } }), '');
    assert.equal(html(m.VueEcran, {}), '');
  });

  it('ouverte : l’écran en texte, le titre de la vue, « fermer la vue »', () => {
    const h = ouverte();
    assert.match(texteDe(h), /Select login method|Paste code here if prompted/);
    assert.ok(texteDe(h).includes('Esc to cancel'));
    assert.match(texteDe(h), /fermer la vue/);
    assert.match(h, /<section class="vue-ecran" aria-label="[^"]+"/);
  });

  it('chaque bouton a un nom accessible, y compris les dix touches, « fermer la vue » et « taper » ; le champ aussi', () => {
    const h = ouverte();
    const boutons = [...h.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)];
    assert.equal(boutons.length, 10 + 2, 'dix touches, fermer la vue, taper');
    for (const [, attrs, contenu] of boutons) assert.ok(/aria-label="[^"]+"/.test(attrs) || texteDe(contenu).length > 0, `bouton sans nom : ${attrs}`);
    assert.equal([...h.matchAll(/aria-label="(flèche haut|flèche bas|flèche gauche|flèche droite|Entrée|Échap|tabulation|tabulation arrière|retour arrière|espace)"/g)].length, 10);
    assert.match(h, /<input[^>]*aria-label="texte à taper dans le terminal du maire"/);
  });

  it('le lien du /login est cliquable : chaque morceau vers l’adresse entière, target _blank, rel noopener noreferrer', () => {
    const h = ouverte();
    const as = [...h.matchAll(/<a\b([^>]*)>/g)].map((x) => x[1]);
    assert.equal(as.length, E.lienCoupe().length);
    for (const a of as) {
      assert.ok(a.includes('target="_blank"') && a.includes('rel="noopener noreferrer"'), a);
      assert.ok(a.includes(`href="${E.LIEN_LONG.replace(/&/g, '&amp;')}"`), 'adresse entière, pas le morceau');
    }
  });

  it('aucun HTML venu de l’écran n’est rendu en balises : un écran piégé reste du texte', () => {
    const h = html(m.VueEcran, { ecran: { ouvert: true, lignes: ['<img src=x onerror=alert(1)>', '<script>x()</script>', 'javascript:alert(1)'], largeur: 30 } });
    assert.ok(!h.includes('<img') && !h.includes('<script'), 'balises échappées');
    assert.ok(h.includes('&lt;img src=x'));
    assert.ok(!/<a\b/.test(h), 'aucun lien');
  });
});
