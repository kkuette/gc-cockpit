// Tests du module : passés par `outils/module.ts installer` avant toute installation.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import demo from '../serveur.ts';

test('incrementer ajoute le pas au compteur publié', async () => {
  const etats = new Map<string, unknown>();
  const ctx = {
    nom: 'demo',
    config: {},
    publier: (s: string, v: unknown) => void etats.set(s, v),
    ajouter: () => {},
    lire: (s: string) => etats.get(s),
    journal: () => {},
    signal: new AbortController().signal,
    instance: { nom: 'essai', port: 0, etat: '', theme: '' },
    vider: () => {},
    commande: async () => null,
    adresse: (c: string) => c,
  };
  await demo.demarrer?.(ctx);
  assert.deepEqual(await demo.commandes.incrementer.traiter({ pas: 3 } as never, ctx), { n: 3 });
  assert.deepEqual(etats.get('compteur'), { n: 3 });
});

test('la source rend une série avec IC', async () => {
  const v = (await demo.sources[0].lire()) as { series: { points: { bas: number; haut: number; y: number }[] }[] };
  const p = v.series[0].points.at(-1);
  assert.ok(p && p.bas <= p.y + 1e-9 && p.haut >= p.y - 1e-9);
});
