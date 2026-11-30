import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end suite (AGENTS.md §6.4): the built PWA served by `vite preview`, talking to the
 * built API with fake adapters, on a phone-sized Chromium. Run `npm run build` first.
 */
const PWA_PORT = 4173;
const API_PORT = 3000;

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  forbidOnly: !!process.env['CI'],
  retries: process.env['CI'] ? 1 : 0,
  reporter: process.env['CI'] ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PWA_PORT}`,
    trace: 'retain-on-failure',
    locale: 'es-MX',
    timezoneId: 'America/Mexico_City',
  },
  projects: [
    {
      // Reference device of the project: 360×780 (AGENTS.md §4.1).
      name: 'mobile-360',
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 360, height: 780 },
        // A fake camera that answers the permission prompt with "allow", for the scan flow.
        launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
      },
    },
  ],
  webServer: [
    {
      command: 'node apps/api/dist/main/server.js',
      env: { PORT: String(API_PORT), ADAPTERS: 'fake' },
      url: `http://localhost:${API_PORT}/health`,
      reuseExistingServer: !process.env['CI'],
    },
    {
      command: `npm run preview --workspace @al-tiro/pwa -- --port ${PWA_PORT} --strictPort`,
      url: `http://localhost:${PWA_PORT}`,
      reuseExistingServer: !process.env['CI'],
    },
  ],
});
