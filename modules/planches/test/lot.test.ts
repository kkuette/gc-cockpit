// Tests du lot de commentaires du navigateur (web/lot.ts) : ajout et ses bornes, retrait, reprise,
// envoi, repères, stockage (valeur étrangère, accès qui lève). Pur : un faux stockage, aucun DOM.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { message } from '../commentaire.ts';
import { aEnvoyer, ajouterAuLot, argsEnvoi, cleLot, ecrireLot, lireLot, reperes, reprendre, retirerDuLot, type Lot, type Stockage } from '../web/lot.ts';
import { MAX_POINTS } from '../web/cadre.ts';

const c = (texte: string, ...ancres: string[]) => ({ texte, ancres });
const lotDe = (n: number): Lot => Array.from({ length: n }, (_, i) => c(`remarque ${i + 1}`, `élément ${i + 1}`));
const ID = 'demo';
const TITRE = 'Essai';

function faux(init: Record<string, string> = {}): Stockage & { m: Map<string, string> } {
  const m = new Map(Object.entries(init));
  return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v), removeItem: (k) => void m.delete(k) };
}
const qui_leve = (): Stockage => {
  const f = () => {
    throw new Error('stockage refusé');
  };
  return { getItem: f, setItem: f, removeItem: f };
};

describe('lot : ajouter', () => {
  it('garde le couple (points, texte) en fin de lot, texte rogné (EX-001, EX-002)', () => {
    const r = ajouterAuLot([c('un', 'a')], c('  trop dense \n', 'b', 'c'), ID, TITRE);
    assert.deepEqual(r, { lot: [c('un', 'a'), c('trop dense', 'b', 'c')] });
    // sans point : « planche entière », au rang 2 du message
    const sans = ajouterAuLot([c('un', 'a')], c('le titre est trop long'), ID, TITRE);
    assert.ok('lot' in sans);
    assert.ok(message(ID, TITRE, sans.lot).includes('\n2. planche entière : le titre est trop long'));
  });

  it("nettoie les points comme le serveur : sans vide ni doublon, sans caractère de contrôle (H-6)", () => {
    assert.deepEqual(ajouterAuLot([], c('x', ' a\n', 'a', ''), ID, TITRE), { lot: [c('x', 'a')] });
  });

  it('sans texte : rien à dire, le lot ne bouge pas', () => {
    assert.deepEqual(ajouterAuLot([], c('   ', 'a'), ID, TITRE), { raison: '' });
  });

  it('refuse le 21e commentaire avec sa raison (EX-003)', () => {
    assert.deepEqual(ajouterAuLot(lotDe(20), c('un de trop'), ID, TITRE), { raison: '20 commentaires au plus' });
    assert.ok('lot' in ajouterAuLot(lotDe(19), c('le 20e'), ID, TITRE));
  });

  it('refuse un lot dont le message dépasserait 20 000 caractères (EX-015)', () => {
    const long = 'x'.repeat(1000);
    const lot = Array.from({ length: 19 }, () => c(long));
    assert.ok('lot' in ajouterAuLot(lot.slice(0, 18), c(long), ID, TITRE));
    assert.deepEqual(ajouterAuLot(lot, c(long), ID, TITRE), { raison: 'le lot dépasserait 20 000 caractères' });
  });

  it('refuse un commentaire hors bornes : trop long, trop de points, point trop long', () => {
    assert.equal((ajouterAuLot([], c('x'.repeat(20001)), ID, TITRE) as { raison: string }).raison, 'commentaire vide ou trop long');
    const points = Array.from({ length: MAX_POINTS + 1 }, (_, i) => `p${i}`);
    assert.match((ajouterAuLot([], c('x', ...points), ID, TITRE) as { raison: string }).raison, /^points : /);
    assert.match((ajouterAuLot([], c('x', 'p'.repeat(201)), ID, TITRE) as { raison: string }).raison, /^point : /);
  });

  it('ne modifie pas le lot reçu', () => {
    const lot = lotDe(2);
    ajouterAuLot(lot, c('x'), ID, TITRE);
    assert.deepEqual(lot, lotDe(2));
  });
});

