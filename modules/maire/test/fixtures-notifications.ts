// Fixtures factices des lignes du transcript du maire qui arrivent sous le rôle `user`, une par nature (ticket #71).
// Formes relevées le 2026-11-11 sur de vrais transcripts de maire (Claude Code 2.1, Gas City 1.5) ; contenus,
// ids, noms et horodatages réécrits à la main, aucune donnée réelle. Seuls les champs que lit le module sont
// gardés. `RAPPELS_LIBRES` suit le format de Gas City (réveils différés tapés quand la session redevient libre),
// non observé dans les transcripts relevés.
//
// Constat du relevé : aucun transcript ne garde l'enveloppe « The user sent a new message while you were working » ;
// un message du user reçu en cours de tour y est une ligne `attachment` `queued_command` (texte brut, origine
// `human`) ou une ligne `user` de `promptSource` `queued`.
import type { Json } from '../maire.ts';

const ts = (s: number) => `2026-11-11T00:10:${String(s).padStart(2, '0')}.000Z`;
const user = (uuid: string, s: number, content: unknown, kw: Json = {}): Json => ({
  type: 'user',
  uuid,
  timestamp: ts(s),
  message: { role: 'user', content },
  ...kw,
});
const HUMAIN = { origin: { kind: 'human' }, promptSource: 'typed', turnOrigin: 'human' };
const queued = (uuid: string, s: number, prompt: string, origin: Json, commandMode = 'prompt'): Json => ({
  type: 'attachment',
  uuid,
  timestamp: ts(s),
  attachment: { type: 'queued_command', prompt, commandMode, origin, source_uuid: `src-${uuid}`, delivery_id: `liv-${uuid}` },
});
const rappel = (...items: string[]) =>
  `<system-reminder>\nYou have ${items.length === 1 ? 'a deferred reminder that was' : `${items.length} deferred reminders that were`} queued until a safe boundary:\n\n${items.map((i) => `- ${i}\n`).join('')}\nHandle them after this turn.\n</system-reminder>`;

// Notifications : chaque tour texte attendu replié, avec cette nature.
export const NOTIFICATIONS: [string, Json][] = [
  [
    'notification de tâche',
    user(
      'n1',
      1,
      '<task-notification>\n<task-id>tache01</task-id>\n<summary>Monitor event: "Veille des chaînes"</summary>\n<event>10:38 #4 étape revue</event>\n</task-notification>',
      { origin: { kind: 'task-notification', producer: 'session-task' }, promptSource: 'system', turnOrigin: 'task_notification' },
    ),
  ],
  [
    'notification de tâche',
    // Origine seule : la nature tient au champ, pas au début du texte.
    user('n2', 2, [{ type: 'text', text: 'Background shell command finished' }], { origin: { kind: 'task-notification' }, promptSource: 'system' }),
  ],
  ['courrier', user('n3', 3, rappel('[mail] You have mail from essai/agent-1'), HUMAIN)],
  ['courrier', user('n4', 4, rappel('[mail] You have mail from human'), { ...HUMAIN, promptSource: 'queued' })],
  ['courrier', queued('n5', 5, rappel('[mail] You have mail from agent-2'), { kind: 'human' })],
  ['rappel', user('n6', 6, rappel('[session] Essai du facteur : rien à faire.'), HUMAIN)],
  ['rappel', user('n7', 7, rappel('[mail] You have mail from agent-3', '[queue] Relance du lot'), HUMAIN)],
  ['rappel', user('n8', 8, 'Deferred reminders:\n- [session] Relance du superviseur\n\nThese were queued until the session went idle.\n', HUMAIN)],
  ['message de démarrage de Gas City', user('n9', 9, '\n\n<pasted_content id="ab12">\n[essai] mayor • 2026-11-11T00:00:00\n\n# Mayor\n…\n</pasted_content>', HUMAIN)],
  ['résumé de compaction', user('n10', 10, 'This session is being continued from a previous conversation…', { isCompactSummary: true, isVisibleInTranscriptOnly: true })],
];

// Messages du user : chaque tour attendu en bulle du user, texte intact.
export const DU_USER: [string, Json][] = [
  ['oui go', user('u1', 11, 'oui go', HUMAIN)],
  ['continuons ce ticket', user('u2', 12, 'continuons ce ticket', { ...HUMAIN, promptSource: 'queued' })],
  ['ajuste aussi les modèles', queued('u3', 13, 'ajuste aussi les modèles', { kind: 'human' })],
  ['[Planche essai « Démonstration » · point « barre B »] la barre', user('u4', 14, '[Planche essai « Démonstration » · point « barre B »] la barre', HUMAIN)],
  // Le user cite une balise : le texte n'est pas entièrement enveloppé, il reste à lui.
  ['pourquoi ce <system-reminder>x</system-reminder> ?', user('u5', 15, 'pourquoi ce <system-reminder>x</system-reminder> ?', HUMAIN)],
  ['<system-reminder>x</system-reminder> et la suite', user('u6', 16, '<system-reminder>x</system-reminder> et la suite', HUMAIN)],
];
