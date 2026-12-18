// La colonne des maires rendue (#101, WI-8) : AC-003 (EX-001 : groupes, lignes, états, non lus, choisi, noms accessibles), AC-007 (aucun
// envoi depuis la colonne, EX-020), AC-008 (largeur étroite repliée, EX-019, réducteur du repli), AC-004 (l'onglet sans colonne et le
// panneau rendent la référence d'avant #101 octet pour octet ; `maire.css` intact ; sélecteurs de `colonne.css` à classes propres).
// Rendu statique, comme disposition.test.ts : Vite réunit les composants, le cœur est factice (fixtures/coeur-factice.tsx). Pas de DOM :
// le focus réel, les effets et la mise en page à 800 px se constatent sur l'instance d'essai (WI-10). Noms factices seulement.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, afterEach, before, describe, it } from 'node:test';
import type { ReactElement } from 'react';
import type { Envois } from '../web/envois.ts';
import { REPLIE_INITIAL, reduireReplie } from '../web/lignes.ts';
import { avecMaire, type ListeMaires } from '../web/roster.ts';
import { capturerReference101, chargerRendu, sansBarre, sansRelance, type Rendu } from './reference-101.ts';

type RenduColonne = Rendu & { ColonneMaires: unknown; envois: Envois };
// Chargé avant la déclaration des suites : `skip` se juge à la déclaration. Copie installée du module (vite absent) : rendu sauté.
const charge = await chargerRendu();
after(() => charge?.fermer());

const g = globalThis as { __sujets?: Record<string, unknown> };
const etat = (erreur: string) => ({ sid: null, question: null, live: null, error: erreur, lo: 0, older: false, e: 'e', now: 1 });

// EX-001 : `projet-a` : maire-1 travaille (2 tâches), maire-2 attend une question (3 non lus) ; `projet-b` : maire-3 au repos depuis 2 h.
const DEPUIS = 7_200;
const maintenant = () => Math.floor(Date.now() / 1000);
const ex001 = (dernier: number): ListeMaires => ({
  projets: [
    {
      id: 'projet-a',
      nom: 'Projet A',
      maires: [
        { id: 'projet-a/maire-1', maire: 'maire-1', attend: false, travaille: true, taches: 2, activite: { genre: 'travail', texte: 'relit le plan' }, messages: { e: 'e1', n: 4 } },
        {
          id: 'projet-a/maire-2',
          maire: 'maire-2',
          attend: true,
          travaille: false,
          taches: 0,
          activite: { genre: 'question', texte: 'option A ou B pour le déploiement ?' },
          messages: { e: 'e1', n: 5 },
        },
      ],
    },
    { id: 'projet-b', nom: 'Projet B', maires: [{ id: 'projet-b/maire-3', maire: 'maire-3', attend: false, travaille: false, taches: 0, dernier, messages: { e: 'e1', n: 1 } }] },
  ],
});
// maire-2 : dernier vu à 2 sur 5 publiés = 3 non lus ; maire-1 est choisi (0 non lu, page visible) ; maire-3 n'a rien d'écrit (resynchronisé : 0).
const VUS = { 'gc-cockpit.maire.vus:projet-a/maire-2': JSON.stringify({ e: 'e1', n: 2 }) };

function rendreColonne(liste: ListeMaires | null, id: string | null, etroit: boolean, vus: Record<string, string> = VUS): string {
  assert.ok(charge, 'bundle de rendu');
  const rendu = charge.rendu as RenduColonne;
  const m = new Map(Object.entries(vus));
  const stockage = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) };
  Object.defineProperty(globalThis, 'localStorage', { value: stockage, configurable: true });
  try {
    return rendu.renderToStaticMarkup(rendu.createElement(rendu.ColonneMaires, { liste, id, etroit }));
  } finally {
    delete (globalThis as { localStorage?: unknown }).localStorage;
  }
}
const compter = (html: string, motif: RegExp): number => (html.match(motif) ?? []).length;
// Les ids cités par un `aria-describedby` doivent exister dans le balisage.
const decrits = (html: string): string[] => [...html.matchAll(/aria-describedby="([^"]*)"/g)].flatMap((m) => m[1].split(' ').filter((x) => x !== ''));

