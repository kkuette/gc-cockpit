// Installation d'un module dans une instance : le seul chemin par lequel du code entre dans
// le cockpit. Le cœur ne charge que ce qui est passé ici : source sous un dossier de
// `sources_modules`, tests du module verts, test de contrat vert, partie web construite.
// Le dossier installé est remplacé d'un coup (renommage) ; le cœur le voit et recharge.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, sep } from 'node:path';
import { lireManifeste, verifierModule } from '../serveur/src/modules.ts';
import { decrire } from '../serveur/src/registre.ts';
import { construireModuleWeb } from './construction.ts';

export interface OptionsInstallation {
  modules: string; // dossier des modules installés de l'instance
  autorises: string[]; // sources_modules
  construction: string; // dossier de travail (cache de l'instance)
  // Les tests du module ont déjà passé sur ces sources (marque de l'image, outils/marque.ts : `modules/` en entier est couvert) : ils ne
  // sont pas rejoués. Le test de contrat et la construction de la partie web restent faits. Jamais posé par `outils/module.ts` (#87).
  testsDejaPasses?: boolean;
  journal?: (m: string) => void;
}

export interface Installe {
  nom: string;
  version: string;
  a: string;
  source: string;
}

function lancer(cmd: string, args: string[], cwd: string): void {
  // NODE_TEST_CONTEXT hérité d'un `node --test` parent : le lanceur enfant rendrait 0 même en échec.
  const env = { ...process.env };
  delete env['NODE_TEST_CONTEXT'];
  const r = spawnSync(cmd, args, { cwd, stdio: 'inherit', env });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} : échec (${r.status ?? r.signal})`);
}

const sous = (f: string, d: string) => f === d || f.startsWith(d + sep);

export interface OptionsCopie {
  nom: string;
  testsDejaPasses?: boolean;
  journal?: (m: string) => void;
  // Garde de `serveur/test/modules-isoles*` seulement (#118) : ne jouer qu'une part des fichiers d'essai du module, pour que chaque fichier de garde
  // tienne sous la borne de `npm test`. `installerModule` ne le passe jamais : l'installation joue tous les essais.
  choisir?: (tests: string[]) => string[];
}

// Copie du module SEUL dans `etape`, `npm ci` s'il a un package.json, puis ses essais joués là, loin du dépôt : un essai qui lit un fichier du cœur y
// échoue, comme à l'installation. Extraite de `installerModule` sans effet observable (#118) ; `serveur/test/modules-isoles*.test.ts` l'appelle pour
// garder la règle « un essai de module ne lit que le module ». Ne jamais y passer `testsDejaPasses` d'un essai de garde : il sauterait ce qu'il rejoue.
export function copierEtEssayer(src: string, etape: string, o: OptionsCopie): void {
  const log = o.journal ?? (() => {});
  cpSync(src, etape, { recursive: true, filter: (f) => !/[/\\](node_modules|\.git)$/.test(f) });
  if (existsSync(join(etape, 'package.json'))) lancer('npm', ['ci', '--no-audit', '--no-fund'], etape);
  const tous = existsSync(join(etape, 'test'))
    ? readdirSync(join(etape, 'test')).filter((f) => f.endsWith('.test.ts')).map((f) => join('test', f))
    : [];
  const tests = o.choisir ? o.choisir(tous) : tous;
  if (tests.length && o.testsDejaPasses) log(`${o.nom} : tests non rejoués, l'image les a passés`);
  else if (tests.length) {
    log(`${o.nom} : tests`);
    lancer(process.execPath, ['--test', ...tests], etape);
  }
}

export async function installerModule(source: string, o: OptionsInstallation): Promise<Installe> {
  const log = o.journal ?? (() => {});
  const src = realpathSync(source);
  const autorises = o.autorises.filter(existsSync).map((a) => realpathSync(a));
  if (!autorises.some((a) => sous(src, a))) {
    throw new Error(`${src} n'est sous aucun dossier de sources_modules (${o.autorises.join(', ') || 'aucun'})`);
  }
  const nom = lireManifeste(src).nom;
  const travail = join(o.construction, `${Date.now()}-${process.pid}`);
  const etape = join(travail, basename(src));
  try {
    copierEtEssayer(src, etape, { nom, testsDejaPasses: o.testsDejaPasses, journal: log });
    log(`${nom} : test de contrat`);
    const ecarts = verifierModule(etape, await decrire(etape));
    if (ecarts.length) throw new Error(`test de contrat :\n  ${ecarts.join('\n  ')}`);
    if (existsSync(join(etape, 'web', 'index.tsx'))) {
      log(`${nom} : construction de la partie web`);
      await construireModuleWeb(etape, join(travail, 'web'));
    }
    // Ce qui part dans l'instance : tout sauf les sources web et les tests.
    rmSync(join(etape, 'web'), { recursive: true, force: true });
    rmSync(join(etape, 'test'), { recursive: true, force: true });
    if (existsSync(join(travail, 'web'))) renameSync(join(travail, 'web'), join(etape, 'web'));
    if (existsSync(join(etape, 'package.json'))) lancer('npm', ['prune', '--omit=dev', '--no-audit', '--no-fund'], etape);
    const installe: Installe = { nom, version: lireManifeste(etape).version, a: new Date().toISOString(), source: src };
    writeFileSync(join(etape, 'installe.json'), JSON.stringify(installe, null, 2) + '\n');
    echanger(etape, join(o.modules, nom));
    log(`${nom} ${installe.version} installé dans ${join(o.modules, nom)}`);
    return installe;
  } finally {
    rmSync(travail, { recursive: true, force: true });
  }
}

// Remplace `cible` par une copie de `nouveau`, par renommages dans le même dossier.
export function echanger(nouveau: string, cible: string): void {
  const parent = dirname(cible);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const prete = join(parent, `.${basename(cible)}.nouveau-${process.pid}`);
  const ancienne = join(parent, `.${basename(cible)}.ancien-${process.pid}`);
  rmSync(prete, { recursive: true, force: true });
  cpSync(nouveau, prete, { recursive: true });
  if (existsSync(cible)) renameSync(cible, ancienne);
  renameSync(prete, cible);
  rmSync(ancienne, { recursive: true, force: true });
}

export function desinstallerModule(nom: string, modules: string): void {
  const cible = join(modules, nom);
  if (!existsSync(join(cible, 'module.json'))) throw new Error(`${nom} n'est pas installé`);
  const ancienne = join(modules, `.${nom}.ancien-${process.pid}`);
  renameSync(cible, ancienne);
  rmSync(ancienne, { recursive: true, force: true });
}
