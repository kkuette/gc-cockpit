// Les projets vus de la page (#96) : `projetsDe` est ce que rend `useProjets` ; jamais vide.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PROJETS_PAR_DEFAUT, projetsDe } from '../src/coeur/projets.ts';

test('projetsDe : la liste du serveur, telle quelle', () => {
  const projets = [
    { id: 'projet-a', nom: 'Projet A', rigs: ['rig-a'], maires: ['maire-1', 'maire-2'] },
    { id: 'projet-b', nom: 'Projet B', rigs: [], maires: ['maire-3'] },
  ];
  assert.equal(projetsDe({ projets }), projets);
});

test('projetsDe : serveur d’avant #96, config pas encore reçue, liste vide : un seul projet implicite à un seul maire, toujours la même valeur', () => {
  for (const config of [undefined, {}, { projets: [] }]) assert.equal(projetsDe(config), PROJETS_PAR_DEFAUT);
  assert.deepEqual(PROJETS_PAR_DEFAUT, [{ id: 'principal', nom: 'cockpit', rigs: [], maires: ['maire'], implicite: true }]);
});
