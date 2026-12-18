// Structure de la garde « un essai de module ne lit que le module » (gc-cockpit#118), jouée par `npm test` : légère, quelques secondes.
// La garde elle-même (`modules-isoles*.garde.ts`, qui rejoue les essais de chaque module dans une copie du module seul) n'est PAS jouée par
// `npm test` (R-1, reprise de #118) : elle tourne en parallèle de la suite (2 Gio dépassés dans le pod, `plusieurs.test.ts` rouge au premier
// passage du pipeline 7245) et l'installeur hors conteneur et la construction de l'image la paient pour rien (`installerModule` rejoue de toute
// façon les mêmes essais dans la même copie). Elle se joue par `npm run test:modules-isoles`, UN fichier à la fois, dans le job de CI `modules-isoles`.
// Ce fichier-ci garde que cette garde ne disparaisse pas en silence : un fichier de garde que personne ne joue, une commande sans borne ni
// concurrence de 1, un job de CI manuel, autorisé à échouer ou absent font rougir `npm test`, qui lui est joué par la CI et par l'installeur.
// PROUVE : chaque fichier de garde du disque est joué par la commande `test:modules-isoles` et par rien d'autre, la commande est séquentielle et
// bornée, le job de CI existe et ne peut pas être contourné. NE PROUVE PAS que le job passe : c'est le job lui-même qui le dit.
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { RACINE, blocDuJob } from './aide.ts';
import { FICHIERS_A_PART, MODULES, MODULES_A_PART, PARTS_DE_MAIRE, part } from './modules-isoles.ts';

const DOSSIER = join(RACINE, 'serveur', 'test');
const COMMANDE = 'test:modules-isoles';
const JOB = 'modules-isoles';

// Les motifs (entre apostrophes) d'une commande `node --test … 'a/*.ts' …`, rendus en expressions régulières sur un chemin relatif à la racine.
export const motifs = (commande: string): RegExp[] =>
  [...commande.matchAll(/'([^']+)'/g)].map((m) => new RegExp('^' + m[1]!.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*') + '$'));
const pris = (commande: string, fichier: string): boolean => motifs(commande).some((re) => re.test(`serveur/test/${fichier}`));

// Tout ce qui ne va pas dans `package.json` et `.gitlab-ci.yml` pour la garde : liste vide quand tout va bien.
export function problemes(pkg: { scripts?: Record<string, string> }, ci: string, fichiersDuDossier: string[]): string[] {
  const p: string[] = [];
  const test = pkg.scripts?.['test'] ?? '';
  const garde = pkg.scripts?.[COMMANDE];
  const fichiersGarde = fichiersDuDossier.filter((f) => /^modules-isoles-.+\.garde\.ts$|^modules-isoles\.garde\.ts$/.test(f));
  const auNomDeNpmTest = fichiersDuDossier.filter((f) => /^modules-isoles.*\.test\.ts$/.test(f));
  for (const f of auNomDeNpmTest) p.push(`${f} : un fichier de garde au nom de \`npm test\` serait joué en parallèle de la suite (le nom est \`modules-isoles*.garde.ts\`)`);
  for (const f of fichiersDuDossier.filter((x) => /^modules-isoles/.test(x))) {
    if (pris(test, f)) p.push(`${f} est repris par le motif de \`npm test\` : la garde ne doit pas y être jouée`);
  }
  if (garde === undefined) p.push(`\`package.json\` n'a pas de script \`${COMMANDE}\``);
  else {
    for (const f of fichiersGarde) if (!pris(garde, f)) p.push(`${f} n'est joué par aucun motif du script \`${COMMANDE}\` : personne ne le jouerait`);
    if (!/--test-concurrency=1(\s|$)/.test(garde)) p.push(`\`${COMMANDE}\` doit jouer un fichier à la fois (--test-concurrency=1)`);
    if (!/--test-timeout=\d+/.test(garde)) p.push(`\`${COMMANDE}\` doit dire sa borne (--test-timeout=…)`);
    if (garde.includes('--test-force-exit')) p.push(`\`${COMMANDE}\` ne doit jamais porter --test-force-exit (des essais disparaîtraient sans échec)`);
  }
  const bloc = blocDuJob(ci, JOB);
  if (bloc === null) p.push(`.gitlab-ci.yml n'a pas de job \`${JOB}\``);
  else {
    if (!/^\s+stage:\s*verifier\s*$/m.test(bloc)) p.push(`le job \`${JOB}\` doit être du stage \`verifier\``);
    if (!new RegExp(`^\\s+-\\s+npm run ${COMMANDE}\\s*$`, 'm').test(bloc)) p.push(`le job \`${JOB}\` doit jouer \`npm run ${COMMANDE}\``);
    if (/\bwhen:\s*manual\b/.test(bloc)) p.push(`le job \`${JOB}\` ne doit pas être manuel (\`when: manual\`)`);
    if (/\ballow_failure\b/.test(bloc)) p.push(`le job \`${JOB}\` ne doit pas pouvoir échouer sans conséquence (\`allow_failure\`)`);
    if (/^\s+(rules|only|except):/m.test(bloc)) p.push(`le job \`${JOB}\` ne doit avoir ni \`rules\`, ni \`only\`, ni \`except\` : rien ne doit pouvoir l'éteindre`);
    if (!/^\s+timeout:\s*\d+\s*(minutes?|m|min)\b/m.test(bloc)) p.push(`le job \`${JOB}\` doit dire sa borne de temps (\`timeout:\`)`);
    // R-4 : la garde part après la fin des essais ordinaires (`needs: [tests]`), jamais en même temps qu'eux sur le runner.
    if (!/^\s+needs:\s*\[\s*tests\s*\]\s*$/m.test(bloc)) p.push(`le job \`${JOB}\` doit partir après les essais ordinaires (\`needs: [tests]\`)`);
  }
  return p;
}

