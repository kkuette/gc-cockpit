// Feuilles de style partagées (#12, WI-1) : pas de balise en double, et la feuille reste tant qu'un composant la porte.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registreFeuilles } from '../src/feuille.ts';

test('une balise par adresse, retirée avec le dernier utilisateur', () => {
  const posees: string[] = [];
  const retirees: string[] = [];
  const poser = registreFeuilles(
    (h) => (posees.push(h), h),
    (h) => retirees.push(h),
  );
  const a = poser('/m/index.css?v=1');
  const b = poser('/m/index.css?v=1');
  const c = poser('/n/index.css?v=1');
  assert.deepEqual(posees, ['/m/index.css?v=1', '/n/index.css?v=1']);
  a();
  assert.deepEqual(retirees, [], 'un composant est encore monté');
  a(); // un second appel ne retire rien
  assert.deepEqual(retirees, []);
  b();
  assert.deepEqual(retirees, ['/m/index.css?v=1']);
  c();
  assert.deepEqual(retirees, ['/m/index.css?v=1', '/n/index.css?v=1']);
  poser('/m/index.css?v=1');
  assert.equal(posees.length, 3, 'reposée après retrait');
});

test('EX-005 : une section démontée ne retire pas la feuille de l’onglet encore monté, ni l’inverse', () => {
  const retirees: string[] = [];
  const poser = registreFeuilles(
    (h) => h,
    (h) => retirees.push(h),
  );
  const href = '/m/index.css?v=1';
  const onglet = poser(href);
  const sectionTete = poser(href);
  const sectionPied = poser(href);
  sectionTete(); // changement d'onglet côté section seulement, ou section retirée à chaud
  assert.deepEqual(retirees, [], 'l’onglet et une section sont encore montés');
  onglet();
  assert.deepEqual(retirees, [], 'une section est encore montée');
  sectionPied();
  assert.deepEqual(retirees, [href]);
});
