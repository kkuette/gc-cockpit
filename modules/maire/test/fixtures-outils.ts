// Appels d'outils et résultats de toutes les formes relevées dans un transcript de Claude Code 2.1.322 (gc-cockpit#74), refaits avec des
// contenus inventés : chemins `/exemple/...`, serveurs MCP `mcp__exemple__...`, images de quelques octets. Aucune ligne d'un vrai fil.
import type { Json } from '../maire.ts';

// PNG de 1 × 1 pixel, valide (l'essai au navigateur l'affiche).
export const PNG_1X1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
export const JPEG_FAUX = '/9j/4AAQSkZJRgABAQ=='; // quelques octets : le serveur ne les décode pas pour les mesurer

export const appel = (id: string, nom: string, input: Json): Json => ({ type: 'assistant', uuid: `a-${id}`, message: { content: [{ type: 'tool_use', id, name: nom, input }] } });
export const resultat = (id: string, content: unknown, erreur = false): Json => ({
  type: 'user',
  uuid: `r-${id}`,
  message: { content: [{ type: 'tool_result', tool_use_id: id, content, ...(erreur ? { is_error: true } : {}) }] },
});
export const image = (type: string, data: string): Json => ({ type: 'image', source: { type: 'base64', media_type: type, data } });

export interface Fixture {
  nom: string;
  forme: string; // forme du résultat
  entree: Json;
  contenu: unknown; // `content` du tool_result ; undefined = appel sans résultat
  erreur?: boolean;
}

