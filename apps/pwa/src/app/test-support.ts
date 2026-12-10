import type { LandingVideoDto, MerchantSessionDto, StoreDirectoryEntryDto } from '@al-tiro/contracts';
import { Barcode, Money, createProduct, productId, storeId } from '@al-tiro/domain';
import { InMemoryShopperApi } from '../services/api/in-memory-shopper-api';
import { InMemoryMerchantApi } from '../services/api/in-memory-merchant-api';
import { InMemoryStaffApi } from '../services/api/in-memory-staff-api';
import { FakeCameraPermission, type CameraAccess } from '../services/camera-permission';
import { InMemoryDemoBank } from '../services/demo-bank';
import { ManualConnectivity } from '../services/connectivity';
import type { BarcodeScanner, ScannerFailure } from '../services/scanner/barcode-scanner';
import { FakeBarcodeScanner } from '../services/scanner/fake-barcode-scanner';
import { FakeQrScanner } from '../services/scanner/fake-qr-scanner';
import { MemoryStore } from '../services/storage/key-value-store';
import type { MerchantApi } from '../services/api/merchant-api';
import type { StaffApi } from '../services/api/staff-api';
import type { GoogleSignIn } from '../services/google-sign-in';
import type { QrScanner } from '../services/scanner/qr-scanner';
import type { AppServices } from './composition-root';
import { createAppServices } from './composition-root';

export interface TestServicesOptions {
  /** Payment mode of the store the in-memory API serves (`demo` by default). */
  readonly paymentMode?: 'live' | 'demo';
  /** The buyer directory the home lists; the store itself by default. */
  readonly storeDirectory?: readonly StoreDirectoryEntryDto[];
  /** The landing videos (#362); empty by default, like a deployment with no media. */
  readonly landingVideos?: readonly LandingVideoDto[];
  readonly staffApi?: StaffApi;
  readonly qr?: QrScanner;
  readonly merchantApi?: MerchantApi;
  readonly googleSignIn?: GoogleSignIn;
  /**
   * A camera adapter to inject instead of the default scripted fake, for tests that need to
   * control when `start()` resolves. Default: `FakeBarcodeScanner`.
   */
  readonly barcodeScanner?: BarcodeScanner;
}
import {
  defineView,
  type FeatureDefinition,
  type FeatureView,
  type RouteAccess,
  type ViewContext,
} from './feature';

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

/** Leche entera 1 L, $26.50, barcode 4006381333931 (same as `@al-tiro/testing`). */
const milk = unwrap(
  createProduct({
    id: productId('p-leche'),
    storeId: storeId('store-demo'),
    name: 'Leche entera 1 L',
    barcode: unwrap(Barcode.parse('4006381333931')),
    pricing: { kind: 'unit', price: Money.of(2_650) },
  }),
);

/**
 * Test support (imported by tests only, never by the app). Services wired with in-memory
 * adapters, for shell and screen tests.
 */
export function testServices(
  online = true,
  cameraAccess: CameraAccess = 'prompt',
  scannerFailure: ScannerFailure | null = null,
  options: TestServicesOptions = {},
) {
  const connectivity = new ManualConnectivity(online);
  const camera = new FakeCameraPermission(cameraAccess);
  const scanner = options.barcodeScanner ?? new FakeBarcodeScanner(scannerFailure);
  const api = new InMemoryShopperApi(
    {
      id: 'store-demo',
      name: 'Súper Al Tiro Demo',
      entryCode: 'demo',
      paymentMode: options.paymentMode ?? 'demo',
      products: [milk],
    },
    undefined,
    options.storeDirectory,
    options.landingVideos,
  );
  const store = new MemoryStore();
  const staffApi = options.staffApi ?? new InMemoryStaffApi();
  const merchantApi = options.merchantApi ?? new InMemoryMerchantApi();
  const staffRecorder = staffApi instanceof InMemoryStaffApi ? staffApi : null;
  const qr = options.qr ?? new FakeQrScanner();
  const fakeQr = qr instanceof FakeQrScanner ? qr : null;
  const services = createAppServices(
    window,
    { apiBaseUrl: '', googleClientId: null },
    {
      api,
      store,
      connectivity,
      camera,
      scanner,
      demoBank: new InMemoryDemoBank(api),
      staffApi,
      merchantApi,
      ...(options.googleSignIn ? { googleSignIn: options.googleSignIn } : {}),
      staffStore: new MemoryStore(),
      qr,
    },
  );
  // `scanner` is the default fake unless a test injected another adapter; the scripted-read tests
  // are the only callers that need the fake's narrower type.
  return {
    services,
    connectivity,
    api,
    store,
    camera,
    scanner: scanner as FakeBarcodeScanner,
    staffApi,
    staffRecorder,
    qr,
    fakeQr,
  };
}

/** A minimal screen that renders its params, for router tests. */
export class ProbeView extends HTMLElement implements FeatureView {
  context: ViewContext | null = null;

  connectedCallback(): void {
    const heading = document.createElement('h1');
    heading.textContent = `probe ${JSON.stringify(this.context?.params ?? {})}`;
    this.replaceChildren(heading);
  }
}

export const probeFeature = (
  id: string,
  path: string,
  order: number,
  tag = `probe-${id}`,
  access?: RouteAccess,
): FeatureDefinition => ({
  id,
  path,
  order,
  ...(access === undefined ? {} : { access }),
  title: () => id,
  load: () => Promise.resolve(defineView(tag, class extends ProbeView {})),
});

/** Credentials the in-memory merchant API answers for. */
export const TEST_MERCHANT = {
  name: 'Katia López',
  email: 'katia@ejemplo.mx',
  password: 'frijoles con pan',
} as const;

/**
 * Creates a merchant through the in-memory adapter and stores its session, i.e. the state a
 * merchant is in right after signing up. Screens that require a session mount after this.
 */
export async function signInTestMerchant(
  merchantApi: InMemoryMerchantApi,
  services: AppServices,
  overrides: Partial<{ name: string; email: string; password: string }> = {},
): Promise<MerchantSessionDto> {
  const result = await merchantApi.signUp({ ...TEST_MERCHANT, ...overrides });
  if (!result.ok) throw new Error(`Could not create the test merchant: ${result.error}`);
  services.merchantSession.save(result.value);
  return result.value;
}
