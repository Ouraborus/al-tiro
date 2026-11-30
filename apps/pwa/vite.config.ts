import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  resolve: {
    // Resolve workspace packages (@al-tiro/*) to their TypeScript sources during development.
    conditions: ['source', ...defaultClientConditions],
  },
  server: {
    host: true, // reachable from a phone on the same network
    port: 5173,
  },
  build: {
    target: 'baseline-widely-available',
    sourcemap: true,
  },
});
