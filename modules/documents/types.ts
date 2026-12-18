// Extension → rendu ; extension inconnue → texte si les premiers octets sont de l'UTF-8 sans octet nul.
export type Rendu = 'markdown' | 'texte' | 'json' | 'yaml' | 'tableau' | 'image' | 'pdf' | 'html' | 'word' | 'excel' | 'powerpoint' | 'autre';

const PAR_EXT: Record<string, Rendu> = {
  md: 'markdown', markdown: 'markdown',
  json: 'json', yaml: 'yaml', yml: 'yaml',
  csv: 'tableau', tsv: 'tableau',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image',
  pdf: 'pdf', html: 'html', htm: 'html',
  docx: 'word', xlsx: 'excel', xlsm: 'excel', pptx: 'powerpoint',
  txt: 'texte', log: 'texte', ini: 'texte', toml: 'texte', xml: 'texte', css: 'texte', js: 'texte', mjs: 'texte', ts: 'texte',
  tsx: 'texte', jsx: 'texte', py: 'texte', rs: 'texte', go: 'texte', c: 'texte', h: 'texte', cpp: 'texte', java: 'texte',
  sh: 'texte', sql: 'texte', rb: 'texte', diff: 'texte', patch: 'texte', cfg: 'texte', conf: 'texte', env: 'texte',
};
// Extensions que `cheminsCandidats` (maire) reconnaît comme un chemin sans `/`.
export const EXTENSIONS_CONNUES: readonly string[] = Object.keys(PAR_EXT);

export const MIME_IMAGE: Record<string, string> = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml' };

export const extension = (nom: string): string => {
  const i = nom.lastIndexOf('.');
  return i > 0 ? nom.slice(i + 1).toLowerCase() : '';
};

// UTF-8 valide et sans octet nul ? (la fin peut couper un caractère : tolérée)
export function estTexte(octets: Uint8Array): boolean {
  if (octets.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(octets, { stream: true });
    return true;
  } catch {
    return false;
  }
}

// Type détecté par la signature, pour le message « type non pris en charge ».
export function signature(o: Uint8Array): string {
  const a = (...b: number[]) => b.every((x, i) => o[i] === x);
  if (a(0x25, 0x50, 0x44, 0x46)) return 'PDF';
  if (a(0x89, 0x50, 0x4e, 0x47)) return 'PNG';
  if (a(0xff, 0xd8, 0xff)) return 'JPEG';
  if (a(0x47, 0x49, 0x46, 0x38)) return 'GIF';
  if (a(0x50, 0x4b, 0x03, 0x04)) return 'archive zip';
  if (a(0xd0, 0xcf, 0x11, 0xe0)) return 'document Office ancien';
  if (a(0x1f, 0x8b)) return 'archive gzip';
  if (a(0x7f, 0x45, 0x4c, 0x46)) return 'exécutable ELF';
  return 'binaire';
}

// `debut` : les premiers octets du fichier, seulement pour une extension inconnue.
export function rendu(nom: string, debut?: Uint8Array): Rendu {
  const r = PAR_EXT[extension(nom)];
  if (r) return r;
  if (!debut) return 'autre';
  return debut.length === 0 || estTexte(debut) ? 'texte' : 'autre';
}
