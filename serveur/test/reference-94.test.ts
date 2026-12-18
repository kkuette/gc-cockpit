// Recette de comparaison (US-8, BR-35, AC-12, AC-30, D-1) : avec une config à section `maire` seule (un seul maire), les modules
// `planches`, `questions` et `city` font ce qu'ils faisaient avant #94. La référence (`fixtures/reference-94.json`) a été capturée
// sur 181127c, avant toute modification de #94 ; un écart est un défaut du module, jamais une raison de la régénérer.
// Ce que la capture couvre : noms de sujets et de commandes de chaque module, `meta.json` d'une planche publiée par la CLI, valeurs
// publiées (`planches.liste`, `planches.coin`, `questions.liste`, indicateur, écoute), arguments reçus par `maire.envoyer`
// (commentaire, lot, envoi d'état, réponse de chaîne), clés ajoutées à l'environnement de `valider`, vue des questions de chaînes.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { capturerReference } from './reference-94.ts';

type Json = Record<string, unknown>;
const reference = JSON.parse(readFileSync(join(import.meta.dirname, 'fixtures', 'reference-94.json'), 'utf8')) as Json;

describe('référence d’avant #94 : une config à section `maire` seule est celle d’avant (recette de comparaison)', () => {
  let vue: Json;
  const capture = async (): Promise<Json> => {
    const racine = mkdtempSync(join(tmpdir(), 'gc-cockpit-reference-94-'));
    try {
      return await capturerReference(racine);
    } finally {
      rmSync(racine, { recursive: true, force: true });
    }
  };
  const part = (v: Json, ...chemin: string[]): unknown => chemin.reduce<unknown>((o, k) => (o as Json)[k], v);

  it('la capture d’aujourd’hui est, octet pour octet, celle de la référence', async () => {
    vue = await capture();
    assert.equal(JSON.stringify(vue, null, 2) + '\n', readFileSync(join(import.meta.dirname, 'fixtures', 'reference-94.json'), 'utf8'));
  });

  // Les mêmes comparaisons, une par rubrique : un écart dit tout de suite où il est.
  for (const [titre, chemin] of [
    ['sujets, commandes, sources et défauts de planches', ['interfaces', 'planches']],
    ['sujets, commandes, sources et défauts de questions', ['interfaces', 'questions']],
    ['sujets, commandes, sources et défauts de city', ['interfaces', 'city']],
    ['`meta.json` des planches publiées par la CLI, sorties de la CLI', ['planches', 'metas']],
    ['valeurs publiées par planches (liste et coin) : aucun champ `maire`, `maireParDefaut` ni `coins`', ['planches', 'valeurs']],
    ['arguments de `maire.envoyer` pour un commentaire, un lot et un envoi d’état : aucun champ `maire`', ['planches', 'appelsMaire']],
    ['vue de questions, indicateur, écoute et environnement de `valider` : aucune clé `QUESTIONS_MAIRE`', ['questions']],
    ['vue des questions de chaînes et arguments de `maire.envoyer` d’une réponse de chaîne : aucun champ `maire`', ['city']],
  ] as [string, string[]][]) {
    it(titre, async () => {
      vue ??= await capture();
      assert.deepEqual(part(vue, ...chemin), part(reference, ...chemin));
    });
  }

  it('la référence est bien celle d’un seul maire : aucune des clés propres au mode « plusieurs maires » n’y figure', () => {
    const texte = JSON.stringify(reference);
    for (const cle of ['maireParDefaut', 'QUESTIONS_MAIRE', '"coins"']) assert.ok(!texte.includes(cle), `« ${cle} » dans la référence`);
    assert.ok(!/"maire":\s*"/.test(texte.replace(/"maire":\s*"mayor"/g, '')), 'un champ `maire` textuel dans la référence');
  });
});
