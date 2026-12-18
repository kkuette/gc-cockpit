// Garde des réglages des jobs `tests`, `modules-isoles` et `entretien` (gc-cockpit#133, #123), jouée par `npm test` : lecture du texte, sans dépendance ni analyseur YAML.
// PROUVE : la FORME de `.gitlab-ci.yml` — `tests`, `modules-isoles` et `entretien` portent `KUBERNETES_CPU_REQUEST: "2"` dans leurs `variables` et le groupe de
// ressources `tests` ; `default`, `variables` (global), `lint`, `construction`, `.construction-image`, `image-publiee` et `image-essai` n'en portent aucun.
// NE PROUVE PAS que la forge accepte le fichier, que le runner accorde deux cœurs au pod, que le groupe de ressources sérialise les pipelines ni que les jobs passent.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { RACINE, blocDuJob, sousBloc } from './aide.ts';

// `entretien` est ici, dans AVEC_REGLAGES, et jamais dans SANS_REGLAGES : il ne se joue pas en même temps que les essais (#123, BR-005).
const AVEC_REGLAGES = ['tests', 'modules-isoles', 'entretien'] as const;
const SANS_REGLAGES = ['default', 'variables', 'lint', 'construction', '.construction-image', 'image-publiee', 'image-essai'] as const;

// Tout ce qui ne va pas dans le texte de `.gitlab-ci.yml` pour ces deux réglages : liste vide quand tout va bien.
function problemes(ci: string): string[] {
  const p: string[] = [];
  for (const nom of AVEC_REGLAGES) {
    const bloc = blocDuJob(ci, nom);
    if (bloc === null) {
      p.push(`le job \`${nom}\` manque dans .gitlab-ci.yml`);
      continue;
    }
    const variables = sousBloc(bloc, 'variables');
    if (variables === null || !/^\s+KUBERNETES_CPU_REQUEST:\s*"2"\s*$/m.test(variables)) {
      p.push(`le job \`${nom}\` doit demander deux cœurs (\`variables:\` avec \`KUBERNETES_CPU_REQUEST: "2"\`)`);
    }
    const rg = /^ {2}resource_group:[ \t]*(.*?)\s*$/m.exec(bloc);
    if (rg === null) p.push(`le job \`${nom}\` doit porter \`resource_group: tests\``);
    else if (rg[1] !== 'tests') p.push(`le job \`${nom}\` doit porter le groupe de ressources \`tests\` (lu : \`${rg[1]}\`)`);
  }
  for (const nom of SANS_REGLAGES) {
    const bloc = blocDuJob(ci, nom);
    if (bloc === null) continue;
    if (/\bKUBERNETES_CPU_REQUEST\b/.test(bloc)) p.push(`\`${nom}\` ne doit pas porter \`KUBERNETES_CPU_REQUEST\``);
    if (/\bresource_group\b/.test(bloc)) p.push(`\`${nom}\` ne doit pas porter \`resource_group\``);
  }
  return p;
}

const CI = readFileSync(join(RACINE, '.gitlab-ci.yml'), 'utf8');

// Une copie fabriquée du texte réel : l'ancre doit exister (sinon l'essai ne prouverait rien).
const dansJob = (ci: string, nom: string, f: (bloc: string) => string): string => {
  const re = new RegExp(`^${nom.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}:\\n(?:[ \\t].*\\n|\\n)*`, 'm');
  assert.match(ci, re, `bloc \`${nom}\` introuvable dans le texte réel`);
  return ci.replace(re, (b) => f(b));
};
const sansLigne = (bloc: string, ligne: string): string => {
  assert.ok(bloc.includes(ligne), `ancre absente du bloc : ${ligne}`);
  return bloc.split('\n').filter((l) => l !== ligne).join('\n');
};

