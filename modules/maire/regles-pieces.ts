// Pièces jointes au maire (gc-cockpit#54) : les règles pures, partagées par le serveur (pieces.ts) et la page
// (web/), sans aucun accès au disque ni au DOM. À la racine du module et non sous web/ : l'installation ne
// copie pas les sources web, le serveur doit pouvoir les importer. Page wiki : « Module maire », « Pièces jointes ».

export const MAX_PIECE = 25 * 2 ** 20; // octets, par pièce
export const MAX_PIECES = 10; // par message, et pièces non envoyées (en cours ou reçues) pour toute l'instance
export const MAX_EN_COURS = 200 * 2 ** 20; // octets de toutes les pièces non envoyées
export const MORCEAU = 32 * 1024; // octets bruts par morceau : 43 692 caractères en base64, sous la trame de 64 Kio
export const MAX_RANG = Math.ceil(MAX_PIECE / MORCEAU) - 1; // 799
export const ABANDON_MS = 10 * 60_000; // envoi inachevé : effacé après ce silence
export const GARDE_RECUE_MS = 60 * 60_000; // pièce reçue en entier mais pas envoyée : effacée après ce délai sans usage
export const MAX_NOM = 100; // caractères du nom nettoyé
// #114 : refus fermé d'un maire qui lit un autre volume que le cockpit (`acces` non vide) et n'a pas de clé `pieces`. Dit seulement ce qui manque : ni maire, ni clé,
// ni chemin. Importé par le serveur (refus à `piece_debut` et à `envoyer`) et par la page (reconnaissance du refus, sans puce).
export const PIECES_SANS_PARTAGE = 'ce maire ne peut pas lire les pièces jointes : aucun dossier partagé n’est configuré pour lui (rien n’est joint ; à configurer par l’administrateur)';

export type Genre = 'image' | 'pdf' | 'texte' | 'archive';
export type Admis = { type: string; genre: Genre };
export type Refus = { refus: string };

const TEXTE = ['txt', 'log', 'md', 'csv', 'json', 'yaml', 'yml', 'toml', 'ini', 'ts', 'tsx', 'js', 'jsx', 'mjs', 'cjs', 'py', 'sh', 'rs', 'go', 'java', 'c', 'h', 'cpp', 'hpp', 'css', 'html', 'sql', 'xml'];
const MIME_TEXTE: Record<string, string> = {
  md: 'text/markdown',
  csv: 'text/csv',
  json: 'application/json',
  yaml: 'application/yaml',
  yml: 'application/yaml',
  toml: 'application/toml',
  css: 'text/css',
  html: 'text/html',
  xml: 'application/xml',
};
const TABLE = new Map<string, Admis>([
  ['png', { type: 'image/png', genre: 'image' }],
  ['jpg', { type: 'image/jpeg', genre: 'image' }],
  ['jpeg', { type: 'image/jpeg', genre: 'image' }],
  ['gif', { type: 'image/gif', genre: 'image' }],
  ['webp', { type: 'image/webp', genre: 'image' }],
  ['pdf', { type: 'application/pdf', genre: 'pdf' }],
  ['zip', { type: 'application/zip', genre: 'archive' }],
  ['tar.gz', { type: 'application/gzip', genre: 'archive' }],
  ['tgz', { type: 'application/gzip', genre: 'archive' }],
  ...TEXTE.map((e): [string, Admis] => [e, { type: MIME_TEXTE[e] ?? 'text/plain', genre: 'texte' }]),
]);

// Extension (sans le point, en minuscules) ; `tar.gz` compte pour une seule.
export function extension(nom: string): string {
  const n = nom.toLowerCase();
  if (n.endsWith('.tar.gz')) return 'tar.gz';
  const i = n.lastIndexOf('.');
  return i > 0 ? n.slice(i + 1) : '';
}

// Le type que dit le nom, ou la raison du refus. Avant l'envoi : ni octet lu, ni octet reçu.
export function typeDeNom(nom: string): Admis | Refus {
  const e = extension(nom);
  if (e === 'svg' || e === 'svgz') return { refus: 'SVG refusé : un SVG peut porter du script' };
  const a = TABLE.get(e);
  return a ?? { refus: e ? `type de fichier non admis (.${e})` : 'type de fichier non admis (nom sans extension)' };
}

