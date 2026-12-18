// Marque de vérification d'une image (#87). L'image du cockpit passe `npm run lint` et `npm test` à sa construction (deploiement/Dockerfile),
// puis y écrit cette marque : l'empreinte des sources qui ont passé. En mode conteneur, l'installeur ne rejoue pas `npm test` dans le pod
// quand la marque dit que les sources qu'il va installer sont celles qui ont passé : les rejouer sur un nœud chargé n'apporte rien et a
// déjà bloqué une installation (deux tests sensibles au temps, sur 1968). Sans marque, ou avec une marque d'autres sources, ils sont rejoués.
//   node outils/marque.ts ecrire [dépôt]    écrit <dépôt>/.verifie.json (à la construction de l'image, une fois les tests passés)
//   node outils/marque.ts lire [dépôt]      dit si la marque couvre les sources (code 0) ou non (code 1)
// L'empreinte porte sur le contenu (chemin relatif et octets), jamais sur les dates ni les droits : `cp -R` vers l'emptyDir du Job la conserve.
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const FICHIER_MARQUE = '.verifie.json';
// Ce que `npm test` et `npm run lint` jugent, et que l'installeur copie : le reste (README, CI, manifestes) ne change pas la marque.
const CHEMINS = ['serveur', 'web', 'modules', 'outils', 'package.json', 'package-lock.json', '.nvmrc', 'eslint.config.js'];
const IGNORES = new Set(['node_modules', 'coque', '.git']);

function fichiers(racine: string, rel: string, sortie: string[]): void {
  const abs = join(racine, rel);
  if (!existsSync(abs)) return;
  const st = lstatSync(abs);
  if (st.isDirectory()) {
    for (const e of readdirSync(abs).sort()) if (!IGNORES.has(e)) fichiers(racine, join(rel, e), sortie);
  } else if (st.isFile()) sortie.push(rel);
}

export function empreinteSources(depot: string): string {
  const liste: string[] = [];
  for (const c of CHEMINS) fichiers(depot, c, liste);
  const h = createHash('sha256');
  for (const f of liste.sort()) {
    const contenu = readFileSync(join(depot, f));
    h.update(`${f}\0${contenu.length}\0`).update(contenu);
  }
  return h.digest('hex');
}

export interface Marque {
  empreinte: string;
  node: string;
  tests: string[];
}

export function ecrireMarque(depot: string): Marque {
  const m: Marque = { empreinte: empreinteSources(depot), node: process.version, tests: ['npm run lint', 'npm test'] };
  writeFileSync(join(depot, FICHIER_MARQUE), JSON.stringify(m) + '\n');
  return m;
}

// L'empreinte de la marque si elle couvre exactement les sources de `depot`, sinon undefined (absente, illisible ou d'autres sources).
export function marqueValide(depot: string): string | undefined {
  try {
    const m = JSON.parse(readFileSync(join(depot, FICHIER_MARQUE), 'utf8')) as Partial<Marque>;
    if (typeof m.empreinte !== 'string' || !/^[0-9a-f]{64}$/.test(m.empreinte)) return undefined;
    return m.empreinte === empreinteSources(depot) ? m.empreinte : undefined;
  } catch {
    return undefined;
  }
}

if (process.argv[1] === import.meta.filename) {
  const [commande, d] = process.argv.slice(2);
  const depot = resolve(d ?? join(import.meta.dirname, '..'));
  if (commande === 'ecrire') console.log(`marque écrite : ${ecrireMarque(depot).empreinte.slice(0, 12)}`);
  else if (commande === 'lire') {
    const e = marqueValide(depot);
    console.log(e ? `marque valable : ${e.slice(0, 12)}` : 'marque absente ou périmée');
    process.exit(e ? 0 : 1);
  } else {
    console.error('usage : node outils/marque.ts ecrire|lire [dépôt]');
    process.exit(2);
  }
}
