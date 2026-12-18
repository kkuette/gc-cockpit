// Garde (gc-cockpit#118), part 1 sur 3 des fichiers d'essai du module maire (environ 1 200 essais, plus de 130 s seuls dans une copie isolée : la
// borne de `--test-timeout` est par fichier). Voir `modules-isoles.garde.ts` : ce qu'elle prouve et ne prouve pas. L'union des parts est vérifiée par `garde-des-modules.test.ts`.
import { describe, it } from 'node:test';
import { jouerIsole, part, PARTS_DE_MAIRE } from './modules-isoles.ts';

describe('modules isolés : maire, part 1 sur 3', () => {
  it('les essais de la part 1 de modules/maire passent dans une copie du module seul', { timeout: 115_000 }, () => jouerIsole('maire', part(0, PARTS_DE_MAIRE)));
});
