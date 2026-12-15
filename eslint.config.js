// @ts-check
import js from '@eslint/js';
import boundaries from 'eslint-plugin-boundaries';
import prettier from 'eslint-config-prettier';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

/**
 * Architecture map (docs/ARCHITECTURE.md). Every source file belongs to exactly one element type.
 * Import rules between element types are enforced by `boundaries/dependencies` below.
 */
const elements = [
  { type: 'domain', pattern: 'packages/domain' },
  { type: 'contracts', pattern: 'packages/contracts' },
  { type: 'testing', pattern: 'packages/testing' },

  { type: 'api-application', pattern: 'apps/api/src/application' },
  { type: 'api-adapter', pattern: 'apps/api/src/adapters/*', capture: ['adapter'] },
  { type: 'api-main', pattern: 'apps/api/src/main' },
  { type: 'api-test', pattern: 'apps/api/test' },

  { type: 'mcp', pattern: 'apps/mcp/src' },

  { type: 'pwa-app', pattern: 'apps/pwa/src/app' },
  { type: 'pwa-feature', pattern: 'apps/pwa/src/features/*', capture: ['feature'] },
  { type: 'pwa-ui', pattern: 'apps/pwa/src/ui' },
  { type: 'pwa-services', pattern: 'apps/pwa/src/services' },
  { type: 'pwa-i18n', pattern: 'apps/pwa/src/i18n' },
  { type: 'pwa-dev', pattern: 'apps/pwa/dev' },

  { type: 'architecture-test', pattern: 'tests' },
  { type: 'e2e', pattern: 'e2e' },
];

/** Shorthand: allow `from` to import any of `to` element types. */
const allow = (from, to, message) => ({
  from: { element: { type: from } },
  allow: { to: { element: { types: to } } },
  ...(message ? { message } : {}),
});

const policies = [
  // Tests anywhere may use the shared test toolkit (builders, doubles, contract suites).
  { from: { file: { categories: 'test' } }, allow: { to: { element: { types: ['testing'] } } } },

  // Core packages
  allow('domain', ['domain']),
  allow('contracts', ['contracts']),
  allow('testing', ['testing', 'domain', 'contracts', 'api-application']),

  // API — hexagonal: application never sees adapters; adapters never see each other's internals
  allow('api-application', ['api-application', 'domain', 'contracts']),
  {
    from: { element: { type: 'api-adapter' } },
    allow: {
      to: [
        { element: { type: 'api-adapter', captured: { adapter: '{{ from.element.captured.adapter }}' } } },
        { element: { types: ['api-application', 'domain', 'contracts'] } },
      ],
    },
  },
  allow('api-main', ['api-main', 'api-adapter', 'api-application', 'domain', 'contracts']),
  allow('api-test', [
    'api-test',
    'api-main',
    'api-adapter',
    'api-application',
    'domain',
    'contracts',
    'testing',
  ]),

  // MCP is a client of the public API and the shared domain/contracts; phase 1 modules are pure.
  allow('mcp', ['mcp', 'domain', 'contracts']),

  // PWA — a feature only imports itself plus shared layers, never another feature. The app shell
  // never imports a feature: the entry point imports the registry and starts the shell (#185).
  // `src/main.ts` and `features/index.ts` are single files, so they are file categories.
  {
    from: { file: { categories: 'pwa-main' } },
    allow: {
      to: [
        { file: { categories: 'pwa-features' } },
        {
          element: {
            types: ['pwa-app', 'pwa-feature', 'pwa-ui', 'pwa-services', 'pwa-i18n', 'domain', 'contracts'],
          },
        },
      ],
    },
  },
  {
    from: { file: { categories: 'pwa-features' } },
    allow: {
      to: [
        { element: { type: 'pwa-feature' } },
        { element: { types: ['pwa-app', 'pwa-ui', 'pwa-services', 'pwa-i18n', 'domain', 'contracts'] } },
      ],
    },
  },
  {
    from: { element: { type: 'pwa-feature' } },
    allow: {
      to: [
        { element: { type: 'pwa-feature', captured: { feature: '{{ from.element.captured.feature }}' } } },
        { element: { types: ['pwa-app', 'pwa-ui', 'pwa-services', 'pwa-i18n', 'domain', 'contracts'] } },
      ],
    },
  },
  allow('pwa-app', ['pwa-app', 'pwa-ui', 'pwa-services', 'pwa-i18n', 'domain', 'contracts']),
  allow('pwa-ui', ['pwa-ui']),
  allow('pwa-services', ['pwa-services', 'domain', 'contracts']),
  allow('pwa-i18n', ['pwa-i18n']),
  allow('pwa-dev', ['pwa-dev', 'pwa-ui']),

  allow('architecture-test', ['architecture-test']),
  // E2E specs drive the built app through a browser; they import nothing from the source.
  allow('e2e', ['e2e']),
];

