// Les fonctions trop longues ou trop complexes, par fichier, pour le cliquet d'entretien (`npm run entretien`) : eslint tourne avec
// `entretien/eslint.config.js` et chaque fonction au-dessus d'un des deux seuils compte une fois.
// Usage : node entretien/fonctions.ts SORTIE.json   écrit {"chemin": n} et imprime la version d'eslint ; code 2, rien d'écrit, si la mesure échoue.
import { writeFileSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { ESLint } from 'eslint';

const REGLES = ['max-lines-per-function', 'complexity'];

// Les deux règles signalent au même endroit (la tête de la fonction) : une fonction au-dessus des deux seuils donne deux messages de mêmes
// ligne et colonne, que la clé d'emplacement ramène à un. Un essai le garde contre le vrai eslint, au cas où une version les séparerait.
// Les messages réduits au silence par un `eslint-disable` comptent aussi : la fonction existe et dépasse le seuil, qu'on l'ait fait taire ou non.
export function compter(resultats: ESLint.LintResult[], racine: string): Record<string, number> {
  const comptes: Record<string, number> = {};
  for (const r of resultats) {
    const chemin = relative(racine, r.filePath).split(sep).join('/');
    const fonctions = new Set<string>();
    for (const m of [...r.messages, ...r.suppressedMessages]) {
      if (m.fatal) throw new Error(`eslint n'a pas pu analyser ${chemin} : ${m.message}`);
      if (m.ruleId === null || !REGLES.includes(m.ruleId)) {
        throw new Error(`eslint a rendu un message d'une autre règle (${m.ruleId ?? 'sans règle'}) dans ${chemin} : la configuration n'est pas celle qu'on croit`);
      }
      fonctions.add(`${m.line}:${m.column}:${m.endLine}:${m.endColumn}`);
    }
    if (fonctions.size > 0) comptes[chemin] = fonctions.size;
  }
  return Object.fromEntries(Object.entries(comptes).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)));
}

export function versionVerrouillee(verrou: unknown): string {
  const version = (verrou as { packages?: Record<string, { version?: unknown }> }).packages?.['node_modules/eslint']?.version;
  if (typeof version !== 'string') throw new Error("package-lock.json ne donne pas la version d'eslint");
  return version;
}

export async function mesurer(racine: string, configuration: string): Promise<{ comptes: Record<string, number>; version: string }> {
  const version = versionVerrouillee(JSON.parse(readFileSync(join(racine, 'package-lock.json'), 'utf8')));
  // Un node_modules qui n'est pas celui du verrou compterait avec un autre outil que celui que la référence note.
  if (ESLint.version !== version) throw new Error(`eslint ${ESLint.version} est installé, package-lock.json verrouille ${version} : npm ci`);
  const eslint = new ESLint({ cwd: racine, overrideConfigFile: configuration });
  return { comptes: compter(await eslint.lintFiles(['.']), racine), version };
}

if (process.argv[1] === import.meta.filename) {
  const sortie = process.argv[2];
  if (process.argv.length !== 3 || sortie === undefined) {
    console.error('usage : node entretien/fonctions.ts SORTIE.json');
    process.exit(2);
  }
  const racine = join(import.meta.dirname, '..');
  try {
    const { comptes, version } = await mesurer(racine, join(racine, 'entretien/eslint.config.js'));
    writeFileSync(sortie, `${JSON.stringify(comptes)}\n`);
    console.log(version);
  } catch (e) {
    console.error(`entretien/fonctions.ts : ${e instanceof Error ? e.message : String(e)}`);
    process.exit(2);
  }
}
