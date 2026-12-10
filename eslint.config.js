// @ts-check
import js from '@eslint/js';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';
import tseslint from 'typescript-eslint';
import tindahanpos from './tools/eslint-rules/index.js';

export default tseslint.config(
  {
    ignores: [
      '**/node_modules/**',
      '**/out/**',
      '**/dist/**',
      '**/release/**',
      'spikes/**',
      '.claude/**',
      '.specify/**',
      'tests/e2e/test-results/**',
      'tools/fixtures/out/**',
      'coverage/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 2024,
      sourceType: 'module',
      globals: { ...globals.node },
    },
    plugins: { tindahanpos },
    rules: {
      'tindahanpos/no-money-division': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      eqeqeq: ['error', 'always'],
      'no-console': ['error', { allow: ['warn', 'error'] }],
    },
  },
  {
    // Typed linting for project sources, so the money rule can see branded types (ADR-0002).
    files: ['packages/**/*.ts', 'apps/**/*.{ts,tsx}', 'tests/**/*.ts', 'tools/**/*.ts'],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
  },
  {
    // Shared packages must run without Electron (architecture §3, ADR-0005, SPK-16).
    files: ['packages/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [{ name: 'electron', message: 'packages/* must not import electron (ADR-0005).' }],
          patterns: [
            { group: ['electron/*'], message: 'packages/* must not import electron (ADR-0005).' },
          ],
        },
      ],
    },
  },
  {
    // The domain module owns rounding, so it may divide money (with its own tests).
    files: ['packages/domain/**'],
    rules: { 'tindahanpos/no-money-division': 'off' },
  },
  {
    files: ['apps/desktop/src/renderer/**/*.{ts,tsx}'],
    languageOptions: { globals: { ...globals.browser } },
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs.recommended.rules,
  },
  {
    // CLI tools and spikes print results.
    files: ['tools/**'],
    rules: { 'no-console': 'off' },
  },
);
