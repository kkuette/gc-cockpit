// Garde des fixtures de commandes : factices (rien du poste), et fidèles aux invariants relevés sur la session jetable.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as F from './fixtures-commandes.ts';

const toutes = Object.values(F).flat();

test('fixtures factices : aucun chemin, nom ni identifiant du poste', () => {
  assert.ok(toutes.length > 20);
  assert.doesNotMatch(JSON.stringify(toutes), /\/home\/|kkuette|gc-cockpit|claude-1000|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/);
});

test('file : chaque élément mis en file ressort une fois (dequeue, remove), et dequeue ne porte ni contenu ni uuid', () => {
  for (const jeu of [F.FILE_PENDANT_TOUR, F.FILE_COMMANDE_PROMPT]) {
    const ops = jeu.filter((l) => l.type === 'queue-operation');
    const n = (o: string) => ops.filter((l) => l.operation === o).length;
    assert.equal(n('enqueue'), n('dequeue') + n('remove'));
    for (const d of ops.filter((l) => l.operation === 'dequeue')) assert.ok(!('content' in d) && !('uuid' in d));
    assert.ok(ops.every((l) => !('uuid' in l)));
  }
});

test('formes : commandes `!` en user, commandes locales en system/local_command, `!` retiré de la file', () => {
  assert.ok(F.SHELL_OK.slice(0, 2).every((l) => l.type === 'user'));
  assert.ok(F.COMMANDE_LOCALE.slice(0, 2).every((l) => l.type === 'system' && l.subtype === 'local_command'));
  assert.ok(F.FILE_PENDANT_TOUR.filter((l) => l.operation === 'enqueue').every((l) => !String(l.content).startsWith('!')));
});
