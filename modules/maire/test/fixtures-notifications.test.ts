// Ticket #71 : aucune notification en bulle du user, aucun message du user replié ou perdu.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { toursBruts } from '../maire.ts';
import { DU_USER, NOTIFICATIONS } from './fixtures-notifications.ts';

test('fixtures factices : aucun chemin, nom ni identifiant du poste', () => {
  assert.doesNotMatch(JSON.stringify([NOTIFICATIONS, DU_USER]), /\/home\/|kkuette|gc-cockpit|claude-1000|bright|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/);
});

test('notifications : repliées en ligne système, avec leur nature', () => {
  for (const [nature, ligne] of NOTIFICATIONS) {
    const tours = toursBruts(ligne);
    assert.equal(tours.length, 1, String(ligne.uuid));
    assert.equal(tours[0].sys, nature, String(ligne.uuid));
  }
});

test('messages du user : bulles du user, texte intact', () => {
  for (const [texte, ligne] of DU_USER) {
    assert.deepEqual(
      toursBruts(ligne).map((t) => [t.role, t.sys, t.text]),
      [['user', null, texte]],
      String(ligne.uuid),
    );
  }
});
