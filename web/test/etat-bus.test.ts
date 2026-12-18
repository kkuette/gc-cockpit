// Réducteur du navigateur : sans doublon, trou détecté, page qui remplace, fin.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { adresseWs, appliquer, extraire, sujetVide } from '../src/coeur/etat-bus.ts';

test('état : un seq déjà vu est ignoré, une autre époque est prise', () => {
  const s = sujetVide();
  assert.equal(appliquer(s, { t: 'etat', sujet: 'm.e', epoque: 'a', seq: 2, valeur: 'x' }), 'change');
  assert.equal(appliquer(s, { t: 'etat', sujet: 'm.e', epoque: 'a', seq: 2, valeur: 'y' }), 'rien');
  assert.equal(appliquer(s, { t: 'etat', sujet: 'm.e', epoque: 'b', seq: 1, valeur: 'z' }), 'change');
  assert.equal(s.valeur, 'z');
});

test('journal : doublons écartés, trou signalé, page qui remplace', () => {
  const s = sujetVide();
  appliquer(s, { t: 'page', sujet: 'm.j', epoque: 'a', evs: [{ seq: 1, ev: 'un' }] });
  assert.equal(appliquer(s, { t: 'ajouts', sujet: 'm.j', epoque: 'a', evs: [{ seq: 1, ev: 'un' }, { seq: 2, ev: 'deux' }] }), 'change');
  assert.deepEqual(s.valeur, ['un', 'deux']);
  assert.equal(appliquer(s, { t: 'ajouts', sujet: 'm.j', epoque: 'a', evs: [{ seq: 2, ev: 'deux' }] }), 'rien');
  assert.equal(appliquer(s, { t: 'ajouts', sujet: 'm.j', epoque: 'a', evs: [{ seq: 4, ev: 'quatre' }] }), 'trou');
  assert.equal(appliquer(s, { t: 'ajouts', sujet: 'm.j', epoque: 'b', evs: [{ seq: 1, ev: 'x' }] }), 'trou');
  assert.deepEqual(s.curseur, { epoque: 'a', seq: 2 });
  appliquer(s, { t: 'page', sujet: 'm.j', epoque: 'b', evs: [] });
  assert.deepEqual([s.valeur, s.curseur], [[], { epoque: 'b', seq: 0 }]);
  appliquer(s, { t: 'fin', sujet: 'm.j' });
  assert.equal(s.fini, true);
  assert.equal(s.valeur, undefined);
});

test('extraire suit un chemin à points', () => {
  assert.equal(extraire({ a: { b: [1, { c: 5 }] } }, 'a.b.1.c'), 5);
  assert.equal(extraire({ a: 1 }, 'a.b'), undefined);
  assert.deepEqual(extraire({ a: 1 }), { a: 1 });
});

test('EX-008 : adresseWs choisit wss sous HTTPS, ws sinon', () => {
  assert.equal(adresseWs('https:', 'cockpit.example.internal'), 'wss://cockpit.example.internal/ws');
  assert.equal(adresseWs('http:', '192.0.2.30:8790'), 'ws://192.0.2.30:8790/ws');
});
