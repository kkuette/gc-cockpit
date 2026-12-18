// Constructeurs de lignes factices du transcript de Claude Code pour les tâches de fond. Formes relevées le
// 2026-10-22 sur le transcript d'une session de maire (Claude Code 2.1.306), réécrites à la main : descriptions
// neutres, identifiants et chemins factices (`/tmp/essai/…`), aucune ligne brute. Seuls les champs que lit
// `taches.ts` sont gardés (le transcript réel en porte d'autres : uuid, parentUuid, cwd, ...). Les horodatages
// sont des ms (`new Date(2026, 9, 21, 11, 38, 1).getTime()`), rendus en ISO.
import type { Json } from '../maire.ts';

export const SESSION = 'session-essai';
export const DOSSIER_TASKS = `/tmp/essai/${SESSION}/tasks`;
export const sortieDe = (id: string) => `${DOSSIER_TASKS}/${id}.output`;

const iso = (ms: number) => new Date(ms).toISOString();

const lancement = (ms: number, id: string, name: string, input: Json): Json => ({
  type: 'assistant',
  timestamp: iso(ms),
  message: { role: 'assistant', content: [{ type: 'tool_use', id, name, input }] },
});
const resultat = (ms: number, id: string, content: unknown, kw: Json = {}, resultatOutil?: Json): Json => ({
  type: 'user',
  timestamp: iso(ms),
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...kw }] },
  ...(resultatOutil ? { toolUseResult: resultatOutil } : {}),
});

// Commande : `run_in_background: true` au lancement ; le résultat annonce l'identifiant et le fichier de sortie.
export const lancementBash = (id: string, description: string, commande: string, ms: number, fond = true): Json =>
  lancement(ms, id, 'Bash', { command: commande, description, ...(fond ? { run_in_background: true } : {}) });
export const resultatBash = (id: string, tache: string, ms: number): Json =>
  resultat(ms, id, `Command running in background with ID: ${tache}. Output is being written to: ${sortieDe(tache)}`);
export const resultatBashPremierPlan = (id: string, ms: number, sortie = 'ok'): Json =>
  resultat(ms, id, [{ type: 'text', text: sortie }], {}, { stdout: sortie, stderr: '', interrupted: false });

// Surveillance : le résultat annonce « Monitor started (task <id>, expires in 30m … » et porte `toolUseResult.taskId`.
export const lancementMonitor = (id: string, description: string, commande: string, ms: number): Json =>
  lancement(ms, id, 'Monitor', { description, command: commande, timeout_ms: 1_800_000 });
export const resultatMonitor = (id: string, tache: string, ms: number): Json =>
  resultat(ms, id, `Monitor started (task ${tache}, expires in 30m). You will be notified on each event.`, {}, { taskId: tache, timeoutMs: 1_800_000, persistent: false });

// Sous-agent : le résultat porte `agentId: <id>` et `output_file: <…>/tasks/<id>.output`.
export const lancementAgent = (id: string, description: string, ms: number, fond = true): Json =>
  lancement(ms, id, 'Agent', { description, prompt: 'consigne factice', ...(fond ? { run_in_background: true } : {}) });
export const resultatAgent = (id: string, agent: string, ms: number): Json =>
  resultat(ms, id, [{ type: 'text', text: `Async agent launched successfully.\nagentId: ${agent}\noutput_file: ${sortieDe(agent)}` }]);

// Sous-agent, forme relevée le 2026-11-10 sur Claude Code 2.1.321 (transcript d'un maire, réécrite à la main) :
// l'entrée n'a PAS `run_in_background` ; le résultat annonce l'identifiant et le fichier de sortie entre des consignes
// au modèle, et `toolUseResult` les porte aussi (`status: 'async_launched'`).
export const lancementAgent321 = (id: string, description: string, ms: number, plus: Json = {}): Json =>
  lancement(ms, id, 'Agent', { description, prompt: 'consigne factice', subagent_type: 'general-purpose', model: 'opus', ...plus });
export const resultatAgent321 = (id: string, agent: string, description: string, ms: number, resolvedModel = 'opus'): Json =>
  resultat(
    ms,
    id,
    [
      {
        type: 'text',
        text:
          'Async agent launched successfully. (This tool result is internal metadata — never quote or paste any part of it, including the agentId below, into a user-facing reply.)\n' +
          `agentId: ${agent} (internal ID - do not mention to user. Use SendMessage with to: '${agent}', summary: '<5-10 word recap>' to continue this agent.)\n` +
          'The agent is working in the background. You will be notified automatically when it completes.\n' +
          `output_file: ${sortieDe(agent)}\n` +
          'Do NOT Read or tail this file via the shell tool — it is the full subagent JSONL transcript and reading it will overflow your context.',
      },
    ],
    {},
    { isAsync: true, status: 'async_launched', agentId: agent, description, resolvedModel, prompt: 'consigne factice', outputFile: sortieDe(agent), canReadOutputFile: false, canContinueAgent: true },
  );
