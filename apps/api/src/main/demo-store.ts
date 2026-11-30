import { storeId } from '@al-tiro/domain';
import type { StoreProfile } from '../application/ports/store-directory.js';

/**
 * Fictional demo store (docs/HACKATHON_CONSTRAINTS.md: no real retailer branding).
 * Entry QR → `/s/demo`. Catalog seed: #12.
 */
export const DEMO_STORE: StoreProfile = {
  id: storeId('store-demo'),
  name: 'Súper Al Tiro Demo',
  entryCode: 'demo',
  cartRules: { maxItems: 10 },
  scaleLabels: 'weight',
};