describe('CI : les réglages de cœurs et de groupe de ressources des essais (#133, #123)', () => {
  it('le fichier réel ne pose aucun problème', () => {
    assert.deepEqual(problemes(CI), []);
  });

  it('`entretien` est dans AVEC_REGLAGES et pas dans SANS_REGLAGES', () => {
    assert.ok((AVEC_REGLAGES as readonly string[]).includes('entretien'));
    assert.ok(!(SANS_REGLAGES as readonly string[]).includes('entretien'));
  });

  it('`tests`, `modules-isoles` et `entretien` portent bien les deux réglages (la preuve ne passe pas à vide)', () => {
    for (const nom of AVEC_REGLAGES) {
      const bloc = blocDuJob(CI, nom);
      assert.ok(bloc !== null, `le job \`${nom}\` manque`);
      assert.match(bloc, /^\s+KUBERNETES_CPU_REQUEST:\s*"2"\s*$/m, nom);
      assert.match(bloc, /^ {2}resource_group:\s*tests\s*$/m, nom);
    }
  });

  // Chaque copie fabriquée est construite dans son `it` : une ancre manquante n'annule que son essai et laisse l'essai du fichier réel parler de lui-même.
  const defauts: [string, () => string, RegExp][] = [
    ['retrait de `KUBERNETES_CPU_REQUEST: "2"` de `tests`', () => dansJob(CI, 'tests', (b) => sansLigne(b, '    KUBERNETES_CPU_REQUEST: "2"')), /`tests` doit demander deux cœurs/],
    ['valeur de `KUBERNETES_CPU_REQUEST` changée en `"1"` sur `tests`', () => dansJob(CI, 'tests', (b) => b.replace('KUBERNETES_CPU_REQUEST: "2"', 'KUBERNETES_CPU_REQUEST: "1"')), /`tests` doit demander deux cœurs/],
    ['`KUBERNETES_CPU_REQUEST` sans guillemets sur `tests`', () => dansJob(CI, 'tests', (b) => b.replace('KUBERNETES_CPU_REQUEST: "2"', 'KUBERNETES_CPU_REQUEST: 2')), /`tests` doit demander deux cœurs/],
    ['`KUBERNETES_CPU_REQUEST: "2"` sous `script:` de `tests` au lieu de `variables:`', () => dansJob(CI, 'tests', (b) => sansLigne(b, '    KUBERNETES_CPU_REQUEST: "2"').replace('  script:', '  script:\n    KUBERNETES_CPU_REQUEST: "2"')), /`tests` doit demander deux cœurs/],
    ['retrait de `resource_group` de `tests`', () => dansJob(CI, 'tests', (b) => sansLigne(b, '  resource_group: tests')), /`tests` doit porter `resource_group: tests`/],
    ['nom du `resource_group` de `tests` changé en `autre`', () => dansJob(CI, 'tests', (b) => b.replace('  resource_group: tests', '  resource_group: autre')), /`tests` doit porter le groupe de ressources `tests`/],
    ['`resource_group` en forme objet avec `name: tests` sur `tests`', () => dansJob(CI, 'tests', (b) => b.replace('  resource_group: tests', '  resource_group:\n    name: tests')), /`tests` doit porter le groupe de ressources `tests`/],
    ['retrait de `KUBERNETES_CPU_REQUEST: "2"` de `modules-isoles`', () => dansJob(CI, 'modules-isoles', (b) => sansLigne(b, '    KUBERNETES_CPU_REQUEST: "2"')), /`modules-isoles` doit demander deux cœurs/],
    ['retrait de `resource_group` de `modules-isoles`', () => dansJob(CI, 'modules-isoles', (b) => sansLigne(b, '  resource_group: tests')), /`modules-isoles` doit porter `resource_group: tests`/],
    ['nom du `resource_group` de `modules-isoles` changé en `autre`', () => dansJob(CI, 'modules-isoles', (b) => b.replace('  resource_group: tests', '  resource_group: autre')), /`modules-isoles` doit porter le groupe de ressources `tests`/],
    ['`variables:` globale avec `KUBERNETES_CPU_REQUEST: "2"`', () => dansJob(CI, 'lint', (b) => 'variables:\n  KUBERNETES_CPU_REQUEST: "2"\n' + b), /`variables` ne doit pas porter `KUBERNETES_CPU_REQUEST`/],
    ['`KUBERNETES_CPU_REQUEST` dans `default`', () => dansJob(CI, 'default', (b) => b.replace('  interruptible: true', '  interruptible: true\n  variables:\n    KUBERNETES_CPU_REQUEST: "2"')), /`default` ne doit pas porter `KUBERNETES_CPU_REQUEST`/],
    ['`resource_group` dans `lint`', () => dansJob(CI, 'lint', (b) => b.replace('  stage: verifier', '  stage: verifier\n  resource_group: tests')), /`lint` ne doit pas porter `resource_group`/],
    ['`KUBERNETES_CPU_REQUEST` dans `construction`', () => dansJob(CI, 'construction', (b) => b.replace('  stage: verifier', '  stage: verifier\n  variables:\n    KUBERNETES_CPU_REQUEST: "2"')), /`construction` ne doit pas porter `KUBERNETES_CPU_REQUEST`/],
    ['`resource_group` dans `.construction-image`', () => dansJob(CI, '.construction-image', (b) => b.replace('  interruptible: true', '  interruptible: true\n  resource_group: tests')), /`\.construction-image` ne doit pas porter `resource_group`/],
    ['`resource_group` dans `image-publiee`', () => dansJob(CI, 'image-publiee', (b) => b.replace('  extends: .construction-image', '  extends: .construction-image\n  resource_group: tests')), /`image-publiee` ne doit pas porter `resource_group`/],
    ['`KUBERNETES_CPU_REQUEST` dans `image-essai`', () => dansJob(CI, 'image-essai', (b) => b.replace('  extends: .construction-image', '  extends: .construction-image\n  variables:\n    KUBERNETES_CPU_REQUEST: "2"')), /`image-essai` ne doit pas porter `KUBERNETES_CPU_REQUEST`/],
    ['retrait de `KUBERNETES_CPU_REQUEST: "2"` de `entretien`', () => dansJob(CI, 'entretien', (b) => sansLigne(b, '    KUBERNETES_CPU_REQUEST: "2"')), /`entretien` doit demander deux cœurs/],
    ['retrait de `resource_group` de `entretien`', () => dansJob(CI, 'entretien', (b) => sansLigne(b, '  resource_group: tests')), /`entretien` doit porter `resource_group: tests`/],
    ['nom du `resource_group` de `entretien` changé en `autre`', () => dansJob(CI, 'entretien', (b) => b.replace('  resource_group: tests', '  resource_group: autre')), /`entretien` doit porter le groupe de ressources `tests`/],
    ['réglage retiré de `tests` mais cité dans un commentaire', () => dansJob(CI, 'tests', (b) => sansLigne(b, '    KUBERNETES_CPU_REQUEST: "2"').replace('  resource_group: tests', '  resource_group: tests\n  # KUBERNETES_CPU_REQUEST: "2"')), /`tests` doit demander deux cœurs/],
  ];
  for (const [quoi, fabriquer, re] of defauts) {
    it(`la garde voit : ${quoi}`, () => {
      const p = problemes(fabriquer());
      assert.ok(p.some((x) => re.test(x)), `défaut non vu (${quoi}) : ${JSON.stringify(p)}`);
    });
  }

  it('un commentaire qui nomme les réglages dans un autre job n’est pas un défaut', () => {
    const ci = dansJob(CI, 'lint', (b) => b.replace('  stage: verifier', '  stage: verifier\n  # jamais KUBERNETES_CPU_REQUEST ni resource_group ici'));
    assert.deepEqual(problemes(ci), []);
  });
});
