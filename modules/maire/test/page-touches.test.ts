// Recettes de gc-cockpit#110, côté page (TS-5, BR-7, BR-8, BR-9, BR-26 à BR-28, OQ-3) : la barre de gestes (trois boutons, leur ordre, leur nom
// accessible, `disabled` selon `gestes`), ce qu'un clic envoie (un nom, rien d'autre), la liste NOMMÉE des écouteurs de touche globaux de la
// page (le menu « + » seul), `toucheClavier` sans combinaison, une touche tenue qui n'envoie qu'une frappe, le champ texte grisé sur un écran
// de forme inconnue. Données inventées. Logique pure : fil.ts sous node ; rendu statique : Vite réunit les composants, le cœur est factice.
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { ReactElement } from 'react';
import { GESTES, NOMS_GESTES as NOMS_SERVEUR } from '../maire.ts';
import { commandeGeste, gestePossible, LIBELLES_GESTES, NOMS_GESTES, toucheClavier, toucheEnvoyee } from '../web/fil.ts';

const ici = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const dossierWeb = ici('../web/');
const sources = readdirSync(dossierWeb)
  .filter((f) => /\.tsx?$/.test(f))
  .map((f) => ({ fichier: `web/${f}`, texte: readFileSync(join(dossierWeb, f), 'utf8') }));
const sansCommentaires = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

// Les écouteurs de touche posés sur la fenêtre ou le document : la seule liste permise (BR-26). Un écouteur nouveau fait échouer l'essai
// tant qu'une revue ne l'ajoute pas ici avec son rôle.
const ECOUTEURS_PERMIS = [{ fichier: 'web/index.tsx', fonction: 'echap', role: 'menu « + » : Échap ferme le menu' }];

describe('maire#110 : la table de la page égale celle du serveur', () => {
  it('mêmes noms, même ordre, mêmes libellés (la barre n’invente rien)', () => {
    assert.deepEqual([...NOMS_GESTES], [...NOMS_SERVEUR]);
    assert.deepEqual([...NOMS_GESTES], ['interrompre', 'fond', 'retour']);
    for (const n of NOMS_GESTES) assert.equal(LIBELLES_GESTES[n], GESTES[n].libelle, n);
  });

  it('un clic envoie un nom : « interrompre » garde sa commande, les deux autres `maire.geste` avec leur seul nom', () => {
    assert.deepEqual(commandeGeste('interrompre'), { commande: 'maire.interrompre', args: {} });
    assert.deepEqual(commandeGeste('fond'), { commande: 'maire.geste', args: { nom: 'fond' } });
    assert.deepEqual(commandeGeste('retour'), { commande: 'maire.geste', args: { nom: 'retour' } });
    for (const n of NOMS_GESTES) {
      const { args } = commandeGeste(n);
      for (const v of Object.values(args)) assert.ok(NOMS_GESTES.includes(v as never), 'jamais une touche ni un texte');
    }
  });

  it('un geste n’est offert que si le serveur le publie ; un serveur d’avant (champ absent) n’en offre aucun', () => {
    for (const n of NOMS_GESTES) {
      assert.equal(gestePossible(undefined, n), false);
      assert.equal(gestePossible([], n), false);
      assert.equal(gestePossible('fond', n), false, 'pas un tableau');
    }
    assert.equal(gestePossible(['fond'], 'fond'), true);
    assert.equal(gestePossible(['fond'], 'retour'), false);
  });
});

