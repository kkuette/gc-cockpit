// Garde (gc-cockpit#118) : les essais de chaque module passent dans une copie du module seul, faite par le code de l'installeur (`copierEtEssayer`),
// hors du dépôt. C'est ce que fait `installerModule` ; un essai de module qui lit un fichier du cœur (au chargement ou dans un `it` non gardé) y échoue,
// et l'installation hors conteneur s'arrêterait avant la bascule. Les essais sont REJOUÉS en entier (un simple chargement ne verrait pas une lecture
// faite dans un `it`), un module après l'autre, jamais en parallèle.
// PROUVE : chaque essai de chaque module passe dans une copie du module seul, hors du dépôt. NE PROUVE PAS : les rendus vite et les essais `ajv` y sont
// sautés comme à l'installation ; le contrat et la construction web ne sont pas rejoués (`contrat.test.ts`, `dependances-modules.test.ts` les gardent).
// `maire` (et `documents`, qui fait `npm ci`) ont leurs fichiers à part (`modules-isoles-maire-*.garde.ts`, une part des fichiers d'essai chacun, répartis selon leur durée : la borne `--test-timeout` de 120 s est par fichier).
// OÙ ELLE EST JOUÉE (R-1, reprise de #118) : PAS par `npm test` (ces fichiers sont en `.garde.ts`, hors de son motif), mais par `npm run test:modules-isoles`, un fichier
// à la fois (`--test-concurrency=1`), dans le job de CI `modules-isoles`. Jouée par `npm test`, elle tournait en parallèle de la suite (2 Gio dépassés dans le pod,
// `plusieurs.test.ts` rouge au pipeline 7245) et à l'installation hors conteneur, qui rejoue de toute façon ces essais (`installerModule`).
// Sa structure (listes, parts, noms, commande, job de CI) est gardée par `garde-des-modules.test.ts`, qui, lui, est joué par `npm test`.
import { describe, it } from 'node:test';
import { jouerIsole, MODULES, MODULES_A_PART } from './modules-isoles.ts';

describe('modules isolés : les essais de chaque module passent dans une copie du module seul (comme installerModule)', () => {
  for (const m of MODULES.filter((x) => !MODULES_A_PART.includes(x))) {
    it(`modules/${m}`, { timeout: 110_000 }, () => jouerIsole(m));
  }
});
