// Garde des fixtures de tâches de fond : factices (rien du poste), et fidèles aux formes relevées.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Json } from '../maire.ts';
import * as F from './fixtures-taches.ts';

const ms = new Date(2026, 9, 21, 11, 38, 1).getTime();
const toutes: Json[] = [
  F.lancementBash('a', 'desc', 'echo ok', ms),
  F.resultatBash('a', 'c1', ms),
  F.resultatBashPremierPlan('b', ms),
  F.lancementMonitor('c', 'veille', 'tail -f x', ms),
  F.resultatMonitor('c', 'm1', ms),
  F.lancementAgent('d', 'sous-agent', ms),
  F.resultatAgent('d', 'ag1', ms),
  F.lancementWorkflow('e', 'chaîne', ms),
  F.resultatWorkflow('e', 'wf1', ms),
  F.taskStop('f', 'm1', ms),
  F.resultatTaskStop('f', 'm1', ms),
  F.finCommande('c1', 'desc', 0, ms),
  F.finAgent('ag1', 'sous-agent', ms),
  F.evenement('m1', 'veille', 'ligne', ms),
  F.expiration('m1', 'veille', 3, ms),
  F.remiseUser(F.finAgent('ag1', 'sous-agent', ms), ms),
  F.remisePiece(F.evenement('m1', 'veille', 'ligne', ms), ms),
  F.lancementAgent321('g', 'sous-agent', ms),
  F.resultatAgent321('g', 'ag2', 'sous-agent', ms),
  F.resultatAgentPremierPlan('h', 'ag3', ms),
  F.finAgent321('ag2', 'g', 'sous-agent', ms),
];

test('fixtures factices : aucun chemin, nom ni identifiant du poste', () => {
  assert.doesNotMatch(JSON.stringify(toutes), /\/home\/|kkuette|gc-cockpit|claude-1000|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/);
  assert.match(F.sortieDe('c1'), /^\/tmp\/essai\//);
});

test('formes : lancement en assistant/tool_use, résultat en user/tool_result, notification en queue-operation sans uuid', () => {
  for (const l of toutes) assert.ok(!('uuid' in l));
  const bloc = (l: Json) => ((l.message as Json).content as Json[])[0];
  const [bash, resultat, , monitor, rmonitor, agent, , , , , , fin, , evt] = toutes;
  assert.deepEqual([bash.type, bloc(bash).type, (bloc(bash).input as Json).run_in_background], ['assistant', 'tool_use', true]);
  assert.match(String(bloc(resultat).content), /^Command running in background with ID: c1\. Output is being written to: \S+\/c1\.output$/);
  assert.equal((bloc(monitor).input as Json).timeout_ms, 1_800_000);
  assert.deepEqual(rmonitor.toolUseResult, { taskId: 'm1', timeoutMs: 1_800_000, persistent: false });
  assert.equal((bloc(agent).input as Json).run_in_background, true);
  assert.deepEqual([fin.type, fin.operation], ['queue-operation', 'enqueue']);
  assert.match(String(fin.content), /<task-id>c1<\/task-id>[\s\S]*<status>completed<\/status>[\s\S]*\(exit code 0\)/);
  assert.match(String(evt.content), /<summary>Monitor event: "veille"<\/summary>\s*<event>ligne<\/event>/);
});

test('forme 2.1.321 : sous-agent lancé sans run_in_background, identifiant et fichier dans le résultat', () => {
  const bloc = (l: Json) => ((l.message as Json).content as Json[])[0];
  const lancement = F.lancementAgent321('g', 'd', ms);
  const resultat = F.resultatAgent321('g', 'ag2', 'd', ms);
  assert.equal('run_in_background' in (bloc(lancement).input as Json), false);
  assert.match(String((bloc(resultat).content as Json[])[0].text), /^Async agent launched successfully\.[\s\S]*\nagentId: ag2 \([\s\S]*\noutput_file: \S+\/ag2\.output\n/);
  assert.deepEqual([(resultat.toolUseResult as Json).status, (resultat.toolUseResult as Json).outputFile], ['async_launched', F.sortieDe('ag2')]);
  assert.doesNotMatch(JSON.stringify(F.resultatAgentPremierPlan('h', 'ag3', ms)), /output_file|outputFile/);
});