describe('colonne : EX-001 rendu (AC-003)', { skip: !charge && 'vite absent' }, () => {
  let html = '';
  before(() => {
    html = rendreColonne(ex001(maintenant() - DEPUIS), 'projet-a/maire-1', false);
  });

  it('une navigation « maires », deux groupes dans l’ordre de la liste, un titre par projet', () => {
    assert.match(html, /^<nav class="col-maires" aria-label="maires">/);
    assert.equal(compter(html, /role="group"/g), 2);
    assert.equal(compter(html, /<h3 /g), 2);
    const place = ['Projet A', 'maire-1', 'maire-2', 'Projet B', 'maire-3'].map((x) => html.indexOf(x));
    assert.ok(place.every((i) => i >= 0), `tout est rendu : ${place}`);
    assert.deepEqual([...place].sort((a, b) => a - b), place, 'ordre : projet-a (maire-1, maire-2) puis projet-b (maire-3)');
  });

  it('une ligne par maire : radio, initiale, état en signe ET en mot', () => {
    assert.equal(compter(html, /<input type="radio"/g), 3);
    assert.equal(compter(html, /<li\b/g), 3);
    assert.equal(compter(html, /<span class="col-av" aria-hidden="true">M<\/span>/g), 3, 'l’initiale de chacun');
    assert.match(html, /<span class="col-etat travaille">⟳ travaille<\/span>/);
    assert.match(html, /<span class="col-etat attend">● attend ta réponse<\/span>/);
    assert.match(html, /<span class="col-etat repos">○ au repos<\/span>/);
  });

  it('une ligne « en ce moment » par maire : travail, question, dernier message', () => {
    assert.equal(compter(html, /<span class="col-sous"/g), 3);
    assert.match(html, /En ce moment : relit le plan/);
    assert.match(html, /Question : option A ou B pour le déploiement \?/);
    assert.match(html, /Dernier message il y a 2 h/);
  });

  it('« 2 tâches de fond » et « 3 non lus » aux seules lignes concernées', () => {
    assert.equal(compter(html, /2 tâches de fond/g), 1);
    assert.equal(compter(html, /3 non lus/g), 1);
    assert.equal(compter(html, /<span class="nl"/g), 1, 'un seul compteur de non lus : le choisi vaut 0, maire-3 n’a rien de nouveau');
    assert.ok(html.indexOf('3 non lus') > html.indexOf('maire-2') && html.indexOf('3 non lus') < html.indexOf('Projet B'), 'les non lus sont à la ligne de maire-2');
    assert.equal(compter(html, /tâche de fond|tâches de fond/g), 1);
  });

  it('le projet où un maire attend le dit, en signe et en mot', () => {
    assert.match(html, /<span class="sr"> un maire attend une réponse<\/span>/);
    assert.equal(compter(html, /un maire attend une réponse/g), 1, 'projet-b n’a personne qui attend');
  });

  it('maire-1 est coché et surligné, et lui seul', () => {
    assert.equal(compter(html, /\bchecked\b/g), 1);
    assert.match(html, /<input type="radio" [^>]*name="maire-colonne" checked="" value="projet-a\/maire-1"\/>/);
    assert.equal(compter(html, /<li class="choisi"/g), 1);
    assert.match(html, /<li class="choisi"><label class="col-ligne"><input type="radio" [^>]*checked="" value="projet-a\/maire-1"\/>/);
  });

  it('noms accessibles « <maire> · <projet> — <état> » et descriptions qui existent', () => {
    assert.match(html, /aria-label="maire-1 · Projet A — travaille"/);
    assert.match(html, /aria-label="maire-2 · Projet A — attend ta réponse"/);
    assert.match(html, /aria-label="maire-3 · Projet B — au repos"/);
    const ids = decrits(html);
    assert.ok(ids.length >= 5, `descriptions : ${ids}`);
    for (const id of ids) assert.equal(compter(html, new RegExp(`\\bid="${id}"`, 'g')), 1, `#${id} existe une fois`);
    for (const m of ['projet-a.maire-1', 'projet-a.maire-2', 'projet-b.maire-3']) assert.ok(ids.includes(`col-${m}-sous`), `la ligne de ${m} est décrite par sa ligne « en ce moment »`);
  });

  it('pas de repli en largeur normale : ni bouton ni phrase de résumé', () => {
    assert.doesNotMatch(html, /<button|col-repli|col-resume|aria-expanded|col-etroite/);
  });

  it('le choisi suit `id` : maire-3 choisi, c’est lui le coché', () => {
    const h = rendreColonne(ex001(maintenant() - DEPUIS), 'projet-b/maire-3', false);
    assert.match(h, /<li class="choisi"><label class="col-ligne"><input type="radio" [^>]*checked="" value="projet-b\/maire-3"\/>/);
    assert.equal(compter(h, /<li class="choisi"/g), 1);
  });

  it('un seul maire, ou aucune liste : rien du tout', () => {
    assert.equal(rendreColonne(null, null, false), '');
    const un: ListeMaires = { projets: [{ id: 'projet-a', nom: 'Projet A', maires: [{ id: 'projet-a/maire-1', maire: 'maire-1', attend: false, travaille: false, taches: 0 }] }] };
    assert.equal(rendreColonne(un, 'projet-a/maire-1', false), '');
    assert.equal(rendreColonne(un, 'projet-a/maire-1', true), '');
  });
});

