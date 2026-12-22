import js from '@eslint/js';
import prettier from 'eslint-config-prettier';
import jsxA11y from 'eslint-plugin-jsx-a11y';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: [
      'dist',
      'coverage',
      'node_modules',
      'playwright-report',
      'test-results',
      'public/mockServiceWorker.js',
      'src/types/api.generated.ts',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat['recommended-latest'], jsxA11y.flatConfigs.recommended],
    languageOptions: {
      ecmaVersion: 2023,
      globals: globals.browser,
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': ['error', { fixStyle: 'inline-type-imports' }],
      '@typescript-eslint/no-unused-vars': [
        'error',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', ignoreRestSiblings: true },
      ],
      'no-console': ['error', { allow: ['warn', 'error', 'info'] }],
      // Feature code must go through the shared API client so CSRF/refresh/error handling apply.
      'no-restricted-globals': [
        'error',
        {
          name: 'fetch',
          message: "Use the API client from '@/services/api' instead of calling fetch directly.",
        },
      ],
      // Autofocus is used deliberately inside dialogs and on the login form.
      'jsx-a11y/no-autofocus': 'off',
    },
  },
  {
    files: ['src/services/api/**', 'src/**/*.test.{ts,tsx}', 'src/test/**', 'src/mocks/**'],
    rules: { 'no-restricted-globals': 'off' },
  },
  {
    files: ['*.{js,ts}', 'scripts/**/*.{js,mjs}', 'tests/**/*.{ts,mjs}'],
    languageOptions: { globals: globals.node },
  },
  prettier,
);
