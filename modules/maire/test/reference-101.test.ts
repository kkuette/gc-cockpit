// Garde de la référence d'avant #101 (AC-004) : le code d'aujourd'hui rend, octet pour octet, ce que `1fce26c` rendait
// (fixtures/reference-101.json, capturé avant toute modification de web/). Voir reference-101.ts pour régénérer, jamais pour faire passer.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import { ANCIEN_INTERROMPRE, capturerReference101, chargerRendu, SCENARIOS, sansBarre, sansRelance } from './reference-101.ts';

interface Rendu101 {
  composant: 'onglet' | 'panneau';
  html: string;
  prefs: Record<string, string>;
  stockage: string[];
}
interface Fixture101 {
  base: string;
  maire_css: { sha256: string; octets: number };
  rendus: Record<string, Rendu101>;
}
const lireFixture = () => JSON.parse(readFileSync(new URL('./fixtures/reference-101.json', import.meta.url), 'utf8')) as Fixture101;

// Rendu : vite est une dépendance du dépôt ; la copie installée du module n'a que ses fichiers, le rendu y est sauté.
let charge: Awaited<ReturnType<typeof chargerRendu>> = null;
before(async () => {
  charge = await chargerRendu();
});
after(() => charge?.fermer());

describe('maire#101 : référence de rendu d’avant la colonne', () => {
  it('maire.css : l’empreinte et la taille sont celles de la base', () => {
    const css = readFileSync(new URL('../web/maire.css', import.meta.url));
    const ref = lireFixture().maire_css;
    assert.equal(createHash('sha256').update(css).digest('hex'), ref.sha256);
    assert.equal(css.length, ref.octets);
  });

  it('la fixture couvre les scénarios (a), (b) et (c), sans nom réel', () => {
    const f = lireFixture();
    assert.equal(f.base, '1fce26c');
    assert.deepEqual(Object.keys(f.rendus), SCENARIOS.map((s) => s.nom));
    for (const lettre of ['a', 'b', 'c']) assert.ok(Object.keys(f.rendus).some((n) => n.startsWith(`${lettre}-`)), lettre);
    for (const r of Object.values(f.rendus)) assert.ok(r.html.length > 0 && r.stockage.length > 0);
  });

  it('(a) sans config et (b) un seul maire : ni colonne ni sélecteur ; (c) le panneau garde son sélecteur', () => {
    const { rendus } = lireFixture();
    for (const [nom, r] of Object.entries(rendus)) {
      assert.doesNotMatch(r.html, /maires-page|col-maires/, nom);
      if (nom.startsWith('c-')) assert.match(r.html, /<nav class="maires" aria-label="maires">/, nom);
      else assert.doesNotMatch(r.html, /class="maires"|name="maire-choisi"/, nom);
    }
  });

  // #110 : seule exception, `sansBarre` (reference-101.ts) — la barre de gestes d'aujourd'hui et le bouton « interrompre » d'avant qu'elle remplace
  // sont retirés de leur côté, un par rendu ; tout le reste est comparé à l'octet. La fixture n'est pas régénérée.
  // #119 : clé `relance` ÉTEINTE (l'état de l'essai ne porte pas `relance_permise`), le bouton « Relancer » (#116) n'est pas rendu : plus aucune autre
  // exception que `sansBarre`. Clé ALLUMÉE (`relance_permise: true`), l'exception de #116 revient, étroite : un retrait par rendu d'onglet, zéro au panneau.
  it('clé éteinte : le rendu d’aujourd’hui égale la référence, balisage et clés de stockage compris, hors la barre de gestes (#110) seule ; aucun bouton « Relancer » (#119)', (t) => {
    if (!charge) return t.skip('vite absent');
    const fixture = lireFixture();
    const maintenant = JSON.parse(JSON.stringify(capturerReference101(charge.rendu))) as Fixture101;
    assert.deepEqual(Object.keys(maintenant.rendus), Object.keys(fixture.rendus));
    for (const nom of Object.keys(fixture.rendus)) {
      const a = sansBarre(fixture.rendus[nom].html, 'avant');
      const n = sansBarre(maintenant.rendus[nom].html, 'maintenant');
      assert.equal(a.retraits, 1, `${nom} : un seul ancien bouton « interrompre » dans la référence`);
      assert.equal(n.retraits, 1, `${nom} : une seule barre de gestes dans le rendu`);
      assert.equal(sansRelance(n.html).retraits, 0, `${nom} : clé éteinte, aucun bouton « Relancer » (REQ-006, REQ-012)`);
      assert.equal(sansRelance(a.html).retraits, 0, `${nom} : la référence n’a aucun bouton « Relancer »`);
      assert.equal(n.html, a.html, `${nom} : balisage, sans l’exception de #116`);
      assert.deepEqual(maintenant.rendus[nom].stockage, fixture.rendus[nom].stockage, `${nom} : clés de stockage`);
      assert.deepEqual(maintenant.rendus[nom].prefs, fixture.rendus[nom].prefs, `${nom} : préférences`);
    }
    assert.deepEqual(maintenant.maire_css, fixture.maire_css);
    assert.equal(maintenant.base, fixture.base);
  });

  it('clé allumée : le rendu égale la référence hors la barre de gestes (#110) et le bouton « Relancer » (#116) : un par rendu d’onglet, aucun au panneau', (t) => {
    if (!charge) return t.skip('vite absent');
    const fixture = lireFixture();
    const maintenant = JSON.parse(JSON.stringify(capturerReference101(charge.rendu, { relancePermise: true }))) as Fixture101;
    assert.deepEqual(Object.keys(maintenant.rendus), Object.keys(fixture.rendus));
    for (const nom of Object.keys(fixture.rendus)) {
      const a = sansBarre(fixture.rendus[nom].html, 'avant');
      const brut = sansBarre(maintenant.rendus[nom].html, 'maintenant');
      const r = sansRelance(brut.html);
      assert.equal(brut.retraits, 1, `${nom} : une seule barre de gestes dans le rendu`);
      assert.equal(r.retraits, fixture.rendus[nom].composant === 'panneau' ? 0 : brut.retraits, `${nom} : un bouton « Relancer » par rendu d’onglet (autant que de barres de gestes), aucun dans le panneau`);
      assert.equal(r.html, a.html, `${nom} : balisage`);
      assert.deepEqual(maintenant.rendus[nom].stockage, fixture.rendus[nom].stockage, `${nom} : clés de stockage`);
      assert.deepEqual(maintenant.rendus[nom].prefs, fixture.rendus[nom].prefs, `${nom} : préférences`);
    }
  });

  it('essai négatif : un paragraphe « Relancer » ajouté au rendu clé éteinte fait échouer l’égalité', (t) => {
    if (!charge) return t.skip('vite absent');
    const fixture = lireFixture();
    const maintenant = JSON.parse(JSON.stringify(capturerReference101(charge.rendu))) as Fixture101;
    const nom = Object.keys(fixture.rendus).find((x) => fixture.rendus[x].composant === 'onglet')!;
    const relance = '<p class="relance" role="group" aria-label="relance du maire"><button type="button" class="ghost">Relancer</button></p>';
    const a = sansBarre(fixture.rendus[nom].html, 'avant').html;
    const n = sansBarre(maintenant.rendus[nom].html, 'maintenant').html;
    assert.equal(n, a, 'point de départ : égaux');
    assert.notEqual(`${relance}${n}`, a, 'un bouton rendu clé éteinte ferait échouer la comparaison');
    assert.equal(sansRelance(`${relance}${n}`).retraits, 1, 'et l’essai « aucun retrait » le verrait');
  });

  it('`sansBarre` ne retire que ce qu’elle nomme : une différence ailleurs fait échouer, un autre paragraphe reste', () => {
    const barre = '<p class="interrompre" role="group" aria-label="gestes du terminal du maire"><button type="button" class="ghost">Interrompre</button><button type="button" class="ghost" disabled="">Revenir en arrière</button></p>';
    const page = (milieu: string) => `<div class="saisie">${barre}<div class="boite">${milieu}</div></div>`;
    const avant = (milieu: string) => `<div class="saisie"><div class="boite">${milieu}</div>${ANCIEN_INTERROMPRE}</div>`;
    assert.equal(sansBarre(page('x'), 'maintenant').html, sansBarre(avant('x'), 'avant').html, 'rendus égaux hors barre');
    assert.notEqual(sansBarre(page('x'), 'maintenant').html, sansBarre(avant('y'), 'avant').html, 'une différence ailleurs reste visible');
    assert.equal(sansBarre(page('x'), 'maintenant').retraits, 1);
    assert.equal(sansBarre(avant('x'), 'avant').retraits, 1);
    // un autre paragraphe, même de classe voisine, n'est pas retiré
    const autre = '<p class="interrompre" role="group" aria-label="confirmer l’interruption">x</p><p class="vide">y</p>';
    assert.equal(sansBarre(autre, 'maintenant').html, autre);
    assert.equal(sansBarre(autre, 'maintenant').retraits, 0);
    // une barre qui porterait un paragraphe imbriqué n'est pas reconnue (rien de caché dedans)
    const piegee = '<p class="interrompre" role="group" aria-label="gestes du terminal du maire"><p>x</p></p>';
    assert.equal(sansBarre(piegee, 'maintenant').retraits, 0);
    // sans barre ni ancien bouton : rien à retirer, et l'essai de comparaison l'exige (un par rendu)
    assert.equal(sansBarre('<div></div>', 'maintenant').retraits, 0);
    assert.equal(sansBarre('<div></div>', 'avant').retraits, 0);
  });

  it('`sansRelance` ne retire que ce qu’elle nomme : une différence ailleurs fait échouer, un autre paragraphe reste', () => {
    const relance = '<p class="relance" role="group" aria-label="relance du maire"><button type="button" aria-label="relancer la session de ce maire">Relancer</button><span role="status"></span></p>';
    const page = (milieu: string) => `<div class="chat"><header></header>${relance}<div class="filbox">${milieu}</div></div>`;
    const avant = (milieu: string) => `<div class="chat"><header></header><div class="filbox">${milieu}</div></div>`;
    assert.equal(sansRelance(page('x')).html, avant('x'), 'rendus égaux hors bouton');
    assert.notEqual(sansRelance(page('x')).html, avant('y'), 'une différence ailleurs reste visible');
    assert.equal(sansRelance(page('x')).retraits, 1);
    assert.equal(sansRelance(avant('x')).retraits, 0, 'rien à retirer d’un rendu sans bouton (panneau)');
    // un autre paragraphe, même de classe voisine, n'est pas retiré
    const autre = '<p class="relance" role="group" aria-label="autre">x</p><p class="vide">y</p><p class="interrompre" role="group" aria-label="gestes du terminal du maire">z</p>';
    assert.equal(sansRelance(autre).html, autre);
    assert.equal(sansRelance(autre).retraits, 0);
    // un bouton qui porterait un paragraphe imbriqué n'est pas reconnu (rien de caché dedans)
    const piegee = '<p class="relance" role="group" aria-label="relance du maire"><p>x</p></p>';
    assert.equal(sansRelance(piegee).retraits, 0);
    // un second bouton dans un même rendu se compte : l'essai exige exactement un
    assert.equal(sansRelance(`${relance}${relance}`).retraits, 2);
  });
});
