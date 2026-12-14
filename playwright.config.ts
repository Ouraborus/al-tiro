import { defineConfig, devices } from '@playwright/test';
import { FAKE_CAMERA_FILE } from './e2e/support/fake-camera';

/**
 * End-to-end suite (AGENTS.md §6.4): the built PWA served by `vite preview`, talking to the
 * built API with fake adapters, on a phone-sized Chromium. Run `npm run build` first.
 *
 * The `security-headers` project serves the built PWA **from the API** on a second port, exactly
 * like the single-origin production deploy (`render.yaml`), so the CSP and the rest of the
 * security headers are applied to the real app and its assets (#179).
 */
const PWA_PORT = 4173;
const API_PORT = 3000;
const SECURE_API_PORT = 3001;
/**
 * The live-payments project (product rule after #397) needs its own pair: the default E2E API
 * runs without `LIVE_PAYMENT_STORES`, so no store can reach live mode and a live store does not
 * exist there. This API allows every store live. `ADAPTERS=fake` has no real pey adapter, so a
 * live store's gateway cannot be built: the journey asserts the store never offers a simulated
 * payment and that a charge fails closed instead of falling back to the demo bank. The real CoDi
 * path is covered by the HTTP integration tests (FakePeyServer).
 */
const LIVE_PAYMENTS_API_PORT = 3100;
const LIVE_PAYMENTS_PWA_PORT = 4174;

/**
 * The suite's workers share one client IP and create many accounts, so the production rate limits
 * (#110) would block the sixth sign-up. The limiter itself is proven by the integration tests;
 * here the bucket limits are raised instead of disabled.
 */
const THROTTLE_ENV: Record<string, string> = {
  AUTH_THROTTLE_MERCHANT_SIGN_IN_EMAIL_MAX: '1000',
  AUTH_THROTTLE_MERCHANT_SIGN_IN_IP_MAX: '1000',
  AUTH_THROTTLE_MERCHANT_SIGN_UP_IP_MAX: '1000',
  // Every journey starts a session, so the per-IP shopper buckets (#182) would block a run.
  AUTH_THROTTLE_SHOPPER_SESSION_BURST_MAX: '1000',
  AUTH_THROTTLE_SHOPPER_SESSION_HOURLY_MAX: '1000',
};

/** Reference device of the project: 360×780 (AGENTS.md §4.1). */
const MOBILE = { ...devices['Pixel 5'], viewport: { width: 360, height: 780 } };

/** A fake camera that films a real barcode (e2e/support/fake-camera.ts). */
const REAL_BARCODE_CAMERA = [
  '--use-fake-ui-for-media-stream',
  '--use-fake-device-for-media-stream',
  `--use-file-for-fake-video-capture=${FAKE_CAMERA_FILE}`,
];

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
      name: 'mobile-360',
      testIgnore: [/(\.camera\.spec|security-headers\.spec|live-payments\.spec)\.ts$/, /desktop\//],
      use: {
        ...MOBILE,
        // A fake camera that answers the permission prompt with "allow" (shows a test pattern).
        launchOptions: { args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] },
      },
    },
    {
      name: 'mobile-360-camera',
      testMatch: /\.camera\.spec\.ts$/,
      use: { ...MOBILE, launchOptions: { args: REAL_BARCODE_CAMERA } },
    },
    // Tablet and desktop layouts (#367): only the specs under e2e/desktop/, at an iPad portrait
    // and a laptop window. The phone suite above stays the reference for every journey.
    {
      name: 'tablet',
      testMatch: /desktop\/.*\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 834, height: 1194 }, hasTouch: true },
    },
    {
      name: 'desktop',
      testMatch: /desktop\/.*\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } },
    },
    // The live-store journey (product rule after #397), on its own PWA preview and API (4174/3100).
    {
      name: 'live-payments',
      testMatch: /live-payments\.spec\.ts$/,
      use: { ...MOBILE, baseURL: `http://localhost:${LIVE_PAYMENTS_PWA_PORT}` },
    },
    {
      name: 'security-headers',
      testMatch: /security-headers\.spec\.ts$/,
      use: {
        ...MOBILE,
        baseURL: `http://localhost:${SECURE_API_PORT}`,
        launchOptions: { args: REAL_BARCODE_CAMERA },
      },
    },
  ],
  webServer: [
    {
      command: 'node apps/api/dist/main/server.js',
      // The demo store carries the labelled demonstration week (#108), so the panel spec can open
      // it with the published demo merchant; real e2e merchants never see it.
      env: {
        PORT: String(API_PORT),
        ADAPTERS: 'fake',
        APP_ENV: 'debug',
        SEED_DEMO_SALES: 'true',
        ...THROTTLE_ENV,
      },
      url: `http://localhost:${API_PORT}/health`,
      reuseExistingServer: !process.env['CI'],
    },
    {
      // Single-origin production parity: API + built PWA on one port, with the security headers.
      command: 'node apps/api/dist/main/server.js',
      env: {
        PORT: String(SECURE_API_PORT),
        ADAPTERS: 'fake',
        APP_ENV: 'debug',
        PWA_DIST_PATH: 'apps/pwa/dist',
        ...THROTTLE_ENV,
      },
      url: `http://localhost:${SECURE_API_PORT}/health`,
      reuseExistingServer: !process.env['CI'],
    },
    {
      command: `npm run preview --workspace @al-tiro/pwa -- --port ${PWA_PORT} --strictPort`,
      url: `http://localhost:${PWA_PORT}`,
      reuseExistingServer: !process.env['CI'],
    },
    // The live-payments pair. The API allows every store to reach live mode; without a real pey
    // adapter the live charge cannot complete, which is exactly the fail-closed path the journey
    // asserts (the demo store's simulated flow runs on the same API).
    {
      command: 'node apps/api/dist/main/server.js',
      env: {
        PORT: String(LIVE_PAYMENTS_API_PORT),
        ADAPTERS: 'fake',
        APP_ENV: 'debug',
        SEED_DEMO_SALES: 'true',
        LIVE_PAYMENT_STORES: '*',
        // The simulated account checker answers ACTIVE so the registered store reaches `live`.
        FAKE_ACCOUNT_CODI_STATUS: 'ACTIVE',
        ...THROTTLE_ENV,
      },
      url: `http://localhost:${LIVE_PAYMENTS_API_PORT}/health`,
      reuseExistingServer: !process.env['CI'],
    },
    {
      // --bypass-lock: Vite 8 refuses two previews of the same project (4173 already runs).
      command: `npm run preview --workspace @al-tiro/pwa -- --port ${LIVE_PAYMENTS_PWA_PORT} --strictPort --bypass-lock`,
      env: { API_ORIGIN: `http://localhost:${LIVE_PAYMENTS_API_PORT}` },
      url: `http://localhost:${LIVE_PAYMENTS_PWA_PORT}`,
      reuseExistingServer: !process.env['CI'],
    },
  ],
});
