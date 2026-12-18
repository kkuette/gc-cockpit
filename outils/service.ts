// Service d'une instance : unité systemd (utilisateur ou système), garde cron (WSL) ou conteneur (#76 : l'instance est le
// processus principal du conteneur, lancé par son image). Page wiki : « Nouvelle instance ».
// Rien ici ne lance le serveur : on écrit l'unité ou la ligne cron, et le gestionnaire de service (ou le conteneur) démarre.
// Les fonctions de génération sont pures ; tout effet passe par le contexte (à blanc, lanceur injectable).
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { delimiter, dirname, isAbsolute, join } from 'node:path';
import type { Dossiers } from '../serveur/src/chemins.ts';

export type ModeService = 'systemd-utilisateur' | 'systemd-systeme' | 'cron' | 'conteneur' | 'aucun';
export const MODES_SERVICE: readonly ModeService[] = ['systemd-utilisateur', 'systemd-systeme', 'cron', 'conteneur', 'aucun'];
// Modes où l'installeur ne lance ni n'arrête rien : ni systemd, ni cron, ni flock.
export const sansGestionnaire = (mode: ModeService) => mode === 'aucun' || mode === 'conteneur';

export interface OptLancer {
  cwd?: string;
  entree?: string; // envoyée sur l'entrée standard de la commande
  sortie?: (texte: string) => void; // reçoit la sortie standard, au lieu de la laisser passer
}

export interface Contexte {
  aBlanc: boolean;
  journal: (m: string) => void;
  lancer: (cmd: string, args: string[], o?: OptLancer) => number; // code de sortie ; 127 si la commande n'existe pas
}

export interface OptService {
  utilisateur?: string;
  home?: string;
  flock?: string;
}

// Commande réelle : sans NODE_TEST_CONTEXT, sinon un `node --test` enfant rendrait 0 même en échec.
export const lancerReel: Contexte['lancer'] = (cmd, args, o = {}) => {
  const env = { ...process.env };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync(cmd, args, {
    cwd: o.cwd,
    env,
    input: o.entree,
    encoding: 'utf8',
    stdio: [o.entree === undefined ? 'inherit' : 'pipe', o.sortie ? 'pipe' : 'inherit', 'inherit'],
  });
  if (r.error) return 127;
  o.sortie?.(r.stdout ?? '');
  return r.status ?? 1;
};

export const contexteReel = (aBlanc: boolean, journal: (m: string) => void = console.log): Contexte => ({ aBlanc, journal, lancer: lancerReel });

export function agir(ctx: Contexte, description: string, geste: () => void): void {
  ctx.journal(ctx.aBlanc ? `[à blanc] ${description}` : description);
  if (!ctx.aBlanc) geste();
}

export function executer(ctx: Contexte, cmd: string, args: string[], o?: OptLancer): number {
  let code = 0;
  agir(ctx, [cmd, ...args].join(' '), () => {
    code = ctx.lancer(cmd, args, o);
  });
  return code;
}

export function exiger(ctx: Contexte, cmd: string, args: string[], o?: OptLancer): void {
  const code = executer(ctx, cmd, args, o);
  if (code !== 0) throw new Error(`${cmd} ${args.join(' ')} : code ${code}${code === 127 ? ` (${cmd} introuvable)` : ''}`);
}

// Un chemin entre dans une unité systemd et une ligne cron sans guillemets : ni espace, ni %, $, guillemet, retour à la ligne.
function sur(valeur: string): string {
  if (!/^[\p{L}\p{N}_./@+:,=-]+$/u.test(valeur)) throw new Error(`valeur non prise en charge dans une unité ou une ligne cron : ${valeur}`);
  return valeur;
}

export const nomUnite = (instance: string) => `gc-cockpit-${instance}.service`;
export const marqueurCron = (instance: string) => `# gc-cockpit-${instance}`;

export function trouverFlock(path = process.env.PATH ?? ''): string | undefined {
  return path.split(delimiter).filter(isAbsolute).map((d) => join(d, 'flock')).find((f) => existsSync(f));
}

export function commandeServeur(d: Dossiers, node: string, flock = '/usr/bin/flock'): string {
  return [sur(flock), '-n', sur(join(d.cache, 'verrou')), sur(node), sur(join(d.partage, 'serveur', 'src', 'principal.ts')), '--instance', d.instance].join(' ');
}

// HOME et les quatre XDG_*_HOME tels que le kit les voit : le service doit voir les mêmes dossiers.
export function environnement(d: Dossiers, home = homedir()): Record<string, string> {
  const base = (c: string) => sur(dirname(dirname(c)));
  return {
    HOME: sur(home),
    XDG_CONFIG_HOME: base(d.config),
    XDG_DATA_HOME: base(d.partage),
    XDG_STATE_HOME: base(d.etat),
    XDG_CACHE_HOME: base(d.cache),
  };
}

