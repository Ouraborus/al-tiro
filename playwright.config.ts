import { defineConfig, devices } from '@playwright/test';
import { FAKE_CAMERA_FILE } from './e2e/support/fake-camera';

/**
 * End-to-end suite (AGENTS.md §6.4): the built PWA served by `vite preview`, talking to the
 * built API with fake adapters, on a phone-sized Chromium. Run `npm run build` first.
 */
const PWA_PORT = 4173;
const API_PORT = 3000;

export default defineConfig({
  testDir: 'e2e',
  globalSetup: './e2e/global-setup.ts',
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
      testIgnore: /\.camera\.spec\.ts$/,
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 360, height: 780 },
        // A fake camera that answers the permission prompt with "allow" (shows a test pattern).
        launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
      },
    },
    {
      // Same phone, but the camera films a real barcode (e2e/support/fake-camera.ts).
      name: 'mobile-360-camera',
      testMatch: /\.camera\.spec\.ts$/,
      use: {
        ...devices['Pixel 5'],
        viewport: { width: 360, height: 780 },
        launchOptions: {
          args: [
            '--use-fake-ui-for-media-stream',
            '--use-fake-device-for-media-stream',
            `--use-file-for-fake-video-capture=${FAKE_CAMERA_FILE}`,
          ],
        },
      },
    },
  ],
  webServer: [
    {
      command: 'node apps/api/dist/main/server.js',
      env: {
        PORT: String(API_PORT),
        ADAPTERS: 'fake',
        // The suite's workers share one client IP and create many accounts, so the production
        // rate limits (#110) would block the sixth sign-up. The limiter itself is proven by the
        // integration tests; here the bucket limits are raised instead of disabled.
        AUTH_THROTTLE_MERCHANT_SIGN_IN_EMAIL_MAX: '1000',
        AUTH_THROTTLE_MERCHANT_SIGN_IN_IP_MAX: '1000',
        AUTH_THROTTLE_MERCHANT_SIGN_UP_IP_MAX: '1000',
        AUTH_THROTTLE_STAFF_SIGN_IN_IP_MAX: '1000',
        AUTH_THROTTLE_STAFF_SIGN_IN_STORE_MAX: '1000',
        // Every journey starts a session, so the per-IP shopper buckets (#182) would block a run.
        AUTH_THROTTLE_SHOPPER_SESSION_BURST_MAX: '1000',
        AUTH_THROTTLE_SHOPPER_SESSION_HOURLY_MAX: '1000',
      },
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
