// Le nettoyage du texte prononcé et son découpage en phrases (gc-cockpit#121 étape 1, E-21, REQ-021). Pur. Noms factices seulement.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { nettoyer, parole, phrases, PHRASE_MAX } from '../web/voix.ts';

// Le texte à dire d'un bloc, comme le lecteur le calcule.
const dit = (t: string) => parole(t);

describe('nettoyage du texte prononcé (E-21)', () => {
  it('Markdown : emphase, titre, citation, accents graves ne sont pas prononcés', () => {
    assert.deepEqual(dit('**Gras** et _italique_ et ~~barré~~.'), ['Gras et italique et barré.']);
    assert.deepEqual(dit('# Un titre\nPuis le texte.'), ['Un titre.', 'Puis le texte.']);
    assert.deepEqual(dit('> une citation.'), ['une citation.']);
    assert.deepEqual(dit('Lance `npm test` puis regarde.'), ['Lance puis regarde.']); // le code est tu (aucun mot de substitution)
  });

  it('puces : chaque élément est une phrase, la puce devient une pause', () => {
    assert.deepEqual(dit('- un\n- deux\n* trois\n+ quatre\n1. cinq\n2) six'), ['un.', 'deux.', 'trois.', 'quatre.', 'cinq.', 'six.']);
    assert.deepEqual(dit('- déjà fini !\n- ou pas ?'), ['déjà fini !', 'ou pas ?']);
  });

  it('tableau : ses lignes sont tues, les filets aussi', () => {
    assert.deepEqual(dit('Avant.\n| a | b |\n|---|---|\n| 1 | 2 |\nAprès.\n---\nFin.'), ['Avant.', 'Après.', 'Fin.']);
  });

  it('emoji et pictogrammes retirés', () => {
    assert.deepEqual(dit('Bravo 🎉 c’est fini ✅ !'), ['Bravo c’est fini !']);
    assert.deepEqual(dit('Cœur ❤️‍🔥 ok.'), ['Cœur ok.']);
  });

  it('lien réduit à son texte, image tue', () => {
    assert.deepEqual(dit('Voir [la page](https://exemple.invalid/a) ici.'), ['Voir la page ici.']);
    assert.deepEqual(dit('![schéma](https://exemple.invalid/a.png) Voilà.'), ['Voilà.']);
  });

  it('adresse web tue, le point final qui la suit reste', () => {
    assert.deepEqual(dit('Va sur https://exemple.invalid/x pour voir.'), ['Va sur pour voir.']);
    assert.deepEqual(dit('Le site est www.exemple.invalid/a.'), ['Le site est.']);
    assert.deepEqual(dit('Le site est www.exemple.invalid/a'), ['Le site est']);
  });

  it('chemin de fichier tu : absolu, ~/, ./, ../, deux barres ou plus', () => {
    assert.deepEqual(dit('Lis /srv/maire-1/f maintenant.'), ['Lis maintenant.']);
    assert.deepEqual(dit('Ouvre ~/x puis ./y puis ../z.'), ['Ouvre puis puis.']);
    assert.deepEqual(dit('Le fichier a/b/c existe.'), ['Le fichier existe.']);
    // une seule barre, une date, une fraction ne sont pas des chemins
    assert.deepEqual(dit('Choisis et/ou km/h le 12/05/2026.'), ['Choisis et/ou km/h le 12/05/2026.']);
  });

  it('autre balise <mot> retirée', () => {
    assert.deepEqual(dit('Un <b>mot</b> important.'), ['Un mot important.']);
  });

  it('exemple de la Règle F, sous sa forme en liste', () => {
    const texte = '**Trois choses :**\n- un\n- deux\n- https://exemple.invalid/x\n- /srv/maire-1/f';
    assert.deepEqual(dit(texte), ['Trois choses.', 'un.', 'deux.']);
    assert.equal(dit(texte).join(' '), 'Trois choses. un. deux.');
  });

  it('un code retiré ne laisse aucune phrase vide', () => {
    assert.deepEqual(dit('```\nnpm test\n```'), []);
    assert.deepEqual(dit('`a` `b`'), []);
  });

  it('le texte d’affichage n’est jamais prononcé', () => {
    assert.deepEqual(dit('Tout tourne. <ecran>`npm test` | a | b |</ecran> Je te l’affiche.'), ['Tout tourne.', 'Je te l’affiche.']);
    assert.deepEqual(dit('<ecran>un tableau'), []);
  });

  it('fermeture seule : la phrase en cours, non émise, est jetée ; le déjà fini reste', () => {
    assert.deepEqual(dit('Je dis ceci. Et cela </ecran> puis la suite.'), ['Je dis ceci.', 'puis la suite.']);
  });

  it('nettoyer garde un bloc par ligne : une fin de ligne y marque une fin de phrase', () => {
    assert.equal(nettoyer('Une ligne\ncoupée en deux.\n\nUn autre paragraphe'), 'Une ligne coupée en deux.\nUn autre paragraphe');
  });
});

describe('phrases (E-21)', () => {
  it('fin de phrase sur . ? ! … et ...', () => {
    assert.deepEqual(phrases('Un. Deux ? Trois ! Quatre… Cinq... Six'), ['Un.', 'Deux ?', 'Trois !', 'Quatre…', 'Cinq...', 'Six']);
  });

  it('pas de coupe dans un décimal, une abréviation, un mot suivi d’un point sans blanc', () => {
    assert.deepEqual(phrases('Il pèse 3.5 kg et 1,5 m.'), ['Il pèse 3.5 kg et 1,5 m.']);
    assert.deepEqual(phrases('Parle à M. Dupont demain.'), ['Parle à M. Dupont demain.']);
    assert.deepEqual(phrases('Voir p. 3, ex. un, cf. deux, env. dix, vs. onze.'), ['Voir p. 3, ex. un, cf. deux, env. dix, vs. onze.']);
    assert.deepEqual(phrases('Va sur exemple.invalid ensuite.'), ['Va sur exemple.invalid ensuite.']);
  });

  it('un guillemet ou une parenthèse fermante reste avec sa phrase', () => {
    assert.deepEqual(phrases('Il dit « oui. » Puis (non.) Fin.'), ['Il dit « oui. »', 'Puis (non.)', 'Fin.']);
  });

  it('une phrase de plus de 200 caractères est recoupée : à la virgule, sinon à l’espace, sinon à la borne', () => {
    const avecVirgules = Array.from({ length: 70 }, (_, i) => `mot${i}`).join(', ') + '.'; // ~ 450 caractères
    assert.ok(avecVirgules.length > 400);
    const p = phrases(avecVirgules);
    assert.ok(p.length >= 3);
    for (const x of p) assert.ok(x.length <= PHRASE_MAX, `${x.length}`);
    for (const x of p.slice(0, -1)) assert.match(x, /,$/);
    assert.equal(p.join(' ').replace(/\s+/g, ' '), avecVirgules);

    const sansVirgule = Array.from({ length: 80 }, (_, i) => `m${i}`).join(' ') + '.';
    const q = phrases(sansVirgule);
    for (const x of q) assert.ok(x.length <= PHRASE_MAX);
    assert.equal(q.join(' '), sansVirgule);

    const d = phrases('x'.repeat(450));
    assert.deepEqual(d.map((x) => x.length), [200, 200, 50]);
  });

  it('une phrase vide ou de ponctuation seule est écartée', () => {
    assert.deepEqual(phrases('. ! …\nVrai.'), ['Vrai.']);
  });
});