export function unite(mode: 'systemd-utilisateur' | 'systemd-systeme', d: Dossiers, node: string, utilisateur: string, flock?: string, home?: string): string {
  const systeme = mode === 'systemd-systeme';
  return [
    '[Unit]',
    `Description=gc-cockpit, instance ${d.instance}`,
    '',
    '[Service]',
    `ExecStart=${commandeServeur(d, node, flock)}`,
    'Restart=on-failure',
    'RestartSec=5',
    ...Object.entries(environnement(d, home)).map(([k, v]) => `Environment=${k}=${v}`),
    ...(systeme ? [`User=${sur(utilisateur)}`] : []),
    '',
    '[Install]',
    `WantedBy=${systeme ? 'multi-user.target' : 'default.target'}`,
    '',
  ].join('\n');
}

export function ligneCron(d: Dossiers, node: string, flock?: string, home?: string): string {
  const env = Object.entries(environnement(d, home)).map(([k, v]) => `${k}=${v}`).join(' ');
  return `* * * * * ${env} ${commandeServeur(d, node, flock)} >> ${sur(join(d.cache, 'journal.log'))} 2>&1 ${marqueurCron(d.instance)}`;
}

// WSL masque le bus utilisateur de systemd : garde cron. Ailleurs, unité utilisateur.
export function detecterService(env: Record<string, string | undefined>, osrelease = lireOsrelease()): 'cron' | 'systemd-utilisateur' {
  return env.WSL_DISTRO_NAME || /microsoft/i.test(osrelease) ? 'cron' : 'systemd-utilisateur';
}
function lireOsrelease(): string {
  try {
    return readFileSync('/proc/sys/kernel/osrelease', 'utf8');
  } catch {
    return '';
  }
}

// Le crontab sans notre ligne, puis avec la nouvelle si elle est donnée (idempotent : jamais deux fois la même).
export function remplacerLigneCron(crontab: string, instance: string, ligne?: string): string {
  const marque = marqueurCron(instance);
  const reste = crontab.split('\n').filter((l) => l !== '' && !l.endsWith(` ${marque}`));
  return [...reste, ...(ligne ? [ligne] : [])].map((l) => `${l}\n`).join('');
}

function lireCrontab(ctx: Contexte): string {
  let texte = '';
  const code = ctx.lancer('crontab', ['-l'], { sortie: (s) => (texte = s) });
  if (code === 127) throw new Error('crontab introuvable (paquet cron) : installer cron, ou --service systemd-utilisateur / systemd-systeme');
  return texte; // code 1 = pas encore de crontab
}

function poserLigneCron(ctx: Contexte, instance: string, ligne?: string): void {
  agir(ctx, `crontab : ${ligne ? 'poser' : 'retirer'} la ligne ${marqueurCron(instance)}`, () => {
    const neuf = remplacerLigneCron(lireCrontab(ctx), instance, ligne);
    const code = ctx.lancer('crontab', ['-'], { entree: neuf });
    if (code !== 0) throw new Error(`crontab - : code ${code}`);
  });
}

// Motif de la ligne de commande du cœur d'une instance. `[.]ts` : le motif ne porte pas le nom du serveur en clair
// (recette « aucune commande ne lance principal.ts »). `fin` : ce qui suit le nom de l'instance (rien sous cron ; en
// conteneur, `--ecoute …` peut suivre).
function motifCoeur(d: Dossiers, fin: string): string {
  const chemin = join(d.partage, 'serveur', 'src', 'principal').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return `${chemin}[.]ts --instance ${d.instance}${fin}`;
}

// Le serveur lancé par cron survit au retrait de la ligne : on l'arrête par sa ligne de commande (le verrou flock le désigne).
function arreterProcessus(ctx: Contexte, d: Dossiers): void {
  executer(ctx, 'pkill', ['-f', motifCoeur(d, '$')]); // 1 = rien à arrêter
}

// Un cœur de cette instance tourne-t-il dans cet espace de pid ? Lecture seule (pgrep), jouée même à blanc. Sert au mode
// conteneur : basculer la génération sous un cœur qui tourne mélangerait l'ancien processus et les nouveaux fichiers (#76).
export function coeurEnMarche(ctx: Contexte, d: Dossiers): boolean {
  const args = ['-f', motifCoeur(d, '( |$)')];
  ctx.journal(`${ctx.aBlanc ? '[à blanc] ' : ''}pgrep ${args.join(' ')} (lecture seule)`);
  const code = ctx.lancer('pgrep', args, { sortie: () => undefined });
  if (code === 127) throw new Error('pgrep introuvable (paquet procps) : impossible de vérifier que le cockpit de cette instance est arrêté');
  if (code !== 0 && code !== 1) throw new Error(`pgrep : code ${code}`);
  return code === 0;
}

const dirUniteUtilisateur = (home: string) => join(home, '.config', 'systemd', 'user');
const DIR_UNITE_SYSTEME = '/etc/systemd/system';

function ecrireUnite(chemin: string, texte: string): void {
  mkdirSync(dirname(chemin), { recursive: true, mode: 0o700 });
  writeFileSync(chemin, texte);
  chmodSync(chemin, 0o644);
}

