// Kit d'instance : créer, mettre à jour, revenir, arrêter, retirer, joindre à distance. Page wiki : « Nouvelle instance ».
//   outils/installer.sh [creer] <instance> [--port N] [--api URL] [--city NOM] [--maire MODELE] [--modules a,b]
//   outils/installer.sh mettre-a-jour <instance> [--modules a,b]
//   outils/installer.sh revenir <instance>
//   outils/installer.sh arreter <instance>
//   outils/installer.sh retirer <instance> [--tout]
//   outils/installer.sh tunnel <instance> [--hote [UTILISATEUR@]HOTE]
//   outils/installer.sh version <instance>   (la version installée en JSON ; « version inconnue » et code 1 sinon)
//   options communes : --service systemd-utilisateur|systemd-systeme|cron|conteneur|aucun   --a-blanc
//   conteneur : --rejouer-les-tests (creer, mettre-a-jour) rejoue `npm test` même si l'image porte la marque de sa vérification (#87)
//   historique : --sans-service = --service aucun ; --cron = --service cron
//   le mode choisi à creer est enregistré (config/service) : les autres commandes le relisent, un --service contraire est refusé
//   conteneur : le cockpit est le processus principal du conteneur ; mettre-a-jour et revenir exigent qu'il soit arrêté
// Une instance ne démarre que par son service (unité systemd, garde cron, ou l'image de son conteneur) : rien ici ne lance le serveur.
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { hostname, userInfo } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { dossiers, RACINE, RE_INSTANCE, tilde, type Dossiers } from '../serveur/src/chemins.ts';
import { lireManifeste, RE_NOM_MODULE } from '../serveur/src/modules.ts';
import type { VersionCockpit } from '../serveur/src/protocole.ts';
import { FICHIER_VERSION, lireVersion } from '../serveur/src/version.ts';
import { marqueValide } from './marque.ts';
import { versionSource } from './source.ts';
import { installerModule } from './installation.ts';
import {
  arreterService, coeurEnMarche, contexteReel, detecterService, agir, exiger, installerService, MODES_SERVICE, retirerService, sansGestionnaire, trouverFlock,
  type Contexte, type ModeService, type OptService,
} from './service.ts';

export interface OptInstance extends OptService {
  d: Dossiers;
  depot: string; // dépôt source : gates, coque, modules
  service: ModeService;
  node: string; // chemin absolu de Node, figé dans l'unité
  port?: number;
  api?: string;
  city?: string;
  maire?: string;
  modules?: string[];
  hote?: string;
  tout?: boolean;
  rejouerTests?: boolean; // conteneur : rejouer `npm test` même si l'image porte la marque de sa vérification (#87)
}

export class ErreurUsage extends Error {}

const PORT_DEFAUT = 8790;
// Ce que « le cœur installé » comprend : l'arbre échangé en bloc par un déploiement, avec modules/.
// version.json en fait partie : sans cela, la bascule, precedente/ et revenir ne l'emporteraient pas avec la génération.
const ARBRE = ['serveur', 'coque', 'node_modules', 'package.json', 'package-lock.json', '.nvmrc', 'instance.json', FICHIER_VERSION, 'modules'];

export const lireNvmrc = (depot: string) => readFileSync(join(depot, '.nvmrc'), 'utf8').trim();

// Un Node trop vieux ne lit pas le .ts : la garde shell de installer.sh le dit avant, celle-ci couvre l'appel direct.
export function verifierNode(voulu: string, reel: string): void {
  if (reel !== `v${voulu}`) throw new Error(`Node v${voulu} attendu, ${reel} trouvé`);
}

// Le kit rend à la machine ce qui est dans ces quatre dossiers : jamais autre chose qu'un dossier d'instance.
function verifierDossiers(d: Dossiers): void {
  for (const x of [d.partage, d.config, d.cache, d.etat]) {
    if (basename(x) !== d.instance || basename(dirname(x)) !== 'gc-cockpit') throw new Error(`dossier d'instance inattendu : ${x}`);
  }
}

const dossiersDe = (d: Dossiers) => [d.partage, d.config, d.cache, d.etat, join(d.config, 'tableaux')];

