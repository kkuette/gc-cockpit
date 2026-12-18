// Lecture de la source par git, pour version.json (écrit par outils/instance.ts). À part : instance.ts ne lance aucun processus lui-même
// (recette « jamais de serveur », instance.test.ts), tout passe par le contexte ; cette lecture sans effet n'a pas besoin de lui.
import { spawnSync } from 'node:child_process';
import type { VersionCockpit } from '../serveur/src/protocole.ts';
import { validerVersion } from '../serveur/src/version.ts';

// Ce que la source donne à une génération installée : un changement ailleurs (README, tests, CI…) ne marque pas la version « modifiée ».
const CHEMINS_INSTALLES = ['serveur/src', 'web', 'modules', 'outils', 'package.json', 'package-lock.json', '.nvmrc'];

// Commit court, date du commit, branche et drapeau « modifié » de la source ; null si ce n'est pas la racine d'un dépôt git lisible
// (jamais une erreur : l'installation continue, la version reste inconnue). Lecture seule, sans verrou : le dépôt est celui de l'opérateur,
// où d'autres sessions travaillent. `env` : l'environnement de git (les tests lui retirent git du PATH).
export function versionSource(depot: string, env: NodeJS.ProcessEnv = process.env): Omit<VersionCockpit, 'installe'> | null {
  // Ni config de l'opérateur (signature, abréviation…), ni dépôt imposé par un crochet git qui nous lancerait.
  const e: NodeJS.ProcessEnv = { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE']) delete e[k];
  const git = (...args: string[]) =>
    spawnSync('git', ['--no-optional-locks', '-c', 'core.abbrev=7', '-c', 'log.showSignature=false', ...args], { cwd: depot, env: e, encoding: 'utf8', timeout: 10_000 });
  // Une archive décompressée dans un dossier que suit un autre dépôt ne prend pas le commit de celui-là : préfixe vide exigé.
  const prefixe = git('rev-parse', '--show-prefix');
  if (prefixe.status !== 0 || prefixe.stdout.trim() !== '') return null;
  const log = git('log', '-1', '--format=%h%x00%cI');
  const etat = git('status', '--porcelain', '--', ...CHEMINS_INSTALLES);
  if (log.status !== 0 || etat.status !== 0) return null;
  const [commit, date] = log.stdout.trim().split('\0');
  const sym = git('symbolic-ref', '--short', '-q', 'HEAD'); // échec = HEAD détachée
  const branche = sym.status === 0 ? sym.stdout.trim() : '';
  const v = { commit, date, modifie: etat.stdout.trim() !== '' };
  // On n'écrit jamais ce que le lecteur refuserait : une branche hors schéma est retirée plutôt que de perdre toute la version.
  for (const candidat of [{ ...v, ...(branche ? { branche } : {}) }, v]) if (validerVersion({ ...candidat, installe: date })) return candidat;
  return null;
}
