// Config et dossier d'état d'une instance retrouvés par les CLI (#94, WI-3, D-10, AC-26 à AC-28).
// Noms factices. La parité avec `dossiers()` du cœur est testée dans serveur/test/instance.test.ts (un module n'importe pas le cœur).
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, describe, it } from 'node:test';
import { cheminsInstance, type Disque } from '../lieu.ts';
import { lieuInstance } from '../planche.ts';

const HOME = '/home/agent';
const FICHIER = '/data/partage/modules/planches/planche.ts';
const INSTANCE = '/data/partage/instance.json';

// Un faux disque : fichiers (chemin → texte) ; un chemin « existe » s'il est un fichier ou le dossier d'un fichier.
function disque(fichiers: Record<string, string>): Disque {
  return {
    lire: (f) => fichiers[f],
    existe: (c) => Object.keys(fichiers).some((f) => f === c || f.startsWith(c + '/')),
  };
}
const inst = (o: Record<string, unknown>) => JSON.stringify(o);

describe('cheminsInstance : sans instance.json (lancement depuis le dépôt, AC-28)', () => {
  it('XDG absents : ~/.config et ~/.local/state, instance dev', () => {
    const c = cheminsInstance(FICHIER, {}, HOME, disque({}));
    assert.deepEqual(c, { instance: 'dev', config: `${HOME}/.config/gc-cockpit/dev`, etat: `${HOME}/.local/state/gc-cockpit/dev`, installee: false, configTrouvee: false });
  });
  it('XDG posés : ils font foi, même vers un dossier vide (comportement d\'avant)', () => {
    const c = cheminsInstance(FICHIER, { XDG_CONFIG_HOME: '/x/conf', XDG_STATE_HOME: '/x/etat' }, HOME, disque({ [`${HOME}/.config/gc-cockpit/dev/config.json`]: '{}' }));
    assert.equal(c.config, '/x/conf/gc-cockpit/dev');
    assert.equal(c.etat, '/x/etat/gc-cockpit/dev');
    assert.equal(c.configTrouvee, false);
  });
  it('instance.json illisible, sans instance valide ou de mauvais type : comme absent', () => {
    for (const brut of ['pas du json', '', 'null', '[]', inst({}), inst({ instance: 'Mauvais Nom' }), inst({ instance: 3 })]) {
      const c = cheminsInstance(FICHIER, {}, HOME, disque({ [INSTANCE]: brut }));
      assert.equal(c.installee, false, brut);
      assert.equal(c.instance, 'dev', brut);
    }
  });
});