// Modules d'une instance : --modules, sinon la clé modules de sa config, sinon tous ceux du dépôt.
function modulesVoulus(o: OptInstance): string[] {
  const dispo = existsSync(join(o.depot, 'modules'))
    ? readdirSync(join(o.depot, 'modules')).filter((m) => existsSync(join(o.depot, 'modules', m, 'module.json'))).sort()
    : [];
  const voulus = o.modules ?? (existsSync(join(o.d.config, 'config.json')) ? lireConfig(o.d).modules : undefined) ?? dispo;
  for (const m of voulus) if (!dispo.includes(m)) throw new Error(`module ${m} absent de ${join(o.depot, 'modules')} (présents : ${dispo.join(', ') || 'aucun'})`);
  return voulus;
}

function lireConfig(d: Dossiers): { port?: number; modules?: string[]; sources_modules?: string[] } {
  return JSON.parse(readFileSync(join(d.config, 'config.json'), 'utf8'));
}

// La version écrite dans la génération en place, avec les versions des modules installés ; null si elle est inconnue.
export function versionInstallee(d: Dossiers): (VersionCockpit & { modules: { nom: string; version: string }[] }) | null {
  const v = lireVersion(d.partage);
  if (!v) return null;
  const modules = existsSync(d.modules)
    ? readdirSync(d.modules).sort().flatMap((n) => {
        try {
          const m = lireManifeste(join(d.modules, n));
          return typeof m.nom === 'string' && typeof m.version === 'string' ? [{ nom: m.nom, version: m.version }] : [];
        } catch {
          return []; // pas un module, ou manifeste illisible : sauté
        }
      })
    : [];
  return { ...v, modules };
}

// Le mode de service choisi à creer est gardé dans la config (jamais dans la génération, que mettre-a-jour remplace).
const fichierService = (d: Dossiers) => join(d.config, 'service');
// Installée = une génération du cœur en place (creer refait le mode d'une instance non installée, après un retirer ou un échec).
const installee = (d: Dossiers) => existsSync(join(d.partage, 'serveur'));

export function lireModeEnregistre(d: Dossiers): ModeService | undefined {
  const f = fichierService(d);
  if (!existsSync(f)) return undefined;
  const mode = readFileSync(f, 'utf8').trim();
  if (!MODES_SERVICE.includes(mode as ModeService)) throw new ErreurUsage(`mode de service enregistré invalide dans ${f}`);
  return mode as ModeService;
}

// Config d'une instance neuve ; sections city et maire seulement si l'opérateur a donné de quoi les remplir.
function configNeuve(o: OptInstance): Record<string, unknown> {
  const sec = (...cles: (keyof OptInstance)[]) => Object.fromEntries(cles.filter((c) => o[c] !== undefined).map((c) => [c === 'maire' ? 'modele' : c, o[c]]));
  const city = sec('api', 'city');
  const maire = sec('api', 'city', 'maire');
  return {
    titre: `cockpit ${o.d.instance}`,
    port: o.port ?? PORT_DEFAUT,
    sources_modules: [join(o.depot, 'modules')],
    ...(o.modules ? { modules: o.modules } : {}),
    ...(Object.keys(city).length ? { city } : {}),
    ...(Object.keys(maire).length ? { maire } : {}),
  };
}

function flockDe(o: OptInstance): string | undefined {
  const flock = o.flock ?? trouverFlock();
  if (!sansGestionnaire(o.service) && !flock) throw new Error('flock introuvable (paquet util-linux)');
  return flock;
}

// Conteneur (#76) : rien n'arrête le cockpit ici. Basculer la génération sous un cœur qui tourne lui ferait servir la nouvelle
// coque (l'empreinte de l'import map est celle de son démarrage) et lancer le nouvel hôte de modules : refus tant qu'un cœur de
// cette instance tourne dans cet espace de pid. Le geste : arrêter le conteneur, lancer l'installeur depuis un conteneur
// ponctuel monté sur les mêmes volumes, redémarrer.
function exigerCoeurArrete(ctx: Contexte, o: OptInstance): void {
  if (o.service !== 'conteneur' || !installee(o.d)) return;
  if (coeurEnMarche(ctx, o.d)) {
    throw new Error(
      `instance ${o.d.instance} : le cockpit tourne (mode conteneur), rien n'est basculé sous lui. Arrêter le conteneur du cockpit, ` +
        'lancer l\'installeur depuis un conteneur ponctuel monté sur les mêmes volumes, puis redémarrer le conteneur',
    );
  }
}
const redemarrer = (o: OptInstance) => (o.service === 'conteneur' ? ' ; elle tourne au prochain démarrage du conteneur (le redémarrer)' : '');

