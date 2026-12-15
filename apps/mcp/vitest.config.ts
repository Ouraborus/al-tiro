import { defaultServerConditions } from 'vite';
import { defineConfig } from 'vitest/config';

// Workspace packages (@al-tiro/*) resolve to their TypeScript sources and are processed by Vite,
// matching the root vitest.config.ts. Running `npm test --workspace @al-tiro/mcp` uses this file.
const conditions = ['source', ...defaultServerConditions];
const workspace = [/^@al-tiro\//];
const shared = {
  resolve: { conditions },
  ssr: { resolve: { conditions, externalConditions: conditions }, noExternal: workspace },
};

export default defineConfig({
  ...shared,
  test: {
    name: 'mcp',
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