describe('lot : retirer et reprendre', () => {
  it('retirer renumérote : l’ancien 3 devient 2 (EX-004)', () => {
    const lot = lotDe(3);
    const apres = retirerDuLot(lot, 1);
    assert.deepEqual(apres, [lot[0], lot[2]]);
    assert.deepEqual(reperes(apres), [['élément 1', '1'], ['élément 3', '2']]);
    assert.deepEqual(lot, lotDe(3)); // l'original n'est pas touché
    assert.deepEqual(retirerDuLot(lot, 7), lot); // hors liste : rien ne bouge
  });

  it('reprendre sort le commentaire du lot et le rend comme brouillon (EX-005)', () => {
    const lot = lotDe(2);
    const r = reprendre(lot, 0, true);
    assert.deepEqual(r, { lot: [lot[1]], brouillon: lot[0] });
    r!.brouillon.ancres.push('autre');
    assert.deepEqual(lot[0].ancres, ['élément 1']); // le brouillon est une copie
  });

  it('reprendre est refusé si le brouillon n’est pas vide, ou hors liste', () => {
    assert.equal(reprendre(lotDe(2), 0, false), null);
    assert.equal(reprendre(lotDe(2), 5, true), null);
  });
});

describe('lot : envoi', () => {
  it('le lot seul part tel quel', () => {
    assert.deepEqual(aEnvoyer(lotDe(2), c(''), ID, TITRE), lotDe(2));
  });

  it('le lot puis le brouillon, comme dernier commentaire (BR-005)', () => {
    assert.deepEqual(aEnvoyer(lotDe(2), c(' dernier ', 'z'), ID, TITRE), [...lotDe(2), c('dernier', 'z')]);
  });

  it('des points sans texte bloquent l’envoi, avec ou sans lot', () => {
    const raison = 'ajoute un texte aux points sélectionnés, ou vide la sélection';
    assert.deepEqual(aEnvoyer(lotDe(2), c('  ', 'z'), ID, TITRE), { raison });
    assert.deepEqual(aEnvoyer([], c('', 'z'), ID, TITRE), { raison });
  });

  it('rien à envoyer : raison vide', () => {
    assert.deepEqual(aEnvoyer([], c(''), ID, TITRE), { raison: '' });
  });

  it('20 en attente plus un brouillon : 20 au plus (H-1)', () => {
    assert.deepEqual(aEnvoyer(lotDe(20), c('un de trop'), ID, TITRE), { raison: '20 commentaires au plus' });
    assert.equal((aEnvoyer(lotDe(20), c(''), ID, TITRE) as Lot).length, 20);
  });

  it('un commentaire seul n’a que ses propres bornes, pas celle du message entier', () => {
    // 19 990 caractères de texte : le message avec son en-tête dépasserait 20 000, mais seul il part comme avant
    const seul = c('x'.repeat(19990));
    assert.deepEqual(aEnvoyer([], seul, ID, 'un titre'), [seul]);
    assert.deepEqual(aEnvoyer([seul], c(''), ID, 'un titre'), [seul]);
    assert.equal((aEnvoyer([], c('x'.repeat(20001)), ID, TITRE) as { raison: string }).raison, 'commentaire vide ou trop long');
  });

  it('refuse un lot de plusieurs qui dépasserait 20 000 caractères', () => {
    assert.deepEqual(aEnvoyer([c('x'.repeat(15000))], c('y'.repeat(6000)), ID, TITRE), { raison: 'le lot dépasserait 20 000 caractères' });
  });

  it('refuse un lot trop lourd pour la trame du bus, en octets et non en caractères (R-1)', () => {
    // un caractère de contrôle pèse 6 octets une fois échappé en JSON (\u0001) : 3 × 4 000 caractères
    // restent très loin de 20 000, mais font 72 000 octets ; 2 × 4 000 en font 48 000 et passent
    const lourd = Array.from({ length: 3 }, () => c('\u0001'.repeat(4000)));
    assert.deepEqual(aEnvoyer(lourd.slice(0, 2), c(''), ID, TITRE), lourd.slice(0, 2));
    assert.deepEqual(aEnvoyer(lourd, c(''), ID, TITRE), { raison: 'le lot est trop lourd pour un seul envoi' });
    // un commentaire seul ne subit pas ce contrôle (il n'est pas élargi)
    assert.deepEqual(aEnvoyer([], c('\u0001'.repeat(15000)), ID, TITRE), [c('\u0001'.repeat(15000))]);
  });

  it('les arguments de commande : la forme d’avant pour un seul, la liste pour plusieurs', () => {
    assert.deepEqual(argsEnvoi(ID, [c('seul')]), { id: ID, texte: 'seul' });
    assert.deepEqual(argsEnvoi(ID, [c('seul', 'a', 'b')]), { id: ID, texte: 'seul', ancres: ['a', 'b'] });
    assert.deepEqual(argsEnvoi(ID, [c('un', 'a'), c('deux')]), { id: ID, commentaires: [c('un', 'a'), c('deux')] });
  });
});