// Renommages que l'on peut défaire dans l'ordre inverse si l'un d'eux échoue.
function renommages() {
  const faits: [string, string][] = [];
  return {
    deplacer: (de: string, vers: string) => (renameSync(de, vers), void faits.push([de, vers])),
    defaire: () => {
      for (const [de, vers] of faits.reverse()) renameSync(vers, de);
    },
  };
}

// Échange la génération en place et precedente/ (un second échange refait l'inverse).
function echanger(d: Dossiers): void {
  const precedente = join(d.partage, 'precedente');
  const temp = join(d.partage, `.echange-${process.pid}`);
  const r = renommages();
  try {
    mkdirSync(temp, { mode: 0o700 });
    for (const e of ARBRE) if (existsSync(join(d.partage, e))) r.deplacer(join(d.partage, e), join(temp, e));
    for (const e of ARBRE) if (existsSync(join(precedente, e))) r.deplacer(join(precedente, e), join(d.partage, e));
    for (const e of ARBRE) if (existsSync(join(temp, e))) r.deplacer(join(temp, e), join(precedente, e));
  } catch (e) {
    r.defaire();
    rmSync(temp, { recursive: true, force: true });
    throw e;
  }
  rmSync(temp, { recursive: true, force: true });
}

// Service arrêté, bascule, service relancé. Si l'un échoue après l'arrêt, on remet la génération d'avant et on relance le service :
// l'instance qui tournait revient telle quelle (une première installation n'a rien à remettre). Le code d'erreur reste celui de l'échec.
function remplacer(ctx: Contexte, o: OptInstance, flock: string | undefined, existait: boolean, basculer: () => void, defaire: () => void): void {
  const service = () => installerService(ctx, o.service, o.d, o.node, { utilisateur: o.utilisateur, home: o.home, flock });
  if (existait) exigerCoeurArrete(ctx, o); // juste avant de basculer : un cœur relancé pendant les gates est vu
  if (existait) arreterService(ctx, o.service, o.d);
  let fait = false;
  try {
    basculer();
    fait = true;
    service();
  } catch (e) {
    if (existait) {
      try {
        if (fait) defaire();
        service();
      } catch (e2) {
        ctx.journal(`reprise de la version précédente impossible : ${(e2 as Error).message}`);
      }
    }
    throw e;
  }
}

// Conteneur (#87) : l'image passe `npm run lint` et `npm test` à sa construction et y écrit la marque de ses sources (outils/marque.ts).
// Les rejouer dans le pod, sur un nœud chargé, n'apporte rien et a bloqué une installation : ils sont sautés (`npm test` du dépôt et les
// tests de chaque module à installer, mais pas leur test de contrat ni la construction web), et le journal le dit, tant que la marque
// couvre exactement les sources à installer. Une marque absente ou d'autres sources, ou --rejouer-les-tests : ils sont rejoués.
function testsDejaPasses(ctx: Contexte, o: OptInstance): boolean {
  if (o.service !== 'conteneur') return false;
  if (o.rejouerTests) {
    ctx.journal('conteneur : npm test rejoué (--rejouer-les-tests)');
    return false;
  }
  const empreinte = marqueValide(o.depot);
  if (!empreinte) {
    ctx.journal("conteneur : npm test rejoué (l'image ne porte pas de marque de vérification de ces sources)");
    return false;
  }
  ctx.journal(`conteneur : npm test et tests des modules non rejoués, l'image les a passés à sa construction (sources ${empreinte.slice(0, 12)}) ; --rejouer-les-tests pour les rejouer`);
  return true;
}

