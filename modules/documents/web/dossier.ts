// Logique pure de la vue de dossier et de la colonne (sans DOM, passée sous node par les tests) : tri, filtre, README,
// type d'icône d'après le nom. Le tri et le filtre se font dans la page, sur les entrées déjà reçues (500 au plus).
export interface Entree {
  nom: string;
  dossier: boolean;
  taille?: number;
  mtime?: number;
  chemin?: string;
}
export type Cle = 'nom' | 'taille' | 'mtime';
export type Sens = 'asc' | 'desc';

const collateur = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });

// Dossiers d'abord, dans tous les tris ; `sens` joue à l'intérieur de chaque groupe. Une taille ou une date absente passe
// après les autres (quel que soit le sens) ; à égalité, le nom tranche. Rend une copie.
export function trier(entrees: readonly Entree[], cle: Cle, sens: Sens): Entree[] {
  const signe = sens === 'asc' ? 1 : -1;
  return [...entrees].sort((a, b) => {
    if (a.dossier !== b.dossier) return a.dossier ? -1 : 1;
    const parNom = collateur.compare(a.nom, b.nom) * (cle === 'nom' ? signe : 1);
    if (cle === 'nom') return parNom;
    const va = a[cle];
    const vb = b[cle];
    if (va === undefined || vb === undefined) return va === vb ? parNom : va === undefined ? 1 : -1;
    return va === vb ? parNom : (va - vb) * signe;
  });
}

export const filtrer = (entrees: readonly Entree[], q: string): Entree[] => {
  const v = q.trim().toLowerCase();
  return v ? entrees.filter((e) => e.nom.toLowerCase().includes(v)) : [...entrees];
};

const README = ['readme.md', 'home.md', 'index.md'];
// Le README du dossier parmi les entrées déjà jugées par `arbre` : `README.md`, sinon `home.md`, sinon `index.md`, casse ignorée.
export function chercherReadme(entrees: readonly Entree[]): Entree | undefined {
  for (const nom of README) {
    const e = entrees.find((x) => !x.dossier && x.chemin !== undefined && x.nom.toLowerCase() === nom);
    if (e) return e;
  }
  return undefined;
}

export type TypeIcone = 'dossier' | 'markdown' | 'tableau' | 'image' | 'pdf' | 'code' | 'office' | 'fichier';
const PAR_EXTENSION: Record<string, TypeIcone> = {
  md: 'markdown', markdown: 'markdown',
  csv: 'tableau', tsv: 'tableau', xlsx: 'tableau', xls: 'tableau',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', bmp: 'image', avif: 'image', ico: 'image',
  pdf: 'pdf',
  docx: 'office', doc: 'office', pptx: 'office', ppt: 'office',
  py: 'code', ts: 'code', tsx: 'code', js: 'code', jsx: 'code', mjs: 'code', cjs: 'code', sh: 'code', bash: 'code', zsh: 'code',
  json: 'code', yaml: 'code', yml: 'code', toml: 'code', css: 'code', html: 'code', htm: 'code', xml: 'code', sql: 'code',
  c: 'code', h: 'code', cpp: 'code', rs: 'code', go: 'code', java: 'code', rb: 'code', php: 'code',
};
export function typeIcone(nom: string, dossier: boolean): TypeIcone {
  if (dossier) return 'dossier';
  const i = nom.lastIndexOf('.');
  return (i > 0 && PAR_EXTENSION[nom.slice(i + 1).toLowerCase()]) || 'fichier';
}

// Le dossier parent d'un chemin absolu (dernier segment du dossier), pour les récents.
export function dossierParent(chemin: string): string {
  const segs = chemin.split('/').filter(Boolean);
  return segs.length >= 2 ? (segs[segs.length - 2] as string) : '';
}

const formatDate = new Intl.DateTimeFormat('fr-FR', { dateStyle: 'short', timeStyle: 'short' });
// « 11/11/2026 01:57 » ; `—` pour une date absente ou illisible.
export const dateCourte = (ms: number | undefined): string => (ms === undefined || !Number.isFinite(ms) ? '—' : formatDate.format(ms));
