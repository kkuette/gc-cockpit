// Les fonctions comptées par le cliquet d'entretien (`npm run entretien`) : la configuration du dépôt sans ses règles, pour analyser les
// mêmes fichiers avec les mêmes greffons (les `eslint-disable` du code en nomment), plus les deux seuils. Les changer change les comptes :
// cela passe par une MR d'entretien, qui resserre `entretien/comptes.json`.
import principale from '../eslint.config.js';

export default [
  // Un bloc qui n'a que `ignores` est un ignoré global : on le garde tel quel, sinon il ne l'est plus.
  ...principale.map((bloc) => ('rules' in bloc ? { ...bloc, rules: {} } : bloc)),
  {
    // Sans les règles du dépôt, ses `eslint-disable` deviennent « inutilisés » et donneraient des messages sans règle.
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: {
      'max-lines-per-function': ['error', { max: 100, skipBlankLines: true, skipComments: true, IIFEs: true }],
      complexity: ['error', 20],
    },
  },
];