// Installe le cœur et les modules : gates dans le dépôt, préparation hors ligne, bascule d'un bloc, service.
// La génération en place passe dans precedente/ (une seule gardée) ; en cas d'erreur de bascule, les renommages sont défaits.
export async function deployer(ctx: Contexte, o: OptInstance, flock?: string): Promise<void> {
  const { d, depot } = o;
  const prep = join(d.partage, `.nouvelle-${process.pid}`);
  // ponytail: empreinte prise avant les gates (npm ci et la construction ne la changent pas) ; une source modifiée pendant les gates n'est pas notée.
  const version = versionSource(depot);
  if (!version) ctx.journal('version de la source inconnue (pas de dépôt git lisible) : installation sans version.json');
  const dejaPasses = testsDejaPasses(ctx, o); // `npm test` du dépôt ET tests de chaque module (installerModule) : la marque couvre les deux
  for (const args of [['ci', '--no-audit', '--no-fund'], ['run', 'lint'], ['test'], ['run', 'build']]) {
    if (args[0] === 'test' && dejaPasses) continue;
    exiger(ctx, 'npm', args, { cwd: depot });
  }

  try {
    agir(ctx, `préparer le cœur dans ${prep} (sans réseau)`, () => {
      rmSync(prep, { recursive: true, force: true });
      mkdirSync(join(prep, 'serveur'), { recursive: true, mode: 0o700 });
      cpSync(join(depot, 'serveur', 'src'), join(prep, 'serveur', 'src'), { recursive: true });
      cpSync(join(depot, 'coque'), join(prep, 'coque'), { recursive: true });
      for (const f of ['package.json', 'package-lock.json', '.nvmrc']) cpSync(join(depot, f), join(prep, f));
      // Les dossiers de config et d'état sont consignés (#94) : les CLI des modules les retrouvent même si $XDG_* diffère dans leur session.
      writeFileSync(join(prep, 'instance.json'), JSON.stringify({ instance: d.instance, config: resolve(d.config), etat: resolve(d.etat) }) + '\n');
      if (version) writeFileSync(join(prep, FICHIER_VERSION), JSON.stringify({ ...version, installe: new Date().toISOString() }) + '\n');
      // verbatimSymlinks : les liens de node_modules/.bin restent relatifs, donc valables une fois la copie déplacée.
      cpSync(join(depot, 'node_modules'), join(prep, 'node_modules'), { recursive: true, verbatimSymlinks: true });
      exiger(ctx, 'npm', ['prune', '--omit=dev', '--offline', '--no-audit', '--no-fund'], { cwd: prep });
      if (existsSync(d.modules)) cpSync(d.modules, join(prep, 'modules'), { recursive: true, verbatimSymlinks: true });
      else mkdirSync(join(prep, 'modules'), { recursive: true, mode: 0o700 });
    });

    // Même fonction que `node outils/module.ts installer` : source sous sources_modules, tests, contrat, construction web.
    const voulus = modulesVoulus(o);
    if (ctx.aBlanc) ctx.journal(`[à blanc] installer les modules ${voulus.join(', ') || '(aucun)'} par installerModule`);
    else {
      const autorises = (lireConfig(d).sources_modules ?? []).map(tilde);
      for (const m of voulus) {
        try {
          await installerModule(join(depot, 'modules', m), { modules: join(prep, 'modules'), autorises, construction: join(d.cache, 'construction'), testsDejaPasses: dejaPasses, journal: ctx.journal });
        } catch (e) {
          throw new Error(`module ${m} : ${(e as Error).message}`, { cause: e });
        }
      }
    }
  } catch (e) {
    rmSync(prep, { recursive: true, force: true });
    throw e;
  }

  const existait = existsSync(join(d.partage, 'serveur'));
  const precedente = join(d.partage, 'precedente');
  remplacer(
    ctx, o, flock, existait,
    () => agir(ctx, `basculer ${existait ? '(l\'ancienne génération passe dans precedente/)' : '(première installation)'}`, () => {
      const r = renommages();
      rmSync(precedente, { recursive: true, force: true });
      try {
        if (existait) mkdirSync(precedente, { mode: 0o700 });
        for (const e of existait ? ARBRE : []) if (existsSync(join(d.partage, e))) r.deplacer(join(d.partage, e), join(precedente, e));
        for (const e of ARBRE) if (existsSync(join(prep, e))) r.deplacer(join(prep, e), join(d.partage, e));
      } catch (e) {
        r.defaire();
        rmSync(prep, { recursive: true, force: true });
        throw e;
      }
      rmSync(prep, { recursive: true, force: true });
    }),
    // le service n'a pas repris sur la nouvelle génération : l'ancienne reprend sa place, la nouvelle est écartée
    () => agir(ctx, 'remettre la génération d\'avant (la nouvelle est écartée)', () => (echanger(d), rmSync(precedente, { recursive: true, force: true }))),
  );
}