describe('cheminsInstance : avec instance.json (AC-26)', () => {
  it('config et etat consignés : ils font foi, XDG_* pointant ailleurs ou absents', () => {
    const fichiers = { [INSTANCE]: inst({ instance: 'essai', config: '/inst/conf/gc-cockpit/essai', etat: '/inst/etat/gc-cockpit/essai' }), '/inst/conf/gc-cockpit/essai/config.json': '{}' };
    for (const env of [{}, { XDG_CONFIG_HOME: '/autre/conf', XDG_STATE_HOME: '/autre/etat' }, { XDG_CONFIG_HOME: '/vide', XDG_STATE_HOME: '/vide' }]) {
      const c = cheminsInstance(FICHIER, env, HOME, disque(fichiers));
      assert.deepEqual(c, { instance: 'essai', config: '/inst/conf/gc-cockpit/essai', etat: '/inst/etat/gc-cockpit/essai', installee: true, configTrouvee: true });
    }
  });
  it('consignés et présents (config.json là) : gardés, même si l\'environnement en désigne d\'autres qui existent', () => {
    const f = { [INSTANCE]: inst({ instance: 'essai', config: '/c/essai', etat: '/e/essai' }), '/c/essai/config.json': '{}', '/e/essai/planches/p/meta.json': '{}', '/x/conf/gc-cockpit/essai/config.json': '{}', '/x/etat/gc-cockpit/essai/planches/p/meta.json': '{}' };
    const c = cheminsInstance(FICHIER, { XDG_CONFIG_HOME: '/x/conf', XDG_STATE_HOME: '/x/etat' }, HOME, disque(f));
    assert.deepEqual(c, { instance: 'essai', config: '/c/essai', etat: '/e/essai', installee: true, configTrouvee: true });
  });
  it('config consignée trouvée, état consigné pas encore créé (installation toute neuve) : l\'état consigné fait foi', () => {
    const f = { [INSTANCE]: inst({ instance: 'essai', config: '/c/essai', etat: '/e/essai' }), '/c/essai/config.json': '{}' };
    const c = cheminsInstance(FICHIER, { XDG_STATE_HOME: '/x/etat' }, HOME, disque(f));
    assert.equal(c.etat, '/e/essai');
  });
  it('dossiers vus du pod du maire (#100) : sans XDG_* ni lien dans ~, ils font foi', () => {
    // Ce que écrit le Job (60-installation.yaml) : le volume de la ville monté sur /workspace dans le pod du maire.
    const conf = '/workspace/.cockpit/xdg-config/gc-cockpit/miroir';
    const etat = '/workspace/.cockpit/xdg-etat/gc-cockpit/miroir';
    const f = { [INSTANCE]: inst({ instance: 'miroir', config: conf, etat }), [`${conf}/config.json`]: '{}', [`${etat}/questions/q/meta.json`]: '{}' };
    assert.deepEqual(cheminsInstance(FICHIER, {}, HOME, disque(f)), { instance: 'miroir', config: conf, etat, installee: true, configTrouvee: true });
    // Même résultat quand l'environnement désigne un dossier vide : le consigné, présent ici, l'emporte.
    assert.deepEqual(cheminsInstance(FICHIER, { XDG_CONFIG_HOME: '/vide', XDG_STATE_HOME: '/vide' }, HOME, disque(f)), { instance: 'miroir', config: conf, etat, installee: true, configTrouvee: true });
  });
  it('consignés absents du disque (instance.json recopié dans un pod, F-1) : repli $XDG_* vers la vraie config et le vrai état, sans « aucune config »', () => {
    const f = {
      [INSTANCE]: inst({ instance: 'essai', config: '/state/config/gc-cockpit/essai', etat: '/state/etat/gc-cockpit/essai' }),
      '/x/conf/gc-cockpit/essai/config.json': '{}',
      '/x/etat/gc-cockpit/essai/planches/p/meta.json': '{}',
    };
    const c = cheminsInstance(FICHIER, { XDG_CONFIG_HOME: '/x/conf', XDG_STATE_HOME: '/x/etat' }, HOME, disque(f));
    assert.deepEqual(c, { instance: 'essai', config: '/x/conf/gc-cockpit/essai', etat: '/x/etat/gc-cockpit/essai', installee: true, configTrouvee: true });
  });
  it('consignés absents, XDG_* vers un dossier vide : la config sous ~ est retrouvée', () => {
    const f = { [INSTANCE]: inst({ instance: 'essai', config: '/c/essai', etat: '/e/essai' }), [`${HOME}/.config/gc-cockpit/essai/config.json`]: '{}', [`${HOME}/.local/state/gc-cockpit/essai/planches/p/meta.json`]: '{}' };
    const c = cheminsInstance(FICHIER, { XDG_CONFIG_HOME: '/vide', XDG_STATE_HOME: '/vide' }, HOME, disque(f));
    assert.equal(c.config, `${HOME}/.config/gc-cockpit/essai`);
    assert.equal(c.etat, `${HOME}/.local/state/gc-cockpit/essai`);
    assert.equal(c.configTrouvee, true);
  });
  it('consignés absents et rien dans l\'environnement : défauts d\'avant, configTrouvee faux', () => {
    const c = cheminsInstance(FICHIER, { XDG_CONFIG_HOME: '/x/conf' }, HOME, disque({ [INSTANCE]: inst({ instance: 'essai', config: '/c/essai', etat: '/e/essai' }) }));
    assert.equal(c.config, '/x/conf/gc-cockpit/essai');
    assert.equal(c.etat, `${HOME}/.local/state/gc-cockpit/essai`);
    assert.equal(c.configTrouvee, false);
  });
  it('champs non absolus, non textuels ou à caractère de contrôle : ignorés (repli de D-10)', () => {
    for (const mauvais of ['relatif/dossier', 3, null, ['/a'], '/a\nb', '/a\u0000b', '']) {
      const c = cheminsInstance(FICHIER, {}, HOME, disque({ [INSTANCE]: inst({ instance: 'essai', config: mauvais, etat: mauvais }) }));
      assert.equal(c.config, `${HOME}/.config/gc-cockpit/essai`, String(mauvais));
      assert.equal(c.etat, `${HOME}/.local/state/gc-cockpit/essai`, String(mauvais));
    }
  });

  describe('copie installée d\'avant (instance.json = { instance } seulement)', () => {
    const base = { [INSTANCE]: inst({ instance: 'essai' }) };
    it('XDG_CONFIG_HOME posé vers le bon dossier : trouvé là', () => {
      const f = { ...base, '/x/conf/gc-cockpit/essai/config.json': '{}', '/x/etat/gc-cockpit/essai/planches/p/meta.json': '{}' };
      const c = cheminsInstance(FICHIER, { XDG_CONFIG_HOME: '/x/conf', XDG_STATE_HOME: '/x/etat' }, HOME, disque(f));
      assert.equal(c.config, '/x/conf/gc-cockpit/essai');
      assert.equal(c.etat, '/x/etat/gc-cockpit/essai');
      assert.equal(c.configTrouvee, true);
    });
    it('XDG_* posés vers un dossier vide : la config sous ~/.config et l\'état sous ~/.local/state sont retrouvés', () => {
      const f = { ...base, [`${HOME}/.config/gc-cockpit/essai/config.json`]: '{}', [`${HOME}/.local/state/gc-cockpit/essai/planches/p/meta.json`]: '{}' };
      const c = cheminsInstance(FICHIER, { XDG_CONFIG_HOME: '/vide', XDG_STATE_HOME: '/vide' }, HOME, disque(f));
      assert.equal(c.config, `${HOME}/.config/gc-cockpit/essai`);
      assert.equal(c.etat, `${HOME}/.local/state/gc-cockpit/essai`);
      assert.equal(c.configTrouvee, true);
    });
    it('les deux existent : $XDG_* d\'abord', () => {
      const f = { ...base, '/x/conf/gc-cockpit/essai/config.json': '{}', [`${HOME}/.config/gc-cockpit/essai/config.json`]: '{}' };
      assert.equal(cheminsInstance(FICHIER, { XDG_CONFIG_HOME: '/x/conf' }, HOME, disque(f)).config, '/x/conf/gc-cockpit/essai');
    });
    it('rien nulle part : les défauts d\'avant ($XDG_* puis ~), configTrouvee faux', () => {
      const c = cheminsInstance(FICHIER, { XDG_STATE_HOME: '/x/etat' }, HOME, disque(base));
      assert.equal(c.config, `${HOME}/.config/gc-cockpit/essai`);
      assert.equal(c.etat, '/x/etat/gc-cockpit/essai');
      assert.equal(c.installee, true);
      assert.equal(c.configTrouvee, false);
    });
    it('un seul des deux champs consigné : l\'autre est cherché', () => {
      const f = { [INSTANCE]: inst({ instance: 'essai', etat: '/e/essai' }), [`${HOME}/.config/gc-cockpit/essai/config.json`]: '{}', '/e/essai/planches/p/meta.json': '{}' };
      const c = cheminsInstance(FICHIER, { XDG_CONFIG_HOME: '/vide' }, HOME, disque(f));
      assert.equal(c.etat, '/e/essai');
      assert.equal(c.config, `${HOME}/.config/gc-cockpit/essai`);
    });
  });
});

