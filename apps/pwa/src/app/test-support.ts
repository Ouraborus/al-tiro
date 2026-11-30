import { Barcode, Money, createProduct, productId, storeId } from '@al-tiro/domain';
import { InMemoryShopperApi } from '../services/api/in-memory-shopper-api';
import { FakeCameraPermission, type CameraAccess } from '../services/camera-permission';
import { ManualConnectivity } from '../services/connectivity';
import { MemoryStore } from '../services/storage/key-value-store';
import { createAppServices } from './composition-root';
import { defineView, type FeatureDefinition, type FeatureView, type ViewContext } from './feature';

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
export function testServices(online = true, cameraAccess: CameraAccess = 'prompt') {
  const connectivity = new ManualConnectivity(online);
  const camera = new FakeCameraPermission(cameraAccess);
  const api = new InMemoryShopperApi({
    id: 'store-demo',
    name: 'Súper Al Tiro Demo',
    entryCode: 'demo',
    products: [milk],
  });
  const store = new MemoryStore();
  const services = createAppServices(window, { apiBaseUrl: '' }, { api, store, connectivity, camera });
  return { services, connectivity, api, store, camera };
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
): FeatureDefinition => ({
  id,
  path,
  order,
  title: () => id,
  load: () => Promise.resolve(defineView(tag, class extends ProbeView {})),
});