describe('maire#110 : aucun raccourci, aucun détournement de touche (BR-26)', () => {
  const trouves = () => {
    const r: { fichier: string; fonction: string; corps: string }[] = [];
    for (const { fichier, texte } of sources) {
      const t = sansCommentaires(texte);
      for (const m of t.matchAll(/(?:window\.|document\.|globalThis\.)?addEventListener\(\s*['"`](keydown|keyup|keypress)['"`]\s*,\s*([A-Za-z_$][\w$]*)/g)) {
        // le corps de la fonction nommée : de sa déclaration à la fin du bloc (accolades équilibrées)
        const decl = new RegExp(`(?:const|let|function)\\s+${m[2]}\\b[^{]*\\{`).exec(t);
        assert.ok(decl, `${fichier} : la fonction ${m[2]} n’est pas déclarée en clair`);
        let profondeur = 1;
        let i = decl.index + decl[0].length;
        const debut = i;
        while (i < t.length && profondeur > 0) {
          profondeur += t[i] === '{' ? 1 : t[i] === '}' ? -1 : 0;
          i++;
        }
        r.push({ fichier, fonction: m[2], corps: t.slice(debut, i) });
      }
    }
    return r;
  };

  it('les écouteurs globaux de touche sont exactement la liste nommée (le menu « + » seul)', () => {
    assert.deepEqual(trouves().map(({ fichier, fonction }) => ({ fichier, fonction })), ECOUTEURS_PERMIS.map(({ fichier, fonction }) => ({ fichier, fonction })));
  });

  it('chacun est sans effet de détournement : ni preventDefault, ni stopPropagation, ni commande, ni geste, ni frappe', () => {
    for (const e of trouves()) {
      assert.doesNotMatch(e.corps, /preventDefault|stopPropagation|stopImmediatePropagation|commande\(|cmd\(|taper|touches|geste|envoyer|interrompre/, `${e.fichier} ${e.fonction}`);
    }
  });

  it('la barre de gestes n’en pose aucun et ne lit aucune touche', () => {
    const g = sansCommentaires(sources.find((s) => s.fichier === 'web/gestes.tsx')?.texte ?? '');
    assert.ok(g.length > 0, 'web/gestes.tsx existe');
    assert.doesNotMatch(g, /addEventListener|onKey(?:Down|Up|Press)|useHotkey|accesskey|accessKey/i);
    assert.doesNotMatch(g, /preventDefault|stopPropagation/);
  });

  // #116 : le bouton « Relancer » est lu par le même essai : `relance.tsx` entre dans les sources de `web/`, la liste NOMMÉE des écouteurs
  // globaux ne change pas (le menu « + » seul), et le bouton n'en pose aucun.
  it('le bouton « Relancer » (#116) n’en pose aucun, ne lit aucune touche et n’a aucun raccourci', () => {
    assert.ok(sources.some((s) => s.fichier === 'web/relance.tsx'), 'web/relance.tsx est parmi les sources lues');
    const g = sansCommentaires(sources.find((s) => s.fichier === 'web/relance.tsx')?.texte ?? '');
    assert.ok(g.length > 0, 'web/relance.tsx existe');
    assert.doesNotMatch(g, /addEventListener|onKey(?:Down|Up|Press)|useHotkey|accesskey|accessKey/i);
    assert.doesNotMatch(g, /preventDefault|stopPropagation/);
    assert.ok(!trouves().some((e) => e.fichier === 'web/relance.tsx'), 'aucun écouteur de touche nommé dans relance.tsx');
  });

  it('`toucheClavier` : aucune combinaison avec Ctrl, Alt ou Méta (Ctrl+C reste « copier »)', () => {
    assert.equal(toucheClavier({ key: 'c', ctrlKey: true }), null);
    assert.equal(toucheClavier({ key: 'C', ctrlKey: true, shiftKey: true }), null);
    assert.equal(toucheClavier({ key: 'c', metaKey: true }), null);
    assert.equal(toucheClavier({ key: 'ArrowUp', altKey: true }), null);
    assert.equal(toucheClavier({ key: 'b', ctrlKey: true }), null, 'jamais C-b par le clavier');
    assert.equal(toucheClavier({ key: 'Escape' }), 'Escape');
    assert.equal(toucheClavier({ key: 'c' }), null, 'une lettre n’est pas une touche nommée');
  });

  it('le `<pre>` de la vue : une touche tenue n’envoie rien de plus, Tab laisse le focus, un bouton garde sa touche', () => {
    const cible = {};
    const evt = (plus: Record<string, unknown>) => {
      let evite = 0;
      return { e: { key: 'Escape', target: cible, currentTarget: cible, preventDefault: () => evite++, ...plus }, evite: () => evite };
    };
    const un = evt({});
    assert.equal(toucheEnvoyee(un.e), 'Escape');
    assert.equal(un.evite(), 1);
    const tenue = evt({ repeat: true });
    assert.equal(toucheEnvoyee(tenue.e), null, 'e.repeat : rien envoyé');
    assert.equal(tenue.evite(), 1, 'la touche reste prise par la vue (pas de défilement de la page)');
    for (const key of ['ArrowDown', 'Enter', ' ']) assert.equal(toucheEnvoyee(evt({ key, repeat: true }).e), null, key);
    const tab = evt({ key: 'Tab' });
    assert.equal(toucheEnvoyee(tab.e), null);
    assert.equal(tab.evite(), 0, 'Tab : jamais un piège au clavier');
    assert.equal(toucheEnvoyee(evt({ key: 'Tab', shiftKey: true }).e), null);
    const lien = evt({ target: {} });
    assert.equal(toucheEnvoyee(lien.e), null, 'un lien ou un bouton garde sa touche');
    assert.equal(lien.evite(), 0);
    const copie = evt({ key: 'c', ctrlKey: true });
    assert.equal(toucheEnvoyee(copie.e), null);
    assert.equal(copie.evite(), 0, 'Ctrl+C n’est pas pris : copier fonctionne');
  });
});

// ── Rendu : la barre et la vue (statique) ────────────────────────────────────────────────────────────────────────
const build = await import('vite').then((m) => m.build).catch(() => null);
type Rendu = {
  createElement: (type: unknown, props?: unknown) => ReactElement;
  renderToStaticMarkup: (e: ReactElement) => string;
  BarreGestes: unknown;
  VueEcran: unknown;
};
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
  dossier = mkdtempSync(join(tmpdir(), 'maire-page-touches-'));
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
const boutons = (h: string) => [...h.matchAll(/<button\b([^>]*)>([\s\S]*?)<\/button>/g)].map(([, attrs, contenu]) => ({ attrs, nom: contenu.replace(/<[^>]*>/g, '').trim(), inactif: /\bdisabled=""/.test(attrs) }));

describe('maire#110 : la barre de gestes (rendu statique)', { skip: !build }, () => {
  it('trois boutons et eux seuls, dans l’ordre, avec leur libellé pour nom accessible, dans un groupe nommé', () => {
    const h = html(m.BarreGestes, { gestes: ['interrompre', 'fond', 'retour'], enFile: 0 });
    assert.match(h, /^<p class="interrompre" role="group" aria-label="gestes du terminal du maire">/);
    const b = boutons(h);
    assert.deepEqual(b.map((x) => x.nom), ['Interrompre', 'Passer en tâche de fond', 'Revenir en arrière']);
    for (const x of b) assert.ok(!/aria-label=/.test(x.attrs), 'le nom accessible est le texte du bouton');
    assert.ok(b.every((x) => !x.inactif));
    assert.ok(!h.includes('interrompre le tour du maire'), 'l’ancien bouton « interrompre » a disparu');
  });

  it('`disabled` selon `gestes` : inactif et non caché ; champ absent (serveur d’avant) = les trois inactifs', () => {
    const etat = (gestes: unknown) => boutons(html(m.BarreGestes, { gestes, enFile: 0 })).map((x) => [x.nom, x.inactif]);
    assert.deepEqual(etat(undefined), [['Interrompre', true], ['Passer en tâche de fond', true], ['Revenir en arrière', true]]);
    assert.deepEqual(etat([]), [['Interrompre', true], ['Passer en tâche de fond', true], ['Revenir en arrière', true]]);
    assert.deepEqual(etat(['retour']), [['Interrompre', true], ['Passer en tâche de fond', true], ['Revenir en arrière', false]]);
    assert.deepEqual(etat(['interrompre', 'fond']), [['Interrompre', false], ['Passer en tâche de fond', false], ['Revenir en arrière', true]]);
  });

  it('au repos : ni confirmation, ni erreur à l’écran', () => {
    const h = html(m.BarreGestes, { gestes: ['interrompre'], enFile: 2 });
    assert.ok(!h.includes('role="alert"') && !h.includes('Confirmer'));
  });
});

describe('maire#110 : la vue de l’écran, forme inconnue (rendu statique)', { skip: !build }, () => {
  const vue = (forme?: string) => html(m.VueEcran, { ecran: { ouvert: true, lignes: ['Une forme', 'nouvelle'], largeur: 20, ...(forme ? { forme } : {}) } });

  it('forme inconnue : le champ texte et « taper » sont grisés, les dix touches restent actives', () => {
    const h = vue('inconnue');
    assert.match(h, /<input[^>]*disabled=""[^>]*aria-label="texte à taper dans le terminal du maire"|<input[^>]*aria-label="texte à taper dans le terminal du maire"[^>]*disabled=""/);
    const b = boutons(h);
    assert.equal(b.find((x) => x.nom === 'taper')?.inactif, true);
    const touches = b.filter((x) => /aria-label=/.test(x.attrs));
    assert.equal(touches.length, 10);
    assert.ok(touches.every((x) => !x.inactif), 'les touches nommées restent permises');
  });

  it('forme reconnue ou absente (serveur d’avant) : le champ texte est actif', () => {
    for (const forme of ['reconnue', undefined]) {
      const h = vue(forme);
      assert.doesNotMatch(h, /<input[^>]*disabled=""/, String(forme));
    }
  });
});
