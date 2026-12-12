import { HttpShopperApi } from '../services/api/http-shopper-api';
import type { ShopperApi } from '../services/api/shopper-api';
import { HttpAdminApi, type AdminApi } from '../services/api/admin-api';
import { HttpMerchantApi, type MerchantApi } from '../services/api/merchant-api';
import { HttpStaffApi, type StaffApi } from '../services/api/staff-api';
import { BrowserCameraPermission, type CameraPermission } from '../services/camera-permission';
import { BrowserConnectivity, type Connectivity } from '../services/connectivity';
import { HttpDemoBank, type DemoBank } from '../services/demo-bank';
import { FakeGoogleSignIn, GoogleIdentitySignIn, type GoogleSignIn } from '../services/google-sign-in';
import { DemoNoticePreference } from '../services/demo-notice-preference';
import { MerchantSessionStore } from '../services/merchant-session';
import { MerchantStoreRecord } from '../services/merchant-store-record';
import { Preferences } from '../services/preferences';
import type { BarcodeScanner } from '../services/scanner/barcode-scanner';
import { CameraBarcodeScanner } from '../services/scanner/camera-barcode-scanner';
import { CameraQrScanner } from '../services/scanner/camera-qr-scanner';
import type { QrScanner } from '../services/scanner/qr-scanner';
import { ScanQueue } from '../services/scan-queue';
import { ShopperSessionStore } from '../services/shopper-session-store';
import { StaffSessionStore } from '../services/staff-session';
import { LocalStorageStore, type KeyValueStore } from '../services/storage/key-value-store';
import { DemoAccountsPreference } from './demo-accounts-preference';
import { EventBus } from './event-bus';
import { InstallController } from './install';

export interface AppConfig {
  /** API origin. Empty: same origin as the PWA (Vite proxies `/v1` in development). */
  readonly apiBaseUrl: string;
  /**
   * Public Google OAuth client id (`VITE_GOOGLE_CLIENT_ID`, trimmed). `null` when the build has
   * none: `/alta/acceso` then shows the email form only and the API disables the provider
   * (ADR-0012). It is public by design: no client secret ever reaches the bundle.
   */
  readonly googleClientId: string | null;
}

/** Everything screens may use. Built once, here and only here (AGENTS.md §2.5). */
export interface AppServices {
  readonly api: ShopperApi;
  /** Staff side of the API: a separate credential, never the shopper's session. */
  readonly staffApi: StaffApi;
  /** Merchant onboarding: the only port that creates stores and connects payment accounts. */
  readonly merchantApi: MerchantApi;
  /** Read-only platform overview for the admin role (ADR-0020). */
  readonly adminApi: AdminApi;
  /** Google sign-in for merchants (#117): the official button and the ID token, behind a port. */
  readonly googleSignIn: GoogleSignIn;
  /** The merchant's session hint (merchant, expiry), kept on the device. Never the credential:
   *  that is the API's HttpOnly session cookie (ADR-0011). */
  readonly merchantSession: MerchantSessionStore;
  /** The last store this device created, so `/alta` keeps its QR and connect step after a reload. */
  readonly merchantStoreRecord: MerchantStoreRecord;
  readonly staffSession: StaffSessionStore;
  readonly session: ShopperSessionStore;
  readonly scans: ScanQueue;
  readonly connectivity: Connectivity;
  readonly camera: CameraPermission;
  readonly scanner: BarcodeScanner;
  /** Rear camera reading QR codes (staff verify the exit pass with it). */
  readonly qr: QrScanner;
  readonly preferences: Preferences;
  /** Answers CoDi requests in demo mode (simulated provider only). */
  readonly demoBank: DemoBank;
  /** Whether the demo-mode notice is collapsed, for this browsing session only (#213). */
  readonly demoNotice: DemoNoticePreference;
  /** Whether the login's demo accounts card is collapsed, for this session only (#383, #399). */
  readonly demoAccountsPreference: DemoAccountsPreference;
  readonly bus: EventBus;
  readonly install: InstallController;
}

