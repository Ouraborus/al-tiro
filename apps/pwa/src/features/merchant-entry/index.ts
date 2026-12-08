import { defineView, type FeatureDefinition } from '../../app/feature';

/**
 * `/alta/tienda/:storeId/entrada`: the seller's read-only entry QR for one of their stores
 * (ADR-0023). It replaces the old link to the shopper's `/s/:storeCode`, which the role guard
 * now bounces back to `/alta`.
 */
export const merchantEntryFeature: FeatureDefinition = {
  id: 'merchant-entry',
  path: '/alta/tienda/:storeId/entrada',
  order: 6,
  access: 'seller',
  audience: 'merchant',
  title: (strings) => strings.merchantEntry.title,
  load: async () => {
    const [{ MerchantEntryView }] = await Promise.all([
      import('./merchant-entry-view'),
      import('./merchant-entry.css'),
    ]);
    return defineView('at-merchant-entry', MerchantEntryView);
  },
};
