// Fixtures factices des lignes du transcript de Claude Code pour les commandes `!` et `/` et la file
// d'attente. Formes relevées le 2026-10-21 sur une session jetable (Claude Code 2.1.306, socket tmux à
// part, dossier temporaire, collage comme Gas City) ; contenus, ids et horodatages réécrits à la main,
// aucune donnée réelle. Seuls les champs que lit le module sont gardés (le transcript réel en porte
// d'autres : parentUuid, sessionId, cwd, version, ...). Les observations complètes sont dans la description
// de la MR du ticket #5. Les éléments marqués « non observé » suivent les exigences, pas une session.
import type { Json } from '../maire.ts';

const ts = (s: number) => `2026-10-21T05:30:${String(s).padStart(2, '0')}.000Z`;
const user = (uuid: string, s: number, content: unknown, kw: Json = {}): Json => ({
  type: 'user',
  uuid,
  timestamp: ts(s),
  message: { role: 'user', content },
  ...kw,
});
const systeme = (uuid: string, s: number, subtype: string, content: string, kw: Json = {}): Json => ({
  type: 'system',
  uuid,
  timestamp: ts(s),
  subtype,
  content,
  level: 'info',
  isMeta: false,
  ...kw,
});
const assistant = (uuid: string, s: number, texte: string): Json => ({
  type: 'assistant',
  uuid,
  timestamp: ts(s),
  message: { role: 'assistant', content: [{ type: 'text', text: texte }] },
});
// `queue-operation` : ni uuid ni commandUuid sauf `remove` absorbé ; un horodatage à la milliseconde.
const file = (operation: string, s: number, kw: Json = {}): Json => ({ type: 'queue-operation', operation, timestamp: ts(s), sessionId: 's-essai', ...kw });

// `!echo bonjour` : deux entrées `user`, la commande sans le `!`, puis la sortie (stdout et stderr toujours
// présentes, éventuellement vides). Aucun code de sortie. Claude Code enchaîne un tour de modèle ensuite.
export const SHELL_OK: Json[] = [
  user('f-sh1', 1, '<bash-input>echo bonjour</bash-input>'),
  user('f-sh2', 1, '<bash-stdout>bonjour</bash-stdout><bash-stderr></bash-stderr>'),
  assistant('f-sh3', 2, 'La commande a répondu.'),
];

// `!ls /nulle/part` : stdout vide, message d'erreur dans stderr.
export const SHELL_ERREUR: Json[] = [
  user('f-se1', 3, '<bash-input>ls /nulle/part</bash-input>'),
  user('f-se2', 3, "<bash-stdout></bash-stdout><bash-stderr>ls: cannot access '/nulle/part': No such file or directory\n</bash-stderr>"),
];

// Sortie réelle contenant des séquences ANSI (ESC réels) : deux entrées `system`/`local_command`, la commande
// puis la sortie, plus une entrée `user` isMeta (le même texte en markdown, écartée de l'affichage). C'est la
// forme d'une commande locale comme `/context` : PAS des entrées `user`.
export const COMMANDE_LOCALE: Json[] = [
  systeme('f-cl1', 5, 'local_command', '<command-name>/context</command-name>\n            <command-message>context</command-message>\n            <command-args></command-args>'),
  systeme('f-cl2', 5, 'local_command', '<local-command-stdout> \u001b[1mContext Usage\u001b[22m\n\u001b[38;5;244m⛁ \u001b[38;5;246m⛶ ⛶ \u001b[39m  modele-fixture\n\u001b[38;5;246m41.7k/1m tokens (4%)\u001b[39m\n</local-command-stdout>', { commandRun: 'context' }),
  user('f-cl3', 5, '## Context Usage\n\n**Model:** modele-fixture  \n**Tokens:** 41.7k / 1m (4%)\n', { isMeta: true }),
];

// Commande de type prompt (commande ou skill de l'utilisateur) : UNE entrée `user` qui porte les trois
// balises, dans l'ordre message, name, args (pas name, message, args), puis le prompt développé en `isMeta`
// et la réponse du modèle.
export const COMMANDE_PROMPT: Json[] = [
  user('f-cp1', 8, '<command-message>salut</command-message>\n<command-name>/salut</command-name>\n<command-args>ça va</command-args>'),
  user('f-cp2', 8, [{ type: 'text', text: 'Réponds seulement le mot : ok. ça va\n' }], { isMeta: true }),
  assistant('f-cp3', 9, 'ok'),
];

