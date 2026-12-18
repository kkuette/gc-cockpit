// Le Job d'installation (deploiement/k8s/60-installation.yaml) consigne dans `instance.json` les dossiers de config et d'état tels
// qu'ils sont VUS DU POD DU MAIRE (gc-cockpit#100, WI-2) : `planche.ts` et `question.ts` retrouvent alors la config sans variable
// d'environnement ni lien. Le bloc balisé `MONTAGE_VILLE_MAIRE` juge la valeur avant toute écriture (amendement A-1 : un saut de ligne
// est refusé comme une tabulation) et précède `cp -R` et l'installeur (A-2). Noms factices seulement ; un seul `sh` à la fois, sous
// `sh` (dash, le shell de l'image) comme le Job.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, describe, it } from 'node:test';
import { parseAllDocuments } from 'yaml';
import { cheminsInstance, type Disque } from '../../modules/planches/lieu.ts';

type Objet = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const RACINE = join(import.meta.dirname, '..', '..');
const texte = readFileSync(join(RACINE, 'deploiement/k8s/60-installation.yaml'), 'utf8');
const job = parseAllDocuments(texte).map((d) => d.toJS() as Objet).find((x) => x.kind === 'Job') as Objet;
const conteneur = (job.spec.template.spec.containers as Objet[])[0] as Objet;
const script: string = (conteneur.args as string[]).find((a) => a.includes('MONTAGE_VILLE_MAIRE : début')) as string;

const TMP = mkdtempSync(join(tmpdir(), 'deploiement-instance-'));
after(() => rmSync(TMP, { recursive: true, force: true }));
let n = 0;
const neuf = () => {
  const d = join(TMP, `essai-${++n}`);
  mkdirSync(d, { recursive: true });
  return d;
};