// Un cas par outil du relevé et par forme de résultat.
export const FIXTURES: Fixture[] = [
  { nom: 'Bash', forme: 'texte', entree: { command: 'git status', description: 'Voir l’état' }, contenu: 'On branch exemple\nnothing to commit' },
  { nom: 'Bash', forme: 'erreur', entree: { command: 'exit 3' }, contenu: 'Exit code 3\néchec inventé', erreur: true },
  { nom: 'Bash', forme: 'sans résultat', entree: { command: 'sleep 600' }, contenu: undefined },
  { nom: 'Edit', forme: 'texte', entree: { file_path: '/exemple/a.ts', old_string: 'x', new_string: 'y' }, contenu: 'The file /exemple/a.ts has been updated.' },
  { nom: 'Write', forme: 'texte', entree: { file_path: '/exemple/b.ts', content: 'export {};\n' }, contenu: 'File created successfully at: /exemple/b.ts' },
  { nom: 'Read', forme: 'texte', entree: { file_path: '/exemple/c.ts' }, contenu: '1\tligne un\n2\tligne deux' },
  { nom: 'Read', forme: 'blocs[image png]', entree: { file_path: '/exemple/capture.png' }, contenu: [image('image/png', PNG_1X1)] },
  { nom: 'Read', forme: 'erreur', entree: { file_path: '/exemple/absent.ts' }, contenu: 'File does not exist.', erreur: true },
  { nom: 'Grep', forme: 'texte', entree: { pattern: 'exemple', path: '/exemple' }, contenu: 'Found 2 files\n/exemple/a.ts\n/exemple/b.ts' },
  { nom: 'Glob', forme: 'texte', entree: { pattern: '**/*.ts' }, contenu: '/exemple/a.ts\n/exemple/b.ts' },
  { nom: 'mcp__exemple__executer', forme: 'blocs[text]', entree: { code: 'return 1 + 1', langage: 'js' }, contenu: [{ type: 'text', text: '{"resultat":2}' }] },
  { nom: 'mcp__exemple__executer', forme: 'erreur', entree: { code: 'boom' }, contenu: [{ type: 'text', text: 'ReferenceError inventée' }], erreur: true },
  { nom: 'mcp__exemple__capturer', forme: 'blocs[image jpeg, text]', entree: { action: 'screenshot' }, contenu: [image('image/jpeg', JPEG_FAUX), { type: 'text', text: 'Capture prise' }] },
  { nom: 'mcp__exemple__lot', forme: 'blocs[image ×3, text]', entree: { actions: [{ action: 'clic' }, { action: 'capture' }] }, contenu: [image('image/png', PNG_1X1), image('image/png', PNG_1X1), image('image/jpeg', JPEG_FAUX), { type: 'text', text: 'Actions faites' }] },
  { nom: 'mcp__exemple__lire', forme: 'texte', entree: { id: 'doc-1' }, contenu: 'texte inventé' },
  { nom: 'ToolSearch', forme: 'blocs[tool_reference]', entree: { query: 'select:Alpha,Beta', max_results: 2 }, contenu: [{ type: 'tool_reference', tool_name: 'Alpha' }, { type: 'tool_reference', tool_name: 'mcp__exemple__beta' }] },
  { nom: 'AskUserQuestion', forme: 'texte', entree: { questions: [{ question: 'Laquelle ?', header: 'Choix', multiSelect: false, options: [{ label: 'A', description: 'a' }, { label: 'B', description: 'b' }] }] }, contenu: 'User answered' },
  { nom: 'Agent', forme: 'blocs[text]', entree: { description: 'Chercher un exemple', prompt: 'Cherche.', subagent_type: 'general-purpose' }, contenu: [{ type: 'text', text: 'Trouvé.' }] },
  { nom: 'Skill', forme: 'texte', entree: { skill: 'exemple-skill' }, contenu: 'Launching skill: exemple-skill' },
  { nom: 'WebFetch', forme: 'erreur', entree: { url: 'https://exemple.invalid/page', prompt: 'Résume' }, contenu: 'Request failed', erreur: true },
  { nom: 'WebSearch', forme: 'texte', entree: { query: 'exemple de recherche' }, contenu: 'Web search results…' },
  { nom: 'Monitor', forme: 'texte', entree: { description: 'surveille une sortie', command: 'tail -f /exemple/log' }, contenu: 'Monitor started' },
  { nom: 'TaskStop', forme: 'texte', entree: { task_id: 'b1a2c3d4e' }, contenu: 'Task stopped' },
  { nom: 'ScheduleWakeup', forme: 'texte', entree: { delaySeconds: 270, reason: 'attend la CI', prompt: 'reprends' }, contenu: 'Scheduled' },
  { nom: 'CronCreate', forme: 'texte', entree: { cron: '*/5 * * * *', prompt: 'exemple', recurring: true }, contenu: 'Created job 1' },
  { nom: 'CronDelete', forme: 'texte', entree: { id: 'job-1' }, contenu: 'Deleted' },
  { nom: 'CronList', forme: 'texte (entrée vide)', entree: {}, contenu: 'No jobs' },
  { nom: 'SendMessage', forme: 'blocs[text]', entree: { to: 'agent-exemple', message: 'salut' }, contenu: [{ type: 'text', text: 'Sent' }] },
  { nom: 'Artifact', forme: 'texte', entree: { action: 'publish', file_path: '/exemple/page.html' }, contenu: 'Published' },
  { nom: 'SendFeedback', forme: 'texte', entree: { type: 'bug', title: 'Titre inventé', details: 'd' }, contenu: 'Queued' },
  { nom: 'OutilDuFutur', forme: 'texte', entree: { alpha: 'premier champ texte', n: 3 }, contenu: 'ok' },
  { nom: 'mcp__exemple__neuf', forme: 'texte (aucun champ texte)', entree: { n: 3, ok: true }, contenu: 'ok' },
  { nom: 'mcp__exemple__vide', forme: 'résultat vide (liste)', entree: { id: 'x' }, contenu: [] },
  { nom: 'Bash', forme: 'résultat vide (texte)', entree: { command: 'true' }, contenu: '' },
  { nom: 'Bash', forme: 'refus par le user', entree: { command: 'rm -r /exemple' }, contenu: "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.", erreur: true },
  { nom: 'Bash', forme: 'refus par un contrôle', entree: { command: 'curl exemple' }, contenu: 'Permission for this command was denied by a hook: motif inventé', erreur: true },
  { nom: 'Bash', forme: 'interruption (session finie)', entree: { command: 'make' }, contenu: "[Tool call interrupted: the session ended before this call's result was recorded]", erreur: true },
];

// Les deux lignes (appel, résultat) d'une fixture ; l'id suit son rang.
export function lignes(f: Fixture, i: number): Json[] {
  const id = `toolu_${String(i).padStart(3, '0')}`;
  return [appel(id, f.nom, f.entree), ...(f.contenu === undefined ? [] : [resultat(id, f.contenu, f.erreur)])];
}
