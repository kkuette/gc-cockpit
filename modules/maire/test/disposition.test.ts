// Recettes de gc-cockpit#61 (onglet Maire : disposition au choix). Données inventées. Préférences : code pur sous node ;
// page : rendu statique (Vite réunit les composants, le cœur est remplacé par fixtures/coeur-factice.tsx).
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ReactElement } from 'react';
import * as R from '../web/reglages.ts';

const stock = (init: Record<string, string> = {}) => {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k), m };
};
const casse = {
  getItem: (): never => {
    throw new Error('refusé');
  },
  setItem: (): never => {
    throw new Error('refusé');
  },
  removeItem: (): never => {
    throw new Error('refusé');
  },
};

describe('maire#61 : disposition retenue', () => {
  it('absente, vide, inconnue ou stockage absent : empilée', () => {
    for (const v of [undefined, '', '  ', 'cote', 'TACHES-GAUCHE', 'taches-gauche '])
      assert.equal(R.lireDisposition(stock(v == null ? {} : { [R.CLE_DISPOSITION]: v })), 'empilee', String(v));
    assert.equal(R.lireDisposition(undefined), 'empilee');
  });

  it('les trois valeurs sont relues telles quelles, la clé est celle du ticket', () => {
    assert.equal(R.CLE_DISPOSITION, 'gc-cockpit.maire.disposition');
    for (const d of R.DISPOSITIONS) {
      const s = stock();
      R.ecrireDisposition(s, d);
      assert.equal(s.m.get(R.CLE_DISPOSITION), d);
      assert.equal(R.lireDisposition(s), d);
    }
    assert.deepEqual([...R.DISPOSITIONS], ['empilee', 'taches-gauche', 'taches-droite']);
  });

  it('un stockage qui refuse : empilée en lecture, rien ne lève en écriture', () => {
    assert.equal(R.lireDisposition(casse), 'empilee');
    assert.doesNotThrow(() => R.ecrireDisposition(casse, 'taches-gauche'));
    assert.doesNotThrow(() => R.ecrireDisposition(undefined, 'taches-gauche'));
  });
});

describe('maire#61 : largeur de la colonne des tâches', () => {
  const PAGE = 1400; // moitié : 700
  const lire = (v?: string, page = PAGE) => R.lireTachesLargeur(stock(v == null ? {} : { [R.CLE_TACHES_LARGEUR]: v }), page);

  it('défaut 360 px : absent, vide, non numérique, stockage absent ou qui refuse', () => {
    assert.equal(R.TACHES.defaut, 360);
    for (const v of [undefined, '', '  ', 'abc', 'NaN']) assert.equal(lire(v), 360, String(v));
    assert.equal(R.lireTachesLargeur(undefined, PAGE), 360);
    assert.equal(R.lireTachesLargeur(casse, PAGE), 360);
  });

  it('bornes comprises : 260 px au moins, la moitié de la page au plus ; au-delà, le défaut (pas la borne)', () => {
    assert.equal(R.CLE_TACHES_LARGEUR, 'gc-cockpit.maire.taches.largeur');
    assert.equal(lire('260'), 260);
    assert.equal(lire('700'), 700);
    assert.equal(lire('259'), 360);
    assert.equal(lire('701'), 360);
    assert.equal(lire('701', 1402), 701, 'la borne suit la page');
    assert.equal(lire('450', 900), 450);
    assert.equal(lire('451', 900), 360);
  });

  it('une valeur tirée est rabattue sur les bornes', () => {
    assert.equal(R.bornerTaches(100, PAGE), 260);
    assert.equal(R.bornerTaches(5000, PAGE), 700);
    assert.equal(R.bornerTaches(400.4, PAGE), 400);
    assert.equal(R.tachesMax(1401), 700);
    assert.equal(R.tachesMax(300), 260, 'jamais sous le minimum');
  });

  it('écrire, relire, effacer ; un stockage qui refuse ne lève pas', () => {
    const s = stock();
    R.ecrireTachesLargeur(s, 420);
    assert.equal(R.lireTachesLargeur(s, PAGE), 420);
    R.effacerTachesLargeur(s);
    assert.equal(s.m.size, 0);
    assert.doesNotThrow(() => R.ecrireTachesLargeur(casse, 420));
    assert.doesNotThrow(() => R.effacerTachesLargeur(casse));
    assert.doesNotThrow(() => R.effacerTachesLargeur(undefined));
  });
});

describe('maire#61 : repli de la colonne', () => {
  it('déplié par défaut ; seule la valeur « 1 » replie ; stockage absent ou qui refuse : déplié', () => {
    assert.equal(R.CLE_TACHES_REPLIE, 'gc-cockpit.maire.taches.replie');
    for (const v of [undefined, '', '0', 'true', 'oui']) assert.equal(R.lireTachesReplie(stock(v == null ? {} : { [R.CLE_TACHES_REPLIE]: v })), false, String(v));
    assert.equal(R.lireTachesReplie(stock({ [R.CLE_TACHES_REPLIE]: '1' })), true);
    assert.equal(R.lireTachesReplie(undefined), false);
    assert.equal(R.lireTachesReplie(casse), false);
  });

  it('écrire replié puis déplié (la clé disparaît) ; un stockage qui refuse ne lève pas', () => {
    const s = stock();
    R.ecrireTachesReplie(s, true);
    assert.equal(R.lireTachesReplie(s), true);
    R.ecrireTachesReplie(s, false);
    assert.equal(s.m.size, 0);
    assert.doesNotThrow(() => R.ecrireTachesReplie(casse, true));
  });
});

