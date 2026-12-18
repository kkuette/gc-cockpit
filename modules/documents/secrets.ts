// LA liste des fichiers que le lecteur refuse, même sous une racine déclarée, à l'ouverture comme dans l'arbre.
// Un seul fichier, testé (test/secrets.test.ts). Chaque motif s'applique à chaque segment du chemin sous la
// racine, casse ignorée ; un segment qui correspond refuse tout ce qui est dessous.
// Faux positifs assumés (`tokenizer.py`, `secretariat.md`) : le panneau dit seulement « refusé ».
export const MOTIFS: readonly string[] = [
  '.env', '.env.*', '*.pem', '*.key', 'id_rsa*', 'id_dsa*', 'id_ecdsa*', 'id_ed25519*', '*.p12', '*.pfx',
  '*token*', '*secret*', '*credential*', '*jeton*', '*password*', '*passwd*', '*motdepasse*',
  '.netrc', '.npmrc', '.pgpass', '.pypirc', '.htpasswd', '*.jks', '*.keystore', '*.kdbx',
  '.ssh', '.gnupg', '.git', '.aws', '.kube', '.docker',
];

// Dossiers de l'instance du cockpit (config.json et jeton, état, copie installée, cache) : `dossiers()` les range sous
// `~/.config`, `~/.local/share`, `~/.local/state` ou `~/.cache`, dans un dossier `gc-cockpit`. Un dossier ordinaire qui
// porte ce nom (le dépôt, une tâche) reste ouvrable : seul `gc-cockpit` juste sous l'un de ces quatre est refusé. Le
// dossier d'état est en plus refusé par son chemin réel, et le jeton par son nom (`*jeton*`).
const PARENTS_INSTANCE = new Set(['.config', 'share', 'state', '.cache']);
export const dansInstance = (segments: readonly string[]): boolean => segments.some((s, i) => s.toLowerCase() === 'gc-cockpit' && PARENTS_INSTANCE.has((segments[i - 1] ?? '').toLowerCase()));

const EXPRESSIONS = MOTIFS.map((m) => new RegExp(`^${m.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`, 'i'));

export const segmentSecret = (segment: string): boolean => EXPRESSIONS.some((e) => e.test(segment));
export const estSecret = (segments: readonly string[]): boolean => segments.some(segmentSecret) || dansInstance(segments);
