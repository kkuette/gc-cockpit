// Commande des modules d'une instance. Page wiki : « Écrire un module ».
//   node outils/module.ts nouveau <nom> [--dans DOSSIER]       copie le modèle (défaut : modules/)
//   node outils/module.ts installer <dossier> [--instance I]   tests, contrat, construction, installation
//   node outils/module.ts desinstaller <nom> [--instance I]
//   node outils/module.ts lister [--instance I]
// L'instance qui tourne suit l'installation à chaud ; aucun redémarrage.
import { cpSync, existsSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { dossiers, instanceCourante, RACINE, tilde } from '../serveur/src/chemins.ts';
import { RE_NOM_MODULE } from '../serveur/src/modules.ts';
import { desinstallerModule, installerModule, type Installe } from './installation.ts';

const { values: o, positionals: p } = parseArgs({
  allowPositionals: true,
  options: { instance: { type: 'string' }, dans: { type: 'string' } },
});
const [cmd, arg] = p;

export function nouveauModule(nom: string, dans: string): string {
  if (!RE_NOM_MODULE.test(nom)) throw new Error(`nom invalide (${RE_NOM_MODULE.source}) : ${nom}`);
  const cible = join(dans, nom);
  // Un id d'onglet ou de tableau n'admet pas `_` (il entre dans les ancres) : `__ID__` est le nom, `_` changé en `-`.
  const remplir = (t: string): string => t.replaceAll('__NOM__', nom).replaceAll('__ID__', nom.replaceAll('_', '-'));
  if (existsSync(cible)) throw new Error(`${cible} existe déjà`);
  cpSync(join(RACINE, 'outils', 'modele'), cible, { recursive: true });
  const parcourir = (d: string): void => {
    for (const f of readdirSync(d)) {
      let chemin = join(d, f);
      if (f.includes('__NOM__')) {
        const neuf = join(d, remplir(f));
        renameSync(chemin, neuf);
        chemin = neuf;
      }
      if (statSync(chemin).isDirectory()) parcourir(chemin);
      else writeFileSync(chemin, remplir(readFileSync(chemin, 'utf8')));
    }
  };
  parcourir(cible);
  return cible;
}

function lireConfig(config: string): { sources_modules?: string[] } {
  const f = join(config, 'config.json');
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : {};
}

async function principal(): Promise<void> {
  if (cmd === 'nouveau' && arg) {
    const cible = nouveauModule(arg, o.dans ?? join(RACINE, 'modules'));
    console.log(`${cible} créé. Ensuite : node outils/module.ts installer ${cible}`);
    return;
  }
  const d = dossiers(instanceCourante(o.instance));
  if (cmd === 'installer' && arg) {
    const autorises = (lireConfig(d.config).sources_modules ?? []).map(tilde);
    await installerModule(arg, { modules: d.modules, autorises, construction: join(d.cache, 'construction'), journal: console.log });
  } else if (cmd === 'desinstaller' && arg) {
    desinstallerModule(arg, d.modules);
    console.log(`${arg} désinstallé de ${d.instance}`);
  } else if (cmd === 'lister') {
    for (const n of existsSync(d.modules) ? readdirSync(d.modules).filter((f) => !f.startsWith('.')).sort() : []) {
      const i = JSON.parse(readFileSync(join(d.modules, n, 'installe.json'), 'utf8')) as Installe;
      console.log(`${n}\t${i.version}\t${i.a}\t${i.source}`);
    }
  } else {
    console.error(readFileSync(import.meta.filename, 'utf8').split('\n').slice(1, 6).join('\n'));
    process.exit(2);
  }
}

if (process.argv[1] === import.meta.filename) {
  principal().catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
}