const bloc = (): string => {
  const lignes = script.split('\n');
  const debut = lignes.findIndex((l) => /# MONTAGE_VILLE_MAIRE : début/.test(l));
  const fin = lignes.findIndex((l) => /# MONTAGE_VILLE_MAIRE : fin/.test(l));
  assert.ok(debut >= 0 && fin > debut, 'repères « MONTAGE_VILLE_MAIRE : début » et « MONTAGE_VILLE_MAIRE : fin »');
  return lignes.slice(debut, fin + 1).join('\n');
};
const ligneEcriture = (): string => {
  const l = script.split('\n').filter((x) => /printf '\{"instance"/.test(x) && /instance\.json/.test(x));
  assert.equal(l.length, 1, 'une seule ligne écrit instance.json');
  return l[0] as string;
};
const sh = (args: string[], opts: { input?: string; env?: Record<string, string> } = {}) =>
  spawnSync('sh', args, { encoding: 'utf8', timeout: 10_000, input: opts.input, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', ...opts.env } });

// L'essai : le bloc, puis la ligne qui écrit instance.json, sous `sh -eu` comme le Job ; `V` est le dossier `.cockpit` de la ville.
// `montage` absent = la variable n'est pas posée (le défaut du bloc joue).
function essayer(racine: string, montage?: string) {
  const V = join(racine, 'volume', 'cities', 'ville-miroir', '.cockpit');
  mkdirSync(V, { recursive: true });
  const env: Record<string, string> = { INSTANCE: 'miroir', V };
  if (montage !== undefined) env.MONTAGE_VILLE_MAIRE = montage;
  const r = sh(['-eu', '-c', `${bloc()}\n${ligneEcriture()}`], { env });
  return { ...r, V, fichier: join(V, 'instance.json') };
}
const attendu = (m: string) => ({ instance: 'miroir', config: `${m}/.cockpit/xdg-config/gc-cockpit/miroir`, etat: `${m}/.cockpit/xdg-etat/gc-cockpit/miroir` });

describe('60-installation.yaml : instance.json vu du pod du maire (#100)', () => {
  it('le défaut : `env` porte MONTAGE_VILLE_MAIRE=/workspace et le script `${MONTAGE_VILLE_MAIRE:-/workspace}`', () => {
    assert.deepEqual((conteneur.env as Objet[]).find((e) => e.name === 'MONTAGE_VILLE_MAIRE'), { name: 'MONTAGE_VILLE_MAIRE', value: '/workspace' });
    assert.ok(script.includes('${MONTAGE_VILLE_MAIRE:-/workspace}'));
  });

  it('le script entier passe `sh -n`', () => {
    const r = sh(['-n'], { input: script });
    assert.equal(r.status, 0, r.stderr);
  });

  it('A-2 : le bloc précède `cp -R` et l\'installeur, la ligne d\'écriture les suit : un refus ne laisse rien d\'écrit', () => {
    const iBloc = script.indexOf('# MONTAGE_VILLE_MAIRE : début');
    const iFin = script.indexOf('# MONTAGE_VILLE_MAIRE : fin');
    const iCp = script.indexOf('cp -R ');
    const iInstalleur = script.indexOf('outils/installer.sh');
    assert.ok(iBloc >= 0 && iFin > iBloc, 'le bloc existe');
    assert.ok(iCp >= 0 && iInstalleur >= 0);
    assert.ok(iFin < iCp, 'le bloc précède cp -R');
    assert.ok(iFin < iInstalleur, 'le bloc précède l\'installeur');
    assert.ok(script.indexOf('CLI_MODULES="${CLI_MODULES') < iBloc, 'le bloc suit CLI_MODULES=');
    assert.ok(script.indexOf(ligneEcriture()) > iInstalleur, 'instance.json s\'écrit après l\'installeur');
  });

  it('BR-5 : le JSON consigne l\'instance et les dossiers vus du pod du maire', () => {
    const r = essayer(neuf());
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(r.fichier, 'utf8')), {
      instance: 'miroir',
      config: '/workspace/.cockpit/xdg-config/gc-cockpit/miroir',
      etat: '/workspace/.cockpit/xdg-etat/gc-cockpit/miroir',
    });
  });

  it('une barre finale ou un autre montage : mêmes chemins, jamais de double barre', () => {
    for (const [montage, m] of [['/workspace/', '/workspace'], ['/mnt/ville', '/mnt/ville'], ['/mnt/ville/', '/mnt/ville']] as const) {
      const r = essayer(neuf(), montage);
      assert.equal(r.status, 0, `${montage} : ${r.stderr}`);
      assert.deepEqual(JSON.parse(readFileSync(r.fichier, 'utf8')), attendu(m), montage);
    }
  });

  it('une valeur vide vaut le défaut /workspace (le `:-` du bloc, comme pour les autres réglages du Job)', () => {
    const r = essayer(neuf(), '');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(r.fichier, 'utf8')), attendu('/workspace'));
  });

  it('la racine `/` : chemins `/.cockpit/…`, acceptés', () => {
    const r = essayer(neuf(), '/');
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(readFileSync(r.fichier, 'utf8')), attendu(''));
  });

  for (const [quoi, valeur] of [
    ['relatif', 'workspace'],
    ['avec ..', '/a/../b'],
    ['avec guillemet', '/a"b'],
    ['avec barre oblique inverse', '/a\\b'],
    ['avec tabulation', '/a\tb'],
    ['avec saut de ligne (A-1)', '/a\nb'],
    ['avec retour chariot', '/a\rb'],
    ['avec un autre caractère de contrôle (0x01)', '/a\u0001b'],
  ] as const) {
    it(`refusé (${quoi}) : code 2, message fermé sans la valeur, instance.json non écrit`, () => {
      const r = essayer(neuf(), valeur);
      assert.equal(r.status, 2, r.stderr);
      assert.match(r.stderr, /^MONTAGE_VILLE_MAIRE : \S/);
      assert.ok(!r.stderr.includes('/a'), 'jamais la valeur refusée');
      assert.ok(!existsSync(r.fichier), 'instance.json non écrit');
    });
  }

  it('bout en bout, sans variable ni lien (AC-4) : les CLI trouvent la config par instance.json seul', () => {
    const racine = neuf();
    const pod = join(racine, 'pod'); // joue le /workspace du pod du maire
    const conf = join(pod, '.cockpit', 'xdg-config', 'gc-cockpit', 'miroir');
    const etat = join(pod, '.cockpit', 'xdg-etat', 'gc-cockpit', 'miroir');
    mkdirSync(conf, { recursive: true });
    mkdirSync(join(etat, 'questions'), { recursive: true });
    writeFileSync(join(conf, 'config.json'), '{}');
    mkdirSync(join(pod, '.cockpit', 'modules', 'planches'), { recursive: true });
    const vide = join(racine, 'home-vide');
    mkdirSync(vide);
    // Le Job écrit dans `<pod>/.cockpit` (le volume de la ville, vu du Job) ; le pod du maire le voit sous son propre montage.
    const V = join(pod, '.cockpit');
    const r = sh(['-eu', '-c', `${bloc()}\n${ligneEcriture()}`], { env: { INSTANCE: 'miroir', V, MONTAGE_VILLE_MAIRE: pod } });
    assert.equal(r.status, 0, r.stderr);
    const disqueReel: Disque = {
      lire: (f) => (existsSync(f) ? readFileSync(f, 'utf8') : undefined),
      existe: (c) => existsSync(c),
    };
    const fichier = join(pod, '.cockpit', 'modules', 'planches', 'planche.ts');
    assert.deepEqual(cheminsInstance(fichier, {}, vide, disqueReel), { instance: 'miroir', config: conf, etat, installee: true, configTrouvee: true });
  });

  it('un instance.json écrit pour un /workspace absent du disque : repli d\'avant, défauts sous le HOME', () => {
    const racine = neuf();
    const V = join(racine, 'cockpit');
    mkdirSync(join(V, 'modules', 'planches'), { recursive: true });
    const r = sh(['-eu', '-c', `${bloc()}\n${ligneEcriture()}`], { env: { INSTANCE: 'miroir', V, MONTAGE_VILLE_MAIRE: '/ne/se/trouve/pas' } });
    assert.equal(r.status, 0, r.stderr);
    const vide = join(racine, 'home-vide');
    mkdirSync(vide);
    const disqueReel: Disque = { lire: (f) => (existsSync(f) ? readFileSync(f, 'utf8') : undefined), existe: (c) => existsSync(c) };
    const c = cheminsInstance(join(V, 'modules', 'planches', 'planche.ts'), {}, vide, disqueReel);
    assert.equal(c.installee, true);
    assert.equal(c.configTrouvee, false);
    assert.equal(c.config, `${vide}/.config/gc-cockpit/miroir`);
    assert.equal(c.etat, `${vide}/.local/state/gc-cockpit/miroir`);
  });
});
