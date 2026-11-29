import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import importPlugin from 'eslint-plugin-import';

/** Packages of the workspace, in dependency order. */
const PACKAGES = ['core', 'sdk', 'cli', 'server'];

/**
 * Zone rules of spec chapter 10 §2 ("Internal-folder rules"):
 *
 *  - a package's `src` directory may import only from its own `src` directory and from
 *    workspace packages;
 *  - the `test` directory of a package is test data, never a dependency of `src`;
 *  - `core` may not depend on `sdk`, `cli`, or `server`.
 */
const restrictedPathZones = [
  ...PACKAGES.map((pkg) => ({
    target: `./packages/${pkg}/src`,
    from: `./packages/${pkg}/test`,
    message: `packages/${pkg}/src must not import from packages/${pkg}/test.`,
  })),
  ...PACKAGES.flatMap((from) =>
    PACKAGES.filter((target) => target !== from).map((target) => ({
      target: `./packages/${target}/src`,
      from: `./packages/${from}/src`,
      message: `packages/${from}/src must not import the source of packages/${target}; depend on its public entry point instead.`,
    })),
  ),
];

/** Files whose type information is needed by the type-aware rules. */
const SOURCE_FILES = ['packages/*/src/**/*.ts'];

export default [
  {
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/*.tsbuildinfo',
      'graphify-out/**',
    ],
  },
  {
    files: SOURCE_FILES,
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
      import: importPlugin,
    },
    settings: {
      'import/parsers': {
        '@typescript-eslint/parser': ['.ts', '.tsx'],
      },
      'import/resolver': {
        typescript: { alwaysTryTypes: true, project: './tsconfig.base.json' },
      },
    },
    rules: {
      ...tsPlugin.configs['recommended-type-checked'].rules,
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-floating-promises': 'error',
      '@typescript-eslint/no-misused-promises': 'error',
      'no-console': 'error',
      'import/no-cycle': 'error',
      'import/no-nodejs-modules': 'off',
      'import/no-restricted-paths': ['error', { basePath: '.', zones: restrictedPathZones }],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../*/src/**', '../../*/src/**', '../../../*/src/**'],
              message:
                'A package may not import the source of another workspace package; import its public entry point instead.',
            },
          ],
        },
      ],
    },
  },
  {
    files: [
      'packages/core/src/model/**/*.ts',
      'packages/core/src/mapping/**/*.ts',
      'packages/core/src/config/**/*.ts',
      'packages/core/src/provider/**/*.ts',
    ],
    rules: {
      'import/no-nodejs-modules': 'error',
    },
  },
  {
    files: ['packages/core/src/transport/**/*.ts'],
    rules: {
      'import/no-nodejs-modules': 'off',
    },
  },
  {
    files: ['packages/*/test/**/*.ts', 'scripts/**/*.ts'],
    languageOptions: {
      parser: tsParser,
      parserOptions: {
        ecmaVersion: 'latest',
        sourceType: 'module',
      },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
      import: importPlugin,
    },
    settings: {
      'import/parsers': {
        '@typescript-eslint/parser': ['.ts', '.tsx'],
      },
      'import/resolver': {
        typescript: { alwaysTryTypes: true, project: './tsconfig.base.json' },
      },
    },
    rules: {
      ...tsPlugin.configs['recommended'].rules,
      '@typescript-eslint/no-explicit-any': 'error',
      '@typescript-eslint/consistent-type-imports': 'error',
      'import/no-cycle': 'error',
      'import/no-restricted-paths': ['error', { basePath: '.', zones: restrictedPathZones }],
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['../*/src/**', '../../*/src/**', '../../../*/src/**'],
              message:
                'A package may not import the source of another workspace package; import its public entry point instead.',
            },
          ],
        },
      ],
    },
  },
];
