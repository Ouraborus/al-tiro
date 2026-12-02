import { storeId, type PaymentMode } from '@al-tiro/domain';
import type { StoreProfile } from '../application/ports/store-directory.js';

/**
 * Fictional demo store (docs/HACKATHON_CONSTRAINTS.md: no real retailer branding).
 * Entry QR → `/s/demo`. Catalog seed: #12.
 */
export const demoStore = (paymentMode: PaymentMode): StoreProfile => ({
  id: storeId('store-demo'),
  name: 'Súper Al Tiro Demo',
  entryCode: 'demo',
  scaleLabels: 'weight',
  paymentMode,
});

/** The fictional demo store, collecting for real (production) or simulated (fake adapters). */
export const DEMO_STORE: StoreProfile = demoStore('live');
