// La page et la clé `relance` (gc-cockpit#119, E-7, REQ-006) : sans `relance_permise === true` dans l'état du maire, l'onglet Maire ne rend aucun bouton
// « Relancer » (aucun `class="relance"`), quelle que soit la forme du champ ; avec `true`, il rend le paragraphe de #116 ; le panneau latéral n'en a jamais.
// Rendu statique par le harnais de `reference-101.ts` (Vite, cœur factice). Données inventées. « Non vu dans un navigateur » : le pod n'en a pas.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { ReactElement } from 'react';
import { relancePermise } from '../web/fil.ts';
import { chargerRendu, type Rendu } from './reference-101.ts';

let charge: Awaited<ReturnType<typeof chargerRendu>> = null;
before(async () => {
  charge = await chargerRendu();
});
after(() => charge?.fermer());

const g = globalThis as { __sujets?: Record<string, unknown> };
const etat = (plus: Record<string, unknown> = {}) => ({ sid: 'sid-1', question: null, live: null, error: null, lo: 0, older: false, e: 'e', now: Date.now() / 1000, ...plus });
const rendre = (rendu: Rendu, composant: 'onglet' | 'panneau', plus: Record<string, unknown> = {}): string => {
  g.__sujets = { 'maire.etat': etat(plus) };
  try {
    const type = composant === 'onglet' ? rendu.onglets.maire : rendu.panneau;
    return rendu.renderToStaticMarkup(rendu.createElement(type, composant === 'panneau' ? { replier: undefined } : undefined) as ReactElement);
  } finally {
    delete g.__sujets;
  }
};
const RE_GROUPE = /<p class="relance" role="group" aria-label="relance du maire">/;

describe('maire#119 : `relancePermise` (fonction pure)', () => {
  it('seul `true` permet ; absent, false, texte, nombre, objet : non', () => {
    assert.equal(relancePermise({ relance_permise: true }), true);
    assert.equal(relancePermise({}), false, 'le champ absent veut dire « non permise »');
    for (const v of [false, 'true', 1, 0, null, [], {}, undefined]) assert.equal(relancePermise({ relance_permise: v }), false, JSON.stringify(v));
  });
});

describe('maire#119 : le bouton n’est rendu que clé allumée (rendu statique, E-7)', () => {
  it('champ absent, `false`, `"true"`, `1`, `null` : aucun `class="relance"` dans l’onglet', (t) => {
    if (!charge) return t.skip('vite absent');
    assert.doesNotMatch(rendre(charge.rendu, 'onglet'), /class="relance"/, 'champ absent');
    for (const v of [false, 'true', 1, null, {}]) assert.doesNotMatch(rendre(charge.rendu, 'onglet', { relance_permise: v }), /class="relance"/, JSON.stringify(v));
  });

  it('un état qui porte `relance` (une relance en cours) mais pas `relance_permise` : toujours aucun bouton (jamais « offerte » par défaut)', (t) => {
    if (!charge) return t.skip('vite absent');
    assert.doesNotMatch(rendre(charge.rendu, 'onglet', { relance: { etat: 'demandée', depuis: 1 } }), /class="relance"/);
  });

  it('`relance_permise: true` : le paragraphe de #116 est rendu, une seule fois ; le panneau n’en a jamais', (t) => {
    if (!charge) return t.skip('vite absent');
    const h = rendre(charge.rendu, 'onglet', { relance_permise: true });
    assert.equal(h.split('class="relance"').length - 1, 1);
    assert.match(h, RE_GROUPE);
    assert.doesNotMatch(rendre(charge.rendu, 'panneau', { relance_permise: true }), /class="relance"/);
    assert.doesNotMatch(rendre(charge.rendu, 'panneau'), /class="relance"/);
  });

  it('la page ne pose jamais la clé : aucune source de `web/` n’écrit `relance_permise` (elle le lit seulement)', () => {
    const racine = fileURLToPath(new URL('../web/', import.meta.url));
    for (const f of ['index.tsx', 'fil.ts', 'relance.tsx']) {
      const t = readFileSync(racine + f, 'utf8').replace(/\/\/.*$/gm, '');
      assert.doesNotMatch(t, /relance_permise\s*[:=]\s*true/, f);
      assert.doesNotMatch(t, /cmd\([^)]*relance_permise/, f);
    }
  });
});

// #120 (E-16, REQ-013) : l'état du message d'office n'est montré que clé allumée. Sans `relance_permise === true`, `RelanceMaire` n'est pas monté : un champ
// `prevenu` (que le serveur ne publie pas clé éteinte) n'affiche rien, quelle que soit sa valeur.
describe('maire#120 : `prevenu` n’est rendu que clé allumée (rendu statique, E-16)', () => {
  const PREVENUS: unknown[] = [{ etat: 'prévenu' }, { etat: 'en attente' }, { etat: 'envoi en cours' }, { etat: 'non prévenu', motif: 'délai dépassé' }];

  it('clé éteinte (champ absent, false, "true", 1, null) : aucun mot de l’état, aucun groupe', (t) => {
    if (!charge) return t.skip('vite absent');
    for (const prevenu of PREVENUS) {
      for (const permise of [undefined, false, 'true', 1, null]) {
        const h = rendre(charge.rendu, 'onglet', { prevenu, ...(permise === undefined ? {} : { relance_permise: permise }) });
        assert.doesNotMatch(h, /class="relance"|prévenu|prévenir/, `${JSON.stringify(prevenu)} / ${JSON.stringify(permise)}`);
      }
    }
  });

  it('clé allumée : le même champ s’affiche ; le panneau latéral jamais', (t) => {
    if (!charge) return t.skip('vite absent');
    assert.match(rendre(charge.rendu, 'onglet', { relance_permise: true, prevenu: { etat: 'prévenu' } }), /le maire a été prévenu de la relance/);
    assert.match(rendre(charge.rendu, 'onglet', { relance_permise: true, prevenu: { etat: 'non prévenu', motif: 'délai dépassé' } }), /le maire n’a pas été prévenu \(délai dépassé\)/);
    assert.doesNotMatch(rendre(charge.rendu, 'panneau', { relance_permise: true, prevenu: { etat: 'prévenu' } }), /prévenu/);
  });
});