// Rend l'adresse à ouvrir (sans jeton : il n'y en a plus, #88) : à imprimer sur stdout. À blanc : rien.
export async function creer(ctx: Contexte, o: OptInstance): Promise<string | undefined> {
  const { d } = o;
  verifierDossiers(d);
  modulesVoulus(o); // refus avant toute écriture si un module demandé manque
  const flock = flockDe(o);
  const fConfig = join(d.config, 'config.json');

  agir(ctx, `dossiers de l'instance ${d.instance} en 700`, () => {
    for (const x of dossiersDe(d)) {
      mkdirSync(x, { recursive: true, mode: 0o700 });
      chmodSync(x, 0o700);
    }
  });
  if (!existsSync(fichierService(d)) || !installee(d)) {
    agir(ctx, `enregistrer le mode de service ${o.service} (${fichierService(d)}, 600)`, () => writeFileSync(fichierService(d), o.service + '\n', { mode: 0o600 }));
  }
  if (existsSync(fConfig)) {
    const donnees = { port: o.port, api: o.api, city: o.city, maire: o.maire, modules: o.modules };
    for (const [opt, v] of Object.entries(donnees)) if (v !== undefined) ctx.journal(`--${opt} ignorée : ${fConfig} existe déjà et n'est jamais réécrite`);
  } else {
    agir(ctx, `écrire ${fConfig} (600)`, () => writeFileSync(fConfig, JSON.stringify(configNeuve(o), null, 2) + '\n', { mode: 0o600 }));
  }
  agir(ctx, 'fichiers sensibles en 600', () => {
    chmodSync(fConfig, 0o600);
  });

  await deployer(ctx, o, flock);
  return ctx.aBlanc ? undefined : lien(d);
}

// Met à jour le cœur et les modules d'une instance existante ; l'ancienne génération reste dans precedente/.
export async function mettreAJour(ctx: Contexte, o: OptInstance): Promise<void> {
  const { d } = o;
  verifierDossiers(d);
  for (const f of [join(d.partage, 'serveur'), join(d.config, 'config.json')]) {
    if (!existsSync(f)) throw new Error(`instance ${d.instance} absente (${f} manque) : la créer d'abord`);
  }
  modulesVoulus(o);
  exigerCoeurArrete(ctx, o); // avant les gates : un refus ne coûte rien
  await deployer(ctx, o, flockDe(o));
  if (!ctx.aBlanc) ctx.journal(`instance ${d.instance} mise à jour ; version précédente gardée (revenir la restaure)${redemarrer(o)}`);
}

// Restaure la version gardée par le dernier déploiement ; la version qui tournait devient la précédente. Sans précédente : refus sans effet.
export function revenir(ctx: Contexte, o: OptInstance): void {
  const { d } = o;
  verifierDossiers(d);
  const precedente = join(d.partage, 'precedente');
  if (!existsSync(join(precedente, 'serveur'))) throw new Error(`instance ${d.instance} : aucune version précédente à restaurer (${precedente})`);
  const flock = flockDe(o);
  const echange = () => agir(ctx, 'échanger la version courante et la précédente', () => echanger(d));
  remplacer(ctx, o, flock, true, echange, echange);
  if (!ctx.aBlanc) ctx.journal(`instance ${d.instance} revenue à la version précédente (un second revenir refait l'inverse)${redemarrer(o)}`);
}

export function arreter(ctx: Contexte, o: OptInstance): void {
  verifierDossiers(o.d);
  arreterService(ctx, o.service, o.d);
}

