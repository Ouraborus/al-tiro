import { storeId } from '@al-tiro/domain';
import type { StoreProfile } from '../application/ports/store-directory.js';

/**
 * Stores that exist at boot, so the public demo always has something to show. They are
 * demonstration stores, never merchant tenants: a store registered at `/alta` is not listed
 * here and is not created by this module.
 *
 * - `demo`: fictional store, always simulated. The jury can try the whole flow without money.
 * - `katia`: the team's real store. It charges real CoDi into its own account when the
 *   deployment has pey credentials, and falls back to the simulated provider without them.
 */
export const DEMO_STORE: StoreProfile = {
  id: storeId('store-demo'),
  name: 'Súper Al Tiro Demo',
  entryCode: 'demo',
  scaleLabels: 'weight',
  paymentMode: 'demo',
  suspended: false,
};

export const KATIA_STORE: StoreProfile = {
  id: storeId('store-katia'),
  name: 'Tienda de Katia',
  entryCode: 'katia',
  scaleLabels: 'weight',
  paymentMode: 'live',
  suspended: false,
};

/** The seeded stores, in the order the landing page offers them. */
export function fixtureStores(options: { readonly realPayments: boolean }): readonly StoreProfile[] {
  return [
    DEMO_STORE,
    // Without pey credentials a `live` store could not create charges (the resolver answers
    // `store-not-connected`), so the real store joins the simulation instead of breaking.
    options.realPayments ? KATIA_STORE : { ...KATIA_STORE, paymentMode: 'demo' },
  ];
}