const pkgReel = JSON.parse(readFileSync(join(RACINE, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
const ciReelle = readFileSync(join(RACINE, '.gitlab-ci.yml'), 'utf8');
const fichiersReels = readdirSync(DOSSIER);

describe('garde des modules : la garde est jouée, une fois, par la commande et le job qui la portent', () => {
  it('la commande `test:modules-isoles`, `npm test` et le job de CI sont d’accord avec les fichiers de garde du disque', () => {
    assert.deepEqual(problemes(pkgReel, ciReelle, fichiersReels), []);
  });

  it('il y a des fichiers de garde, et `npm test` n’en prend aucun (la preuve ne passe pas à vide)', () => {
    const garde = fichiersReels.filter((f) => /^modules-isoles.*\.garde\.ts$/.test(f));
    assert.ok(garde.length >= 5, `cinq fichiers de garde attendus, trouvés : ${garde.join(', ')}`);
    for (const f of garde) assert.ok(!pris(pkgReel.scripts['test']!, f), `${f} est pris par npm test`);
    for (const f of garde) assert.ok(pris(pkgReel.scripts[COMMANDE]!, f), `${f} n'est pas pris par ${COMMANDE}`);
  });

  // Essais négatifs : chaque défaut que la garde de la garde doit voir, sur des entrées fabriquées (la preuve sur le dépôt réel est la mutation jouée à la livraison).
  const ci = ciReelle;
  // Applique `f` au seul bloc du job `modules-isoles` du texte de la CI (de sa ligne à la prochaine clé de premier niveau, commentaires de tête compris).
  const dansJob = (f: (bloc: string) => string): string => ci.replace(/^modules-isoles:\n(?:[ \t].*\n|\n)*/m, (b) => f(b));
  const avecJob = (ligne: string): string => dansJob((b) => b + ligne + '\n');
  const defauts: [string, { scripts?: Record<string, string> }, string, string[], RegExp][] = [
    ['des fichiers de garde que la commande ne joue pas (motif trop étroit)', { scripts: { ...pkgReel.scripts, [COMMANDE]: pkgReel.scripts[COMMANDE]!.replace('modules-isoles*.garde.ts', 'modules-isoles.garde.ts') } }, ci, fichiersReels, /modules-isoles-maire-1\.garde\.ts n'est joué par aucun/],
    ['un fichier de garde au nom de `npm test`', pkgReel, ci, [...fichiersReels, 'modules-isoles-y.test.ts'], /modules-isoles-y\.test\.ts/],
    ['un motif de `npm test` qui reprend la garde', { scripts: { ...pkgReel.scripts, test: pkgReel.scripts['test']! + " 'serveur/test/modules-isoles*.garde.ts'" } }, ci, fichiersReels, /repris par le motif/],
    ['la commande sans concurrence de 1', { scripts: { ...pkgReel.scripts, [COMMANDE]: pkgReel.scripts[COMMANDE]!.replace('--test-concurrency=1', '') } }, ci, fichiersReels, /un fichier à la fois/],
    ['la commande sans borne', { scripts: { ...pkgReel.scripts, [COMMANDE]: pkgReel.scripts[COMMANDE]!.replace(/--test-timeout=\d+/, '') } }, ci, fichiersReels, /--test-timeout/],
    ['la commande avec --test-force-exit', { scripts: { ...pkgReel.scripts, [COMMANDE]: pkgReel.scripts[COMMANDE]! + ' --test-force-exit' } }, ci, fichiersReels, /force-exit/],
    ['la commande absente', { scripts: { test: pkgReel.scripts['test']! } }, ci, fichiersReels, /pas de script/],
    ['le job absent', pkgReel, dansJob(() => ''), fichiersReels, /pas de job/],
    ['le job manuel', pkgReel, avecJob('  when: manual'), fichiersReels, /manuel/],
    ['le job autorisé à échouer', pkgReel, avecJob('  allow_failure: true'), fichiersReels, /allow_failure/],
    ['le job éteint par `rules`', pkgReel, avecJob('  rules:\n    - when: never'), fichiersReels, /rules/],
    ['le job d’un autre stage', pkgReel, dansJob((b) => b.replace(/stage: verifier/, 'stage: autre')), fichiersReels, /stage/],
    ['le job sans `needs: [tests]` (il partirait en même temps que les essais ordinaires)', pkgReel, dansJob((b) => b.replace(/^\s+needs:.*\n/m, '')), fichiersReels, /needs: \[tests\]/],
    ['le job qui ne joue pas la commande', pkgReel, dansJob((b) => b.replace(`- npm run ${COMMANDE}`, '- npm test')), fichiersReels, /doit jouer/],
    ['le job sans borne de temps', pkgReel, dansJob((b) => b.replace(/^ {2}timeout:.*\n/m, '')), fichiersReels, /borne de temps/],
  ];
  for (const [quoi, pkg, c, fichiers, re] of defauts) {
    it(`l’essai négatif voit : ${quoi}`, () => {
      const p = problemes(pkg, c, fichiers);
      assert.ok(p.some((x) => re.test(x)), `défaut non vu (${quoi}) : ${JSON.stringify(p)}`);
    });
  }
  it('un commentaire du job qui dit « allow_failure » ou « when: manual » n’est pas un défaut', () => {
    assert.deepEqual(problemes(pkgReel, avecJob('  # jamais allow_failure, jamais when: manual'), fichiersReels), []);
  });
});

describe('garde des modules : la garde couvre tous les modules et suit l’installeur', () => {
  it('les huit modules d’aujourd’hui sont trouvés sur le disque (la garde ne passe pas à vide)', () => {
    for (const m of ['city', 'demo', 'documents', 'maire', 'planches', 'questions', 'tickets', 'usage']) assert.ok(MODULES.includes(m), `modules/${m} introuvable`);
  });

  it('chaque module est joué par le fichier générique ou par ses fichiers à part, qui existent ; aucun fichier de garde n’est orphelin', () => {
    assert.ok(existsSync(join(DOSSIER, 'modules-isoles.garde.ts')), 'modules-isoles.garde.ts manque : les modules sans fichier à part ne seraient plus joués');
    for (const m of MODULES_A_PART) {
      assert.ok(MODULES.includes(m), `${m} est à part mais n’est pas un module du disque`);
      for (const f of FICHIERS_A_PART[m]!) assert.ok(existsSync(join(DOSSIER, f)), `${f} manque : ${m} ne serait plus joué`);
    }
    const attendus = new Set(Object.values(FICHIERS_A_PART).flat());
    const surDisque = fichiersReels.filter((f) => /^modules-isoles-.+\.garde\.ts$/.test(f));
    for (const f of surDisque) assert.ok(attendus.has(f), `${f} n’est dans aucune liste de FICHIERS_A_PART`);
  });

  it('les parts de maire jouent chaque fichier d’essai du module exactement une fois', () => {
    const tests = readdirSync(join(RACINE, 'modules', 'maire', 'test')).filter((f) => f.endsWith('.test.ts')).map((f) => join('test', f));
    assert.ok(tests.length > 40, 'les essais de maire sont trouvés');
    const jouees = Array.from({ length: PARTS_DE_MAIRE }, (_, k) => part(k, PARTS_DE_MAIRE)(tests)).flat();
    assert.deepEqual([...jouees].sort(), [...tests].sort());
    assert.equal(new Set(jouees).size, jouees.length, 'aucun fichier joué deux fois');
    assert.equal(FICHIERS_A_PART['maire']!.length, PARTS_DE_MAIRE);
  });

  it('installerModule passe par copierEtEssayer et ne refait ni la copie ni le lancement des essais (la garde ne reste pas sur une copie périmée)', () => {
    const texte = readFileSync(join(RACINE, 'outils', 'installation.ts'), 'utf8');
    const debut = texte.indexOf('export async function installerModule');
    assert.ok(debut >= 0, 'installerModule introuvable');
    const suite = texte.indexOf('\nexport function', debut); // jusqu’à la prochaine `export function` : `echanger` a son propre `cpSync`
    const corps = texte.slice(debut, suite < 0 ? undefined : suite);
    assert.match(corps, /copierEtEssayer\(/, 'installerModule doit appeler copierEtEssayer');
    assert.doesNotMatch(corps, /cpSync\(/, 'installerModule refait une copie : la garde rejouerait une copie périmée');
    assert.doesNotMatch(corps, /'--test'/, 'installerModule relance les essais lui-même : la garde rejouerait un lancement périmé');
    const fonction = texte.slice(texte.indexOf('export function copierEtEssayer'), debut);
    assert.match(fonction, /cpSync\(/);
    assert.match(fonction, /'--test'/);
  });

  it('la garde n’utilise jamais l’option de l’installeur qui saute les essais déjà passés (elle sauterait les essais qu’elle rejoue)', () => {
    const interdit = ['tests', 'DejaPasses'].join(''); // écrit en deux morceaux : ce fichier ne contient pas le mot qu'il cherche
    for (const f of ['modules-isoles.ts', 'modules-isoles.garde.ts', ...Object.values(FICHIERS_A_PART).flat()]) {
      assert.ok(!readFileSync(join(DOSSIER, f), 'utf8').includes(interdit), `${f} cite ${interdit}`);
    }
  });
});
