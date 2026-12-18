// Aide de la garde « un essai de module ne lit que le module » (gc-cockpit#118). Installé, un module est copié SEUL, hors du dépôt, et ses essais y sont
// rejoués (`installerModule`, outils/installation.ts) : un essai qui lit un fichier du cœur, au chargement ou dans un `it`, y échoue et l'instance ne
// peut plus se mettre à jour. Cette aide rejoue les mêmes essais, par le MÊME code (`copierEtEssayer`), dans un dossier temporaire du système.
// Pas de `.test.ts` : ni cette aide ni les fichiers `modules-isoles*.garde.ts` ne sont joués par `npm test` (`npm run test:modules-isoles`, voir `garde-des-modules.test.ts`).
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { copierEtEssayer } from '../../outils/installation.ts';
import { RACINE } from './aide.ts';

// TS-4 : tout dossier de `modules/` qui porte un `module.json`, lu sur le disque : un module ajouté plus tard est couvert sans retoucher la garde.
export const MODULES = readdirSync(join(RACINE, 'modules')).filter((m) => existsSync(join(RACINE, 'modules', m, 'module.json'))).sort();

// Les modules qui ont leurs propres fichiers de garde (trop longs pour tenir avec les autres sous la borne par fichier du job `modules-isoles`), avec ces fichiers.
// `modules-isoles.garde.ts` joue tous les autres ; `garde-des-modules.test.ts` (joué par `npm test`) en vérifie la liste contre le disque.
export const FICHIERS_A_PART: Record<string, string[]> = {
  documents: ['modules-isoles-documents.garde.ts'], // son `npm ci` (réseau en CI) fait passer le fichier générique au-dessus de 60 s : mesure de #118 (R-5)
  maire: ['modules-isoles-maire-1.garde.ts', 'modules-isoles-maire-2.garde.ts', 'modules-isoles-maire-3.garde.ts'],
};
export const MODULES_A_PART = Object.keys(FICHIERS_A_PART);

// Durée (en secondes) des fichiers d'essai de `maire` qui pèsent, mesurée le 2026-12-15 dans une copie isolée du pod (2 cœurs) ; les autres pèsent 1.
// Sert seulement à répartir les parts : une valeur périmée déséquilibre les parts, elle ne retire aucun essai.
const POIDS: Record<string, number> = {
  'test/maire.test.ts': 23, 'test/envoi-tmux.test.ts': 23, 'test/distant.test.ts': 20, 'test/plusieurs.test.ts': 16, 'test/acces.test.ts': 10,
  'test/envoi-positions.test.ts': 7, 'test/liaison-maire.test.ts': 5, 'test/liaison.test.ts': 5, 'test/envoi-mesure.test.ts': 4,
};

// La part `k` (de 0) sur `n` des fichiers d'essai d'un module : les plus lourds d'abord, chacun dans la part la moins chargée (égalité : la plus petite
// part). Le calcul est le même pour toutes les parts, donc chaque fichier est joué par exactement une part (vérifié par `modules-isoles.test.ts`).
export const part = (k: number, n: number) => (tests: string[]): string[] => {
  const charge = Array.from({ length: n }, () => 0);
  const parts: string[][] = Array.from({ length: n }, () => []);
  for (const t of [...tests].sort((a, b) => (POIDS[b] ?? 1) - (POIDS[a] ?? 1) || (a < b ? -1 : 1))) {
    const cible = charge.indexOf(Math.min(...charge));
    parts[cible].push(t);
    charge[cible] += POIDS[t] ?? 1;
  }
  return parts[k];
};
export const PARTS_DE_MAIRE = 3; // mesure de #118 : deux moitiés faisaient 84 s et 56 s seules, au-dessus de la marge de 60 s

const sous = (f: string, d: string): boolean => f === d || f.startsWith(d + sep);

// Joue les essais du module `m` dans une copie du module seul, hors du dépôt. Jamais l'option qui saute les essais déjà passés (TS-2) : elle sauterait ce qu'on rejoue.
export function jouerIsole(m: string, choisir?: (tests: string[]) => string[]): void {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-isole-'));
  const anciennes = process.env['npm_config_prefer_offline'];
  // Le cache de `npm ci` de la racine suffit : `documents` s'installe aussi hors ligne (même réglage que `dependances-modules.test.ts`).
  process.env['npm_config_prefer_offline'] = 'true';
  try {
    // TS-3 : si TMPDIR pointait dans le dépôt, la copie trouverait `node_modules` (et vite) en remontant et ne ressemblerait plus à celle de l'installeur.
    assert.ok(!sous(realpathSync(tmp), realpathSync(RACINE)), `copie dans le dépôt : ${tmp} est sous ${RACINE} (TMPDIR doit pointer hors du dépôt)`);
    const etape = join(tmp, `${Date.now()}-${process.pid}`, m); // même profondeur que l'installeur : travail/<module>
    try {
      copierEtEssayer(join(RACINE, 'modules', m), etape, { nom: m, ...(choisir ? { choisir } : {}) });
    } catch (e) {
      throw new Error(`modules/${m} : les essais du module échouent dans une copie du module seul (comme à l'installation) : ${(e as Error).message} ; la sortie du module est au-dessus`);
    }
  } finally {
    if (anciennes === undefined) delete process.env['npm_config_prefer_offline'];
    else process.env['npm_config_prefer_offline'] = anciennes;
    rmSync(tmp, { recursive: true, force: true });
  }
}
