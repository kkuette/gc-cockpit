// Modules à dépendances (gc-cockpit#65). Le module `documents` déclare ses dépendances DEUX fois : dans son
// package.json (que `npm ci` lit à l'installation, dans la copie d'étape) et dans les devDependencies de la racine
// (tests et `tsc` du dépôt). Ce test vit ici et non dans `modules/*/test` : la copie d'étape ne contient que le dossier
// du module, un test qui lirait le package.json racine y lèverait et le module ne s'installerait jamais.
// Le dernier cas est le seul vrai test du chemin neuf : installerModule d'un module à dépendances.
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { installerModule } from '../../outils/installation.ts';
import { RACINE } from './aide.ts';

type Paquet = { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
type Verrou = { packages: Record<string, { version?: string }> };
const json = <T>(...p: string[]) => JSON.parse(readFileSync(join(RACINE, ...p), 'utf8')) as T;
const modulesAvecDependances = readdirSync(join(RACINE, 'modules')).filter((m) => existsSync(join(RACINE, 'modules', m, 'package.json')));

describe('modules à dépendances', () => {
  it('au moins un module en a (sinon ce test ne garde plus rien)', () => assert.ok(modulesAvecDependances.length > 0));

  for (const m of modulesAvecDependances) {
    const mod = json<Paquet>('modules', m, 'package.json');
    const racine = json<Paquet>('package.json');
    const verrouMod = json<Verrou>('modules', m, 'package-lock.json');
    const verrouRacine = json<Verrou>('package-lock.json');

    it(`${m} : versions exactes, identiques à celles de la racine`, () => {
      for (const [nom, v] of Object.entries(mod.dependencies ?? {})) {
        assert.match(v, /^\d+\.\d+\.\d+$/, `${nom} : version exacte exigée (aucun ^ ni ~)`);
        assert.equal(racine.devDependencies?.[nom] ?? racine.dependencies?.[nom], v, `${nom} : racine et module diffèrent`);
      }
    });

    it(`${m} : les deux verrous résolvent les mêmes versions`, () => {
      for (const [nom, v] of Object.entries(mod.dependencies ?? {})) {
        assert.equal(verrouMod.packages[`node_modules/${nom}`]?.version, v, `${nom} : verrou du module`);
        assert.equal(verrouRacine.packages[`node_modules/${nom}`]?.version, v, `${nom} : verrou de la racine`);
      }
    });

    it(`${m} : aucune dépendance ne lance de script d'installation`, () => {
      for (const [chemin, p] of Object.entries(verrouMod.packages as Record<string, { hasInstallScript?: boolean; optional?: boolean }>)) {
        assert.ok(!p.hasInstallScript || p.optional, `${chemin} a un script d'installation`);
      }
    });
  }
});

describe('installation d\'un module à dépendances', () => {
  const tmp = mkdtempSync(join(tmpdir(), 'gc-cockpit-dependances-'));
  after(() => rmSync(tmp, { recursive: true, force: true }));

  it('documents s\'installe par installerModule : npm ci, tests du module, contrat, web, élagage', { timeout: 110_000 }, async () => {
    const anciennes = process.env['npm_config_prefer_offline'];
    process.env['npm_config_prefer_offline'] = 'true'; // le cache de `npm ci` de la racine suffit, l'installation reste possible hors ligne
    try {
      const modules = join(tmp, 'modules');
      const i = await installerModule(join(RACINE, 'modules', 'documents'), { modules, autorises: [join(RACINE, 'modules')], construction: join(tmp, 'construction') });
      assert.equal(i.nom, 'documents');
      const dossier = join(modules, 'documents');
      assert.ok(existsSync(join(dossier, 'node_modules', 'yaml', 'package.json')), 'yaml installé');
      assert.ok(existsSync(join(dossier, 'node_modules', 'pdfjs-dist', 'build', 'pdf.min.mjs')), 'pdfjs-dist installé');
      assert.ok(!existsSync(join(dossier, 'test')), 'tests retirés');
      assert.ok(existsSync(join(dossier, 'web', 'index.js')), 'partie web construite');
    } finally {
      if (anciennes === undefined) delete process.env['npm_config_prefer_offline'];
      else process.env['npm_config_prefer_offline'] = anciennes;
    }
  });
});
