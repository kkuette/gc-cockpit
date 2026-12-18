// Service d'une instance : unité systemd, garde cron, détection de WSL. Sans systemd, sans cron, sans réseau :
// lanceur factice, HOME temporaire. Lancer avec `env -u XDG_CONFIG_HOME -u XDG_STATE_HOME -u XDG_DATA_HOME -u XDG_CACHE_HOME`.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, beforeEach, describe, it } from 'node:test';
import {
  arreterService, coeurEnMarche, commandeServeur, detecterService, environnement, installerService, ligneCron, remplacerLigneCron, retirerService, unite,
  type Contexte, type OptLancer,
} from '../../outils/service.ts';
import type { Dossiers } from '../src/chemins.ts';

const home = mkdtempSync(join(tmpdir(), 'gc-service-'));
after(() => rmSync(home, { recursive: true, force: true }));

const d: Dossiers = {
  instance: 'essai',
  partage: join(home, '.local/share/gc-cockpit/essai'),
  modules: join(home, '.local/share/gc-cockpit/essai/modules'),
  config: join(home, '.config/gc-cockpit/essai'),
  cache: join(home, '.cache/gc-cockpit/essai'),
  etat: join(home, '.local/state/gc-cockpit/essai'),
};
const NODE = '/opt/node/bin/node';
const opt = { utilisateur: 'kk', home, flock: '/usr/bin/flock' };
const unitePath = join(home, '.config/systemd/user/gc-cockpit-essai.service');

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
  return { ctx, appels, journal, crontab: () => crontab, ligne: (a: { cmd: string; args: string[] }) => [a.cmd, ...a.args].join(' ') };
}

const arbre = (r: string): string[] =>
  existsSync(r) ? readdirSync(r, { recursive: true }).map(String).sort() : [];

beforeEach(() => rmSync(join(home, '.config'), { recursive: true, force: true }));

describe('génération pure (TS-002)', () => {
  it('unité utilisateur : Restart=on-failure, flock sur le verrou, XDG figés, default.target, pas de User=', () => {
    const u = unite('systemd-utilisateur', d, NODE, 'kk', '/usr/bin/flock', home);
    assert.match(u, /^ExecStart=\/usr\/bin\/flock -n \S+\/essai\/verrou \/opt\/node\/bin\/node \S+\/essai\/serveur\/src\/principal\.ts --instance essai$/m);
    assert.match(u, /^Restart=on-failure$/m);
    assert.match(u, /^WantedBy=default\.target$/m);
    assert.doesNotMatch(u, /^User=/m);
    for (const [k, v] of Object.entries(environnement(d, home))) assert.ok(u.includes(`Environment=${k}=${v}\n`), k);
    assert.equal(environnement(d, home).XDG_CONFIG_HOME, join(home, '.config'));
    assert.equal(environnement(d, home).XDG_DATA_HOME, join(home, '.local/share'));
  });

  it('unité système : User= et multi-user.target', () => {
    const u = unite('systemd-systeme', d, NODE, 'kk', '/usr/bin/flock', home);
    assert.match(u, /^User=kk$/m);
    assert.match(u, /^WantedBy=multi-user\.target$/m);
    assert.match(u, /^Restart=on-failure$/m);
    assert.match(u, /^ExecStart=\/usr\/bin\/flock -n /m);
  });

  it('ligne cron : chaque minute, environnement, flock, journal, marqueur final', () => {
    const l = ligneCron(d, NODE, '/usr/bin/flock', home);
    assert.ok(l.startsWith(`* * * * * HOME=${home} XDG_CONFIG_HOME=${join(home, '.config')} `));
    assert.ok(l.includes(commandeServeur(d, NODE, '/usr/bin/flock')));
    assert.ok(l.endsWith(`>> ${join(d.cache, 'journal.log')} 2>&1 # gc-cockpit-essai`));
    assert.equal(l.split('\n').length, 1);
  });

  it('refuse une valeur qui sortirait de la ligne ou de l\'unité', () => {
    for (const mauvais of ['/tmp/a b/node', '/tmp/a\nExecStart=x', '/tmp/a%h', '/tmp/$(x)']) {
      assert.throws(() => commandeServeur(d, mauvais), /non prise en charge/, mauvais);
    }
  });

  it('détection : WSL → cron, sinon unité utilisateur', () => {
    assert.equal(detecterService({ WSL_DISTRO_NAME: 'Ubuntu' }, ''), 'cron');
    assert.equal(detecterService({}, '6.6.87.2-microsoft-standard-WSL2\n'), 'cron');
    assert.equal(detecterService({}, '6.1.0-13-amd64\n'), 'systemd-utilisateur');
  });

  it('remplacerLigneCron : remplace sans doubler, garde les autres lignes', () => {
    const l = ligneCron(d, NODE, '/usr/bin/flock', home);
    const autre = '0 3 * * * /usr/bin/backup\n';
    const une = remplacerLigneCron(autre, 'essai', l);
    assert.equal(une, `${autre}${l}\n`);
    assert.equal(remplacerLigneCron(une, 'essai', l), une);
    assert.equal(remplacerLigneCron(une, 'essai'), autre);
    const voisine = l.replace(/essai$/, 'essai-2'); // autre instance : sa ligne reste
    assert.equal(remplacerLigneCron(`${autre}${voisine}\n`, 'essai'), `${autre}${voisine}\n`);
  });
});

