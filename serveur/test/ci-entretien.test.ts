// Garde du job `entretien` de la CI (gc-cockpit#123), jouée par `npm test` : lecture du texte, sans dépendance ni analyseur YAML.
// PROUVE : la FORME de `.gitlab-ci.yml` — `workflow: rules` (pipeline de MR puis branche par défaut, sans repli), le job `entretien` (stage, réglages,
// règles, image épinglée par empreinte, script du README de la référence adapté au dépôt : lecture de `main`, options, fusion, sorties 2, ni shellcheck).
// NE PROUVE PAS que la forge accepte le fichier, ni que le job passe : les pipelines de la MR et les essais sur la forge le disent.
// NE PROUVE PAS non plus l'ordre des lignes du script (une lecture de `main` réécrite après coup) : la garde juge la présence des lectures, pas leur ordre.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { RACINE, blocDuJob, sousBloc } from './aide.ts';

const NVM = readFileSync(join(RACINE, '.nvmrc'), 'utf8').trim();
const REGLE_MR = '$CI_PIPELINE_SOURCE == "merge_request_event"';
const REGLE_MAIN = '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH';

const sansGuillemets = (s: string): string => s.replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
const reglesIf = (bloc: string): string[] => [...bloc.matchAll(/^\s+- if:\s*(.+?)\s*$/gm)].map((m) => sansGuillemets(m[1]!));

function problemesWorkflow(ci: string): string[] {
  const p: string[] = [];
  const wf = blocDuJob(ci, 'workflow');
  if (wf === null) return ['`workflow:` manque dans .gitlab-ci.yml'];
  const regles = reglesIf(wf);
  if (regles.length !== 2) p.push(`\`workflow: rules\` doit avoir exactement deux règles (il en a ${regles.length})`);
  else if (regles[0] !== REGLE_MR || regles[1] !== REGLE_MAIN) p.push(`\`workflow: rules\` doit être exactement : ${REGLE_MR}, puis ${REGLE_MAIN}`);
  if (/^\s+-\s*when:/m.test(wf) || /\|\|/.test(wf)) p.push('`workflow: rules` n\'a ni règle de repli `when:` ni `||`');
  return p;
}

function problemesReglagesJob(bloc: string): string[] {
  const p: string[] = [];
  if (!/^ {2}stage:\s*verifier\s*$/m.test(bloc)) p.push('le job `entretien` doit être du stage `verifier`');
  for (const cle of ['allow_failure', 'retry', 'needs', 'only', 'except', 'timeout', 'when']) {
    if (new RegExp(`^\\s+(?:- )?${cle}:`, 'm').test(bloc)) p.push(`le job \`entretien\` ne doit pas porter \`${cle}:\``);
  }
  const regles = reglesIf(bloc);
  if (regles.length !== 2) p.push(`le job \`entretien\` doit avoir exactement deux règles \`if:\` (il en a ${regles.length})`);
  else if (regles[0] !== REGLE_MR || regles[1] !== REGLE_MAIN) p.push(`les règles du job \`entretien\` doivent être exactement : ${REGLE_MR}, puis ${REGLE_MAIN}`);
  const variables = sousBloc(bloc, 'variables');
  if (variables === null || !/^\s+KUBERNETES_CPU_REQUEST:\s*"2"\s*$/m.test(variables)) p.push('le job `entretien` doit demander deux cœurs (`variables:` avec `KUBERNETES_CPU_REQUEST: "2"`)');
  const rg = /^ {2}resource_group:[ \t]*(.*?)\s*$/m.exec(bloc);
  if (rg === null || rg[1] !== 'tests') p.push('le job `entretien` doit porter `resource_group: tests`');
  return p;
}

function problemesImage(bloc: string): string[] {
  const attendue = `node:${NVM}-bookworm@sha256:`;
  const lignes = [...bloc.matchAll(/^ {2}image:\s*(.*?)\s*$/gm)].map((m) => m[1]!);
  if (lignes.length !== 1) return [`le job \`entretien\` doit porter une seule image (il en a ${lignes.length})`];
  const image = lignes[0]!;
  if (!image.startsWith(attendue) || !/^[0-9a-f]{64}$/.test(image.slice(attendue.length))) {
    return [`l'image du job \`entretien\` doit être \`${attendue}<64 hex>\` (empreinte lue dans le registre, jamais un tag seul)`];
  }
  return [];
}