describe('maire#61 : « par défaut » rend la page d’un navigateur neuf', () => {
  it('efface les cinq clés du menu, sans toucher à une clé étrangère', () => {
    const s = stock({
      [R.CLE_LARGEUR]: '900',
      [R.CLE_TEXTE]: '15',
      [R.CLE_DISPOSITION]: 'taches-droite',
      [R.CLE_TACHES_LARGEUR]: '400',
      [R.CLE_TACHES_REPLIE]: '1',
      'gc-cockpit.maire.brouillon': 'x',
    });
    R.effacer(s);
    assert.deepEqual([...s.m.keys()], ['gc-cockpit.maire.brouillon']);
    assert.equal(R.lireDisposition(s), 'empilee');
    assert.equal(R.lireTachesLargeur(s, 1400), 360);
    assert.equal(R.lireTachesReplie(s), false);
    assert.doesNotThrow(() => R.effacer(casse));
  });
});

// Rendu de la page : vite est une dépendance du dépôt ; la copie installée du module n'a que ses fichiers, le rendu y est sauté.
const build = await import('vite').then((m) => m.build).catch(() => null);
type Rendu = {
  createElement: (type: unknown, props?: unknown) => ReactElement;
  renderToStaticMarkup: (e: ReactElement) => string;
  onglets: { maire: unknown };
  TourBulle: unknown;
  ListeAgent: unknown;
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
    build: { write: false, minify: false, lib: { entry: ici('./fixtures/entree-page.tsx'), formats: ['es'], fileName: () => 'rendu.js' } },
  });
  const res = Array.isArray(sortie) ? sortie[0] : sortie;
  assert.ok('output' in res, 'bundle de rendu');
  dossier = mkdtempSync(join(tmpdir(), 'maire-disposition-'));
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

const g = globalThis as { __sujets?: Record<string, unknown>; localStorage?: unknown };
const tache = (id: string, etat = 'en_cours') => ({ id, sorte: 'commande', description: `commande ${id}`, etat, debut: 1_000 });
const AVEC = { 'maire.taches': { now: 5_000, taches: [tache('a'), tache('b', 'finie')] } };
// Rend la page avec un stockage de navigateur (prefs) et des sujets ; rien ne reste posé sur globalThis.
const rendre = (prefs?: Record<string, string>, sujets: Record<string, unknown> = AVEC) => {
  g.__sujets = sujets;
  if (prefs) Object.defineProperty(globalThis, 'localStorage', { value: stock(prefs), configurable: true });
  try {
    return m.renderToStaticMarkup(m.createElement(m.onglets.maire));
  } finally {
    delete g.__sujets;
    if (prefs) delete g.localStorage;
  }
};
const pos = (h: string, motif: string) => h.search(motif);

