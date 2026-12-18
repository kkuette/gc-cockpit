// Point d'entrée : node serveur/src/principal.ts [--instance NOM] [--port N] [--ecoute ADRESSE] [--lien]
// Plus de jeton de navigateur (#88) : --lien imprime l'adresse nue ; un fichier `jeton` resté dans la config d'une instance
// d'avant est signalé au journal, jamais lu ni supprimé.
// Dossiers de l'instance : chemins.ts. Le cœur ne charge que les modules installés.
// Processus principal (service ou conteneur, #76) : au premier plan, journal sur la sortie standard, sortie 1 sur une config
// refusée (une ligne sur stderr), arrêt sur SIGTERM ou SIGINT après celui de tous les modules.
// --ecoute : l'adresse d'écoute donnée au lancement (celle d'un conteneur n'est connue qu'à son démarrage) ; elle l'emporte
// sur la clé `ecoute` et passe par les mêmes règles (lireEcoute). Le cœur ne lit aucune variable d'environnement pour elle.
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { dossiers, instanceCourante, RACINE } from './chemins.ts';
import { ErreurEcoute, hoteUrl, lireEcoute, type ConfigEcoute, type Ecoute } from './ecoute.ts';
import { nettoyerConfig } from './forme-config.ts';
import { Cockpit, type ConfigInstance } from './serveur.ts';
import { lireVersion } from './version.ts';

const { values: a } = parseArgs({
  options: { instance: { type: 'string' }, port: { type: 'string' }, ecoute: { type: 'string' }, lien: { type: 'boolean' } },
});
const d = dossiers(instanceCourante(a.instance));
for (const x of [d.config, d.modules, d.etat, join(d.config, 'tableaux')]) mkdirSync(x, { recursive: true, mode: 0o700 });
const fichierConfig = join(d.config, 'config.json');
// Config refusée (JSON illisible, écoute invalide) ou `listen` impossible : une ligne sur stderr, sortie 1. Le message ne porte
// jamais un extrait du fichier.
const refuser = (m: string): never => {
  console.error(`config.json : ${m}`);
  process.exit(1);
};
let config: ConfigInstance = {};
let ecartsConfig: string[] = [];
if (existsSync(fichierConfig)) {
  try {
    ({ config, ecarts: ecartsConfig } = nettoyerConfig(JSON.parse(readFileSync(fichierConfig, 'utf8'))));
  } catch {
    refuser('JSON invalide');
  }
}
if (a.port) config.port = Number(a.port);
const port = config.port ?? 8790;
// `--ecoute ""` reste une valeur (refusée comme la clé), distincte d'une option absente.
const ecouteLancement = a.ecoute;
const configEcoute = ecouteLancement === undefined ? config : { ...config, ecoute: ecouteLancement };

let ecoute: Ecoute;
try {
  ecoute = lireEcoute(configEcoute as ConfigEcoute); // ConfigInstance : sections libres, la forme se valide ici
} catch (x) {
  if (!(x instanceof ErreurEcoute)) throw x;
  ecoute = refuser(x.message);
}

if (a.lien) {
  console.log(ecoute.noms ? `https://${ecoute.noms[0]}/` : `http://${ecoute.posee ? hoteUrl(ecoute.adresse) : 'localhost'}:${port}/`);
  process.exit(0);
}

const web = join(RACINE, 'coque');
const cockpit = new Cockpit({
  config,
  ecartsConfig,
  fichierConfig: existsSync(fichierConfig) ? fichierConfig : undefined,
  avisDemarrage: existsSync(join(d.config, 'jeton'))
    ? ['le fichier `jeton` de la config de l\'instance ne sert plus (le cockpit n\'a plus de jeton de navigateur, les anciens liens `#jeton=…` sont ignorés) : il peut être supprimé, le cockpit ne le fait pas']
    : undefined,
  port,
  ecoute: ecouteLancement,
  chemins: [d.modules],
  web: existsSync(join(web, 'index.html')) ? web : undefined,
  tableaux: join(d.config, 'tableaux'),
  instance: d.instance,
  etat: d.etat,
  version: lireVersion(RACINE), // lue au démarrage : mettre-a-jour et revenir relancent le processus
});
const demarrage = cockpit.demarrer();
// #144 : seul un arrêt terminé écrit cette ligne (liste fermée : ce seul texte, sans nom, chemin, port ni durée), sur la
// sortie standard — même voie que la ligne d'écoute. La sortie par le filet de 5 s ne passe pas ici. L'écriture peut rester
// en attente (sur un tube, POSIX l'écrit de façon asynchrone) : on attend son rappel avant `process.exit(0)`, et on résout
// aussi sur `error` (sortie fermée, EPIPE) pour que l'arrêt ne devienne pas une exception non rattrapée.
const LIGNE_ARRET_TERMINE = 'arrêt terminé\n';
const ecrireArretTermine = (): Promise<void> =>
  new Promise((ok) => {
    process.stdout.once('error', () => ok());
    process.stdout.write(LIGNE_ARRET_TERMINE, () => ok());
  });
// Posés AVANT la fin du démarrage (#76) : un signal reçu pendant le chargement des modules, ou juste après la ligne
// d'écoute, ne tue pas le cœur par le geste par défaut. Il attend la fin du démarrage, puis arrête comme les autres.
for (const sig of ['SIGTERM', 'SIGINT'] as const) {
  process.on(sig, () => {
    setTimeout(() => process.exit(0), 5000).unref(); // filet : un arrêt qui traîne ne garde pas le processus (#24)
    void demarrage
      .catch(() => undefined) // un démarrage refusé sort par `refuser`, plus bas
      .then(() => cockpit.arreter())
      .then(ecrireArretTermine)
      .then(() => process.exit(0));
  });
}
await demarrage.catch((x: unknown) => {
  if (x instanceof ErreurEcoute) refuser(x.message);
  throw x;
});
