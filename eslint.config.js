import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  eslint.configs.recommended,
  ...tseslint.configs.strict,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
      '@typescript-eslint/explicit-function-return-type': 'off',
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    // Layering: build-time layers derive everything from specs and must not
    // depend on request-time code. Spec-derived planners live in src/model/;
    // the runtime imports them, never the other way round.
    files: [
      'src/model/**/*.ts',
      'src/diagnostics/**/*.ts',
      'src/scaffold/**/*.ts',
      'src/generators/**/*.ts',
      'src/compiler/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: [{
          group: ['**/runtime', '**/runtime/**'],
          message: 'Build-time layers must not import the runtime. Move spec-derived logic to src/model/ (generated code imports runtime helpers from @sysmara/core instead).',
        }],
      }],
    },
  },
  {
    ignores: ['dist/', 'node_modules/', '*.config.*'],
  }
);