export default defineConfig([
  globalIgnores(['**/dist/**', '**/coverage/**', '**/node_modules/**', 'tests/architecture/fixtures/**']),

  js.configs.recommended,
  ...tseslint.configs.strict,
  ...tseslint.configs.stylistic,

  {
    files: ['**/*.ts'],
    plugins: { boundaries },
    settings: {
      'boundaries/elements': elements,
      'boundaries/files': [
        { pattern: '**/*.test.ts', category: 'test' },
        { pattern: 'apps/pwa/src/main.ts', category: 'pwa-main' },
        { pattern: 'apps/pwa/src/features/index.ts', category: 'pwa-features' },
      ],
      'import/resolver': {
        typescript: {
          conditionNames: ['source', 'types', 'import', 'node', 'default'],
          project: [
            'tsconfig.tests.json',
            'e2e/tsconfig.json',
            'apps/*/tsconfig.json',
            'packages/*/tsconfig.json',
          ],
          noWarnOnMultipleProjects: true,
        },
      },
    },
    rules: {
      'boundaries/dependencies': [2, { default: 'disallow', policies }],
      'boundaries/no-unknown-files': 2,
      '@typescript-eslint/consistent-type-imports': 'error',
    },
  },

  // Readability ceiling for application code (#184): a function that grows past these limits is
  // hard to review and usually hides two responsibilities. Tests are exempt: a table-driven test
  // is allowed to be long. The documented exceptions list is intentionally tiny and inline
  // (`eslint-disable-next-line` with the reason); it should shrink, never grow:
  //   - `RotatePaymentAccount.execute` (apps/api/src/application/use-cases/merchant/
  //     rotate-payment-account.ts): complexity 26, six provider/rollback branches kept together
  //     until the account-lifecycle use cases get their own split.
  // `composeApp` left this list when it became a thin table of contents over `main/wiring/` (#184).
  {
    files: ['apps/*/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      complexity: ['error', 25],
      'max-lines-per-function': [
        'error',
        { max: 140, skipBlankLines: true, skipComments: true, IIFEs: true },
      ],
    },
  },

  // The domain is pure: no third-party or Node.js imports, only relative ones.
  {
    files: ['packages/domain/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!\\.{1,2}/)',
              message:
                'packages/domain must stay dependency-free (AGENTS.md §2.1). Inject capabilities through ports.',
            },
          ],
        },
      ],
    },
  },

  // One exception (ADR-0014): `Money` does its decimal arithmetic with decimal.js, a pure math
  // library with no I/O. Only `money.ts` may import it, and nothing else outside the domain.
  {
    files: ['packages/domain/src/money/money.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              regex: '^(?!\\.{1,2}/|decimal\\.js$)',
              message:
                'packages/domain may only depend on decimal.js, and only in money.ts (ADR-0014, AGENTS.md §2.1).',
            },
          ],
        },
      ],
    },
  },
  // Everywhere else (other packages, apps, tests, e2e), decimal.js and its subpaths are off limits.
  // Domain sources are covered by the dependency-free rule above, which bans every bare import.
  {
    files: [
      'apps/**/*.ts',
      'packages/contracts/**/*.ts',
      'packages/testing/**/*.ts',
      'packages/domain/src/**/*.test.ts',
      'tests/**/*.ts',
      'e2e/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['decimal.js', 'decimal.js/*'],
              message: 'Use Money (packages/domain), never decimal.js directly (ADR-0014).',
            },
          ],
        },
      ],
    },
  },

  // Config files and scripts sit outside the architecture map.
  {
    files: ['*.config.ts', '*.config.js', 'apps/*/vite.config.ts', 'apps/*/vitest.config.ts', 'scripts/**'],
    languageOptions: { globals: globals.node },
    rules: { 'boundaries/no-unknown-files': 0, 'boundaries/dependencies': 0 },
  },

  // Evidence tooling is a Node program that also runs browser code inside Playwright's
  // `page.evaluate`, so it needs both global sets. It is not part of the app architecture.
  {
    files: ['docs/evidence/**/*.mjs'],
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: { 'boundaries/no-unknown-files': 0, 'boundaries/dependencies': 0 },
  },

  prettier,
]);