// Sous-agent rendu dans le tour : sa réponse, éventuellement un agentId pour reprise, jamais de fichier de sortie.
export const resultatAgentPremierPlan = (id: string, agent: string, ms: number): Json =>
  resultat(ms, id, [{ type: 'text', text: `Réponse factice du sous-agent.\nagentId: ${agent} (for resuming to continue this agent's work if needed)` }], {}, { status: 'completed', agentId: agent, content: [] });
// Fin en 2.1.321 : la notification porte aussi le tool-use-id et une note.
export const finAgent321 = (tache: string, idLancement: string, description: string, ms: number): Json =>
  notification({ ms, tache, lancement: idLancement, summary: `Agent \"${description}\" finished` });

// Workflow : format non relevé. `tache` null = un résultat sans identifiant.
export const lancementWorkflow = (id: string, description: string, ms: number): Json => lancement(ms, id, 'Workflow', { description });
export const resultatWorkflow = (id: string, tache: string | null, ms: number): Json =>
  resultat(ms, id, tache ? `Workflow started. task id: ${tache}` : 'Workflow started.', {}, tache ? { taskId: tache } : undefined);

// Arrêt : `TaskStop` puis son résultat JSON.
export const taskStop = (id: string, tache: string, ms: number): Json => lancement(ms, id, 'TaskStop', { task_id: tache });
export const resultatTaskStop = (id: string, tache: string, ms: number, commande = 'sleep 600'): Json =>
  resultat(ms, id, JSON.stringify({ message: `Successfully stopped task: ${tache} (${commande})`, task_id: tache, task_type: 'local_bash', command: commande }));

export const resultatTaskStopRefuse = (id: string, ms: number, erreur = true): Json =>
  resultat(ms, id, 'No task found with ID: inconnue', erreur ? { is_error: true } : {});

// Notification : ligne `queue-operation`, sans uuid, dont le contenu porte les balises.
export function notification({ ms, tache, lancement: idLancement, status = 'completed', summary, event }: { ms: number; tache?: string; lancement?: string; status?: string; summary: string; event?: string }): Json {
  const balises = [
    tache ? `<task-id>${tache}</task-id>` : '',
    idLancement ? `<tool-use-id>${idLancement}</tool-use-id>` : '',
    tache ? `<output-file>${sortieDe(tache)}</output-file>` : '',
    `<status>${status}</status>`,
    `<summary>${summary}</summary>`,
    event === undefined ? '' : `<event>${event}</event>`,
  ].filter(Boolean);
  return { type: 'queue-operation', operation: 'enqueue', timestamp: iso(ms), sessionId: 's-essai', content: `<task-notification>\n${balises.join('\n')}\n</task-notification>` };
}
export const finCommande = (tache: string, description: string, code: number, ms: number): Json =>
  notification({ ms, tache, status: code === 0 ? 'completed' : 'failed', summary: `Background command "${description}" ${code === 0 ? 'completed' : 'failed'} (exit code ${code})` });
export const finAgent = (tache: string, description: string, ms: number): Json => notification({ ms, tache, summary: `Agent "${description}" finished` });
export const evenement = (tache: string, description: string, texte: string, ms: number): Json =>
  notification({ ms, tache, summary: `Monitor event: "${description}"`, event: texte });
export const expiration = (tache: string, description: string, evenements: number, ms: number): Json =>
  evenement(tache, description, `[Monitor expired after 30m with ${evenements} events delivered. Re-arm it to keep watching.]`, ms);
// Remise au modèle de la même notification, au contenu identique, de quelques ms à une vingtaine de secondes plus
// tard : message `user` à contenu texte entre deux tours, pièce `queued_command` quand elle est absorbée en plein tour
// (la file note alors un `remove` `absorbed_mid_turn`, que le relevé ignore). Le flux raw de Gas City ne rejoue que ces deux formes.
export const remiseUser = (n: Json, ms: number): Json => ({
  type: 'user',
  timestamp: iso(ms),
  message: { role: 'user', content: n.content },
  origin: { kind: 'task-notification', producer: 'session-task' },
});
export const remisePiece = (n: Json, ms: number): Json => ({
  type: 'attachment',
  timestamp: iso(ms),
  attachment: { type: 'queued_command', prompt: n.content, commandMode: 'task-notification', timestamp: iso(ms) },
});
