// Kit d'instance : création, versions (mise à jour, retour), arrêt, retrait, tunnel. Sans systemd, sans cron, sans réseau : lanceur factice, HOME et dépôt
// temporaires. Lancer avec `env -u XDG_CONFIG_HOME -u XDG_STATE_HOME -u XDG_DATA_HOME -u XDG_CACHE_HOME`.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import { analyser, arreter, creer, ErreurUsage, mettreAJour, retirer, revenir, tunnel, verifierNode, type OptInstance } from '../../outils/instance.ts';
import { ecrireMarque } from '../../outils/marque.ts';
import { versionSource } from '../../outils/source.ts';
import type { Contexte, OptLancer } from '../../outils/service.ts';
import type { Dossiers } from '../src/chemins.ts';
import { lireVersion } from '../src/version.ts';
import { dossiers } from '../src/chemins.ts';
import { cheminsInstance, type Disque } from '../../modules/planches/lieu.ts';

const racine = mkdtempSync(join(tmpdir(), 'gc-instance-'));
after(() => rmSync(racine, { recursive: true, force: true }));
const REPO = join(import.meta.dirname, '..', '..');

const home = join(racine, 'home');
const depot = join(racine, 'depot');
const d: Dossiers = {
  instance: 'essai',
  partage: join(home, '.local/share/gc-cockpit/essai'),
  modules: join(home, '.local/share/gc-cockpit/essai/modules'),
  config: join(home, '.config/gc-cockpit/essai'),
  cache: join(home, '.cache/gc-cockpit/essai'),
  etat: join(home, '.local/state/gc-cockpit/essai'),
};
const NODE = '/opt/node/bin/node';
// analyser lit les dossiers (et le mode enregistré) par HOME et les XDG_* : tout le fichier les isole, jamais ceux de la machine.
const ancien = Object.fromEntries(['HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'XDG_STATE_HOME'].map((v) => [v, process.env[v]]));
for (const v of Object.keys(ancien)) delete process.env[v];
process.env.HOME = home;
after(() => {
  for (const [k, v] of Object.entries(ancien)) if (v === undefined) delete process.env[k];
  else process.env[k] = v;
});

function opt(o: Partial<OptInstance> = {}): OptInstance {
  return { d, depot, service: 'systemd-utilisateur', node: NODE, utilisateur: 'kk', home, flock: '/usr/bin/flock', port: 8791, ...o };
}

// Faux dépôt : le strict nécessaire pour que le kit le copie et que le module passe le test de contrat (sans package.json : pas de npm).
function faireDepot(version: string, avecModule = true): void {
  rmSync(depot, { recursive: true, force: true });
  const ecrire = (f: string, t: string) => (mkdirSync(join(depot, f, '..'), { recursive: true }), writeFileSync(join(depot, f), t));
  ecrire('.nvmrc', `${process.version.slice(1)}\n`);
  ecrire('package.json', '{"name":"faux"}\n');
  ecrire('package-lock.json', '{}\n');
  ecrire('serveur/src/marqueur.ts', `export default '${version}';\n`);
  ecrire('coque/index.html', `<!doctype html>${version}`);
  ecrire('node_modules/x/index.js', '');
  if (!avecModule) return;
  ecrire('modules/fx/module.json', JSON.stringify({ nom: 'fx', version, description: 'faux', coeur: 1, onglets: [] }));
  ecrire('modules/fx/serveur.ts', "export default { nom: 'fx', sujets: { etat: { genre: 'etat' } } };\n");
}

// Lanceur factice : note les appels, sert un crontab en mémoire, rend le code choisi par commande.
function faux(codes: Record<string, number> = {}, aBlanc = false) {
  const appels: { cmd: string; args: string[]; o?: OptLancer }[] = [];
  const journal: string[] = [];
  let crontab = '';
  const ctx: Contexte = {
    aBlanc,
    journal: (m) => journal.push(m),
    lancer: (cmd, args, o) => {
      appels.push({ cmd, args, o });
      if (cmd === 'crontab' && args[0] === '-l') o?.sortie?.(crontab);
      if (cmd === 'crontab' && args[0] === '-') crontab = o?.entree ?? '';
      return codes[[cmd, ...args].join(' ')] ?? 0;
    },
  };
  return { ctx, appels, journal, lignes: () => appels.map((a) => [a.cmd, ...a.args].join(' ')) };
}

// pgrep du mode conteneur (« un cœur de cette instance tourne-t-il ? ») : la ligne exacte, pour choisir son code.
const PGREP = `pgrep -f ${join(d.partage, 'serveur/src/principal').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[.]ts --instance essai( |$)`;

const arbre = (r: string): string[] => (existsSync(r) ? readdirSync(r, { recursive: true }).map(String).sort() : []);
const mode = (f: string) => statSync(f).mode & 0o777;
const lire = (...c: string[]) => readFileSync(join(...c), 'utf8');
const fichierJeton = () => join(d.config, 'jeton'); // #88 : plus de jeton de navigateur, ce fichier n'est plus créé

beforeEach(() => {
  rmSync(home, { recursive: true, force: true });
  mkdirSync(home, { recursive: true });
  faireDepot('v1');
});

describe('Node et ligne de commande (EX-001, BR-001)', () => {
  it('verifierNode : refus qui nomme les deux versions', () => {
    verifierNode('22.23.2', 'v22.23.2');
    assert.throws(() => verifierNode('22.23.2', 'v20.0.0'), (e: Error) => e.message.includes('v22.23.2') && e.message.includes('v20.0.0'));
  });

  it('sans sous-commande, <instance> vaut creer ; options historiques traduites', () => {
    const a = analyser(['essai', '--port', '8791', '--sans-service'], {}, '');
    assert.equal(a.commande, 'creer');
    assert.equal(a.options.service, 'aucun');
    assert.equal(a.options.port, 8791);
    assert.equal(analyser(['essai', '--cron'], {}, '').options.service, 'cron');
    assert.equal(analyser(['creer', 'essai'], {}, '6.1.0-amd64').options.service, 'systemd-utilisateur');
    assert.equal(analyser(['creer', 'essai'], { WSL_DISTRO_NAME: 'Ubuntu' }).options.service, 'cron');
    assert.equal(analyser(['retirer', 'essai', '--tout'], {}, '').options.tout, true);
    assert.equal(analyser(['mettre-a-jour', 'essai'], {}, '').commande, 'mettre-a-jour');
    assert.deepEqual(analyser(['mettre-a-jour', 'essai', '--modules', 'a,b'], {}, '').options.modules, ['a', 'b']);
    assert.equal(analyser(['revenir', 'essai', '--sans-service'], {}, '').commande, 'revenir');
  });

  it('refus : instance absente ou invalide, option d\'une autre commande, mode inconnu, valeurs invalides', () => {
    for (const mauvais of [
      [], ['creer'], ['Essai'], ['essai', 'autre'], ['retirer', 'essai', '--port', '8791'], ['tunnel', 'essai', '--tout'],
      ['essai', '--service', 'launchd'], ['essai', '--cron', '--sans-service'], ['essai', '--port', '70000'], ['essai', '--port', 'x'],
      ['essai', '--api', 'file:///etc/passwd'], ['essai', '--modules', 'a,,b'], ['essai', '--modules', 'a,a'], ['tunnel', 'essai', '--hote', 'a b;rm'],
      ['essai', '--inconnue'], ['mettre-a-jour', 'essai', '--port', '8791'], ['revenir', 'essai', '--modules', 'a'], ['revenir'],
    ]) assert.throws(() => analyser(mauvais, {}, ''), ErreurUsage, mauvais.join(' '));
  });
});

describe('creer (US-001, BR-002..BR-004, EX-002, AC-001)', () => {
  it('dossiers 700, fichiers 600, config, cœur, module installé, service ; aucun fichier de jeton', async () => {
    const f = faux();
    const l = await creer(f.ctx, opt({ api: 'http://127.0.0.1:8080', city: 'ma-city', maire: 'opus' }));
    for (const x of [d.partage, d.config, d.cache, d.etat, join(d.config, 'tableaux')]) assert.equal(mode(x), 0o700, x);
    assert.equal(mode(join(d.config, 'config.json')), 0o600);
    assert.equal(existsSync(fichierJeton()), false);
    assert.deepEqual(JSON.parse(lire(d.config, 'config.json')), {
      titre: 'cockpit essai',
      port: 8791,
      sources_modules: [join(depot, 'modules')],
      city: { api: 'http://127.0.0.1:8080', city: 'ma-city' },
      maire: { api: 'http://127.0.0.1:8080', city: 'ma-city', modele: 'opus' },
    });
    assert.equal(l, 'http://localhost:8791/');
    assert.equal(lire(d.partage, 'serveur/src/marqueur.ts'), "export default 'v1';\n");
    // #94 : instance.json consigne aussi les dossiers de config et d'état (absolus), pour les CLI des modules
    assert.equal(lire(d.partage, 'instance.json'), `${JSON.stringify({ instance: 'essai', config: d.config, etat: d.etat })}\n`);
    const consigne = JSON.parse(lire(d.partage, 'instance.json')) as { instance: string; config: string; etat: string };
    assert.ok(consigne.config.startsWith('/') && consigne.etat.startsWith('/'));
    assert.ok(existsSync(join(d.partage, 'coque/index.html')));
    assert.ok(existsSync(join(d.partage, 'node_modules/x/index.js')));
    const installe = JSON.parse(lire(d.modules, 'fx/installe.json'));
    assert.equal(installe.nom, 'fx');
    assert.equal(installe.source, join(depot, 'modules', 'fx'));
    assert.equal(existsSync(join(d.partage, 'precedente')), false);
    assert.deepEqual(readdirSync(d.partage).filter((e) => e.startsWith('.nouvelle')), []);
    // gates dans le dépôt, avant toute écriture dans l'instance ; élagage sans réseau dans la préparation ; puis le service
    const lignes = f.lignes();
    assert.deepEqual(lignes.slice(0, 4), ['npm ci --no-audit --no-fund', 'npm run lint', 'npm test', 'npm run build']);
    for (const a of f.appels.slice(0, 4)) assert.equal(a.o?.cwd, depot);
    const prune = f.appels.find((a) => a.args[0] === 'prune');
    assert.deepEqual(prune?.args, ['prune', '--omit=dev', '--offline', '--no-audit', '--no-fund']);
    assert.ok(prune?.o?.cwd?.startsWith(join(d.partage, '.nouvelle-')));
    assert.ok(lignes.includes('systemctl --user enable gc-cockpit-essai.service'));
    assert.ok(existsSync(join(home, '.config/systemd/user/gc-cockpit-essai.service')));
    assert.equal(f.journal.some((m) => m.includes('jeton')), false);
  });

  it('--modules : config et installation limitées aux modules demandés ; module absent : refus avant toute écriture', async () => {
    await creer(faux().ctx, opt({ modules: ['fx'] }));
    assert.deepEqual(JSON.parse(lire(d.config, 'config.json')).modules, ['fx']);
    rmSync(home, { recursive: true, force: true });
    mkdirSync(home);
    await assert.rejects(creer(faux().ctx, opt({ modules: ['absent'] })), /module absent absent/);
    assert.deepEqual(arbre(home), []);
  });

  it('second creer (EX-002) : config, état et tableaux identiques, génération précédente gardée, options ignorées dites', async () => {
    await creer(faux().ctx, opt());
    writeFileSync(join(d.etat, 'planche.json'), '{"a":1}');
    writeFileSync(join(d.config, 'tableaux', 't.json'), '{}');
    const avant = { config: lire(d.config, 'config.json'), etat: lire(d.etat, 'planche.json'), t: lire(d.config, 'tableaux/t.json') };
    faireDepot('v2');
    const f = faux();
    const l = await creer(f.ctx, opt({ port: 9000, maire: 'autre' }));
    assert.deepEqual({ config: lire(d.config, 'config.json'), etat: lire(d.etat, 'planche.json'), t: lire(d.config, 'tableaux/t.json') }, avant);
    assert.equal(l, 'http://localhost:8791/');
    assert.equal(lire(d.partage, 'serveur/src/marqueur.ts'), "export default 'v2';\n");
    assert.equal(lire(d.partage, 'precedente/serveur/src/marqueur.ts'), "export default 'v1';\n");
    assert.equal(JSON.parse(lire(d.partage, 'precedente/modules/fx/module.json')).version, 'v1');
    assert.equal(JSON.parse(lire(d.modules, 'fx/module.json')).version, 'v2');
    assert.ok(f.journal.some((m) => m.startsWith('--port ignorée')));
    assert.ok(f.journal.some((m) => m.startsWith('--maire ignorée')));
    assert.ok(f.lignes().includes('systemctl --user stop gc-cockpit-essai.service')); // arrêt avant la bascule
    assert.equal(existsSync(fichierJeton()), false);
  });

  it('gate du dépôt en échec : rien d\'écrit dans le cœur installé', async () => {
    await assert.rejects(creer(faux({ 'npm test': 1 }).ctx, opt()), /npm test : code 1/);
    assert.equal(existsSync(join(d.partage, 'serveur')), false);
    assert.equal(existsSync(join(d.partage, 'precedente')), false);
  });

  it('module dont le test échoue : instance neuve sans cœur, préparation nettoyée ; instance vivante intacte', async () => {
    await creer(faux().ctx, opt());
    faireDepot('v2');
    mkdirSync(join(depot, 'modules/fx/test'));
    writeFileSync(join(depot, 'modules/fx/test/x.test.ts'), "import { test } from 'node:test';\ntest('x', () => { throw new Error('casse'); });\n");
    await assert.rejects(creer(faux().ctx, opt()), /module fx/);
    assert.equal(lire(d.partage, 'serveur/src/marqueur.ts'), "export default 'v1';\n");
    assert.equal(JSON.parse(lire(d.modules, 'fx/module.json')).version, 'v1');
    assert.equal(existsSync(join(d.partage, 'precedente')), false);
    assert.deepEqual(readdirSync(d.partage).filter((e) => e.startsWith('.nouvelle')), []);
  });

  it('--service cron : ligne posée, pas d\'unité ; --service aucun : aucun appel de service', async () => {
    const f = faux();
    await creer(f.ctx, opt({ service: 'cron' }));
    assert.equal(existsSync(join(home, '.config/systemd')), false);
    assert.ok(f.lignes().includes('crontab -'));
    const g = faux();
    rmSync(home, { recursive: true, force: true });
    mkdirSync(home);
    await creer(g.ctx, opt({ service: 'aucun' }));
    assert.deepEqual(g.appels.filter((a) => ['systemctl', 'crontab', 'loginctl', 'sudo'].includes(a.cmd)), []);
  });
});

describe('versions : mettre-a-jour et revenir (US-003, BR-008, BR-009, EX-004, AC-004)', () => {
  const marqueur = (...c: string[]) => lire(d.partage, ...c, 'serveur/src/marqueur.ts');
  const versionModule = (...c: string[]) => JSON.parse(lire(d.partage, ...c, 'modules/fx/module.json')).version;
  const nouvelles = () => readdirSync(d.partage).filter((e) => e.startsWith('.nouvelle') || e.startsWith('.echange'));

  it('mise à jour réussie : la nouvelle version tourne, l\'ancienne (cœur et module) est dans precedente/, config intacte', async () => {
    await creer(faux().ctx, opt());
    const avant = { config: lire(d.config, 'config.json') };
    faireDepot('v2');
    const f = faux();
    await mettreAJour(f.ctx, opt());
    assert.equal(marqueur(), "export default 'v2';\n");
    assert.equal(versionModule(), 'v2');
    assert.equal(marqueur('precedente'), "export default 'v1';\n");
    assert.equal(versionModule('precedente'), 'v1');
    assert.deepEqual({ config: lire(d.config, 'config.json') }, avant);
    assert.deepEqual(f.lignes().slice(0, 4), ['npm ci --no-audit --no-fund', 'npm run lint', 'npm test', 'npm run build']);
    const l = f.lignes();
    assert.ok(l.indexOf('systemctl --user stop gc-cockpit-essai.service') < l.indexOf('systemctl --user restart gc-cockpit-essai.service'));
    assert.ok(f.journal.some((m) => m.includes('version précédente gardée')));
    assert.deepEqual(nouvelles(), []);
  });

  it('une seule génération gardée : une deuxième mise à jour remplace precedente/', async () => {
    await creer(faux().ctx, opt());
    faireDepot('v2');
    await mettreAJour(faux().ctx, opt());
    faireDepot('v3');
    await mettreAJour(faux().ctx, opt());
    assert.equal(marqueur(), "export default 'v3';\n");
    assert.equal(marqueur('precedente'), "export default 'v2';\n");
    assert.equal(versionModule('precedente'), 'v2');
  });

  it('instance absente : refus sans effet ; --modules limite les modules installés', async () => {
    await assert.rejects(mettreAJour(faux().ctx, opt()), /absente/);
    assert.deepEqual(arbre(home), []);
    await creer(faux().ctx, opt());
    faireDepot('v2');
    await assert.rejects(mettreAJour(faux().ctx, opt({ modules: ['absent'] })), /module absent absent/);
    assert.equal(marqueur(), "export default 'v1';\n");
  });

  it('échec de la mise à jour (gate du dépôt, test de module) : la version qui tourne reste, rien de gardé ni de laissé', async () => {
    await creer(faux().ctx, opt());
    const avant = arbre(d.partage);
    faireDepot('v2');
    const g = faux({ 'npm run lint': 1 });
    await assert.rejects(mettreAJour(g.ctx, opt()), /npm run lint : code 1/);
    assert.equal(g.lignes().some((l) => l.startsWith('systemctl')), false); // service jamais touché
    mkdirSync(join(depot, 'modules/fx/test'));
    writeFileSync(join(depot, 'modules/fx/test/x.test.ts'), "import { test } from 'node:test';\ntest('x', () => { throw new Error('casse'); });\n");
    const m = faux();
    await assert.rejects(mettreAJour(m.ctx, opt()), /module fx/);
    assert.equal(m.lignes().some((l) => l.startsWith('systemctl')), false);
    assert.deepEqual(arbre(d.partage), avant);
    assert.equal(marqueur(), "export default 'v1';\n");
    assert.equal(versionModule(), 'v1');
  });

  it('service qui ne repart pas après la bascule : l\'ancienne version est remise en place et relancée, code d\'erreur gardé', async () => {
    await creer(faux().ctx, opt());
    faireDepot('v2');
    const f = faux({ 'systemctl --user enable gc-cockpit-essai.service': 1 });
    await assert.rejects(mettreAJour(f.ctx, opt()), /enable gc-cockpit-essai\.service : code 1/);
    assert.equal(marqueur(), "export default 'v1';\n");
    assert.equal(versionModule(), 'v1');
    assert.equal(existsSync(join(d.partage, 'precedente')), false);
    assert.deepEqual(nouvelles(), []);
    assert.equal(f.lignes().filter((l) => l === 'systemctl --user enable gc-cockpit-essai.service').length, 2); // relance tentée sur l'ancienne
  });

  it('revenir : la version précédente revient, le service est arrêté puis relancé ; un second revenir refait l\'inverse', async () => {
    await creer(faux().ctx, opt());
    faireDepot('v2');
    await mettreAJour(faux().ctx, opt());
    const f = faux();
    revenir(f.ctx, opt());
    assert.equal(marqueur(), "export default 'v1';\n");
    assert.equal(versionModule(), 'v1');
    assert.equal(marqueur('precedente'), "export default 'v2';\n");
    assert.equal(versionModule('precedente'), 'v2');
    assert.deepEqual(f.lignes().filter((l) => l.startsWith('systemctl --user') && /stop|restart/.test(l)), [
      'systemctl --user stop gc-cockpit-essai.service', 'systemctl --user restart gc-cockpit-essai.service',
    ]);
    assert.equal(f.lignes().some((l) => l.startsWith('npm')), false); // aucune gate, aucun réseau
    assert.deepEqual(nouvelles(), []);
    revenir(faux().ctx, opt());
    assert.equal(marqueur(), "export default 'v2';\n");
    assert.equal(marqueur('precedente'), "export default 'v1';\n");
  });

  it('revenir sans version précédente : refus sans effet', async () => {
    await creer(faux().ctx, opt());
    const avant = arbre(home);
    const f = faux();
    assert.throws(() => revenir(f.ctx, opt()), /aucune version précédente/);
    assert.deepEqual(f.appels, []);
    assert.deepEqual(arbre(home), avant);
  });

  it('revenir en cron : la ligne est retirée pendant l\'échange puis reposée (une seule fois)', async () => {
    await creer(faux().ctx, opt({ service: 'cron' }));
    faireDepot('v2');
    await mettreAJour(faux().ctx, opt({ service: 'cron' }));
    const f = faux();
    revenir(f.ctx, opt({ service: 'cron' }));
    assert.equal(marqueur(), "export default 'v1';\n");
    assert.equal(f.lignes().filter((l) => l === 'crontab -').length, 2); // retrait, pose
  });

  it('à blanc : mise à jour et retour ne modifient rien', async () => {
    await creer(faux().ctx, opt());
    faireDepot('v2');
    await mettreAJour(faux().ctx, opt());
    const avant = arbre(home);
    const f = faux({}, true);
    await mettreAJour(f.ctx, opt());
    revenir(f.ctx, opt());
    assert.deepEqual(arbre(home), avant);
    assert.equal(marqueur(), "export default 'v2';\n");
    assert.equal(f.appels.some((a) => a.cmd === 'systemctl'), false);
  });
});

describe('à blanc (BR-011)', () => {
  it('creer, arreter, retirer, tunnel : arbre inchangé', async () => {
    for (const service of ['systemd-utilisateur', 'systemd-systeme', 'cron', 'aucun'] as const) {
      const f = faux({}, true);
      assert.equal(await creer(f.ctx, opt({ service })), undefined);
      assert.deepEqual(arbre(home), [], service);
      assert.ok(f.journal.some((m) => m.startsWith('[à blanc]')));
    }
    await creer(faux().ctx, opt());
    const avant = { arbre: arbre(home), partage: arbre(d.partage) };
    for (const service of ['systemd-utilisateur', 'cron'] as const) {
      const f = faux({}, true);
      await creer(f.ctx, opt({ service }));
      arreter(f.ctx, opt({ service }));
      retirer(f.ctx, opt({ service, tout: true }));
      assert.deepEqual({ arbre: arbre(home), partage: arbre(d.partage) }, avant, service);
      assert.equal(f.appels.some((a) => ['rm', 'install', 'stop', 'restart', 'enable', 'disable'].some((x) => a.cmd === x || a.args.includes(x))), false);
    }
  });
});

describe('arrêt et retrait (BR-011)', () => {
  it('arreter : stop sans désactiver ni rien supprimer', async () => {
    await creer(faux().ctx, opt());
    const f = faux();
    arreter(f.ctx, opt());
    assert.deepEqual(f.lignes(), ['systemctl --user stop gc-cockpit-essai.service']);
    assert.ok(existsSync(join(d.partage, 'serveur')));
  });

  it('retirer : service désactivé, unité, cœur et cache supprimés ; config et état gardés', async () => {
    await creer(faux().ctx, opt());
    writeFileSync(join(d.etat, 'planche.json'), '{}');
    const unitePath = join(home, '.config/systemd/user/gc-cockpit-essai.service');
    const f = faux();
    retirer(f.ctx, opt());
    assert.ok(f.lignes().includes('systemctl --user disable --now gc-cockpit-essai.service'));
    assert.equal(existsSync(unitePath), false);
    assert.equal(existsSync(d.partage), false);
    assert.equal(existsSync(d.cache), false);
    assert.ok(existsSync(join(d.config, 'config.json')) && existsSync(join(d.etat, 'planche.json')));
    assert.ok(f.journal.some((m) => m.includes('conservés') && m.includes(d.config) && m.includes(d.etat)));
  });

  it('retirer --tout : plus rien ; dossiers qui ne sont pas ceux d\'une instance : refus', async () => {
    await creer(faux().ctx, opt());
    retirer(faux().ctx, opt({ tout: true }));
    for (const x of [d.partage, d.cache, d.config, d.etat]) assert.equal(existsSync(x), false, x);
    const hors: Dossiers = { ...d, partage: home };
    assert.throws(() => retirer(faux().ctx, opt({ d: hors })), /dossier d'instance inattendu/);
    assert.ok(existsSync(home));
  });
});

describe('jamais de serveur (BR-007, AC-003)', () => {
  it('aucune sous-commande ne passe principal.ts à une commande ; il n\'est que dans l\'unité ou la ligne cron', async () => {
    const tous: string[] = [];
    for (const service of ['systemd-utilisateur', 'systemd-systeme', 'cron', 'conteneur', 'aucun'] as const) {
      const f = faux({ [PGREP]: 1 }); // conteneur : aucun cœur ne tourne
      await creer(f.ctx, opt({ service }));
      await mettreAJour(f.ctx, opt({ service }));
      revenir(f.ctx, opt({ service }));
      arreter(f.ctx, opt({ service }));
      tunnel(opt({ service }));
      retirer(f.ctx, opt({ service, tout: true }));
      tous.push(...f.lignes());
    }
    assert.ok(tous.length > 20);
    assert.deepEqual(tous.filter((l) => /principal\.ts|serveur\.ts|npm (start|run start)/.test(l)), []);
    for (const f of ['instance.ts', 'service.ts']) {
      const code = readFileSync(join(REPO, 'outils', f), 'utf8');
      assert.doesNotMatch(code, /from '[^']*\/(serveur|principal)\.ts'/, f);
    }
    assert.doesNotMatch(readFileSync(join(REPO, 'outils/instance.ts'), 'utf8'), /child_process/);
    assert.doesNotMatch(readFileSync(join(REPO, 'outils/installer.sh'), 'utf8'), /nohup|setsid|&\s*$/m);
  });
});

describe('tunnel (US-004, BR-010, EX-005, AC-005)', () => {
  it('instance sur 8791 : ssh -N -L 8791:127.0.0.1:8791 et adresse sans jeton ; rien n\'est modifié', async () => {
    await creer(faux().ctx, opt());
    const avant = { arbre: arbre(home), config: lire(d.config, 'config.json') };
    const t = tunnel(opt({ hote: 'kk@serveur.exemple' }));
    assert.equal(t.commande, 'ssh -N -L 8791:127.0.0.1:8791 kk@serveur.exemple');
    assert.equal(t.lien, 'http://localhost:8791/');
    assert.match(tunnel(opt()).commande, /^ssh -N -L 8791:127\.0\.0\.1:8791 \S+@\S+$/);
    assert.deepEqual({ arbre: arbre(home), config: lire(d.config, 'config.json') }, avant);
  });

  it('erreurs (instance absente, port invalide, hôte invalide) : un fichier `jeton` d\'avant n\'est ni lu ni cité', async () => {
    assert.throws(() => tunnel(opt()), /config\.json absent/);
    await creer(faux().ctx, opt());
    const secret = 'ancien-jeton-0123456789';
    writeFileSync(fichierJeton(), secret + '\n');
    const messages: string[] = [];
    const essayer = (f: () => unknown) => assert.throws(f, (e: Error) => (messages.push(e.message), true));
    essayer(() => tunnel(opt({ hote: 'a b' })));
    writeFileSync(join(d.config, 'config.json'), '{"port":"x"}');
    essayer(() => tunnel(opt()));
    writeFileSync(join(d.config, 'config.json'), '{"port":8791}');
    assert.equal(tunnel(opt()).lien, 'http://localhost:8791/'); // le fichier d'avant n'est pas lu : même sans lui, même avec
    rmSync(fichierJeton());
    assert.equal(tunnel(opt()).lien, 'http://localhost:8791/');
    for (const m of messages) assert.equal(m.includes(secret) || m.includes('#jeton='), false, m);
  });
});

describe('ligne de commande de bout en bout', () => {
  const env = { PATH: process.env.PATH ?? '', HOME: home, LANG: 'C.UTF-8' }; // aucun XDG_*, aucun NODE_TEST_CONTEXT
  const cli = (...args: string[]) => spawnSync(process.execPath, [join(REPO, 'outils/instance.ts'), ...args], { env, encoding: 'utf8' });

  it('usage : code 2 et rappel des sous-commandes', () => {
    const r = cli('creer');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /instance, et une seule/);
    assert.match(r.stderr, /outils\/installer\.sh \[creer\]/);
  });

  it('creer à blanc sur le vrai dépôt, HOME vide : gestes listés, rien de créé, aucun jeton', () => {
    const r = cli('essai', '--port', '8791', '--sans-service', '--a-blanc');
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /\[à blanc\] npm ci/);
    assert.doesNotMatch(r.stdout, /créer le jeton/);
    assert.doesNotMatch(r.stdout + r.stderr, /[A-Za-z0-9_-]{43}/);
    assert.deepEqual(arbre(home), []);
  });

  it('retirer à blanc d\'une instance absente : sans erreur, rien de créé', () => {
    const r = cli('retirer', 'essai', '--sans-service', '--a-blanc', '--tout');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(arbre(home), []);
  });
});

describe('garde shell outils/installer.sh (EX-001, BR-001, revue n.4)', () => {
  const sh = join(REPO, 'outils/installer.sh');
  const env = { PATH: process.env.PATH ?? '', HOME: home, LANG: 'C.UTF-8' }; // aucun XDG_*, aucun NODE_TEST_CONTEXT
  const lancer = (e: Record<string, string>, ...args: string[]) => spawnSync('bash', [sh, ...args], { env: e, encoding: 'utf8' });

  it('Node 20 sur la machine : refus avant tout effet, code ≠ 0, les deux versions nommées, HOME intact', () => {
    const faux = join(racine, 'faux-node');
    mkdirSync(faux, { recursive: true });
    writeFileSync(join(faux, 'node'), '#!/bin/sh\necho v20.0.0\n');
    chmodSync(join(faux, 'node'), 0o755);
    const r = lancer({ ...env, PATH: `${faux}:${env.PATH}` }, 'creer', 'essai');
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /v22\.23\.2/);
    assert.match(r.stderr, /v20\.0\.0/);
    assert.deepEqual(arbre(home), []);
  });

  it('usage historique `installer.sh essai --port 8791 --sans-service` : accepté, rien n\'est écrit (à blanc)', () => {
    const r = lancer(env, 'essai', '--port', '8791', '--sans-service', '--a-blanc');
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /créer le jeton/);
    assert.deepEqual(arbre(home), []);
  });

  it('les arguments passent tels quels : l\'usage de instance.ts sort avec le code 2', () => {
    const r = lancer(env, 'creer');
    assert.equal(r.status, 2);
    assert.match(r.stderr, /instance, et une seule/);
  });
});

