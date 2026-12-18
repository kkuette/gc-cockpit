// Constructeurs de lignes factices du transcript d'un sous-agent (`<session>/subagents/agent-<id>.jsonl`). Forme
// relevée le 2026-11-10 sur Claude Code 2.1.322, réécrite à la main : consigne, textes, commandes et chemins inventés
// (`/tmp/essai/…`), aucune ligne brute. Tout y porte `isSidechain: true` et `agentId` ; la ligne 0 est la consigne du
// maire (message `user` à contenu texte) ; les appels d'outil ont chacun leur ligne `assistant`, leur résultat une ligne
// `user` avec `toolUseResult`. S'y mêlent des lignes techniques de forme inconnue (`api-request*`, `attachment`) que le
// serveur du maire ignore. Seuls les champs que lit le serveur sont gardés. Horodatages en ms, rendus en ISO.
import type { Json } from '../maire.ts';
import { sortieDe } from './fixtures-taches.ts';

export const AGENT = 'ag-essai';
const iso = (ms: number) => new Date(ms).toISOString();
const base = (ms: number): Json => ({ isSidechain: true, agentId: AGENT, sessionId: 'session-essai', timestamp: iso(ms) });

export const consigne = (ms: number, texte: string): Json => ({ ...base(ms), type: 'user', parentUuid: null, message: { role: 'user', content: texte } });
export const texte = (ms: number, t: string): Json => ({ ...base(ms), type: 'assistant', message: { role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'text', text: t }] } });
export const outil = (ms: number, id: string, name: string, input: Json): Json => ({
  ...base(ms),
  type: 'assistant',
  message: { role: 'assistant', model: 'claude-haiku-5-5', content: [{ type: 'tool_use', id, name, input }] },
});
export const resultat = (ms: number, id: string, contenu: string, toolUseResult?: Json): Json => ({
  ...base(ms),
  type: 'user',
  message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: contenu }] },
  ...(toolUseResult ? { toolUseResult } : {}),
});

// Lignes techniques : le serveur du maire ne les rend pas en tours, et le compteur d'actions ne les compte pas.
export const attachment = (ms: number): Json => ({ ...base(ms), type: 'attachment', attachment: { type: 'hook_success', hookName: 'SessionStart:startup', content: '', exitCode: 0 } });
export const apiRequest = (ms: number): Json => ({ type: 'api-request', agentId: AGENT, timestamp: iso(ms), params: { model: 'claude-haiku-5-5' }, keep: 1 });
export const apiBlob = (): Json => ({ type: 'api-request-blob', agentId: AGENT, hash: 'h0', message: { role: 'user', content: [{ type: 'text', text: 'blob factice' }] } });
// Forme inconnue : un contenu de message qui est un nombre.
export const inconnue = (ms: number): Json => ({ ...base(ms), type: 'assistant', message: { role: 'assistant', content: 42 } });
// Une ligne `assistant` dont le texte fait `octets` octets : au-delà d'une tranche, elle n'est complète dans aucune.
export const geante = (ms: number, octets: number): Json => texte(ms, 'g'.repeat(octets));
// Une ligne géante qui contiendrait des appels d'outil si on l'analysait : le compteur doit la sauter sans la lire.
export const geanteAvecOutils = (ms: number, octets: number): string =>
  JSON.stringify({ ...base(ms), type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'g', name: 'Read', input: { file_path: 'x' } }, { type: 'text', text: 'g'.repeat(octets) }] } });

// Un sous-agent lancé par celui-ci (forme relevée le 2026-11-10 sur 2.1.322, depuis le transcript d'un sous-agent) : la
// ligne `assistant` porte l'`agentId` du PARENT ; le résultat est la même annonce qu'au maire (`agentId`, `output_file`)
// mais sans `toolUseResult`. La fin de l'enfant arrive, elle, dans le transcript du maire (`finAgent321`).
export const lancerEnfant = (ms: number, id: string, description: string, plus: Json = {}): Json => outil(ms, id, 'Agent', { description, prompt: 'consigne factice', subagent_type: 'general-purpose', ...plus });
export const resultatEnfant = (ms: number, id: string, enfant: string): Json =>
  resultat(
    ms,
    id,
    'Async agent launched successfully. (This tool result is internal metadata — never quote or paste any part of it, including the agentId below, into a user-facing reply.)\n' +
      `agentId: ${enfant} (internal ID - do not mention to user. Use SendMessage with to: '${enfant}', summary: '<5-10 word recap>' to continue this agent.)\n` +
      'The agent is working in the background. You will be notified automatically when it completes.\n' +
      `output_file: ${sortieDe(enfant)}\n` +
      'Do NOT Read or tail this file via the shell tool — it is the full subagent JSONL transcript and reading it will overflow your context.',
  );

export const jsonl = (lignes: (Json | string)[]): string => lignes.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n';

// Une conversation complète de dix lignes utiles : consigne, un texte, 3 outils (Read, Grep, Bash) avec leurs résultats,
// puis la réponse finale. `t0` en ms ; une ligne par seconde.
export function conversation(t0 = Date.UTC(2026, 10, 10, 9, 0, 0)): Json[] {
  const s = (k: number) => t0 + k * 1000;
  return [
    consigne(s(0), 'Relire le module et dire ce qui manque.'),
    attachment(s(1)),
    apiRequest(s(1)),
    apiBlob(),
    texte(s(2), 'Je commence par lire le fichier.'),
    outil(s(3), 'tu-r', 'Read', { file_path: '/tmp/essai/module.ts' }),
    resultat(s(4), 'tu-r', 'contenu du fichier', { type: 'text', file: { filePath: '/tmp/essai/module.ts', content: 'contenu du fichier', numLines: 1, startLine: 1, totalLines: 1 } }),
    outil(s(5), 'tu-g', 'Grep', { pattern: 'TODO', path: '/tmp/essai' }),
    resultat(s(6), 'tu-g', 'aucun résultat', { mode: 'content', numFiles: 0, filenames: [], content: '', numLines: 0 }),
    outil(s(7), 'tu-b', 'Bash', { command: 'ls /tmp/essai', description: 'Lister le dossier' }),
    resultat(s(8), 'tu-b', 'module.ts', { stdout: 'module.ts', stderr: '', interrupted: false }),
    inconnue(s(9)),
    texte(s(10), 'Il manque un test pour le cas vide.'),
  ];
}