function problemesAvantScript(bloc: string): string[] {
  const p: string[] = [];
  const avant = sousBloc(bloc, 'before_script') ?? '';
  if (!/apt-get install[^\n]*python3/.test(avant)) p.push('le `before_script` du job `entretien` doit installer `python3` par `apt-get`');
  if (!/python3 --version/.test(avant)) p.push('le `before_script` doit vérifier `python3 --version`');
  if (!/git --version/.test(avant)) p.push('le `before_script` doit vérifier `git --version`');
  if (!avant.includes('test "v$(cat .nvmrc)" = "$(node -v)"')) p.push('le `before_script` doit vérifier la version de Node contre `.nvmrc`');
  return p;
}

function problemesFusion(script: string): string[] {
  const attendus = [
    'set -euo pipefail',
    'CI_DEFAULT_BRANCH:?',
    'git fetch -q --depth 1 origin "+refs/heads/$B:refs/remotes/origin/$B"',
    '--deepen 100',
    'historique trop court',
    '--no-ff --no-commit "origin/$B"',
    'user.name=cliquet',
    'user.email=cliquet@example.invalid',
    'à rebaser',
    'exit 2',
  ];
  return attendus.filter((l) => !script.includes(l)).map((l) => `le script du job \`entretien\` doit contenir : \`${l}\``);
}

function problemesLectureMain(script: string): string[] {
  const lectures = [
    'git show "origin/$B:package.json" > package.json',
    'git show "origin/$B:package-lock.json" > package-lock.json',
    'git show "origin/$B:.nvmrc" > .nvmrc',
    'git show "origin/$B:eslint.config.js" > eslint.config.js',
    'git show "origin/$B:entretien/fonctions.ts" > entretien/fonctions.ts',
    'git show "origin/$B:entretien/eslint.config.js" > entretien/eslint.config.js',
    'git show "origin/$B:entretien/cliquet.py" > "$T/cliquet.py"',
    'git show "origin/$B:entretien/comptes.json" > "$T/base.json"',
    'git cat-file -e "origin/$B:entretien/comptes.json"',
  ];
  const p = lectures.filter((l) => !script.includes(l)).map((l) => `le script doit lire depuis la branche principale : \`${l}\``);
  const lecture = 'git show "origin/$B:entretien/cliquet.py" > "$T/cliquet.py"';
  const lancement = 'python3 "$T/cliquet.py" --comptes';
  const autres = script.split('\n').filter((l) => l.includes('cliquet.py') && l.trim() !== lecture);
  if (autres.some((l) => /entretien\/cliquet\.py/.test(l))) p.push('le script du job `entretien` ne doit pas nommer `entretien/cliquet.py` hors de la ligne `git show` (jamais le script de la MR)');
  if (autres.length !== 1 || !autres[0]!.includes(lancement)) p.push(`le script du job \`entretien\` doit lancer le script lu dans la branche principale, et lui seul : \`${lancement}\``);
  return p;
}

function problemesOptions(script: string): string[] {
  const p: string[] = [];
  const attendus = [
    'node entretien/fonctions.ts "$T/fonctions.json"',
    '--comptes "fonctions=$T/fonctions.json"',
    '--version-outil "fonctions=$V"',
    '--base "$T/base.json"',
    '--branche-principale "origin/$B"',
    '--entretien',
    'CI_MERGE_REQUEST_LABELS',
    'type::entretien',
  ];
  for (const a of attendus) if (!script.includes(a)) p.push(`le script du job \`entretien\` doit contenir : \`${a}\``);
  if (/shellcheck|SHELLCHECK_VERSION/i.test(script)) p.push('le script du job `entretien` ne doit contenir ni `shellcheck` ni `SHELLCHECK_VERSION`');
  return p;
}

// Tout ce qui ne va pas dans `.gitlab-ci.yml` pour le job `entretien` : liste vide quand tout va bien.
function problemes(ci: string): string[] {
  const p = problemesWorkflow(ci);
  const bloc = blocDuJob(ci, 'entretien');
  if (bloc === null) return [...p, 'le job `entretien` manque dans .gitlab-ci.yml'];
  p.push(...problemesReglagesJob(bloc), ...problemesImage(bloc), ...problemesAvantScript(bloc));
  const script = sousBloc(bloc, 'script');
  if (script === null) return [...p, 'le job `entretien` n\'a pas de `script:`'];
  return [...p, ...problemesFusion(script), ...problemesLectureMain(script), ...problemesOptions(script)];
}

const CI = readFileSync(join(RACINE, '.gitlab-ci.yml'), 'utf8');