describe('lot : repères', () => {
  it('numéros des commentaires qui citent chaque point, dans l’ordre (BR-004)', () => {
    const lot = [c('un', 'a', 'b'), c('deux'), c('trois', 'b', 'c'), c('quatre', 'b')];
    assert.deepEqual(reperes(lot), [['a', '1'], ['b', '1 · 3 · 4'], ['c', '3']]);
  });

  it('un commentaire sans point n’en produit aucun ; un lot vide non plus', () => {
    assert.deepEqual(reperes([c('planche entière')]), []);
    assert.deepEqual(reperes([]), []);
  });
});

describe('lot : stockage', () => {
  it('écrit puis relit le lot d’une planche, sous une clé propre à la planche (EX-013)', () => {
    const st = faux();
    assert.equal(ecrireLot(st, 'A', lotDe(2)), true);
    assert.equal(cleLot('A'), 'gc-cockpit.planches.lot.A');
    assert.deepEqual(lireLot(st, 'A'), { lot: lotDe(2), persistant: true });
    assert.deepEqual(lireLot(st, 'B'), { lot: [], persistant: true });
  });

  it('un lot vide retire la clé', () => {
    const st = faux();
    ecrireLot(st, 'A', lotDe(1));
    assert.equal(ecrireLot(st, 'A', []), true);
    assert.equal(st.m.size, 0);
  });

  it('absent, JSON illisible, pas une liste : lot vide, sans erreur', () => {
    assert.deepEqual(lireLot(faux(), ID).lot, []);
    for (const brut of ['{pas du json', 'null', '{"texte":"x"}', '"x"', '12', '']) {
      assert.deepEqual(lireLot(faux({ [cleLot(ID)]: brut }), ID), { lot: [], persistant: true }, brut);
    }
  });

  it('valeur étrangère revalidée : types faux, commentaire vide, bornes dépassées → lot vide', () => {
    const lit = (v: unknown) => lireLot(faux({ [cleLot(ID)]: JSON.stringify(v) }), ID).lot;
    assert.deepEqual(lit(lotDe(2)), lotDe(2)); // témoin : le même chemin accepte un lot sain
    assert.deepEqual(lit(lotDe(21)), []);
    assert.deepEqual(lit([{ texte: 3, ancres: [] }]), []);
    assert.deepEqual(lit([{ texte: 'x' }]), []);
    assert.deepEqual(lit([{ texte: 'x', ancres: 'a' }]), []);
    assert.deepEqual(lit([{ texte: 'x', ancres: [1] }]), []);
    assert.deepEqual(lit([null]), []);
    assert.deepEqual(lit([{ texte: '   ', ancres: [] }]), []);
    assert.deepEqual(lit([{ texte: 'x'.repeat(20001), ancres: [] }]), []);
    assert.deepEqual(lit([{ texte: 'x', ancres: Array.from({ length: 21 }, (_, i) => `p${i}`) }]), []);
    assert.deepEqual(lit([{ texte: 'x', ancres: ['p'.repeat(201)] }]), []);
    assert.deepEqual(lit(Array.from({ length: 2 }, () => ({ texte: 'x'.repeat(15000), ancres: [] }))), []); // message trop long
  });

  it('relit un lot nettoyé : points propres, texte rogné, champs inconnus écartés', () => {
    const brut = JSON.stringify([{ texte: ' x ', ancres: ['a', 'a', ' b\n'], extra: 'écarté' }]);
    assert.deepEqual(lireLot(faux({ [cleLot(ID)]: brut }), ID).lot, [c('x', 'a', 'b')]);
  });

  it('stockage qui lève : lot vide en lecture, false en écriture, jamais d’exception (EX-014)', () => {
    assert.deepEqual(lireLot(qui_leve(), ID), { lot: [], persistant: false });
    assert.equal(ecrireLot(qui_leve(), ID, lotDe(1)), false);
    assert.equal(ecrireLot(qui_leve(), ID, []), false);
  });

  it('stockage absent (accès au navigateur impossible) : même chose', () => {
    assert.deepEqual(lireLot(null, ID), { lot: [], persistant: false });
    assert.equal(ecrireLot(null, ID, lotDe(1)), false);
  });

  it('écriture seule qui lève (quota) : la lecture marche, rien n’a été écrit', () => {
    const st = faux();
    st.setItem = () => {
      throw new Error('quota');
    };
    assert.equal(ecrireLot(st, ID, lotDe(1)), false);
    assert.deepEqual(lireLot(st, ID), { lot: [], persistant: true }); // la lecture marche, rien n'a été écrit
  });
});