// Retire le service et le cœur installé. Config (tableaux) et état restent, sauf --tout.
export function retirer(ctx: Contexte, o: OptInstance): void {
  const { d } = o;
  verifierDossiers(d);
  retirerService(ctx, o.service, d, o);
  const supprimes = o.tout ? [d.partage, d.cache, d.config, d.etat] : [d.partage, d.cache];
  for (const x of supprimes) agir(ctx, `supprimer ${x}`, () => rmSync(x, { recursive: true, force: true }));
  ctx.journal(o.tout ? `instance ${d.instance} retirée, rien ne reste` : `instance ${d.instance} retirée ; conservés : ${d.config} (config, tableaux) et ${d.etat} (état) — --tout pour les supprimer`);
}

function lien(d: Dossiers): string {
  const port = portDe(d);
  return `http://localhost:${port}/`;
}

function portDe(d: Dossiers): number {
  if (!existsSync(join(d.config, 'config.json'))) throw new Error(`instance ${d.instance} : config.json absent (${d.config}), créer l'instance d'abord`);
  const port = lireConfig(d).port ?? PORT_DEFAUT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`instance ${d.instance} : port invalide dans config.json`);
  return port;
}

export const RE_HOTE = /^([A-Za-z0-9._-]+@)?[A-Za-z0-9._:-]+$/;

// Le port local est celui de l'instance : le cœur n'admet que Host localhost:<port> (R-1). Ne modifie rien.
export function tunnel(o: OptInstance): { commande: string; lien: string } {
  const port = portDe(o.d);
  const hote = o.hote ?? `${userInfo().username}@${hostname()}`;
  if (!RE_HOTE.test(hote)) throw new Error(`hôte invalide : ${hote}`);
  return { commande: `ssh -N -L ${port}:127.0.0.1:${port} ${hote}`, lien: lien(o.d) };
}

const COMMANDES = {
  creer: async (ctx: Contexte, o: OptInstance) => {
    const l = await creer(ctx, o);
    if (l) console.log(`instance ${o.d.instance} installée. Adresse à ouvrir :\n${l}`);
  },
  'mettre-a-jour': (ctx: Contexte, o: OptInstance) => mettreAJour(ctx, o),
  revenir: (ctx: Contexte, o: OptInstance) => revenir(ctx, o),
  arreter: (ctx: Contexte, o: OptInstance) => arreter(ctx, o),
  retirer: (ctx: Contexte, o: OptInstance) => retirer(ctx, o),
  // JSON sur la sortie standard, code 0 ; version inconnue : « version inconnue » et code 1, pour qu'un script ne le prenne pas pour du JSON.
  version: (_ctx: Contexte, o: OptInstance) => {
    verifierDossiers(o.d);
    if (!installee(o.d)) throw new Error(`instance ${o.d.instance} absente : la créer d'abord`);
    const v = versionInstallee(o.d);
    if (v) console.log(JSON.stringify(v, null, 2));
    else {
      console.log('version inconnue');
      process.exitCode = 1;
    }
  },
  tunnel: (ctx: Contexte, o: OptInstance) => {
    const t = tunnel(o);
    console.log(`Sur le poste, dans un terminal qui reste ouvert :\n${t.commande}\nPuis ouvrir ${t.lien}`);
  },
};
type Commande = keyof typeof COMMANDES;