// Une copie fabriquée du texte réel : l'ancre doit exister (sinon l'essai ne prouverait rien).
const dansBloc = (nom: string, f: (bloc: string) => string): string => {
  const re = new RegExp(`^${nom}:\\n(?:[ \\t].*\\n|\\n)*`, 'm');
  assert.match(CI, re, `bloc \`${nom}\` introuvable dans le texte réel`);
  return CI.replace(re, (b) => f(b));
};
const remplacerDans = (nom: string, avant: string, apres: string): string =>
  dansBloc(nom, (b) => {
    assert.ok(b.includes(avant), `ancre absente du bloc \`${nom}\` : ${avant}`);
    return b.replace(avant, () => apres);
  });

describe('CI : le job `entretien` et la pipeline unique par MR (#123)', () => {
  it('le fichier réel ne pose aucun problème', () => {
    assert.deepEqual(problemes(CI), []);
  });

  it('le job `entretien` et `workflow` sont bien lus (la preuve ne passe pas à vide)', () => {
    const bloc = blocDuJob(CI, 'entretien');
    assert.ok(bloc !== null);
    assert.match(bloc, /^ {2}stage:\s*verifier\s*$/m);
    assert.match(bloc, /^ {2}resource_group:\s*tests\s*$/m);
    const wf = blocDuJob(CI, 'workflow');
    assert.ok(wf !== null && reglesIf(wf).length === 2);
  });

  const defauts: [string, () => string, RegExp][] = [
    ['retrait de `--entretien` du script', () => remplacerDans('entretien', 'GARDE+=(--entretien)', 'GARDE+=(--autre)'), /`--entretien`/],
    ['lecture de `entretien/fonctions.ts` sur `HEAD` au lieu de `origin/$B`', () => remplacerDans('entretien', 'git show "origin/$B:entretien/fonctions.ts"', 'git show "HEAD:entretien/fonctions.ts"'), /origin\/\$B:entretien\/fonctions\.ts/],
    ['`allow_failure: true` ajouté au job', () => dansBloc('entretien', (b) => b.replace('  stage: verifier', '  allow_failure: true\n  stage: verifier')), /`allow_failure:`/],
    ['`when: manual` ajouté au job', () => dansBloc('entretien', (b) => b.replace('  stage: verifier', '  when: manual\n  stage: verifier')), /`when:`/],
    ['`resource_group: tests` retiré', () => remplacerDans('entretien', '  resource_group: tests\n', ''), /`resource_group: tests`/],
    ['`KUBERNETES_CPU_REQUEST: "2"` retiré', () => remplacerDans('entretien', '    KUBERNETES_CPU_REQUEST: "2"\n', ''), /deux cœurs/],
    ['image réduite au tag, sans empreinte', () => dansBloc('entretien', (b) => b.replace(/^ {2}image:.*$/m, '  image: node:22.23.2-bookworm')), /jamais un tag seul/],
    ['`shellcheck` ajouté au script', () => remplacerDans('entretien', 'set -euo pipefail\n', 'set -euo pipefail\n      shellcheck --version\n'), /ni `shellcheck` ni `SHELLCHECK_VERSION`/],
    ['`--base` retiré de la garde', () => remplacerDans('entretien', '--base "$T/base.json" ', ''), /`--base/],
    ['script de la MR lancé (`python3 entretien/cliquet.py`)', () => remplacerDans('entretien', 'python3 "$T/cliquet.py" --comptes', 'python3 entretien/cliquet.py --comptes'), /jamais le script de la MR/],
    ['fusion sans `--no-ff --no-commit`', () => remplacerDans('entretien', 'merge -q --no-ff --no-commit "origin/$B"', 'merge -q "origin/$B"'), /--no-ff --no-commit/],
    ['règle de MR du job remplacée par une règle de branche', () => remplacerDans('entretien', "- if: '$CI_PIPELINE_SOURCE == \"merge_request_event\"'", "- if: '$CI_COMMIT_BRANCH'"), /règles du job `entretien`/],
    ['`python3` retiré du `before_script`', () => remplacerDans('entretien', 'apt-get install -y -qq --no-install-recommends python3', 'true'), /installer `python3`/],
    ['règle de `main` retirée du `workflow`', () => dansBloc('workflow', (b) => b.replace("    - if: '$CI_COMMIT_BRANCH == $CI_DEFAULT_BRANCH'\n", '')), /`workflow: rules`/],
    ['règle de repli `when: always` ajoutée au `workflow`', () => dansBloc('workflow', (b) => b + '    - when: always\n'), /règle de repli/],
  ];
  for (const [quoi, fabriquer, re] of defauts) {
    it(`la garde voit : ${quoi}`, () => {
      const p = problemes(fabriquer());
      assert.ok(p.some((x) => re.test(x)), `défaut non vu (${quoi}) : ${JSON.stringify(p)}`);
    });
  }
});
