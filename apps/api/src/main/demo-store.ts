import { storeId } from '@al-tiro/domain';
import type { StoreProfile } from '../application/ports/store-directory.js';

/**
 * The store that exists at boot, so the public demo always has something to show. It is a
 * demonstration store, never a merchant tenant: a store registered at `/alta` is not listed here
 * and is not created by this module.
 *
 * - `demo`: fictional store, always simulated. The jury can try the whole flow without money.
 *
 * The team's real store is not a fixture any more (#340): it is registered through the app at
 * `/alta`, like any merchant's, and then named in `LIVE_PAYMENT_STORES` so it may charge for real.
 */
export const DEMO_STORE: StoreProfile = {
  id: storeId('store-demo'),
  name: 'Súper Al Tiro Demo',
  entryCode: 'demo',
  scaleLabels: 'weight',
  paymentMode: 'demo',
  suspended: false,
};

/** The seeded stores, in the order the landing page offers them: the demo store only. */
export function fixtureStores(): readonly StoreProfile[] {
  return [DEMO_STORE];
}