// Commande inconnue : deux entrées `system`/`informational`, sans balise ; rien à typer.
export const COMMANDE_INCONNUE: Json[] = [
  systeme('f-ci1', 10, 'informational', 'Unknown command: /salut'),
  systeme('f-ci2', 10, 'informational', 'Args from unknown skill: test'),
];

// Non observé (exigences, F3) : commande locale sans sortie.
export const COMMANDE_SANS_SORTIE: Json[] = [
  systeme('f-cs1', 11, 'local_command', '<command-name>/clear</command-name>\n            <command-message>clear</command-message>\n            <command-args></command-args>'),
  systeme('f-cs2', 11, 'local_command', '<local-command-stdout>(no content)</local-command-stdout>'),
];

// Entrée balisée mal formée (balise non fermée) : doit retomber sur la bulle texte, sans perte.
export const BALISE_MAL_FORMEE: Json[] = [user('f-mf1', 12, '<bash-input>echo sans fermeture')];

// Pendant un tour : `!echo` et `/context` sont mis en file (contenu sans le `!`, donc indiscernable d'un message
// normal par la seule ligne), ne sont PAS absorbés en cours de tour, et sortent un par un à la fin : une ligne
// `dequeue` (sans contenu, sans uuid) par élément, juste avant son exécution. Un message normal est mis en file
// puis aussitôt `remove` (reason absorbed_mid_turn, commandUuid, deliveryId) et rejoué par une entrée
// `attachment` de type `queued_command`, rendue dans le contexte du tour en cours.
export const FILE_PENDANT_TOUR: Json[] = [
  user('f-ft0', 20, 'Compte jusqu\'à 3.'),
  file('enqueue', 21, { content: 'echo pendant-le-tour' }),
  file('enqueue', 22, { content: '/context' }),
  file('enqueue', 23, { content: 'message normal en file' }),
  file('remove', 23, { content: 'message normal en file', reason: 'absorbed_mid_turn', commandUuid: 'f-cmd-1', deliveryId: 'f-liv-1' }),
  {
    type: 'attachment',
    uuid: 'f-ft1',
    timestamp: ts(24),
    attachment: {
      type: 'queued_command',
      prompt: 'message normal en file',
      source_uuid: 'f-cmd-1',
      delivery_id: 'f-liv-1',
      commandMode: 'prompt',
      origin: { kind: 'human' },
      timestamp: ts(24),
      humanTurn: true,
    },
  },
  assistant('f-ft2', 30, '3'),
  file('dequeue', 31), // premier élément : echo pendant-le-tour
  systeme('f-ft3', 31, 'turn_duration', '', { isMeta: false }),
  user('f-ft4', 32, '<bash-input>echo pendant-le-tour</bash-input>'),
  user('f-ft5', 32, '<bash-stdout>pendant-le-tour</bash-stdout><bash-stderr></bash-stderr>'),
  assistant('f-ft6', 33, 'Fait.'),
  file('dequeue', 34), // second élément : /context
  systeme('f-ft7', 34, 'turn_duration', '', { isMeta: false }),
  systeme('f-ft8', 35, 'local_command', '<command-name>/context</command-name>\n            <command-message>context</command-message>\n            <command-args></command-args>'),
  systeme('f-ft9', 35, 'local_command', '<local-command-stdout> \u001b[1mContext Usage\u001b[22m\n</local-command-stdout>', { commandRun: 'context' }),
];

// Une commande de type prompt mise en file pendant un tour : même schéma (contenu sans rien d'autre que le texte
// tapé), exécutée après un `dequeue`, avec la forme COMMANDE_PROMPT.
export const FILE_COMMANDE_PROMPT: Json[] = [
  file('enqueue', 40, { content: '/salut pendant' }),
  file('dequeue', 46),
  ...COMMANDE_PROMPT.map((l, i) => ({ ...l, uuid: `f-fp${i}` })),
];

