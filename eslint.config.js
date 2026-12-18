// Lint : typescript-eslint (recommandé) et règles des crochets React, sur tout le dépôt.
import tseslint from 'typescript-eslint';
import hooks from 'eslint-plugin-react-hooks';

export default tseslint.config(
  { ignores: ['node_modules/', 'coque/', 'outils/modele/'] },
  ...tseslint.configs.recommended,
  {
    files: ['web/**/*.{ts,tsx}', 'modules/*/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': hooks },
    rules: { ...hooks.configs.recommended.rules },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
);
