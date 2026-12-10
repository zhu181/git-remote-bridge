// vp migrate: merged .oxlintrc.json (0438c602aff2dacb4501369040053da7).
import { defineConfig } from 'vite-plus';

export default defineConfig({
  staged: {
    '*': 'vp check --fix',
  },
  lint: {
    plugins: ['oxc', 'typescript', 'unicorn'],
    categories: {
      correctness: 'warn',
    },
    options: {
      typeAware: true,
      // vp's bundled type checker disagrees with the workspace tsc on test patterns
      // (TS18046 after `assert.ok(error instanceof X)` inside assert.throws validators,
      // TS7017 on globalThis.process). Real type checking stays fully enforced by tsc:
      // `tsc -b tsconfig.json && tsc -p tsconfig.test.json` in the typecheck script.
      typeCheck: false,
    },
    env: {
      builtin: true,
    },
    ignorePatterns: [
      '**/node_modules/**',
      '**/dist/**',
      '**/coverage/**',
      '**/*.tsbuildinfo',
      'graphify-out/**',
    ],
    overrides: [
      {
        files: ['packages/*/src/**/*.ts'],
        rules: {
          'no-array-constructor': 'error',
          'no-implied-eval': 'off',
          'no-unused-expressions': 'error',
          'no-unused-vars': 'error',
          'no-throw-literal': 'off',
          'prefer-promise-reject-errors': 'off',
          'require-await': 'off',
          'no-console': 'error',
          'import/no-cycle': 'error',
          'import/no-nodejs-modules': 'off',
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
          'typescript/await-thenable': 'error',
          'typescript/ban-ts-comment': 'error',
          'typescript/no-array-delete': 'error',
          'typescript/no-base-to-string': 'error',
          'typescript/no-duplicate-enum-values': 'error',
          'typescript/no-duplicate-type-constituents': 'error',
          'typescript/no-empty-object-type': 'error',
          'typescript/no-explicit-any': 'error',
          'typescript/no-extra-non-null-assertion': 'error',
          'typescript/no-floating-promises': 'error',
          'typescript/no-for-in-array': 'error',
          'typescript/no-implied-eval': 'error',
          'typescript/no-misused-new': 'error',
          'typescript/no-misused-promises': 'error',
          'typescript/no-namespace': 'error',
          'typescript/no-non-null-asserted-optional-chain': 'error',
          'typescript/no-redundant-type-constituents': 'error',
          'typescript/no-require-imports': 'error',
          'typescript/no-this-alias': 'error',
          'typescript/no-unnecessary-type-assertion': 'error',
          'typescript/no-unnecessary-type-constraint': 'error',
          'typescript/no-unsafe-argument': 'error',
          'typescript/no-unsafe-assignment': 'error',
          'typescript/no-unsafe-call': 'error',
          'typescript/no-unsafe-declaration-merging': 'error',
          'typescript/no-unsafe-enum-comparison': 'error',
          'typescript/no-unsafe-function-type': 'error',
          'typescript/no-unsafe-member-access': 'error',
          'typescript/no-unsafe-return': 'error',
          'typescript/no-unsafe-unary-minus': 'error',
          'typescript/no-wrapper-object-types': 'error',
          'typescript/only-throw-error': 'error',
          'typescript/prefer-as-const': 'error',
          'typescript/prefer-namespace-keyword': 'error',
          'typescript/prefer-promise-reject-errors': 'error',
          'typescript/require-await': 'error',
          'typescript/restrict-plus-operands': 'error',
          'typescript/restrict-template-expressions': 'error',
          'typescript/triple-slash-reference': 'error',
          'typescript/unbound-method': 'error',
          'typescript/consistent-type-imports': 'error',
        },
        plugins: ['import'],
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
        plugins: ['import'],
      },
      {
        files: ['packages/core/src/transport/**/*.ts'],
        rules: {
          'import/no-nodejs-modules': 'off',
        },
        plugins: ['import'],
      },
      {
        files: ['packages/*/test/**/*.ts', 'scripts/**/*.ts'],
        rules: {
          'no-array-constructor': 'error',
          'no-unused-expressions': 'error',
          'no-unused-vars': 'error',
          'import/no-cycle': 'error',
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
          'typescript/ban-ts-comment': 'error',
          'typescript/no-duplicate-enum-values': 'error',
          'typescript/no-empty-object-type': 'error',
          'typescript/no-explicit-any': 'error',
          'typescript/no-extra-non-null-assertion': 'error',
          'typescript/no-misused-new': 'error',
          'typescript/no-namespace': 'error',
          'typescript/no-non-null-asserted-optional-chain': 'error',
          'typescript/no-require-imports': 'error',
          'typescript/no-this-alias': 'error',
          'typescript/no-unnecessary-type-constraint': 'error',
          'typescript/no-unsafe-declaration-merging': 'error',
          'typescript/no-unsafe-function-type': 'error',
          'typescript/no-wrapper-object-types': 'error',
          'typescript/prefer-as-const': 'error',
          'typescript/prefer-namespace-keyword': 'error',
          'typescript/triple-slash-reference': 'error',
          'typescript/consistent-type-imports': 'error',
        },
        plugins: ['import'],
      },
    ],
    jsPlugins: [
      {
        name: 'vite-plus',
        specifier: 'vite-plus/oxlint-plugin',
      },
    ],
    rules: {
      'vite-plus/prefer-vite-plus-imports': 'error',
    },
  },
  fmt: {
    printWidth: 100,
    singleQuote: true,
    semi: true,
    trailingComma: 'all',
    arrowParens: 'always',
    endOfLine: 'lf',
    sortPackageJson: false,
    ignorePatterns: [
      'node_modules/',
      'dist/',
      'coverage/',
      '*.tsbuildinfo',
      'package-lock.json',
      'graphify-out/',
      'packages/*/test/fixtures/',
      'docs/',
      'README.md',
      'GLOSSARY.md',
      'AGENTS.md',
    ],
  },
});