describe('lieuInstance (planche.ts) sur un partage installé', () => {
  const TMP = mkdtempSync(join(tmpdir(), 'gc-cockpit-lieu-'));
  after(() => rmSync(TMP, { recursive: true, force: true }));
  const SOURCES = join(import.meta.dirname, '..');
  const FICHIERS = ['planche.ts', 'lieu.ts', 'maires.ts', 'icones.ts', 'commentaire.ts', 'fils.ts', 'etat.ts'];
  let n = 0;
  // Un partage factice avec planche.ts installé, la config et l'état de l'instance ailleurs que sous $XDG_*.
  function installer(champs: Record<string, unknown>) {
    const racine = join(TMP, `i${++n}`);
    const partage = join(racine, 'partage');
    mkdirSync(join(partage, 'modules', 'planches'), { recursive: true });
    for (const f of FICHIERS) copyFileSync(join(SOURCES, f), join(partage, 'modules', 'planches', f));
    const conf = join(racine, 'vraie-conf');
    mkdirSync(conf, { recursive: true });
    writeFileSync(join(conf, 'config.json'), JSON.stringify({ port: 8791, planches: { aujourdhui: 'coin-essai' } }));
    writeFileSync(join(partage, 'instance.json'), JSON.stringify({ instance: 'essai', config: conf, etat: join(racine, 'vrai-etat'), ...champs }));
    return { racine, fichier: join(partage, 'modules', 'planches', 'planche.ts') };
  }

  it('lit la config et le dossier des planches consignés, XDG_* ailleurs ; config brute rendue ; aucune ligne sur stderr', () => {
    const { racine, fichier } = installer({});
    const avertis: string[] = [];
    const l = lieuInstance(fichier, { XDG_CONFIG_HOME: join(racine, 'ailleurs'), XDG_STATE_HOME: join(racine, 'ailleurs') }, join(racine, 'home'), (s) => avertis.push(s));
    assert.equal(l.racine, join(racine, 'vrai-etat', 'planches'));
    assert.equal(l.lien, 'http://localhost:8791/#planches/{id}');
    assert.equal(l.epinglee, 'coin-essai');
    assert.equal((l.config?.planches as { aujourdhui: string }).aujourdhui, 'coin-essai');
    assert.deepEqual(avertis, []);
  });
  it('planches.dossier de la config garde la priorité sur le dossier d\'état', () => {
    const { racine, fichier } = installer({});
    writeFileSync(join(racine, 'vraie-conf', 'config.json'), JSON.stringify({ planches: { dossier: '~/mes-planches' } }));
    assert.equal(lieuInstance(fichier, {}, '/home/agent', () => {}).racine, '/home/agent/mes-planches');
  });
  it('aucune config nulle part : défauts et une seule ligne, sans chemin', () => {
    const { racine, fichier } = installer({ config: undefined, etat: undefined });
    const avertis: string[] = [];
    const l = lieuInstance(fichier, { XDG_CONFIG_HOME: join(racine, 'vide') }, join(racine, 'home'), (s) => avertis.push(s));
    assert.equal(l.epinglee, 'aujourdhui');
    assert.equal(l.lien, 'http://localhost:8790/#planches/{id}');
    assert.deepEqual(avertis, ["planche : aucune config trouvée pour l'instance essai (réglages par défaut)"]);
  });
  it('processus réel : publie dans le dossier d\'état consigné, XDG_* pointant ailleurs ; la ligne de stderr n\'apparaît pas', () => {
    const { racine, fichier } = installer({});
    const page = join(racine, 'p.html');
    writeFileSync(page, '<!doctype html><html><head></head><body><p>x</p></body></html>');
    const env = { ...process.env, XDG_CONFIG_HOME: join(racine, 'ailleurs'), XDG_STATE_HOME: join(racine, 'ailleurs'), HOME: join(racine, 'home') };
    const r = spawnSync(process.execPath, [fichier, 'publier', page, '--titre', 'Essai', '--id', 'essai'], { env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, '');
    assert.match(r.stdout, /^planche essai \(révision 1\) : http:\/\/localhost:8791\/#planches\/essai/);
    assert.ok(existsSync(join(racine, 'vrai-etat', 'planches', 'essai', 'meta.json')));
    assert.equal(existsSync(join(racine, 'ailleurs')), false);
  });
});