describe('installerService (EX-003, AC-002)', () => {
  it('systemd-utilisateur : unité 644 dans ~/.config, daemon-reload, enable, restart, lingering', () => {
    const f = faux();
    installerService(f.ctx, 'systemd-utilisateur', d, NODE, opt);
    assert.equal(readFileSync(unitePath, 'utf8'), unite('systemd-utilisateur', d, NODE, 'kk', '/usr/bin/flock', home));
    assert.equal(statSync(unitePath).mode & 0o777, 0o644);
    assert.deepEqual(f.appels.map(f.ligne), [
      'systemctl --user daemon-reload',
      'systemctl --user enable gc-cockpit-essai.service',
      'systemctl --user restart gc-cockpit-essai.service',
      'loginctl enable-linger kk',
    ]);
  });

  it('bus utilisateur absent : message qui renvoie à cron, code d\'erreur', () => {
    const f = faux({ 'systemctl --user daemon-reload': 1 });
    assert.throws(() => installerService(f.ctx, 'systemd-utilisateur', d, NODE, opt), /--service cron/);
    assert.equal(f.appels.some((a) => a.args.includes('enable')), false);
  });

  it('lingering refusé : message, pas d\'échec', () => {
    const f = faux({ 'loginctl enable-linger kk': 1 });
    installerService(f.ctx, 'systemd-utilisateur', d, NODE, opt);
    assert.ok(f.journal.some((m) => /enable-linger/.test(m)));
  });

  it('systemd-systeme : unité dans le cache, seuls install et systemctl passent par sudo', () => {
    const f = faux();
    installerService(f.ctx, 'systemd-systeme', d, NODE, opt);
    assert.equal(readFileSync(join(d.cache, 'gc-cockpit-essai.service'), 'utf8'), unite('systemd-systeme', d, NODE, 'kk', '/usr/bin/flock', home));
    assert.deepEqual(f.appels.map(f.ligne), [
      `sudo install -m 644 ${join(d.cache, 'gc-cockpit-essai.service')} /etc/systemd/system/gc-cockpit-essai.service`,
      'sudo systemctl daemon-reload',
      'sudo systemctl enable gc-cockpit-essai.service',
      'sudo systemctl restart gc-cockpit-essai.service',
    ]);
    assert.equal(existsSync(unitePath), false);
  });

  it('cron : aucune unité, ligne posée, remplacée et non doublée au second passage', () => {
    const f = faux();
    installerService(f.ctx, 'cron', d, NODE, opt);
    installerService(f.ctx, 'cron', d, NODE, opt);
    assert.equal(existsSync(join(home, '.config')), false);
    assert.equal(f.crontab(), `${ligneCron(d, NODE, '/usr/bin/flock', home)}\n`);
    assert.equal(f.appels.every((a) => a.cmd === 'crontab'), true);
  });

  it('cron absent : message clair', () => {
    const f = faux({ 'crontab -l': 127 });
    assert.throws(() => installerService(f.ctx, 'cron', d, NODE, opt), /crontab introuvable/);
  });

  it('aucun : rien du tout', () => {
    const f = faux();
    installerService(f.ctx, 'aucun', d, NODE, opt);
    assert.equal(f.appels.length, 0);
    assert.ok(f.journal.some((m) => /aucun service/.test(m)));
  });

  it('à blanc : aucun fichier, aucune commande, gestes journalisés', () => {
    for (const mode of ['systemd-utilisateur', 'systemd-systeme', 'cron'] as const) {
      const avant = arbre(home);
      const f = faux({}, true);
      installerService(f.ctx, mode, d, NODE, opt);
      assert.equal(f.appels.length, 0, mode);
      assert.deepEqual(arbre(home), avant, mode);
      assert.ok(f.journal.length > 0 && f.journal.every((m) => m.startsWith('[à blanc] ')), mode);
    }
  });

  it('aucune commande ne porte le serveur (BR-007)', () => {
    for (const mode of ['systemd-utilisateur', 'systemd-systeme', 'cron'] as const) {
      const f = faux();
      installerService(f.ctx, mode, d, NODE, opt);
      arreterService(f.ctx, mode, d);
      retirerService(f.ctx, mode, d, opt);
      assert.equal(f.appels.some((a) => a.args.some((x) => x.includes('principal.ts'))), false, mode);
    }
  });
});

