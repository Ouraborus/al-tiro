import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

// Workspace packages (@al-tiro/*) resolve to their TypeScript sources and are processed by Vite
// (not externalized), so tests never need a build and coverage maps to the real source files.
const conditions = ['source', ...defaultServerConditions];
const workspace = [/^@al-tiro\//];
const shared = {
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: conditions }, noExternal: workspace },
};

export default defineConfig({
  test: {
    passWithNoTests: true,
    coverage: {
      provider: 'v8',
      include: ['packages/*/src/**', 'apps/*/src/**'],
      exclude: [
        '**/*.test.ts',
        '**/*.md',
        '**/index.ts',
        'apps/api/src/main/server.ts',
        'apps/pwa/src/main.ts',
      ],
      reporter: ['text', 'html', 'json-summary'],
      thresholds: {
        // AGENTS.md §6: the business core is held to a high bar.
        'packages/domain/src/**': { lines: 90, branches: 90, functions: 90, statements: 90 },
        // Per-layer floors (#186). The money path and the adapters that persist it can no
        // longer regress silently: a drop below these numbers fails `npm run test:coverage`.
        // These are a ratchet, not a target: current coverage is higher (API application
        // ~94 % statements / ~87 % branches, API adapters ~94 % / ~88 %, contracts ~100 % /
        // ~96 %), so raise a value when the suite rises instead of letting it stagnate.
        'apps/api/src/application/**': { lines: 85, branches: 80, functions: 85, statements: 85 },
        'apps/api/src/adapters/**': { lines: 85, branches: 80, functions: 85, statements: 85 },
        'packages/contracts/src/**': { lines: 85, branches: 80, functions: 85, statements: 85 },
      },
    },
    projects: [
      {
        ...shared,
        test: {
          name: 'unit',
          environment: 'node',
          include: [
            'packages/*/src/**/*.test.ts',
            'apps/api/src/**/*.test.ts',
            'apps/api/test/contracts/**/*.test.ts',
            'apps/api/test/application/**/*.test.ts',
            'apps/api/test/adapters/**/*.test.ts',
            'apps/mcp/src/**/*.test.ts',
          ],
        },
      },
      {
        ...shared,
        test: {
          name: 'pwa',
          environment: 'happy-dom',
          include: ['apps/pwa/src/**/*.test.ts'],
        },
      },
      {
        ...shared,
        test: {
          name: 'integration',
          environment: 'node',
          include: ['apps/api/test/integration/**/*.test.ts'],
        },
      },
      {
        ...shared,
        test: {
          name: 'architecture',
          environment: 'node',
          include: ['tests/architecture/**/*.test.ts'],
          testTimeout: 30_000,
        },
      },
    ],
  },
});