describe('colonne : aucun envoi (AC-007, EX-020, BR-022)', { skip: !charge && 'vite absent' }, () => {
  it('ni formulaire, ni zone de texte, ni commande, ni « tous » : que des radios', () => {
    const html = rendreColonne(ex001(maintenant() - DEPUIS), 'projet-a/maire-1', false);
    assert.doesNotMatch(html, /<form|<textarea|<button|<select|contenteditable/i);
    assert.equal(compter(html, /<input /g), 3);
    assert.equal(compter(html, /<input type="radio"/g), 3, 'tout <input> est un radio');
    assert.doesNotMatch(html, /type="(submit|text|button|hidden)"/);
    assert.doesNotMatch(html, /\btous\b|toutes les|\benvoyer\b|interrompre/i);
  });

  it('en largeur étroite, le seul bouton est celui du repli, de type button', () => {
    const html = rendreColonne(ex001(maintenant() - DEPUIS), 'projet-a/maire-1', true);
    assert.equal(compter(html, /<button/g), 1);
    assert.match(html, /<button type="button" class="col-changer"/);
    assert.doesNotMatch(html, /<form|<textarea|<select/i);
  });

  it('un message part vers le choisi, avec son identité, et un argument ne choisit pas un autre maire', () => {
    assert.deepEqual(avecMaire('projet-a/maire-2', { message: 'x' }), { message: 'x', maire: 'projet-a/maire-2' });
    assert.deepEqual(avecMaire('projet-b/maire-3', { message: 'x', maire: 'projet-a/maire-1' }), { message: 'x', maire: 'projet-b/maire-3' });
    assert.deepEqual(avecMaire(null, { message: 'x' }), { message: 'x' }, 'sans choisi : la trame d’avant');
  });

  // Recette 1 de #93 : voir `serveur/test/preuves-des-modules.test.ts` (#118 : lire le cœur n'est pas permis dans un essai de module).
});

describe('colonne : largeur étroite repliée (AC-008, EX-019)', { skip: !charge && 'vite absent' }, () => {
  const attente = (): ListeMaires => {
    const l = ex001(maintenant() - DEPUIS);
    l.projets[1].maires[0].attend = true; // maire-3 attend une réponse
    l.projets[0].maires[1].attend = false; // maire-2 n'attend plus
    return l;
  };
  // EX-019 : `maire-2` choisi ; `maire-3` attend.
  let html = '';
  before(() => {
    html = rendreColonne(attente(), 'projet-a/maire-2', true, {});
  });

  it('la seule ligne du choisi est montrée, dans son groupe', () => {
    assert.match(html, /^<nav class="col-maires col-etroite" aria-label="maires">/);
    assert.equal(compter(html, /<input type="radio"/g), 1);
    assert.match(html, /checked="" value="projet-a\/maire-2"/);
    assert.doesNotMatch(html, /value="projet-a\/maire-1"|value="projet-b\/maire-3"/);
    assert.equal(compter(html, /role="group"/g), 1, 'le groupe du projet-b, sans ligne, n’est pas rendu');
    assert.doesNotMatch(html, /Projet B/);
  });

  it('le bouton « Changer de maire » est replié et commande la liste', () => {
    assert.match(html, /<button type="button" class="col-changer" aria-expanded="false" aria-controls="col-maires-liste">Changer de maire<\/button>/);
    assert.equal(compter(html, /\bid="col-maires-liste"/g), 1);
  });

  it('la phrase de résumé dit en mots qu’un autre maire attend', () => {
    assert.match(html, /<span class="col-resume">1 autre maire attend ta réponse<\/span>/);
  });

  it('le résumé ajoute les non lus ailleurs, et disparaît quand il n’y a rien à dire', () => {
    const l = attente();
    const h = rendreColonne(l, 'projet-a/maire-2', true, { 'gc-cockpit.maire.vus:projet-a/maire-1': JSON.stringify({ e: 'e1', n: 1 }) });
    assert.match(h, /<span class="col-resume">1 autre maire attend ta réponse · 3 non lus ailleurs<\/span>/);
    l.projets[1].maires[0].attend = false;
    const calme = rendreColonne(l, 'projet-a/maire-2', true, {});
    assert.doesNotMatch(calme, /col-resume/);
    assert.match(calme, /aria-expanded="false"/);
  });

  it('réducteur : choisir et Échap replient, Échap rend le focus au bouton, ouvrir ne le déplace pas', () => {
    const ouvert = reduireReplie(REPLIE_INITIAL, 'ouvrir');
    assert.deepEqual(ouvert, { ouvert: true, focus: null });
    assert.deepEqual(reduireReplie(ouvert, 'choisir'), { ouvert: false, focus: 'bouton' });
    assert.deepEqual(reduireReplie(ouvert, 'echap'), { ouvert: false, focus: 'bouton' });
    assert.deepEqual(reduireReplie(REPLIE_INITIAL, 'echap'), { ouvert: false, focus: null }, 'Échap sur une liste déjà repliée ne fait rien');
  });
});

