// Tests du module __NOM__ : passés à l'installation. N'importer que des fichiers du module.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import m from '../serveur.ts';

test('dire publie le message', async () => {
  let publie: unknown;
  const ctx = {
    nom: '__NOM__',
    config: {},
    publier: (_s: string, v: unknown) => void (publie = v),
    ajouter: () => {},
    lire: () => undefined,
    journal: () => {},
    signal: new AbortController().signal,
    instance: { nom: 'essai', port: 0, etat: '', theme: '' },
    vider: () => {},
    commande: async () => null,
    adresse: (c: string) => c,
  };
  await m.commandes.dire.traiter({ texte: 'x' } as never, ctx);
  assert.deepEqual(publie, { texte: 'x' });
});
