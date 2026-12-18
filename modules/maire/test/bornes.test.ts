// Ordre des bornes de l'envoi (gc-cockpit#106, WI-2 : BR-12, AC-4, TS-4 ; condition C-1 partie 2, point mineur 2). Les délais du cœur (30 s) et de
// la page (35 s) valent pour tous les modules : ils ne changent pas, l'essai les lit dans le texte de leur source et échoue si un changement futur
// rompt l'ordre. `git diff origin/main -- serveur/src/registre.ts web/src/coeur/bus.ts` reste vide.
// Prouvait (#106) l'ordre des bornes en lisant le cœur au chargement du fichier ; prouve la même chose, lu dans les `it`, joué par `npm test`
// du dépôt ; sauté, motif écrit, dans la copie du module seul que fait l'installeur, où le cœur n'existe pas (#118).
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { describe, it } from 'node:test';
import { AGE_CAPTURE_MS, CAPTURE_MS, GARDE_ISSUE_MS, INVITE_MS, MARGE_GARDES, MAX_EN_ATTENTE, SUBMIT_MS } from '../maire.ts';
import { BORNE_SUIVI_MS } from '../web/envois.ts';

// Rien n'est lu au chargement : `existsSync` ne lit pas le fichier, et ne lève jamais.
const COEUR = 'serveur/src/registre.ts';
const PAGE = 'web/src/coeur/bus.ts';
const SANS_COEUR = !(existsSync(new URL(`../../../${COEUR}`, import.meta.url)) && existsSync(new URL(`../../../${PAGE}`, import.meta.url))) && 'sources du cœur absentes : essai joué par `npm test` du dépôt';
const source = (chemin: string): string => readFileSync(new URL(`../../../${chemin}`, import.meta.url), 'utf8');
const delai = (chemin: string): number => {
  const m = /^const DELAI_COMMANDE_MS = ([\d_]+);/m.exec(source(chemin));
  if (!m) throw new Error(`DELAI_COMMANDE_MS introuvable dans ${chemin}`);
  return Number(m[1].replaceAll('_', ''));
};

describe('l’ordre des bornes de l’envoi (BR-12, AC-4, TS-4)', () => {
  it('les délais du cœur et de la page sont ceux d’avant : 30 s et 35 s (ils ne sont pas relevés par #106)', { skip: SANS_COEUR }, () => {
    const COEUR_MS = delai(COEUR);
    const PAGE_MS = delai(PAGE);
    assert.equal(COEUR_MS, 30_000);
    assert.equal(PAGE_MS, 35_000);
  });

  it('avant « remis » : une capture (CAPTURE_MS) et des gardes locales (MARGE_GARDES) tiennent sous le délai du cœur, sous celui de la page', { skip: SANS_COEUR }, () => {
    const COEUR_MS = delai(COEUR);
    const PAGE_MS = delai(PAGE);
    assert.equal(CAPTURE_MS, 10_000);
    assert.ok(CAPTURE_MS + MARGE_GARDES < COEUR_MS, `${CAPTURE_MS} + ${MARGE_GARDES} < ${COEUR_MS}`);
    assert.ok(COEUR_MS < PAGE_MS);
  });

  it('le `submit` (20 s) s’achève après la réponse de la commande : il ne dépend plus d’aucun de ces délais', { skip: SANS_COEUR }, () => {
    const COEUR_MS = delai(COEUR);
    assert.equal(SUBMIT_MS, 20_000);
    // Avec `suivi`, la réponse vient avant le `fetch` : seule la capture compte contre le délai du cœur. Sans `suivi`, c'est la somme d'avant.
    assert.ok(CAPTURE_MS + SUBMIT_MS <= COEUR_MS, 'sans `suivi` : comme avant #106, capture plus submit tiennent juste dans les 30 s');
  });

  it('une capture réutilisée est plus jeune qu’un tour de guet : jamais deux tours', () => assert.ok(AGE_CAPTURE_MS < INVITE_MS));

  it('C-1 : la file pleine du serveur finit avant la borne de suivi de la page, qui est avant la garde des issues', () => {
    assert.ok(MAX_EN_ATTENTE >= 1);
    const pireCas = (MAX_EN_ATTENTE + 1) * (CAPTURE_MS + SUBMIT_MS);
    assert.ok(pireCas < BORNE_SUIVI_MS, `(${MAX_EN_ATTENTE} + 1) × (${CAPTURE_MS} + ${SUBMIT_MS}) = ${pireCas} < ${BORNE_SUIVI_MS}`);
    assert.ok(CAPTURE_MS + SUBMIT_MS < BORNE_SUIVI_MS);
    assert.ok(BORNE_SUIVI_MS < GARDE_ISSUE_MS, 'une page qui s’abonne tard trouve encore l’issue');
  });

  it('la lecture des sources trouve bien les constantes (l’essai ne passe pas à vide)', { skip: SANS_COEUR }, () => {
    assert.match(source(COEUR), /const DELAI_COMMANDE_MS = 30_000;/);
    assert.match(source(PAGE), /const DELAI_COMMANDE_MS = 35_000;/);
  });
});
