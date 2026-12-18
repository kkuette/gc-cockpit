// Garde (gc-cockpit#118) : le module documents, seul module à `package.json` : la copie isolée y fait `npm ci` (comme l'installeur), ce qui fait passer
// le fichier générique au-dessus de 60 s ; il a donc son fichier. Voir `modules-isoles.garde.ts` : ce que la garde prouve et ne prouve pas.
import { describe, it } from 'node:test';
import { jouerIsole } from './modules-isoles.ts';

describe('modules isolés : documents', () => {
  it('les essais de modules/documents passent dans une copie du module seul (npm ci compris)', { timeout: 115_000 }, () => jouerIsole('documents'));
});