describe('colonne : l’onglet sans colonne est la référence d’avant #101 (AC-004, BR-003, BR-004)', { skip: !charge && 'vite absent' }, () => {
  interface Fixture {
    maire_css: { sha256: string; octets: number };
    rendus: Record<string, { html: string; stockage: string[] }>;
  }
  const brut = readFileSync(new URL('./fixtures/reference-101.json', import.meta.url), 'utf8');

  // #119 : clé `relance` ÉTEINTE (état sans `relance_permise`), seule l'exception de #110 (`sansBarre`) reste ; clé ALLUMÉE, l'exception de #116 revient.
  it('clé éteinte — config d’avant `projets`, un seul maire et panneau : balisage et clés de stockage égaux à reference-101.json, octet pour octet, hors la barre (#110) seule', () => {
    assert.ok(charge);
    const fixture = JSON.parse(brut) as Fixture;
    const maintenantRef = JSON.parse(JSON.stringify(capturerReference101(charge.rendu))) as Fixture;
    assert.deepEqual(Object.keys(maintenantRef.rendus), Object.keys(fixture.rendus));
    for (const nom of Object.keys(fixture.rendus)) {
      // #110 : seule exception, la barre de gestes d'aujourd'hui et le bouton « interrompre » d'avant qu'elle remplace (`sansBarre`, un par rendu)
      const a = sansBarre(fixture.rendus[nom].html, 'avant');
      const n = sansBarre(maintenantRef.rendus[nom].html, 'maintenant');
      assert.deepEqual([a.retraits, n.retraits], [1, 1], `${nom} : la barre remplace le bouton, un pour un`);
      assert.equal(sansRelance(n.html).retraits, 0, `${nom} : clé éteinte, aucun bouton « Relancer » (#119)`);
      assert.equal(n.html, a.html, `${nom} : balisage`);
      assert.deepEqual(maintenantRef.rendus[nom].stockage, fixture.rendus[nom].stockage, `${nom} : mêmes clés de stockage touchées`);
    }
    assert.equal(maintenantRef.maire_css.sha256, fixture.maire_css.sha256, 'maire.css : empreinte');
    assert.equal(maintenantRef.maire_css.octets, fixture.maire_css.octets, 'maire.css : taille');
    // l'objet entier, octet pour octet, une fois la seule exception retirée de chaque côté (#110) ; la fixture n'est pas régénérée
    for (const nom of Object.keys(fixture.rendus)) {
      maintenantRef.rendus[nom].html = sansBarre(maintenantRef.rendus[nom].html, 'maintenant').html;
      fixture.rendus[nom].html = sansBarre(fixture.rendus[nom].html, 'avant').html;
    }
    assert.equal(JSON.stringify(maintenantRef, null, 2), JSON.stringify(fixture, null, 2));
  });

  it('clé allumée — mêmes rendus, avec le bouton « Relancer » (#116) en plus : un par rendu d’onglet, aucun au panneau', () => {
    assert.ok(charge);
    const fixture = JSON.parse(brut) as Fixture;
    const maintenantRef = JSON.parse(JSON.stringify(capturerReference101(charge.rendu, { relancePermise: true }))) as Fixture;
    for (const nom of Object.keys(fixture.rendus)) {
      const a = sansBarre(fixture.rendus[nom].html, 'avant');
      const r = sansRelance(sansBarre(maintenantRef.rendus[nom].html, 'maintenant').html);
      assert.equal(r.retraits, nom.startsWith('c-') ? 0 : 1, `${nom} : un bouton « Relancer » par rendu d’onglet, aucun dans le panneau`);
      assert.equal(r.html, a.html, `${nom} : balisage`);
      assert.deepEqual(maintenantRef.rendus[nom].stockage, fixture.rendus[nom].stockage, `${nom} : mêmes clés de stockage touchées`);
    }
  });

  it('sans colonne : ni enveloppe `maires-page`, ni colonne, ni clé `vus` (le panneau et l’onglet d’avant ne lisent ni n’écrivent les non lus)', () => {
    const { rendus } = JSON.parse(brut) as Fixture;
    for (const [nom, r] of Object.entries(rendus)) {
      assert.doesNotMatch(r.html, /maires-page|col-maires/, nom);
      assert.ok(!r.stockage.some((k) => k.includes('maire.vus')), `${nom} : ${r.stockage}`);
    }
  });

  it('à trois maires, l’onglet rend l’enveloppe et la colonne, plus de sélecteur dans le chat ; le panneau garde le sien', () => {
    assert.ok(charge);
    const { rendu } = charge;
    const liste = ex001(maintenant() - DEPUIS);
    const sujets = {
      'maire.maires': liste,
      'maire.etat.projet-a.maire-1': etat('fil de maire-1'),
      'maire.etat.projet-a.maire-2': etat('fil de maire-2'),
      'maire.etat.projet-b.maire-3': etat('fil de maire-3'),
    };
    const rendre = (type: unknown, props?: unknown): string => {
      g.__sujets = sujets;
      try {
        return rendu.renderToStaticMarkup(rendu.createElement(type, props) as ReactElement);
      } finally {
        delete g.__sujets;
      }
    };
    const onglet = rendre(rendu.onglets.maire);
    assert.match(onglet, /<div class="maires-page"><nav class="col-maires"/);
    assert.doesNotMatch(onglet, /name="maire-choisi"|<nav class="maires"/);
    const panneau = rendre(rendu.panneau, {});
    assert.match(panneau, /<nav class="maires" aria-label="maires">/);
    assert.doesNotMatch(panneau, /maires-page|col-maires/);
  });

  it('colonne.css : chaque règle commence par .maires-page ou .col-maires (aucune règle du cockpit n’est visée)', () => {
    const css = readFileSync(new URL('../web/colonne.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const selecteurs: string[] = [];
    // Règles à plat et règles sous @media : on lit chaque « sélecteurs { … } », en entrant dans les blocs @.
    const re = /([^{}]+)\{|\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(css))) {
      const tete = m[1]?.trim();
      if (!tete || tete.startsWith('@')) continue;
      for (const s of tete.split(',')) selecteurs.push(s.trim());
    }
    assert.ok(selecteurs.length >= 20, `règles lues : ${selecteurs.length}`);
    for (const s of selecteurs) assert.match(s, /^\.(maires-page|col-maires)\b/, s);
  });
});

// ── Un envoi échoué, dit par la colonne (#105) ──────────────────────────────────────────────────────
// Le bundle de rendu porte SA copie du magasin d'envois (exportée par entree-page.tsx) : c'est elle qu'on garnit. Ce `describe` vient
// APRÈS celui des références (revue du plan, remarque 2) et chaque essai remet le magasin à vide (`afterEach`, `taille() === 0`), pour
// ne rien laisser dans le bundle partagé du fichier. Aucune minuterie réelle : seuls des envois « en file » ou rejetés sont lancés.
describe('colonne : « envoi échoué » (#105, AC-4, BR-9, BR-10, BR-14, BR-16 h)', { skip: !charge && 'vite absent' }, () => {
  const M1 = 'projet-a/maire-1';
  const M2 = 'projet-a/maire-2';
  const M3 = 'projet-b/maire-3';
  const jusqua = async (cond: () => boolean, max = 50) => {
    for (let i = 0; i < max && !cond(); i++) await new Promise((r) => setImmediate(r));
    assert.ok(cond(), 'état attendu non atteint');
  };
  const magasin = (): Envois => (charge?.rendu as RenduColonne).envois;
  const enVol: { cle: string; fin: () => void }[] = [];
  const touches = new Set<string>();
  const base = { lot: [], apres: 0, args: {} };
  // Un envoi qui échoue chez `cle` (texte rendu en attente : le stockage du processus d'essai n'existe pas).
  const echouer = async (cle: string, message: string) => {
    touches.add(cle);
    magasin().envoyer(cle, { ...base, cmd: () => Promise.reject(new Error(message)), texte: `texte de ${cle}`, bulle: true });
    await jusqua(() => magasin().lire(cle).erreur === message);
  };
  // Un envoi encore en vol chez `cle` : sa bulle « envoi… » est rendue tant qu'il n'est pas réglé.
  const laisserEnVol = (cle: string) => {
    touches.add(cle);
    let fin!: () => void;
    const attente = new Promise<unknown>((r) => (fin = () => r({ status: 'en_file' })));
    magasin().envoyer(cle, { ...base, cmd: () => attente, texte: `en vol chez ${cle}`, bulle: true });
    enVol.push({ cle, fin });
  };
  afterEach(async () => {
    // Règle les envois en vol (« en file » : la bulle part sans minuterie), efface l'erreur par un envoi réussi, rend le texte en attente,
    // revient sur la conversation : le magasin du bundle est vide.
    for (const v of enVol.splice(0)) v.fin();
    for (const cle of touches) {
      magasin().envoyer(cle, { ...base, cmd: () => Promise.resolve({ status: 'en_file' }), texte: '', bulle: false });
      await jusqua(() => magasin().lire(cle).erreur === null && magasin().lire(cle).bulles.length === 0);
      magasin().prendre(cle);
      magasin().monter(cle)();
    }
    touches.clear();
    assert.equal(magasin().taille(), 0, 'le magasin du bundle est vide entre deux essais');
  });
  // La ligne (<li>…</li>) d'un maire dans le balisage de la colonne.
  const ligne = (html: string, id: string): string => {
    const i = html.indexOf(`value="${id}"`);
    assert.ok(i >= 0, `ligne de ${id}`);
    const debut = html.lastIndexOf('<li', i);
    return html.slice(debut, html.indexOf('</li>', i));
  };
  const liste = () => ex001(maintenant() - DEPUIS);

  it('témoin : le rendu voit l’état garni dans le bundle (et seulement lui)', async () => {
    assert.equal(magasin().lire(M2).erreur, null);
    await echouer(M2, 'échec factice');
    assert.equal(magasin().echecs().has(M2), true);
    assert.match(rendreColonne(liste(), M1, false), /envoi échoué/);
  });

  it('(b) la ligne du maire en échec le dit en mot, par son nom accessible et par sa description ; les autres non', async () => {
    await echouer(M2, 'échec factice');
    const html = rendreColonne(liste(), M1, false);
    const l2 = ligne(html, M2);
    assert.match(l2, /<span class="col-cpt">.*<span class="echec" id="col-projet-a\.maire-2-echec">envoi échoué<\/span>.*<\/span>/s);
    assert.match(l2, /aria-label="maire-2 · Projet A — attend ta réponse — envoi échoué"/);
    const decrit = /aria-describedby="([^"]*)"/.exec(l2)?.[1].split(' ') ?? [];
    assert.ok(decrit.includes('col-projet-a.maire-2-echec'), `décrit par : ${decrit}`);
    assert.equal(compter(html, /\bid="col-projet-a\.maire-2-echec"/g), 1, 'l’id cité existe une fois');
    for (const id of [M1, M3]) assert.doesNotMatch(ligne(html, id), /envoi échoué|echec/, id);
    assert.equal(compter(html, /<span class="echec"/g), 1);
  });

  it('(b) revenu sur le maire : choisi, sa ligne n’a plus le signal', async () => {
    await echouer(M2, 'échec factice');
    const html = rendreColonne(liste(), M2, false);
    assert.doesNotMatch(html, /envoi échoué|class="echec"|maire-2-echec/);
    assert.match(ligne(html, M2), /aria-label="maire-2 · Projet A — attend ta réponse"/);
  });

  it('deux maires en échec : deux lignes, et la ligne qui n’a que des non lus garde sa forme', async () => {
    await echouer(M2, 'échec 2');
    await echouer(M3, 'échec 3');
    const html = rendreColonne(liste(), M1, false);
    assert.equal(compter(html, /<span class="echec"/g), 2);
    assert.match(ligne(html, M3), /aria-label="maire-3 · Projet B — au repos — envoi échoué"/);
    assert.match(ligne(html, M3), /<span class="col-cpt"><span class="echec" id="col-projet-b\.maire-3-echec">envoi échoué<\/span><\/span>/, 'sans tâches ni non lus, le compteur ne porte que le mot');
    assert.match(ligne(html, M2), /<span class="nl" id="col-projet-a\.maire-2-nl">3 non lus<\/span><span class="echec"/, 'avec des non lus, le mot vient après');
    for (const id of ['projet-a.maire-2', 'projet-b.maire-3']) {
      const attendu = `col-${id}-echec`;
      assert.equal(compter(html, new RegExp(`\\bid="${attendu}"`, 'g')), 1);
    }
  });

  it('un envoi en vol ou réussi n’est pas un échec : aucun signal de colonne', async () => {
    laisserEnVol(M2);
    const html = rendreColonne(liste(), M1, false);
    assert.doesNotMatch(html, /envoi échoué|class="echec"/);
  });

  it('en largeur étroite repliée, la phrase dit « 1 autre maire : envoi échoué »', async () => {
    await echouer(M3, 'échec factice');
    const l = liste();
    l.projets[0].maires[1].attend = false; // personne n'attend : la phrase ne porte que l'échec
    const html = rendreColonne(l, M1, true, {});
    assert.match(html, /<span class="col-resume">1 autre maire : envoi échoué<\/span>/);
    await echouer(M2, 'échec 2');
    assert.match(rendreColonne(l, M1, true, {}), /<span class="col-resume">2 autres maires : envoi échoué<\/span>/);
    assert.match(rendreColonne(l, M3, true, {}), /<span class="col-resume">1 autre maire : envoi échoué<\/span>/, 'le choisi ne compte pas : maire-3 choisi, il ne reste que maire-2');
  });

  it('(h) aucun envoi depuis la colonne, ligne en échec comprise : ni formulaire, ni zone de texte, ni bouton autre que le repli', async () => {
    await echouer(M2, 'échec factice');
    const large = rendreColonne(liste(), M1, false);
    assert.doesNotMatch(large, /<form|<textarea|<button|<select|contenteditable/i);
    assert.equal(compter(large, /<input /g), 3);
    assert.equal(compter(large, /<input type="radio"/g), 3);
    assert.doesNotMatch(large, /type="(submit|text|button|hidden)"/);
    assert.doesNotMatch(large, /\btous\b|toutes les|\benvoyer\b|interrompre|renvoyer|réessayer/i);
    const etroit = rendreColonne(liste(), M3, true, {});
    assert.equal(compter(etroit, /<button/g), 1);
    assert.match(etroit, /<button type="button" class="col-changer"/);
  });

  it('la conversation (onglet à trois maires) rend le bandeau d’échec et la bulle « envoi… » du maire choisi, et la colonne le signal de l’autre', async () => {
    const sujets = {
      'maire.maires': liste(),
      'maire.etat.projet-a.maire-1': etat('fil de maire-1'),
      'maire.etat.projet-a.maire-2': etat('fil de maire-2'),
      'maire.etat.projet-b.maire-3': etat('fil de maire-3'),
    };
    const rendre = (): string => {
      assert.ok(charge);
      const { rendu } = charge;
      g.__sujets = sujets;
      try {
        return rendu.renderToStaticMarkup(rendu.createElement(rendu.onglets.maire) as ReactElement);
      } finally {
        delete g.__sujets;
      }
    };
    // Le maire choisi par la page est celui que le bundle a retenu (le premier de la liste tant que rien n'est choisi).
    const choisi = /<li class="choisi"[^>]*><label class="col-ligne"><input type="radio" [^>]*value="([^"]+)"/.exec(rendre())?.[1];
    assert.equal(choisi, M1, 'le maire choisi du bundle');
    await echouer(M1, 'échec du maire choisi');
    laisserEnVol(M1);
    await echouer(M2, 'échec de l’autre');
    const html = rendre();
    assert.match(html, /<p class="down">⚠ échec du maire choisi<\/p>/, 'le bandeau de la conversation affichée');
    assert.doesNotMatch(html, /échec de l’autre/, 'l’erreur de l’autre maire n’est pas dans cette conversation');
    assert.match(html, /<div class="tour toi optimiste"><p class="tete">toi · envoi…<\/p>/, 'la bulle encore en vol');
    assert.match(html, /en vol chez projet-a\/maire-1/);
    assert.doesNotMatch(html, /texte de projet-a\/maire-2/, 'la bulle de l’autre maire n’est pas ici');
    assert.match(ligne(html, M2), /<span class="echec" id="col-projet-a\.maire-2-echec">envoi échoué<\/span>/);
    assert.doesNotMatch(ligne(html, M1), /class="echec"/, 'le choisi est sous les yeux');
  });
});