/** Adapters that can be swapped (tests, demos). Anything omitted gets the browser default. */
export interface AdapterOverrides {
  readonly api?: ShopperApi;
  readonly staffApi?: StaffApi;
  readonly merchantApi?: MerchantApi;
  readonly adminApi?: AdminApi;
  readonly googleSignIn?: GoogleSignIn;
  readonly staffStore?: KeyValueStore;
  readonly qr?: QrScanner;
  readonly store?: KeyValueStore;
  readonly connectivity?: Connectivity;
  readonly camera?: CameraPermission;
  readonly scanner?: BarcodeScanner;
  readonly demoBank?: DemoBank;
  readonly now?: () => Date;
}

export function readConfig(env: Readonly<Record<string, unknown>>): AppConfig {
  const base = env['VITE_API_BASE_URL'];
  const google = env['VITE_GOOGLE_CLIENT_ID'];
  const googleClientId = typeof google === 'string' ? google.trim() : '';
  return {
    apiBaseUrl: typeof base === 'string' ? base.replace(/\/+$/, '') : '',
    googleClientId: googleClientId.length > 0 ? googleClientId : null,
  };
}

export function createAppServices(
  win: Window,
  config: AppConfig,
  overrides: AdapterOverrides = {},
): AppServices {
  const now = overrides.now ?? (() => new Date());
  const api = overrides.api ?? new HttpShopperApi({ baseUrl: config.apiBaseUrl });
  const staffApi = overrides.staffApi ?? new HttpStaffApi({ baseUrl: config.apiBaseUrl });
  const merchantApi = overrides.merchantApi ?? new HttpMerchantApi({ baseUrl: config.apiBaseUrl });
  const adminApi = overrides.adminApi ?? new HttpAdminApi({ baseUrl: config.apiBaseUrl });
  // Without a client id the feature is off (ADR-0012): the fake stays available=false, so the
  // account screen renders exactly as before Google sign-in existed.
  const googleSignIn =
    overrides.googleSignIn ??
    (config.googleClientId === null
      ? new FakeGoogleSignIn({ available: false })
      : new GoogleIdentitySignIn({ clientId: config.googleClientId }));
  const store = overrides.store ?? LocalStorageStore.fromWindow(win);
  const staffStore = overrides.staffStore ?? LocalStorageStore.fromSession(win);
  const connectivity = overrides.connectivity ?? new BrowserConnectivity(win);
  const bus = new EventBus();
  // Built before `scans` so a dead visit the queue discovers clears the right session (#195).
  const merchantSession = new MerchantSessionStore(store, now);
  const merchantStoreRecord = new MerchantStoreRecord(store);
  const shopperSession = new ShopperSessionStore(store, now);
  const scans = new ScanQueue({
    api,
    store,
    connectivity,
    now,
    // The API said the visit is over: forget it, so the next entry starts a fresh session. A paid
    // visit is only completed: it keeps its session id, which is the receipt's only credential
    // (#292). Only an explicit action (sign out, a new purchase) clears a paid visit.
    onSessionEnded: (sessionId) => shopperSession.clearIfUnpaid(sessionId),
  });

  return {
    api,
    staffApi,
    merchantApi,
    adminApi,
    googleSignIn,
    merchantSession,
    merchantStoreRecord,
    staffSession: new StaffSessionStore(staffStore),
    session: shopperSession,
    scans,
    connectivity,
    camera: overrides.camera ?? new BrowserCameraPermission(win.navigator),
    scanner: overrides.scanner ?? new CameraBarcodeScanner(win),
    qr: overrides.qr ?? new CameraQrScanner(win),
    preferences: new Preferences(store),
    demoBank: overrides.demoBank ?? new HttpDemoBank(config.apiBaseUrl),
    // Session-scoped on purpose: a collapsed notice comes back on the next visit.
    demoNotice: new DemoNoticePreference(staffStore),
    // Same session pattern: a collapse of the demo accounts card lasts for this visit only (#399).
    demoAccountsPreference: new DemoAccountsPreference(staffStore),
    bus,
    install: new InstallController(win, bus),
  };
}