// Ligne de commande → commande, options. Sans sous-commande en premier argument, `<instance> …` vaut `creer`.
export function analyser(argv: string[], env: Record<string, string | undefined> = process.env, osrelease?: string) {
  let r;
  try {
    r = parseArgs({
      args: argv,
      allowPositionals: true,
      options: {
        port: { type: 'string' }, api: { type: 'string' }, city: { type: 'string' }, maire: { type: 'string' }, modules: { type: 'string' },
        service: { type: 'string' }, hote: { type: 'string' }, depot: { type: 'string' },
        'a-blanc': { type: 'boolean' }, 'rejouer-les-tests': { type: 'boolean' }, 'sans-service': { type: 'boolean' }, cron: { type: 'boolean' }, tout: { type: 'boolean' },
      },
    });
  } catch (e) {
    throw new ErreurUsage((e as Error).message);
  }
  const { values: v, positionals: p } = r;
  const explicite = p[0] !== undefined && p[0] in COMMANDES;
  const commande = (explicite ? p[0] : 'creer') as Commande;
  const instance = explicite ? p[1] : p[0];
  if (!instance || p.length > (explicite ? 2 : 1)) throw new ErreurUsage('une instance, et une seule, est attendue');
  if (!RE_INSTANCE.test(instance)) throw new ErreurUsage(`nom d'instance invalide : ${instance}`);

  if (commande === 'version' && v['a-blanc']) throw new ErreurUsage('--a-blanc ne s\'applique pas à version (elle ne modifie rien)');
  const propres: Record<string, Commande[]> = { port: ['creer'], api: ['creer'], city: ['creer'], maire: ['creer'], modules: ['creer', 'mettre-a-jour'], 'rejouer-les-tests': ['creer', 'mettre-a-jour'], hote: ['tunnel'], tout: ['retirer'] };
  for (const [opt, cmds] of Object.entries(propres)) {
    if (v[opt as keyof typeof v] !== undefined && !cmds.includes(commande)) throw new ErreurUsage(`--${opt} ne s'applique qu'à ${cmds.join(' et ')}`);
  }

  const choix = [v.service, v['sans-service'] && 'aucun', v.cron && 'cron'].filter((c): c is string => !!c);
  if (choix.length > 1) throw new ErreurUsage('un seul de --service, --sans-service, --cron');
  const demande = choix[0] as ModeService | undefined;
  if (demande !== undefined && !MODES_SERVICE.includes(demande)) throw new ErreurUsage(`--service : ${MODES_SERVICE.join('|')}`);
  const d = dossiers(instance, env);
  const enregistre = lireModeEnregistre(d);
  // creer d'une instance non installée peut changer de mode ; partout ailleurs, un mode contraire est refusé.
  const libre = commande === 'creer' && !installee(d);
  if (demande !== undefined && enregistre !== undefined && demande !== enregistre && !libre) {
    throw new ErreurUsage(`instance ${instance} enregistrée en ${enregistre} : --service ${demande} la contredit (le mode se choisit à creer)`);
  }
  const service = demande ?? enregistre ?? (osrelease === undefined ? detecterService(env) : detecterService(env, osrelease));

  if (v.port !== undefined && !(/^\d+$/.test(v.port) && +v.port >= 1 && +v.port <= 65535)) throw new ErreurUsage(`--port invalide : ${v.port}`);
  if (v.api !== undefined && !/^https?:$/.test(URL.canParse(v.api) ? new URL(v.api).protocol : '')) throw new ErreurUsage(`--api : adresse http(s) attendue : ${v.api}`);
  const modules = v.modules?.split(',');
  if (modules && (modules.some((m) => !RE_NOM_MODULE.test(m)) || new Set(modules).size !== modules.length)) throw new ErreurUsage(`--modules : noms de modules séparés par des virgules : ${v.modules}`);
  if (v.hote !== undefined && !RE_HOTE.test(v.hote)) throw new ErreurUsage(`--hote invalide : ${v.hote}`);
  if (v['rejouer-les-tests'] && service !== 'conteneur') throw new ErreurUsage('--rejouer-les-tests ne s\'applique qu\'au mode conteneur (les autres modes rejouent toujours les tests)');

  const options: OptInstance = {
    d,
    depot: resolve(v.depot ?? RACINE),
    service,
    node: process.execPath,
    port: v.port === undefined ? undefined : +v.port,
    api: v.api, city: v.city, maire: v.maire, modules, hote: v.hote, tout: v.tout, rejouerTests: v['rejouer-les-tests'],
  };
  return { commande, instance, aBlanc: !!v['a-blanc'], options };
}

async function principal(): Promise<void> {
  let a;
  try {
    a = analyser(process.argv.slice(2));
  } catch (e) {
    if (!(e instanceof ErreurUsage)) throw e;
    console.error(`${e.message}\n${readFileSync(import.meta.filename, 'utf8').split('\n').slice(1, 11).map((l) => l.replace(/^\/\/ ?/, '')).join('\n')}`);
    process.exit(2);
  }
  verifierNode(lireNvmrc(a.options.depot), process.version);
  await COMMANDES[a.commande](contexteReel(a.aBlanc), a.options);
}

if (process.argv[1] === import.meta.filename) {
  principal().catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
}