// ── « remis » rendu (#106, WI-3 : BR-17, BR-18, BR-22 ; AC-6, AC-7 ; C-3) ───────────────────────────
// Après les `describe` des références, comme #105 : le magasin du bundle est vidé en `afterEach` (`taille() === 0`). Le magasin du bundle
// pose ses minuteries par `setTimeout` : l'essai les capture (aucune minuterie réelle ne reste, aucune attente de 150 s) et les déclenche
// lui-même. Pas de DOM : l'ordre réel des effets (F-1, F-2) et la lecture du nom accessible par un lecteur d'écran se constatent au navigateur.
describe('page : « remis » et « issue inconnue » rendus en mots (#106, AC-6, AC-7, BR-17, BR-18, C-3)', { skip: !charge && 'vite absent' }, () => {
  const M1 = 'projet-a/maire-1';
  const magasin = (): Envois => (charge?.rendu as RenduColonne).envois;
  const jusqua = async (cond: () => boolean, max = 50) => {
    for (let i = 0; i < max && !cond(); i++) await new Promise((r) => setImmediate(r));
    assert.ok(cond(), 'état attendu non atteint');
  };
  const sujets = () => ({
    'maire.maires': ex001(maintenant() - DEPUIS),
    'maire.etat.projet-a.maire-1': etat('fil de maire-1'),
    'maire.etat.projet-a.maire-2': etat('fil de maire-2'),
    'maire.etat.projet-b.maire-3': etat('fil de maire-3'),
  });
  const rendre = (): string => {
    assert.ok(charge);
    const { rendu } = charge;
    g.__sujets = sujets();
    try {
      return rendu.renderToStaticMarkup(rendu.createElement(rendu.onglets.maire) as ReactElement);
    } finally {
      delete g.__sujets;
    }
  };
  type Rappel = { f: () => void; ms: number };
  const nativeSetTimeout = globalThis.setTimeout;
  let rappels: Rappel[] = [];
  const declencher = (ms: number) => {
    const faits = rappels.filter((r) => r.ms === ms);
    rappels = rappels.filter((r) => r.ms !== ms);
    for (const r of faits) r.f();
  };
  afterEach(() => {
    globalThis.setTimeout = nativeSetTimeout;
    rappels = [];
    assert.equal(magasin().taille(), 0, 'le magasin du bundle est vide entre deux essais');
  });

  it('la bulle dit « remis » en mot, avec le nom accessible « remis, livraison en cours » (jamais « remis à Gas City »), puis « issue inconnue » en mots, puis « reçu ✓ »', async () => {
    globalThis.setTimeout = ((f: () => void, ms: number) => void rappels.push({ f, ms })) as unknown as typeof setTimeout;
    let suivi = '';
    magasin().envoyer(M1, {
      cmd: (_nom, args) => {
        suivi = (args as { suivi: string }).suivi;
        return Promise.resolve({ status: 'remis', id: suivi });
      },
      texte: 'envoi lent factice',
      lot: [],
      bulle: true,
      apres: 0,
      args: { message: 'envoi lent factice' },
    });
    const bulle = () => magasin().lire(M1).bulles[0]?.etat;
    await jusqua(() => bulle() === 'remis');
    assert.match(suivi, /^[0-9a-f]{8}$/);
    let html = rendre();
    assert.match(html, /<p class="tete">toi · <span role="img" aria-label="remis, livraison en cours">remis<\/span><\/p>/, 'état « remis » en mot, nom accessible posé');
    assert.doesNotMatch(html, /remis à Gas City/);
    assert.match(html, /envoi lent factice/, 'le texte reste visible dans la bulle');
    assert.doesNotMatch(html, /envoi échoué/, 'un envoi remis n’est pas un échec : aucun signal de colonne');
    assert.doesNotMatch(html, /class="echec"/);

    declencher(150_000); // BORNE_SUIVI_MS, sans issue
    assert.equal(bulle(), 'issue inconnue');
    html = rendre();
    assert.match(html, /<p class="tete">toi · remis, issue inconnue : vérifie le terminal du maire<\/p>/, '« issue inconnue » dite en mots');
    assert.doesNotMatch(html, /envoi échoué/, 'jamais un échec');

    magasin().issues(M1, [{ id: suivi, etat: 'livre' }]); // l'issue tardive : « reçu ✓ »
    assert.equal(bulle(), 'reçu ✓');
    assert.match(rendre(), /<p class="tete">toi · reçu ✓<\/p>/);
    declencher(60_000);
    declencher(60_000);
    assert.equal(magasin().lire(M1).bulles.length, 0);
    assert.equal(magasin().enSuivi().size, 0);
  });

  it('au repos (aucun envoi remis), le suivi ne rend rien : la page ne porte ni zone de suivi ni attribut de plus', () => {
    assert.equal(magasin().enSuivi().size, 0);
    const html = rendre();
    assert.doesNotMatch(html, /role="img" aria-label="remis/);
    assert.doesNotMatch(html, /issue inconnue/);
  });

  it('une issue d’échec tardive, rendue : la bande d’erreur du maire choisi le dit, le signal de la colonne n’est posé que sans conversation montée', async () => {
    globalThis.setTimeout = ((f: () => void, ms: number) => void rappels.push({ f, ms })) as unknown as typeof setTimeout;
    let suivi = '';
    magasin().envoyer(M1, {
      cmd: (_nom, args) => {
        suivi = (args as { suivi: string }).suivi;
        return Promise.resolve({ status: 'remis', id: suivi });
      },
      texte: 'texte du lot',
      lot: [],
      bulle: true,
      apres: 0,
      args: { message: 'texte du lot' },
    });
    await jusqua(() => magasin().lire(M1).bulles[0]?.etat === 'remis');
    magasin().issues(M1, [{ id: suivi, etat: 'echec', erreur: 'refus après remis' }]);
    const html = rendre();
    assert.match(html, /<p class="down">⚠ refus après remis<\/p>/);
    assert.doesNotMatch(html, /role="img" aria-label="remis/, 'la bulle « remis » est partie');
    assert.equal(magasin().echecs().has(M1), true);
    // nettoyage : le texte rendu est en attente (pas de stockage dans le processus d'essai), l'erreur reste jusqu'au prochain résultat
    magasin().envoyer(M1, { cmd: () => Promise.resolve({ status: 'en_file' }), texte: '', lot: [], bulle: false, apres: 0, args: {} });
    await jusqua(() => magasin().lire(M1).erreur === null);
    magasin().prendre(M1);
    magasin().monter(M1)();
    declencher(150_000);
  });
});
