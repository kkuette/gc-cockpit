// La séparation voix / affichage du mode appel (gc-cockpit#121 étape 1, E-20, REQ-020) : une machine à états qui reçoit le texte par
// morceaux. Pur, sans navigateur ni serveur. Noms factices seulement.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { creerSeparateur, fusionner, segmenter, type Segment } from '../web/voix.ts';

const voix = (texte: string, code = false): Segment => ({ canal: 'voix', texte, code });
const affichage = (texte: string, code = false): Segment => ({ canal: 'affichage', texte, code });
const jeter: Segment = { canal: 'voix', texte: '', code: false, jeter: true };

// Pousse le texte par morceaux aux positions données, puis finit.
const parMorceaux = (texte: string, coupes: number[]): Segment[] => {
  const s = creerSeparateur();
  const sortie: Segment[] = [];
  let debut = 0;
  for (const c of [...coupes, texte.length]) {
    sortie.push(...s.pousser(texte.slice(debut, c)));
    debut = c;
  }
  sortie.push(...s.finir());
  return fusionner(sortie);
};

// Les six textes de l'essai exhaustif : balise simple, imbriquée, majuscules, non fermée, dans une clôture, dans un code en ligne, fermeture seule.
const TEXTES: Record<string, string> = {
  simple: 'Tout <ecran>`npm test`</ecran> bon.',
  imbriquee: 'a<ecran>b<ECRAN>c</ecran>d</Ecran>e',
  majuscules: 'x <ECRAN>y</ECRAN> z',
  nonFermee: 'ok <ecran>un tableau',
  cloture: 'v\n```\n<ecran>x</ecran>\n```\nf <ecran>g</ecran>',
  enLigne: 'a `<ecran>` b <ecran>c</ecran>',
  fermetureSeule: 'a b. c </ecran> d',
};

describe('séparation voix / affichage (E-20)', () => {
  it('(a) toutes les positions de coupe, en deux et en trois morceaux : les mêmes segments qu’en un seul', () => {
    for (const [nom, texte] of Object.entries(TEXTES)) {
      const attendu = segmenter(texte);
      for (let i = 0; i <= texte.length; i++) {
        assert.deepEqual(parMorceaux(texte, [i]), attendu, `${nom} : coupe en ${i}`);
        for (let j = i; j <= texte.length; j++) {
          assert.deepEqual(parMorceaux(texte, [i, j]), attendu, `${nom} : coupes en ${i} et ${j}`);
        }
      }
    }
  });

  it('(a) une balise coupée au milieu de </ecran>, un « < » seul en fin de morceau : rien n’est émis avant la suite', () => {
    const s = creerSeparateur();
    assert.deepEqual(s.pousser('Tout <ec'), [voix('Tout ')]);
    assert.deepEqual(s.pousser('ran>x</ec'), [affichage('x')]);
    assert.deepEqual(s.pousser('ran'), []);
    assert.deepEqual(s.pousser('> fin <'), [voix(' fin ')]);
    assert.deepEqual(s.finir(), [voix('<', true)]); // « < » jamais décidé : montré, jamais dit
  });

  it('exemple de la Règle F : le texte est en trois canaux, la voix ne porte pas la commande', () => {
    assert.deepEqual(segmenter('Tout tourne. <ecran>`npm test`</ecran> Je te l’affiche.'), [
      voix('Tout tourne. '),
      affichage('`npm test`', true),
      voix(' Je te l’affiche.'),
    ]);
  });

  it('(b) jamais fermée : tout ce qui suit l’ouverture est d’affichage', () => {
    assert.deepEqual(segmenter('ok <ecran>un tableau\nsuite'), [voix('ok '), affichage('un tableau\nsuite')]);
  });

  it('(c) imbriquées : le silence dure jusqu’au retour à zéro, sinon jusqu’à la fin', () => {
    assert.deepEqual(segmenter('<ECRAN>a<ecran>b</ecran>c</ECRAN> d'), [affichage('abc'), voix(' d')]);
    assert.deepEqual(segmenter('<ecran>a<ecran>b</ecran>c d'), [affichage('abc d')]);
  });

  it('(d) majuscules et casse mêlée reconnues ; une forme inexacte est du texte', () => {
    assert.deepEqual(segmenter('<ECRAN>a</Ecran>b'), [affichage('a'), voix('b')]);
    for (const faux of ['<ecranx>a</ecranx>', '< ecran>a', '<ecran >a', '<ecran/>a', '<écran>a']) {
      assert.deepEqual(segmenter(faux), [voix(faux)], faux);
    }
  });

  it('(e) dans une clôture ou un code en ligne : balise littérale, code jamais prononcé', () => {
    assert.deepEqual(segmenter('a\n```\n<ecran>x</ecran>\n```\nb'), [voix('a\n'), voix('```\n<ecran>x</ecran>\n```', true), voix('\nb')]);
    const enLigne = segmenter('a `<ecran>` b');
    assert.deepEqual(enLigne, [voix('a '), voix('`<ecran>`', true), voix(' b')]);
    // une clôture de tildes, et une clôture plus longue que celle qui ferme : le code continue
    const tildes = segmenter('~~~\n<ecran>\n~~\n~~~\nz');
    assert.deepEqual(tildes.map((s) => [s.canal, s.code]), [['voix', true], ['voix', false]]);
    // le code en ligne se ferme à la fin de ligne : la balise de la ligne suivante compte
    assert.deepEqual(segmenter('`ouvert\n<ecran>x'), [voix('`ouvert', true), voix('\n'), affichage('x')]);
  });

  it('(e) un code dans l’affichage reste du code de l’affichage', () => {
    assert.deepEqual(segmenter('<ecran>`a`</ecran>'), [affichage('`a`', true)]);
  });

  it('(f) fermeture sans ouverture : retirée, et un segment dit de jeter la phrase en cours', () => {
    assert.deepEqual(segmenter('a b. c </ecran> d'), [voix('a b. c '), jeter, voix(' d')]);
    // profondeur déjà revenue à zéro : la deuxième fermeture est seule
    assert.deepEqual(segmenter('<ecran>x</ecran></ecran>'), [affichage('x'), jeter]);
  });

  it('(g) dans le doute, on se tait : un tampon indécis à la fin n’est jamais dit', () => {
    assert.deepEqual(segmenter('fin <ecr'), [voix('fin '), voix('<ecr', true)]);
    assert.deepEqual(segmenter('fin </ecran'), [voix('fin '), voix('</ecran', true)]);
    assert.deepEqual(segmenter('<ecran>x <ecr'), [affichage('x <ecr')]);
    assert.deepEqual(segmenter('fin ``'), [voix('fin '), voix('``', true)]);
    assert.deepEqual(segmenter('fin\n```\nnon fermé <ecran>'), [voix('fin\n'), voix('```\nnon fermé <ecran>', true)]);
  });

  it('une clôture après au plus trois espaces ouvre un bloc ; quatre espaces, non', () => {
    assert.equal(segmenter('   ```\n<ecran>x\n```')[0]!.code, true);
    const indente = segmenter('    ```\n<ecran>x</ecran>');
    assert.ok(indente.some((s) => s.canal === 'affichage'));
  });

  it('un texte sans balise ni code reste un seul segment de voix, à l’identique', () => {
    const t = 'Bonjour.\n\nUn deuxième paragraphe, avec <b> et 3 < 4.';
    assert.deepEqual(segmenter(t), [voix(t)]);
    assert.deepEqual(segmenter(''), []);
  });
});
