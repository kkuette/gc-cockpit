// Crochet de session Claude Code : pose la question ouverte du maire pour le cockpit.
//
// Tourne dans la session du maire (Gas City), appelé par Claude Code sur AskUserQuestion.
// Le bloc de réglages qui le branche est posé par le mayor, jamais par ce kit (wiki : Conception).
// - PreToolUse : écrit <dossier>/question-<session Gas City>.json (identifiant de l'appel,
//   questions et options exactes, horodatage), de façon atomique, mode 600 ; le cockpit le lit
//   aussitôt, sans attendre le flux de Gas City.
// - PostToolUse : supprime ce fichier si l'identifiant de l'appel correspond.
// Ne s'active que dans la session dont le gabarit Gas City (GC_TEMPLATE) vaut l'argument
// (défaut : mayor). Ne bloque jamais : rien sur la sortie, code 0, même en cas d'erreur.
// Même format de fichier que le crochet du cockpit d'origine.
//
// Usage : node question.mjs [gabarit] [dossier]   (défaut ~/.cache/gc-cockpit/crochets ; entrée : le JSON du crochet)
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

try {
  const [gabarit = 'mayor', voulu = '~/.cache/gc-cockpit/crochets'] = process.argv.slice(2);
  const sid = process.env.GC_SESSION_ID || '';
  if (process.env.GC_TEMPLATE === gabarit && sid && !sid.includes('/')) {
    const ev = JSON.parse(readFileSync(0, 'utf8'));
    if (ev && typeof ev === 'object' && ev.tool_name === 'AskUserQuestion') {
      const d = voulu.replace(/^~(?=\/|$)/, homedir());
      const chemin = join(d, `question-${sid}.json`);
      if (ev.hook_event_name === 'PreToolUse') {
        mkdirSync(d, { recursive: true, mode: 0o700 });
        const tmp = `${chemin}.${process.pid}.tmp`;
        writeFileSync(tmp, JSON.stringify({ sid, id: ev.tool_use_id, input: ev.tool_input, ts: new Date().toISOString() }), { mode: 0o600 });
        renameSync(tmp, chemin);
      } else if (ev.hook_event_name === 'PostToolUse') {
        try {
          if (JSON.parse(readFileSync(chemin, 'utf8')).id === ev.tool_use_id) rmSync(chemin);
        } catch {
          /* rien à retirer */
        }
      }
    }
  }
} catch {
  /* jamais bloquant : la session du maire passe avant */
}
process.exitCode = 0;