describe('mode de service enregistré et modules de la config (F-1, F-3, BR-007)', () => {
  it('analyser lit le mode dans l\'environnement qu\'on lui passe, pas dans celui de la machine (R2-1)', () => {
    const cfg = join(racine, 'operateur-config');
    mkdirSync(join(cfg, 'gc-cockpit', 'essai'), { recursive: true });
    writeFileSync(join(cfg, 'gc-cockpit', 'essai', 'service'), 'aucun\n');
    assert.equal(analyser(['arreter', 'essai'], { XDG_CONFIG_HOME: cfg }, '').options.service, 'aucun');
    assert.throws(() => analyser(['arreter', 'essai', '--cron'], { XDG_CONFIG_HOME: cfg }, ''), /enregistrée en aucun/);
  });

  it('un mode enregistré illisible est un refus d\'usage, pas une trace de pile (R2-3)', () => {
    mkdirSync(d.config, { recursive: true });
    writeFileSync(join(d.config, 'service'), 'n-importe-quoi\n');
    assert.throws(() => analyser(['arreter', 'essai'], {}, ''), ErreurUsage);
  });

  it('creer d\'une instance non installée change de mode (après retirer, puis après un échec de gate) (R2-2)', async () => {
    await creer(faux().ctx, opt({ service: 'systemd-systeme' }));
    await retirer(faux().ctx, opt({ service: 'systemd-systeme' }));
    assert.equal(analyser(['creer', 'essai', '--cron'], {}, '').options.service, 'cron');
    await assert.rejects(creer(faux({ 'npm test': 1 }).ctx, opt({ service: 'aucun' })));
    assert.equal(analyser(['essai', '--cron'], {}, '').options.service, 'cron');
    await creer(faux().ctx, opt({ service: 'cron' }));
    assert.equal(lire(d.config, 'service'), 'cron\n');
    assert.throws(() => analyser(['essai', '--sans-service'], {}, ''), /enregistrée en cron/);
  });

  it('creer enregistre le mode choisi ; retirer et mettre-a-jour sans option le relisent', async () => {
    await creer(faux().ctx, opt({ service: 'systemd-systeme' }));
    assert.equal(lire(d.config, 'service'), 'systemd-systeme\n');
    assert.equal(mode(join(d.config, 'service')), 0o600);
    assert.equal(analyser(['retirer', 'essai'], {}, '').options.service, 'systemd-systeme');
    assert.equal(analyser(['mettre-a-jour', 'essai'], {}, '').options.service, 'systemd-systeme');
  });

  it('un --service qui contredit le mode enregistré est refusé, et rien ne change', async () => {
    await creer(faux().ctx, opt({ service: 'systemd-systeme' }));
    assert.throws(() => analyser(['retirer', 'essai', '--cron'], {}, ''), ErreurUsage);
    assert.throws(() => analyser(['essai', '--sans-service'], {}, ''), /enregistrée en systemd-systeme/);
    assert.equal(lire(d.config, 'service'), 'systemd-systeme\n');
  });

  it("sans mode enregistré (instance d'avant), la détection de la machine reste la règle", () => {
    assert.equal(analyser(['arreter', 'essai'], {}, '').options.service, 'systemd-utilisateur');
    assert.equal(analyser(['arreter', 'essai'], { WSL_DISTRO_NAME: 'Debian' }, '').options.service, 'cron');
  });

  it("instance d'essai : mettre-a-jour sans option ne pose aucune ligne cron sous WSL", async () => {
    await creer(faux().ctx, opt({ service: 'aucun' }));
    const a = analyser(['mettre-a-jour', 'essai'], { WSL_DISTRO_NAME: 'Debian' }, '');
    assert.equal(a.options.service, 'aucun');
    const f = faux();
    await mettreAJour(f.ctx, { ...a.options, depot, node: NODE, flock: '/usr/bin/flock' });
    assert.deepEqual(f.lignes().filter((l) => l.startsWith('crontab')), []);
  });

  it('mettre-a-jour sans --modules garde les modules de la config, pas tous ceux du dépôt', async () => {
    await creer(faux().ctx, opt({ modules: ['fx'] }));
    assert.deepEqual(JSON.parse(lire(d.config, 'config.json')).modules, ['fx']);
    const ecrire = (f: string, t: string) => (mkdirSync(join(depot, f, '..'), { recursive: true }), writeFileSync(join(depot, f), t));
    ecrire('modules/gy/module.json', JSON.stringify({ nom: 'gy', version: 'v1', description: 'faux', coeur: 1, onglets: [] }));
    ecrire('modules/gy/serveur.ts', "export default { nom: 'gy', sujets: { etat: { genre: 'etat' } } };\n");
    await mettreAJour(faux().ctx, opt());
    assert.ok(existsSync(join(d.modules, 'fx', 'installe.json')));
    assert.equal(existsSync(join(d.modules, 'gy')), false);
  });
});