describe('arrêt et retrait (BR-011)', () => {
  it('arreterService : stop sans désactiver ; absent → message, pas d\'échec', () => {
    const f = faux({ 'systemctl --user stop gc-cockpit-essai.service': 5 });
    arreterService(f.ctx, 'systemd-utilisateur', d);
    assert.deepEqual(f.appels.map(f.ligne), ['systemctl --user stop gc-cockpit-essai.service']);
    assert.ok(f.journal.some((m) => /arrêt refusé/.test(m)));
    const s = faux();
    arreterService(s.ctx, 'systemd-systeme', d);
    assert.deepEqual(s.appels.map(s.ligne), ['sudo systemctl stop gc-cockpit-essai.service']);
  });

  it('cron : la ligne est retirée (sinon la garde relance) et le processus arrêté', () => {
    const f = faux();
    installerService(f.ctx, 'cron', d, NODE, opt);
    arreterService(f.ctx, 'cron', d);
    assert.equal(f.crontab(), '');
    const pkill = f.appels.find((a) => a.cmd === 'pkill');
    assert.ok(pkill);
    const motif = new RegExp(pkill.args[1]);
    assert.ok(motif.test(`${NODE} ${join(d.partage, 'serveur/src/principal.ts')} --instance essai`));
    assert.equal(motif.test(`${NODE} ${join(d.partage, 'serveur/src/principal.ts')} --instance essai-2`), false);
  });

  it('retirerService utilisateur : disable --now, unité supprimée, daemon-reload', () => {
    const f = faux();
    installerService(f.ctx, 'systemd-utilisateur', d, NODE, opt);
    f.appels.length = 0;
    retirerService(f.ctx, 'systemd-utilisateur', d, opt);
    assert.equal(existsSync(unitePath), false);
    assert.deepEqual(f.appels.map(f.ligne), ['systemctl --user disable --now gc-cockpit-essai.service', 'systemctl --user daemon-reload']);
  });

  it('retirerService système : tout par sudo ; à blanc : rien', () => {
    const f = faux();
    retirerService(f.ctx, 'systemd-systeme', d, opt);
    assert.deepEqual(f.appels.map(f.ligne), [
      'sudo systemctl disable --now gc-cockpit-essai.service',
      'sudo rm -f /etc/systemd/system/gc-cockpit-essai.service',
      'sudo systemctl daemon-reload',
    ]);
    const b = faux({}, true);
    mkdirSync(join(home, '.config/systemd/user'), { recursive: true });
    retirerService(b.ctx, 'systemd-utilisateur', d, opt);
    assert.equal(b.appels.length, 0);
  });
});

describe('mode conteneur (gc-cockpit#76)', () => {
  it('installer, arrêter, retirer : aucune commande, ni systemd, ni cron, ni flock ; le journal dit que le service est le conteneur', () => {
    for (const aBlanc of [false, true]) {
      const f = faux({}, aBlanc);
      const avant = arbre(home);
      installerService(f.ctx, 'conteneur', d, NODE, { utilisateur: 'kk', home }); // sans flock
      arreterService(f.ctx, 'conteneur', d);
      retirerService(f.ctx, 'conteneur', d, opt);
      assert.deepEqual(f.appels, [], `aucun appel (à blanc : ${aBlanc})`);
      assert.deepEqual(arbre(home), avant);
      assert.equal(f.journal.length, 3);
      assert.match(f.journal[0], /^conteneur : aucun service posé ; le cockpit est le processus principal du conteneur/);
      assert.match(f.journal[1], /^conteneur : l'arrêt du cockpit est celui du conteneur/);
      assert.match(f.journal[2], /^conteneur : aucun service à retirer/);
    }
  });

  it('coeurEnMarche : pgrep en lecture seule, même à blanc ; motif de cette instance, --ecoute admis après ; 0 = oui, 1 = non, 127 = refus', () => {
    const motif = `-f ${join(d.partage, 'serveur/src/principal').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[.]ts --instance essai( |$)`;
    const oui = faux({ [`pgrep ${motif}`]: 0 }, true);
    assert.equal(coeurEnMarche(oui.ctx, d), true);
    assert.deepEqual(oui.appels.map(oui.ligne), [`pgrep ${motif}`]);
    assert.ok(oui.journal[0].startsWith('[à blanc] pgrep '));
    assert.equal(coeurEnMarche(faux({ [`pgrep ${motif}`]: 1 }).ctx, d), false);
    assert.throws(() => coeurEnMarche(faux({ [`pgrep ${motif}`]: 127 }).ctx, d), /pgrep introuvable/);
    assert.throws(() => coeurEnMarche(faux({ [`pgrep ${motif}`]: 3 }).ctx, d), /pgrep : code 3/);
    const re = new RegExp(motif.slice(3));
    const ligne = (fin: string) => `${NODE} ${join(d.partage, 'serveur/src/principal.ts')} --instance essai${fin}`;
    assert.ok(re.test(ligne('')) && re.test(ligne(' --ecoute 192.0.2.10')));
    assert.equal(re.test(ligne('-2')), false, 'une autre instance');
    assert.equal(motif.includes('principal.ts'), false, 'le motif ne porte pas le nom du serveur en clair');
  });
});