const debute = (o: Uint8Array, sig: number[], decal = 0) => sig.every((b, i) => o[decal + i] === b);
const ascii = (s: string) => [...s].map((c) => c.charCodeAt(0));
// Signature attendue, par extension : un `.png` qui contient un JPEG est refusé.
const SIGNATURE: Record<string, (o: Uint8Array) => boolean> = {
  pdf: (o) => debute(o, ascii('%PDF-')),
  png: (o) => debute(o, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  jpg: (o) => debute(o, [0xff, 0xd8, 0xff]),
  jpeg: (o) => debute(o, [0xff, 0xd8, 0xff]),
  gif: (o) => debute(o, ascii('GIF87a')) || debute(o, ascii('GIF89a')),
  webp: (o) => debute(o, ascii('RIFF')) && debute(o, ascii('WEBP'), 8),
  zip: (o) => debute(o, [0x50, 0x4b, 0x03, 0x04]) || debute(o, [0x50, 0x4b, 0x05, 0x06]),
  'tar.gz': (o) => debute(o, [0x1f, 0x8b]),
  tgz: (o) => debute(o, [0x1f, 0x8b]),
};

// Un SVG se reconnaît à son contenu quelle que soit l'extension : `<svg`, ou `<?xml … <svg`.
function estSvg(o: Uint8Array): boolean {
  const t = Array.from(o.subarray(0, 2048), (b) => String.fromCharCode(b)).join('').replace(/^\u00ef\u00bb\u00bf/, '').trimStart().toLowerCase();
  return t.startsWith('<svg') || (t.startsWith('<?xml') && t.includes('<svg'));
}

// Le type admis d'après le nom ET les premiers octets, ou la raison du refus. Un texte n'exige que l'absence d'octet
// nul (un UTF-16 ou un binaire en a) : le jeu de caractères est celui que le maire sait lire, Latin-1 compris.
export function reconnaitre(nom: string, octets: Uint8Array): Admis | Refus {
  const a = typeDeNom(nom);
  if ('refus' in a) return a;
  if (!octets.length) return { refus: 'fichier vide' };
  if (estSvg(octets)) return { refus: 'SVG refusé : un SVG peut porter du script' };
  if (a.genre === 'texte') return octets.includes(0) ? { refus: 'fichier texte refusé : il contient des octets nuls (UTF-16 ou binaire)' } : a;
  const e = extension(nom);
  if (!SIGNATURE[e]?.(octets)) return { refus: `le contenu ne correspond pas à l’extension .${e}` };
  return a;
}

// Nom sûr à mettre dans un chemin et dans la ligne du message : ni séparateur, ni `..`, ni caractère de contrôle ou de
// mise en forme (saut de ligne compris), ni `[ ] ·` qui rendraient la ligne ambiguë ; 100 caractères au plus, extension gardée.
const INTERDITS = /[\x00-\x1f\x7f-\x9f\u2028\u2029\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff/\\[\]·]/g;
export function nettoyer(nom: string): string {
  let n = nom.replace(INTERDITS, '').replace(/\.{2,}/g, '.').replace(/\s+/g, ' ').trim().replace(/^[. ]+/, '');
  const e = extension(n);
  const ext = e && n.toLowerCase().endsWith(`.${e}`) ? `.${e}` : '';
  const c = Array.from(n);
  if (c.length > MAX_NOM) n = Array.from(n.slice(0, n.length - ext.length)).slice(0, MAX_NOM - Array.from(ext).length).join('') + ext;
  return n || 'piece';
}

export function tailleLisible(n: number): string {
  if (n < 1024) return `${n} o`;
  const v = n < 1024 * 1024 ? [n / 1024, 'Kio'] : [n / 1024 / 1024, 'Mio'];
  return `${(v[0] as number).toFixed(1).replace('.', ',')} ${v[1]}`;
}

// ── La ligne du message ─────────────────────────────────────────────────────────────────────────────

export interface LignePiece {
  nom: string;
  type: string;
  taille: string; // lisible (« 1,5 Mio »), tel que la ligne le porte
  chemin: string;
  jour: string; // AAAA-MM-JJ
  id: string; // 16 hexadécimaux
}

export const ligne = (p: { nom: string; type: string; taille: number; chemin: string }) =>
  `[Pièce jointe : ${p.nom} · ${p.type} · ${tailleLisible(p.taille)} · ${p.chemin}]`;

const RE_LIGNE = /^\[Pièce jointe : ([^·\n]+) · ([^·\n]+) · ([^·\n]+) · (\/[^\n]*\/pieces\/(\d{4}-\d\d-\d\d)\/([0-9a-f]{16})-[^/\n]*)\]$/;

// Le texte, puis une ligne par pièce, séparés par une ligne vide.
export const composer = (texte: string, lignes: string[]) => (lignes.length ? `${texte.trim() ? `${texte.trimEnd()}\n\n` : ''}${lignes.join('\n')}` : texte);

// Un tour du user : son texte sans les lignes de pièce qui le terminent, et ces pièces. Seules les lignes de queue
// comptent ; une ligne mal formée reste du texte. À n'appliquer qu'aux tours du user.
export function separer(texte: string): { texte: string; pieces: LignePiece[] } {
  const l = texte.split('\n');
  const pieces: LignePiece[] = [];
  let fin = l.length;
  while (fin > 0) {
    const s = l[fin - 1].trimEnd();
    if (!s && !pieces.length) {
      fin--;
      continue;
    }
    const m = RE_LIGNE.exec(s);
    if (!m) break;
    pieces.unshift({ nom: m[1], type: m[2], taille: m[3], chemin: m[4], jour: m[5], id: m[6] });
    fin--;
  }
  if (!pieces.length) return { texte, pieces };
  return { texte: l.slice(0, fin).join('\n').trimEnd(), pieces };
}