describe('maire#61 : page rendue', { skip: !build }, () => {
  it('sans préférence : la page d’aujourd’hui (classes, ordre, aucune poignée ni bande, aucun style)', () => {
    const h = rendre();
    assert.match(h, /^<section class="page-maire" aria-label="conversation avec le maire"><section class="taches" aria-labelledby="taches-titre">/);
    assert.match(h, /<h2 id="taches-titre" tabindex="-1"><button type="button" aria-expanded="true" aria-controls="taches-liste">Tâches de fond · 1 en cours<\/button><\/h2><ul id="taches-liste">/);
    assert.ok(pos(h, 'class="taches"') < pos(h, 'class="chat"'), 'tâches avant conversation');
    assert.doesNotMatch(h, /taches-poignee|taches-bande|taches cote|--taches-l/);
  });

  it('des préférences de colonne sans disposition choisie ne changent rien à la page', () => {
    const h = rendre({ [R.CLE_TACHES_LARGEUR]: '400', [R.CLE_TACHES_REPLIE]: '1' });
    assert.equal(h, rendre());
  });

  it('empilée choisie : la même page que sans préférence', () => {
    assert.equal(rendre({ [R.CLE_DISPOSITION]: 'empilee' }), rendre());
    assert.equal(rendre({ [R.CLE_DISPOSITION]: 'inconnue' }), rendre());
  });

  it('tâches à gauche : classe, largeur par défaut, section puis poignée puis conversation', () => {
    const h = rendre({ [R.CLE_DISPOSITION]: 'taches-gauche' });
    assert.match(h, /^<section class="page-maire taches-gauche" style="--taches-l:360px" aria-label=/);
    assert.match(h, /<section class="taches cote" aria-labelledby="taches-titre">/);
    assert.ok(pos(h, 'class="taches cote"') < pos(h, 'class="taches-poignee"'));
    assert.ok(pos(h, 'class="taches-poignee"') < pos(h, 'class="chat"'));
    assert.match(h, /role="separator" aria-orientation="vertical" aria-label="largeur des tâches de fond" aria-valuenow="360" aria-valuemin="260" aria-valuemax="720" tabindex="0"/);
  });

  it('tâches à droite : conversation, poignée, section ; la largeur retenue est posée', () => {
    const h = rendre({ [R.CLE_DISPOSITION]: 'taches-droite', [R.CLE_TACHES_LARGEUR]: '420' });
    assert.match(h, /^<section class="page-maire taches-droite" style="--taches-l:420px"/);
    assert.ok(pos(h, 'class="chat"') < pos(h, 'class="taches-poignee"'));
    assert.ok(pos(h, 'class="taches-poignee"') < pos(h, 'class="taches cote"'));
    assert.match(h, /aria-valuenow="420"/);
  });

  it('une largeur stockée hors bornes vaut le défaut', () => {
    assert.match(rendre({ [R.CLE_DISPOSITION]: 'taches-gauche', [R.CLE_TACHES_LARGEUR]: '5000' }), /--taches-l:360px/);
    assert.match(rendre({ [R.CLE_DISPOSITION]: 'taches-gauche', [R.CLE_TACHES_LARGEUR]: '100' }), /--taches-l:360px/);
  });

  it('côte à côte replié : une bande étroite, ni colonne ni poignée, la conversation reste', () => {
    const h = rendre({ [R.CLE_DISPOSITION]: 'taches-gauche', [R.CLE_TACHES_REPLIE]: '1' });
    assert.match(h, /<button type="button" class="taches-bande" aria-expanded="false">Tâches de fond · 1 en cours<\/button>/);
    assert.doesNotMatch(h, /class="taches cote"|taches-poignee|taches-liste/);
    assert.ok(pos(h, 'taches-bande') < pos(h, 'class="chat"'));
    const d = rendre({ [R.CLE_DISPOSITION]: 'taches-droite', [R.CLE_TACHES_REPLIE]: '1' });
    assert.ok(pos(d, 'class="chat"') < pos(d, 'taches-bande'));
  });

  it('en pile, l’état replié enregistré est sans effet : le bloc est ouvert', () => {
    assert.match(rendre({ [R.CLE_TACHES_REPLIE]: '1' }), /aria-expanded="true" aria-controls="taches-liste"/);
  });

  it('aucune tâche de fond : ni colonne, ni poignée, ni bande, quelle que soit la disposition', () => {
    for (const d of R.DISPOSITIONS)
      for (const sujets of [{}, { 'maire.taches': { now: 1, taches: [] } }]) {
        const h = rendre({ [R.CLE_DISPOSITION]: d, [R.CLE_TACHES_REPLIE]: '1' }, sujets);
        assert.doesNotMatch(h, /class="taches|taches-poignee|taches-bande/, d);
        assert.match(h, /class="chat"/);
      }
  });

  it('le menu « Aa » : trois boutons radio libellés, celui du choix coché ; « Empilée » coché sans préférence', () => {
    const coches = (h: string) => [...h.matchAll(/<input type="radio" name="maire-disposition"( checked="")? value="([a-z-]+)"\/>/g)].map((x) => [x[2], !!x[1]]);
    const h = rendre();
    assert.deepEqual(coches(h), [['empilee', true], ['taches-gauche', false], ['taches-droite', false]]);
    assert.match(h, /<legend>disposition<\/legend>/);
    for (const l of ['Empilée', 'Tâches à gauche', 'Tâches à droite']) assert.match(h, new RegExp(`/>${l}</label>`));
    assert.deepEqual(coches(rendre({ [R.CLE_DISPOSITION]: 'taches-droite' })), [['empilee', false], ['taches-gauche', false], ['taches-droite', true]]);
  });

  it('le fil et le texte réglés s’appliquent à la conversation, quelle que soit la disposition', () => {
    for (const d of R.DISPOSITIONS) {
      const h = rendre({ [R.CLE_DISPOSITION]: d, [R.CLE_LARGEUR]: '900', [R.CLE_TEXTE]: '15' });
      assert.match(h, /<div class="chat" style="--maire-texte:15px;--maire-fil:900px">/, d);
    }
  });
});

describe('gc-cockpit#70 : « citer » absent de la conversation d’un sous-agent', { skip: !build }, () => {
  const tour = { n: 1, role: 'assistant', text: 'Fait : relu le module.', tool: false, ts: '2026-11-10T09:00:00Z' };
  it('le fil du maire garde son lien « citer »', () => {
    const h = m.renderToStaticMarkup(m.createElement(m.TourBulle, { t: tour }));
    assert.match(h, /href="#maire\/citer\/Fait/);
  });
  it('la conversation d’un sous-agent : copier et l’heure, pas de lien « citer »', () => {
    const h = m.renderToStaticMarkup(m.createElement(m.ListeAgent, { groupes: [tour] }));
    assert.match(h, /aria-label="actions sur ce message"/);
    assert.match(h, /copier/);
    assert.doesNotMatch(h, /citer/);
  });
});