// Écrit le service, l'active au démarrage de la machine et (re)lance ce que le gestionnaire doit lancer.
export function installerService(ctx: Contexte, mode: ModeService, d: Dossiers, node: string, opt: OptService = {}): void {
  if (mode === 'aucun') return ctx.journal("instance d'essai : aucun service, aucun démarrage");
  if (mode === 'conteneur') return ctx.journal('conteneur : aucun service posé ; le cockpit est le processus principal du conteneur, lancé par son image (au prochain démarrage)');
  const flock = opt.flock ?? trouverFlock();
  if (!flock) throw new Error('flock introuvable (paquet util-linux)');
  const home = opt.home ?? homedir();
  if (mode === 'cron') {
    poserLigneCron(ctx, d.instance, ligneCron(d, node, flock, home));
    return void (ctx.aBlanc || ctx.journal("garde cron posée : l'instance démarre dans la minute"));
  }
  const nom = nomUnite(d.instance);
  const texte = unite(mode, d, node, opt.utilisateur ?? userInfo().username, flock, home);
  if (mode === 'systemd-utilisateur') {
    agir(ctx, `écrire ${join(dirUniteUtilisateur(home), nom)}`, () => ecrireUnite(join(dirUniteUtilisateur(home), nom), texte));
    if (executer(ctx, 'systemctl', ['--user', 'daemon-reload']) !== 0) {
      throw new Error("bus utilisateur de systemd indisponible (session sans systemd, WSL) : relancer avec --service cron, ou --service systemd-systeme");
    }
    exiger(ctx, 'systemctl', ['--user', 'enable', nom]);
    exiger(ctx, 'systemctl', ['--user', 'restart', nom]);
    const linger = executer(ctx, 'loginctl', ['enable-linger', opt.utilisateur ?? userInfo().username]);
    if (linger !== 0) ctx.journal("lingering refusé : sans lui l'unité ne démarre qu'à l'ouverture d'une session ; lancer `loginctl enable-linger <utilisateur>` en root");
  } else {
    const tmp = join(d.cache, nom);
    agir(ctx, `écrire ${tmp}`, () => {
      mkdirSync(d.cache, { recursive: true, mode: 0o700 });
      writeFileSync(tmp, texte);
    });
    exiger(ctx, 'sudo', ['install', '-m', '644', tmp, join(DIR_UNITE_SYSTEME, nom)]);
    exiger(ctx, 'sudo', ['systemctl', 'daemon-reload']);
    exiger(ctx, 'sudo', ['systemctl', 'enable', nom]);
    exiger(ctx, 'sudo', ['systemctl', 'restart', nom]);
  }
}

// Arrête sans désactiver : le service repart au prochain démarrage de la machine. En cron, la ligne est retirée, sinon la garde relance.
export function arreterService(ctx: Contexte, mode: ModeService, d: Dossiers): void {
  const nom = nomUnite(d.instance);
  if (mode === 'aucun') return ctx.journal("instance d'essai : aucun service à arrêter");
  if (mode === 'conteneur') return ctx.journal("conteneur : l'arrêt du cockpit est celui du conteneur (rien n'est arrêté ici)");
  if (mode === 'cron') {
    poserLigneCron(ctx, d.instance);
    return arreterProcessus(ctx, d);
  }
  const [cmd, ...pre] = mode === 'systemd-utilisateur' ? ['systemctl', '--user'] : ['sudo', 'systemctl'];
  const code = executer(ctx, cmd, [...pre, 'stop', nom]);
  if (code !== 0) ctx.journal(`${nom} : arrêt refusé (code ${code}), peut-être déjà arrêté ou absent`);
}

// Désactive, arrête et supprime l'unité (ou la ligne cron). Dossiers de l'instance : affaire de la commande appelante.
export function retirerService(ctx: Contexte, mode: ModeService, d: Dossiers, opt: OptService = {}): void {
  const nom = nomUnite(d.instance);
  if (mode === 'aucun') return ctx.journal("instance d'essai : aucun service à retirer");
  if (mode === 'conteneur') return ctx.journal('conteneur : aucun service à retirer (le conteneur appartient à son déploiement)');
  if (mode === 'cron') {
    poserLigneCron(ctx, d.instance);
    return arreterProcessus(ctx, d);
  }
  if (mode === 'systemd-utilisateur') {
    const chemin = join(dirUniteUtilisateur(opt.home ?? homedir()), nom);
    executer(ctx, 'systemctl', ['--user', 'disable', '--now', nom]);
    agir(ctx, `supprimer ${chemin}`, () => rmSync(chemin, { force: true }));
    executer(ctx, 'systemctl', ['--user', 'daemon-reload']);
  } else {
    executer(ctx, 'sudo', ['systemctl', 'disable', '--now', nom]);
    executer(ctx, 'sudo', ['rm', '-f', join(DIR_UNITE_SYSTEME, nom)]);
    executer(ctx, 'sudo', ['systemctl', 'daemon-reload']);
  }
}
