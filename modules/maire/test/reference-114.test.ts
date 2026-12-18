// E-10 (#114, REQ-013, AC-14) : sans clé `pieces`, le module fait des pièces jointes exactement ce qu'il faisait à `002718c`, à l'octet.
// `fixtures/reference-114.json` est la capture du code de `002718c` (premier commit de la branche), jamais régénérée pour « faire passer » un essai.
//  - variante `base` (deux maires explicites, ni clé ni `acces`) : égalité complète ;
//  - variante `acces` (un `acces` factice pour maire-1, sans clé) : égalité complète SAUF la réponse de `piece_debut` pour maire-1, que #114 refuse par
//    un texte fermé (`sansExceptionAcces`, exception nommée et étroite propre à cette référence). Un essai négatif montre que l'exception ne cache rien d'autre.
// Un seul essai de capture à la fois (pod de 2 cœurs) : les `it` d'un `describe` se jouent l'un après l'autre.
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { PIECES_SANS_PARTAGE } from '../regles-pieces.ts';
import { capturerReference114, sansExceptionAcces, type Variante } from './reference-114.ts';

const TMP = mkdtempSync(join(tmpdir(), 'maire-ref114-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
const FIXTURE = JSON.parse(readFileSync(new URL('./fixtures/reference-114.json', import.meta.url), 'utf8')) as Record<Variante, Record<string, unknown>>;
const texte = (o: unknown) => JSON.stringify(o, null, 2) + '\n';

describe('référence 114 : sans clé, à l’octet (REQ-013)', () => {
  it('base : deux maires sans clé ni `acces` rendent la capture de 002718c, octet pour octet', async () => {
    const d = join(TMP, 'base');
    mkdirSync(d);
    const vu = await capturerReference114(d, 'base');
    assert.equal(texte(vu), texte(FIXTURE.base));
  });

  it('acces : un maire à `acces` sans clé ne change que la réponse de `piece_debut` pour lui (le refus fermé), tout le reste est identique', async () => {
    const d = join(TMP, 'acces');
    mkdirSync(d);
    const vu = await capturerReference114(d, 'acces');
    // l'exception : l'ancien code acceptait la pièce, le code de #114 refuse par le texte fermé, sans maire, clé ni chemin
    const exc = vu.exception_maire_1 as Record<string, unknown>;
    assert.deepEqual(exc, { maire_1_debut: { refus: `503 ${PIECES_SANS_PARTAGE}` } });
    assert.deepEqual(FIXTURE.acces.exception_maire_1, { maire_1_debut: { ok: { id: 'ID16-1', nom: 'chez-un-autre.txt' } }, maire_1_annuler: { ok: { ok: true } } });
    // tout le reste, à l'octet : réponses pour maire-2, arborescence et modes, texte remis, trames, journal, requêtes faites à la ville
    assert.equal(sansExceptionAcces(texte(vu)), sansExceptionAcces(texte(FIXTURE.acces)));
  });

  it('l’exception ne cache que `exception_maire_1` : un écart ailleurs fait échouer la comparaison (essai négatif)', () => {
    const modifie = structuredClone(FIXTURE.acces) as Record<string, unknown>;
    (modifie.pieces_etat as string[])[0] = 'AAAA-MM-JJ d 755'; // un mode plus large que 700 : un écart réel
    assert.notEqual(sansExceptionAcces(texte(modifie)), sansExceptionAcces(texte(FIXTURE.acces)));
    const autre = structuredClone(FIXTURE.acces) as Record<string, unknown>;
    (autre.retours as Record<string, unknown>).envoyer = { refus: '503 refus' }; // l'envoi de maire-2 refusé : un écart réel
    assert.notEqual(sansExceptionAcces(texte(autre)), sansExceptionAcces(texte(FIXTURE.acces)));
  });

  it('la capture de 002718c a bien posé les modes d’avant : dossiers 700, fichiers 600, rien en lecture pour les autres', () => {
    for (const v of ['base', 'acces'] as const) {
      const arbre = FIXTURE[v].pieces_etat as string[];
      for (const l of arbre.filter((x) => /ID16-[12]-/.test(x))) assert.match(l, / f 600 \d+$/, l);
      for (const l of arbre.filter((x) => / d \d+$/.test(x))) assert.match(l, / d 700$/, l);
    }
  });
});
