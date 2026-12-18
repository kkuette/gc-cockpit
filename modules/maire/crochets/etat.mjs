// Crochet de session Claude Code : état en direct du maire pour le cockpit.
//
// Tourne dans la session du maire (Gas City), appelé par Claude Code à chaque UserPromptSubmit,
// PreToolUse, PostToolUse, Stop et Notification. Le bloc de réglages qui le branche est posé
// par le mayor, jamais par ce kit (wiki : Conception). Écrit <dossier>/etat-<session>.json, en
// atomique, mode 600 : état (travail, attente, notification), début du tour, outil en cours et
// son début, dernier événement, chemin du transcript (le cockpit en lit la suite directement).
// Ne s'active que dans la session dont le gabarit Gas City (GC_TEMPLATE) vaut l'argument
// (défaut : mayor). Rapide (aucun réseau, un petit fichier lu et un écrit) et jamais bloquant :
// rien sur la sortie, code 0, même en cas d'erreur. Même format de fichier que le crochet du
// cockpit d'origine.
//
// Usage : node etat.mjs [gabarit] [dossier]   (défaut ~/.cache/gc-cockpit/crochets ; entrée : le JSON du crochet)
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const objet = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : null);

// « [Bash] git status », 160 caractères au plus.
function outil(nom, entree) {
  const inp = objet(entree) ?? {};
  const k = ['description', 'command', 'file_path', 'pattern', 'url', 'query'].find((x) => typeof inp[x] === 'string');
  const arg = k ? inp[k].split(/\s+/).filter(Boolean).join(' ') : '';
  return [...`[${nom}] ${arg}`].slice(0, 160).join('');
}

try {
  const [gabarit = 'mayor', voulu = '~/.cache/gc-cockpit/crochets'] = process.argv.slice(2);
  const sid = process.env.GC_SESSION_ID || '';
  const ev = process.env.GC_TEMPLATE === gabarit && sid && !sid.includes('/') ? objet(JSON.parse(readFileSync(0, 'utf8'))) : null;
  const nom = ev?.hook_event_name;
  if (ev && ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Stop', 'Notification'].includes(nom)) {
    const d = voulu.replace(/^~(?=\/|$)/, homedir());
    const chemin = join(d, `etat-${sid}.json`);
    let st = {};
    try {
      st = objet(JSON.parse(readFileSync(chemin, 'utf8'))) ?? {};
    } catch {
      /* premier événement */
    }
    const maintenant = Date.now() / 1000;
    if (nom === 'UserPromptSubmit') Object.assign(st, { etat: 'travail', depuis: maintenant, outil: null, outil_ts: null, message: null });
    else if (nom === 'PreToolUse') {
      Object.assign(st, { etat: 'travail', outil: outil(ev.tool_name, ev.tool_input), outil_ts: maintenant, message: null });
      if (!('depuis' in st)) st.depuis = maintenant; // comme setdefault : un « null » posé par Stop reste
    } else if (nom === 'PostToolUse') Object.assign(st, { etat: 'travail', outil: null, outil_ts: null });
    else if (nom === 'Stop') Object.assign(st, { etat: 'attente', depuis: null, outil: null, outil_ts: null, message: null });
    else Object.assign(st, { etat: 'notification', message: [...String(ev.message ?? '')].slice(0, 300).join('') });
    Object.assign(st, { evenement: nom, ts: maintenant, transcript: ev.transcript_path ?? null });
    mkdirSync(d, { recursive: true, mode: 0o700 });
    const tmp = `${chemin}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(st), { mode: 0o600 });
    renameSync(tmp, chemin);
  }
} catch {
  /* jamais bloquant : la session du maire passe avant */
}
process.exitCode = 0;