// Ces tests sont une gate de l'installation (`npm test` dans deployer) : sans git, l'installation ne doit pas échouer pour eux. Ils se sautent donc,
// sauf en CI, où ils échouent pour que la preuve ne disparaisse pas (le job installe git).
const gitPresent = spawnSync('git', ['--version']).status === 0;
const sansGit = !gitPresent && !process.env.CI ? 'git absent' : false;

// Sans git : pas de dépôt à lire, donc actif partout. L'installation réussit, la version reste inconnue.
describe('version installée sans git (gc-cockpit#62)', () => {
  it('source sans dépôt, PATH sans git : null ; creer réussit quand même, sans version.json', async () => {
    faireDepot('v1');
    assert.equal(versionSource(depot), null);
    assert.equal(versionSource(depot, { PATH: join(racine, 'sans-git') }), null);
    const f = faux();
    await creer(f.ctx, opt());
    assert.equal(existsSync(join(d.partage, 'version.json')), false);
    assert.ok(f.journal.some((m) => m.includes('version de la source inconnue')));
    assert.equal(lire(d.partage, 'serveur/src/marqueur.ts'), "export default 'v1';\n");
  });
});

// Version installée (#62) : de vrais dépôts git, isolés de la config de la machine (signature, crochets, branche par défaut, abréviation).
describe('version installée (gc-cockpit#62)', { skip: sansGit }, () => {
  const ENV_GIT = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' };
  const git = (cwd: string, ...args: string[]) => {
    const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Essai', '-c', 'user.email=essai@example.org', ...args], { cwd, env: ENV_GIT, encoding: 'utf8' });
    assert.equal(r.status, 0, `git ${args.join(' ')} : ${r.stderr}`);
    return r.stdout.trim();
  };
  const A = '2026-11-01T10:00:00+02:00'; // décalage non nul : git récent rend « Z » pour +00:00, ce qui changerait le texte lu
  const B = '2026-11-08T14:48:00-05:30'; // un fuseau non nul : git rend le décalage du committer
  const sauve = join(racine, 'git-sauve');

  // Le faux dépôt de faireDepot, versionné : faireDepot l'efface en entier, le .git est mis de côté le temps de le refaire.
  function commiter(version: string, date: string): void {
    const avait = existsSync(join(depot, '.git'));
    if (avait) renameSync(join(depot, '.git'), sauve);
    faireDepot(version);
    writeFileSync(join(depot, '.gitignore'), 'node_modules/\ncoque/\n');
    writeFileSync(join(depot, 'README.md'), `lisez-moi ${version}\n`);
    if (avait) renameSync(sauve, join(depot, '.git'));
    else git(depot, 'init', '-q', '-b', 'main');
    git(depot, 'add', '-A');
    const r = spawnSync('git', ['-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', '-c', 'user.name=Essai', '-c', 'user.email=essai@example.org', 'commit', '-q', '-m', version], { cwd: depot, env: { ...ENV_GIT, GIT_COMMITTER_DATE: date, GIT_AUTHOR_DATE: date }, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  }
  const dePartage = (...c: string[]) => lireVersion(join(d.partage, ...c));
  const court = () => git(depot, 'rev-parse', '--short=7', 'HEAD');

  it('source propre : commit court, date du committer avec son décalage, branche, installation, pas modifiée', async () => {
    commiter('v1', B);
    const v = versionSource(depot);
    assert.deepEqual(v, { commit: court(), date: B, branche: 'main', modifie: false });
    await creer(faux().ctx, opt());
    const ecrit = JSON.parse(lire(d.partage, 'version.json'));
    assert.deepEqual({ ...ecrit, installe: undefined }, { ...v, installe: undefined });
    assert.ok(Math.abs(Date.parse(ecrit.installe) - Date.now()) < 60_000, ecrit.installe);
    assert.equal(mode(join(d.partage, 'version.json')) & 0o022, 0, 'ni groupe ni autres ne peuvent écrire');
  });

  it('HEAD détachée : pas de branche', () => {
    commiter('v1', A);
    git(depot, 'checkout', '-q', '--detach');
    const v = versionSource(depot);
    assert.equal(v?.modifie, false);
    assert.equal(v && 'branche' in v, false);
  });

  it('branche hors schéma : retirée, la version reste connue', () => {
    commiter('v1', A);
    git(depot, 'checkout', '-q', '-b', 'x'.repeat(120));
    const v = versionSource(depot);
    assert.equal(v?.commit, court());
    assert.equal(v && 'branche' in v, false);
  });

  it('modifié : fichier suivi changé, puis fichier neuf non suivi dans ce qui s\'installe ; un fichier sans rapport ne marque pas', () => {
    commiter('v1', A);
    writeFileSync(join(depot, 'README.md'), 'autre texte\n'); // suivi, mais hors de ce qui s'installe
    writeFileSync(join(depot, 'NOTES.txt'), 'brouillon\n'); // non suivi, hors de ce qui s'installe
    writeFileSync(join(depot, 'node_modules/x/index.js'), 'ignoré\n'); // ignoré
    assert.equal(versionSource(depot)?.modifie, false);
    writeFileSync(join(depot, 'serveur/src/marqueur.ts'), "export default 'autre';\n");
    assert.equal(versionSource(depot)?.modifie, true);
    git(depot, 'checkout', '-q', '--', 'serveur/src/marqueur.ts');
    assert.equal(versionSource(depot)?.modifie, false);
    writeFileSync(join(depot, 'modules/fx/nouveau.txt'), 'neuf\n');
    assert.equal(versionSource(depot)?.modifie, true);
  });

  it('lecture seule : l\'index du dépôt n\'est pas réécrit (pas de verrou pour les autres sessions)', () => {
    commiter('v1', A);
    // un fichier suivi à la date de modification changée : un `git status` ordinaire rafraîchit l'index, --no-optional-locks non
    utimesSync(join(depot, 'serveur/src/marqueur.ts'), new Date(2020, 0, 1), new Date(2020, 0, 1));
    const index = join(depot, '.git', 'index');
    const avant = statSync(index);
    assert.equal(versionSource(depot)?.modifie, false);
    const apres = statSync(index);
    assert.deepEqual([apres.mtimeMs, apres.ino, apres.size], [avant.mtimeMs, avant.ino, avant.size]);
    assert.equal(existsSync(`${index}.lock`), false);
  });

  it('source sans git, git absent du PATH, dépôt vide : null ; creer réussit quand même, sans version.json', async () => {
    faireDepot('v1');
    assert.equal(versionSource(depot), null);
    commiter('v1', A);
    assert.equal(versionSource(depot, { PATH: join(racine, 'sans-git') }), null);
    const vide = join(racine, 'vide');
    mkdirSync(vide, { recursive: true });
    git(vide, 'init', '-q', '-b', 'main');
    assert.equal(versionSource(vide), null);
    rmSync(join(depot, '.git'), { recursive: true });
    const f = faux();
    await creer(f.ctx, opt());
    assert.equal(existsSync(join(d.partage, 'version.json')), false);
    assert.ok(f.journal.some((m) => m.includes('version de la source inconnue')));
    assert.equal(lire(d.partage, 'serveur/src/marqueur.ts'), "export default 'v1';\n");
  });

  it('source dans un dossier que suit un autre dépôt : null (pas le commit du parent)', () => {
    faireDepot('v1');
    git(racine, 'init', '-q', '-b', 'main');
    try {
      writeFileSync(join(racine, 'parent.txt'), 'x\n');
      git(racine, 'add', 'parent.txt');
      git(racine, 'commit', '-q', '-m', 'parent');
      assert.equal(versionSource(depot), null);
    } finally {
      rmSync(join(racine, '.git'), { recursive: true, force: true });
    }
  });

  it('GIT_DIR, GIT_WORK_TREE et GIT_INDEX_FILE hérités (crochet git) ne détournent pas la lecture', () => {
    commiter('v1', A);
    const autre = join(racine, 'autre');
    mkdirSync(autre, { recursive: true });
    git(autre, 'init', '-q', '-b', 'autre');
    const v = versionSource(depot, { ...process.env, GIT_DIR: join(autre, '.git'), GIT_WORK_TREE: autre, GIT_INDEX_FILE: join(autre, '.git', 'index') });
    assert.equal(v?.branche, 'main');
  });

  it('empreinte prise avant les gates : un fichier ignoré ou suivi changé par les gates ne marque pas la version (limite connue, ponytail: dans deployer)', async () => {
    commiter('v1', A);
    const f = faux();
    const lancer = f.ctx.lancer;
    f.ctx.lancer = (cmd, args, o) => {
      if (cmd === 'npm' && args[0] === 'ci') {
        writeFileSync(join(depot, 'node_modules/x/index.js'), 'changé par npm ci\n');
        writeFileSync(join(depot, 'serveur/src/marqueur.ts'), "export default 'changé';\n");
      }
      return lancer(cmd, args, o);
    };
    await creer(f.ctx, opt());
    assert.equal(dePartage()?.modifie, false);
  });

  it('cycle : mettre-a-jour montre la nouvelle version, revenir celle de la copie rétablie, dans les deux sens', async () => {
    commiter('v1', A);
    const commitA = court();
    await creer(faux().ctx, opt());
    assert.equal(dePartage()?.commit, commitA);
    commiter('v2', B);
    const commitB = court();
    assert.notEqual(commitA, commitB);
    await mettreAJour(faux().ctx, opt());
    assert.deepEqual([dePartage()?.commit, dePartage()?.date, dePartage('precedente')?.commit], [commitB, B, commitA]);
    revenir(faux().ctx, opt());
    assert.deepEqual([dePartage()?.commit, dePartage()?.date, dePartage('precedente')?.commit], [commitA, A, commitB]);
    revenir(faux().ctx, opt());
    assert.deepEqual([dePartage()?.commit, dePartage('precedente')?.commit], [commitB, commitA]);
    assert.deepEqual(arbre(d.partage).filter((x) => x.includes('.nouvelle') || x.includes('.echange')), []);
  });

  it('copie d\'avant ce changement : revenir donne « inconnue » (jamais la version de l\'autre), le second revenir rend la version', async () => {
    faireDepot('v1'); // installée sans git : pas de version.json, comme une instance d'avant
    await creer(faux().ctx, opt());
    assert.equal(existsSync(join(d.partage, 'version.json')), false);
    commiter('v2', B);
    await mettreAJour(faux().ctx, opt());
    assert.equal(dePartage()?.commit, court());
    assert.equal(existsSync(join(d.partage, 'precedente', 'version.json')), false);
    revenir(faux().ctx, opt());
    assert.equal(dePartage(), null);
    assert.equal(existsSync(join(d.partage, 'version.json')), false);
    revenir(faux().ctx, opt());
    assert.equal(dePartage()?.commit, court());
  });

  it('à blanc : la version n\'est pas écrite ni changée', async () => {
    commiter('v1', A);
    await creer(faux().ctx, opt());
    const avant = { v: lire(d.partage, 'version.json'), arbre: arbre(home) };
    commiter('v2', B);
    await mettreAJour(faux({}, true).ctx, opt());
    assert.deepEqual({ v: lire(d.partage, 'version.json'), arbre: arbre(home) }, avant);
  });

  it('analyser : version <instance> admise ; --a-blanc et les options d\'autres commandes refusées', () => {
    assert.equal(analyser(['version', 'essai'], {}, '').commande, 'version');
    assert.throws(() => analyser(['version', 'essai', '--a-blanc'], {}, ''), ErreurUsage);
    assert.throws(() => analyser(['version', 'essai', '--port', '8791'], {}, ''), ErreurUsage);
    assert.throws(() => analyser(['version'], {}, ''), ErreurUsage);
  });

  describe('sous-commande version, en vrai processus', () => {
    const env = { PATH: process.env.PATH ?? '', HOME: home, LANG: 'C.UTF-8' }; // aucun XDG_*, aucun NODE_TEST_CONTEXT
    const cli = (...args: string[]) => spawnSync(process.execPath, [join(REPO, 'outils/instance.ts'), ...args], { env, encoding: 'utf8' });

    it('version connue : JSON (versions des modules comprises) et code 0, aucun chemin dans la sortie', async () => {
      commiter('v1', B);
      await creer(faux().ctx, opt());
      const r = cli('version', 'essai');
      assert.equal(r.status, 0, r.stderr);
      const v = JSON.parse(r.stdout);
      assert.deepEqual(v, { commit: court(), date: B, branche: 'main', installe: v.installe, modifie: false, modules: [{ nom: 'fx', version: 'v1' }] });
      for (const chemin of [home, depot, racine]) assert.equal(r.stdout.includes(chemin), false);
    });

    it('version inconnue : « version inconnue » sur la sortie standard et code 1', async () => {
      faireDepot('v1');
      await creer(faux().ctx, opt());
      const r = cli('version', 'essai');
      assert.equal(r.status, 1);
      assert.equal(r.stdout.trim(), 'version inconnue');
    });

    it('instance absente : message sans chemin sur la sortie d\'erreur, code 1 ; --a-blanc refusé (code 2)', () => {
      const r = cli('version', 'essai');
      assert.equal(r.status, 1);
      assert.equal(r.stdout, '');
      assert.match(r.stderr, /instance essai absente/);
      assert.equal(r.stderr.includes(home), false);
      assert.equal(cli('version', 'essai', '--a-blanc').status, 2);
    });
  });
});

describe('mode conteneur (gc-cockpit#76)', () => {
  const gestionnaires = (f: ReturnType<typeof faux>) => f.appels.filter((a) => ['systemctl', 'crontab', 'loginctl', 'sudo', 'pkill', 'flock'].includes(a.cmd));

  it('creer --service conteneur : mode enregistré, aucun gestionnaire, sans flock ; un --service contraire est ensuite refusé', async () => {
    const a = analyser(['creer', 'essai', '--service', 'conteneur'], { HOME: home }, '');
    assert.equal(a.options.service, 'conteneur');
    const f = faux({ [PGREP]: 1 });
    await creer(f.ctx, opt({ service: 'conteneur', flock: undefined }));
    assert.equal(lire(d.config, 'service').trim(), 'conteneur');
    assert.deepEqual(gestionnaires(f), []);
    assert.ok(f.journal.some((m) => /^conteneur : aucun service posé/.test(m)));
    assert.equal(analyser(['mettre-a-jour', 'essai'], { HOME: home }, '').options.service, 'conteneur');
    assert.throws(() => analyser(['mettre-a-jour', 'essai', '--service', 'cron'], { HOME: home }, ''), /enregistrée en conteneur/);
  });

  it('mettre-a-jour et revenir, cœur arrêté : bascule faite, ni systemctl, ni crontab, ni pkill, ni sudo ; la fin dit de redémarrer le conteneur', async () => {
    await creer(faux({ [PGREP]: 1 }).ctx, opt({ service: 'conteneur', flock: undefined }));
    faireDepot('v2');
    const f = faux({ [PGREP]: 1 });
    await mettreAJour(f.ctx, opt({ service: 'conteneur', flock: undefined }));
    assert.equal(lire(d.partage, 'serveur/src/marqueur.ts'), "export default 'v2';\n");
    assert.deepEqual(gestionnaires(f), []);
    assert.ok(f.lignes().includes(PGREP));
    assert.ok(f.journal.some((m) => /mise à jour .*prochain démarrage du conteneur/.test(m)), f.journal.join('|'));
    const g = faux({ [PGREP]: 1 });
    revenir(g.ctx, opt({ service: 'conteneur', flock: undefined }));
    assert.equal(lire(d.partage, 'serveur/src/marqueur.ts'), "export default 'v1';\n");
    assert.deepEqual(gestionnaires(g), []);
    assert.ok(g.journal.some((m) => /revenue .*prochain démarrage du conteneur/.test(m)));
  });

  it('mettre-a-jour et revenir, cœur en marche (pgrep rend 0) : refus avant les gates, rien ne bascule ; arreter ne fait rien', async () => {
    await creer(faux({ [PGREP]: 1 }).ctx, opt({ service: 'conteneur' }));
    faireDepot('v2');
    await mettreAJour(faux({ [PGREP]: 1 }).ctx, opt({ service: 'conteneur' })); // une précédente existe pour revenir
    const avant = arbre(d.partage);
    const f = faux({ [PGREP]: 0 });
    await assert.rejects(mettreAJour(f.ctx, opt({ service: 'conteneur' })), /le cockpit tourne \(mode conteneur\), rien n'est basculé sous lui\. Arrêter le conteneur/);
    assert.equal(f.appels.some((a) => a.cmd === 'npm'), false, 'refus avant les gates');
    assert.throws(() => revenir(f.ctx, opt({ service: 'conteneur' })), /le cockpit tourne \(mode conteneur\)/);
    assert.deepEqual(arbre(d.partage), avant, 'rien n’a bougé');
    assert.equal(lire(d.partage, 'serveur/src/marqueur.ts'), "export default 'v2';\n");
    const g = faux({ [PGREP]: 0 });
    arreter(g.ctx, opt({ service: 'conteneur' }));
    assert.deepEqual(g.appels, []);
    assert.ok(g.journal.some((m) => /l'arrêt du cockpit est celui du conteneur/.test(m)));
  });

  // #87 : l'image passe les tests à sa construction et le dit par une marque ; le pod ne les rejoue pas (un nœud chargé a déjà bloqué une installation).
  describe('tests déjà passés par l’image (gc-cockpit#87)', () => {
    const gates = (f: ReturnType<typeof faux>) => f.lignes().filter((l) => l.startsWith('npm ') && !l.startsWith('npm prune'));
    const NON_REJOUES = ['npm ci --no-audit --no-fund', 'npm run lint', 'npm run build'];

    it('marque qui couvre les sources : npm test n’est pas rejoué, le journal le dit ; ci, lint et build tournent', async () => {
      ecrireMarque(depot);
      const f = faux({ [PGREP]: 1 });
      await creer(f.ctx, opt({ service: 'conteneur', flock: undefined }));
      assert.deepEqual(gates(f), NON_REJOUES);
      assert.ok(f.journal.some((m) => /^conteneur : npm test et tests des modules non rejoués, l'image les a passés à sa construction \(sources [0-9a-f]{12}\) ; --rejouer-les-tests/.test(m)), f.journal.join('|'));
    });

    it('--rejouer-les-tests : npm test tourne malgré la marque, et un test en échec bloque toujours', async () => {
      ecrireMarque(depot);
      const f = faux({ [PGREP]: 1 });
      await creer(f.ctx, opt({ service: 'conteneur', flock: undefined, rejouerTests: true }));
      assert.deepEqual(gates(f), ['npm ci --no-audit --no-fund', 'npm run lint', 'npm test', 'npm run build']);
      assert.ok(f.journal.includes('conteneur : npm test rejoué (--rejouer-les-tests)'));
      rmSync(home, { recursive: true, force: true });
      mkdirSync(home);
      await assert.rejects(creer(faux({ 'npm test': 1, [PGREP]: 1 }).ctx, opt({ service: 'conteneur', flock: undefined, rejouerTests: true })), /npm test : code 1/);
    });

    it('sans marque, ou marque d’autres sources (fichier changé, ajouté, retiré) : npm test est rejoué', async () => {
      const rejoue = async (preparer: () => void, motif: RegExp, avant: () => void = () => {}) => {
        rmSync(home, { recursive: true, force: true });
        mkdirSync(home);
        faireDepot('v1');
        avant();
        ecrireMarque(depot);
        preparer();
        const f = faux({ [PGREP]: 1 });
        await creer(f.ctx, opt({ service: 'conteneur', flock: undefined }));
        assert.deepEqual(gates(f), ['npm ci --no-audit --no-fund', 'npm run lint', 'npm test', 'npm run build'], motif.source);
        assert.ok(f.journal.some((m) => motif.test(m)));
      };
      const pasDeMarque = /l'image ne porte pas de marque/;
      await rejoue(() => rmSync(join(depot, '.verifie.json')), pasDeMarque);
      await rejoue(() => writeFileSync(join(depot, '.verifie.json'), 'pas du json'), pasDeMarque);
      await rejoue(() => writeFileSync(join(depot, 'serveur/src/marqueur.ts'), "export default 'autre';\n"), pasDeMarque);
      await rejoue(() => writeFileSync(join(depot, 'serveur/src/nouveau.ts'), 'export {};\n'), pasDeMarque);
      await rejoue(() => rmSync(join(depot, 'serveur/src/ancien.ts')), pasDeMarque, () => writeFileSync(join(depot, 'serveur/src/ancien.ts'), 'export {};\n'));
    });

    // Le trou relevé à la relecture : `deployer` sautait `npm test`, mais `installerModule` rejouait les tests de chaque module dans le pod.
    describe('tests des modules', () => {
      const TEST_QUI_ECHOUE = "import { test } from 'node:test';\ntest('x', () => { throw new Error('casse'); });\n";
      const avecTestCasse = () => {
        mkdirSync(join(depot, 'modules/fx/test'), { recursive: true });
        writeFileSync(join(depot, 'modules/fx/test/x.test.ts'), TEST_QUI_ECHOUE);
      };
      const conteneur = (o: Partial<OptInstance> = {}) => opt({ service: 'conteneur', flock: undefined, ...o });

      it('marque valable : aucun test de module n’est lancé (un test qui échouerait ne bloque pas), le journal le dit, le module est installé', async () => {
        avecTestCasse();
        ecrireMarque(depot);
        const f = faux({ [PGREP]: 1 });
        await creer(f.ctx, conteneur());
        assert.ok(f.journal.includes("fx : tests non rejoués, l'image les a passés"), f.journal.join('|'));
        assert.equal(f.journal.includes('fx : tests'), false);
        assert.ok(f.journal.includes('fx : test de contrat'));
        assert.equal(JSON.parse(lire(d.modules, 'fx/module.json')).version, 'v1');
        assert.equal(existsSync(join(d.modules, 'fx/test')), false);
      });

      it('marque valable : le test de contrat est toujours jugé, un module au contrat cassé est refusé', async () => {
        avecTestCasse();
        rmSync(join(depot, 'modules/fx/serveur.ts'));
        ecrireMarque(depot);
        const f = faux({ [PGREP]: 1 });
        await assert.rejects(creer(f.ctx, conteneur()), /module fx/);
        assert.ok(f.journal.includes("fx : tests non rejoués, l'image les a passés"));
        assert.equal(existsSync(join(d.partage, 'serveur')), false);
        assert.equal(existsSync(join(d.modules, 'fx')), false);
      });

      it('--rejouer-les-tests, ou pas de marque, ou marque d’autres sources : les tests du module sont rejoués (et un échec bloque)', async () => {
        avecTestCasse();
        ecrireMarque(depot);
        await assert.rejects(creer(faux({ [PGREP]: 1 }).ctx, conteneur({ rejouerTests: true })), /module fx/);
        rmSync(join(depot, '.verifie.json'));
        await assert.rejects(creer(faux({ [PGREP]: 1 }).ctx, conteneur()), /module fx/);
        ecrireMarque(depot);
        writeFileSync(join(depot, 'serveur/src/marqueur.ts'), "export default 'autre';\n");
        await assert.rejects(creer(faux({ [PGREP]: 1 }).ctx, conteneur()), /module fx/);
      });

      it('hors conteneur, la marque ne change rien : les tests du module tournent', async () => {
        avecTestCasse();
        ecrireMarque(depot);
        await assert.rejects(creer(faux().ctx, opt()), /module fx/);
      });
    });

    it('seul le mode conteneur saute les tests ; la marque n’y change rien ailleurs ; --rejouer-les-tests refusé hors conteneur', async () => {
      assert.throws(() => analyser(['creer', 'essai', '--service', 'cron', '--rejouer-les-tests'], {}, ''), /ne s'applique qu'au mode conteneur/);
      assert.throws(() => analyser(['revenir', 'essai', '--service', 'conteneur', '--rejouer-les-tests'], {}, ''), ErreurUsage);
      assert.equal(analyser(['creer', 'essai', '--service', 'conteneur', '--rejouer-les-tests'], {}, '').options.rejouerTests, true);
      assert.equal(analyser(['mettre-a-jour', 'essai', '--service', 'conteneur'], {}, '').options.rejouerTests, undefined);
      ecrireMarque(depot);
      const f = faux();
      await creer(f.ctx, opt());
      assert.ok(f.lignes().includes('npm test'));
    });

    it('la marque survit à cp -R (dates et droits changent, pas le contenu) et ignore node_modules, coque et le reste du dépôt', async () => {
      ecrireMarque(depot);
      const copie = join(racine, 'copie');
      rmSync(copie, { recursive: true, force: true });
      mkdirSync(copie, { recursive: true });
      assert.equal(spawnSync('cp', ['-R', `${depot}/.`, copie]).status, 0);
      writeFileSync(join(copie, 'node_modules/x/index.js'), 'autre');
      writeFileSync(join(copie, 'coque/index.html'), 'autre');
      writeFileSync(join(copie, 'README.md'), 'autre');
      const f = faux({ [PGREP]: 1 });
      await creer(f.ctx, opt({ service: 'conteneur', flock: undefined, depot: copie }));
      assert.equal(gates(f).includes('npm test'), false);
    });
  });

  it('pgrep absent de l’image : refus clair, rien ne bascule', async () => {
    await creer(faux({ [PGREP]: 1 }).ctx, opt({ service: 'conteneur' }));
    await assert.rejects(mettreAJour(faux({ [PGREP]: 127 }).ctx, opt({ service: 'conteneur' })), /pgrep introuvable/);
  });

  it('usage : --service inconnu refusé en citant conteneur', () => {
    assert.throws(() => analyser(['essai', '--service', 'docker'], {}, ''), (e: Error) => e instanceof ErreurUsage && /conteneur/.test(e.message));
  });
});

// #94, WI-3 (D-10, D-11, AC-26) : les CLI des modules retrouvent les dossiers que `dossiers()` donne au cœur.
describe('dossiers de l\u2019instance retrouvés par les CLI (parité avec dossiers())', () => {
  const fichier = '/partage/modules/planches/planche.ts';
  const disque = (fichiers: Record<string, string>): Disque => ({ lire: (f) => fichiers[f], existe: (c) => Object.keys(fichiers).some((f) => f === c || f.startsWith(c + '/')) });
  const ENVS: Record<string, string>[] = [{}, { XDG_CONFIG_HOME: '/x/conf', XDG_STATE_HOME: '/x/etat' }, { XDG_CONFIG_HOME: '/x/conf' }, { XDG_STATE_HOME: '/x/etat' }];

  it('instance.json écrit par l\u2019installeur : config et état égaux à ceux du cœur, quel que soit l\u2019environnement de la session de la CLI', () => {
    for (const install of ENVS) {
      const ref = dossiers('essai', install);
      const consigne = { instance: 'essai', config: ref.config, etat: ref.etat };
      for (const session of [...ENVS, { XDG_CONFIG_HOME: '/ailleurs', XDG_STATE_HOME: '/ailleurs' }]) {
        // les dossiers de l'installation existent là où la CLI tourne (F-1 : un dossier consigné absent du disque est écarté)
        const c = cheminsInstance(fichier, session, home, disque({ '/partage/instance.json': JSON.stringify(consigne), [join(ref.config, 'config.json')]: '{}', [join(ref.etat, 'planches', 'p', 'meta.json')]: '{}' }));
        assert.equal(c.config, ref.config, JSON.stringify([install, session]));
        assert.equal(c.etat, ref.etat, JSON.stringify([install, session]));
      }
    }
  });

  it('sans instance.json ni champs consignés : même résultat que le cœur quand la CLI voit l\u2019environnement de l\u2019installation', () => {
    for (const env of ENVS) {
      const ref = dossiers('dev', env);
      const c = cheminsInstance(fichier, env, home, disque({}));
      assert.equal(c.config, ref.config);
      assert.equal(c.etat, ref.etat);
      const ancienne = cheminsInstance(fichier, env, home, disque({ '/partage/instance.json': '{"instance":"essai"}', [join(dossiers('essai', env).config, 'config.json')]: '{}', [dossiers('essai', env).etat + '/x']: '' }));
      assert.equal(ancienne.config, dossiers('essai', env).config);
      assert.equal(ancienne.etat, dossiers('essai', env).etat);
    }
  });

  it('lieu.ts : les copies de planches et de city sont identiques à l\u2019octet près (D-11)', () => {
    assert.equal(readFileSync(join(REPO, 'modules/planches/lieu.ts'), 'utf8'), readFileSync(join(REPO, 'modules/city/lieu.ts'), 'utf8'));
  });
});
