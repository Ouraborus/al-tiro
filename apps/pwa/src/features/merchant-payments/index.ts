import { defineView, type FeatureDefinition } from '../../app/feature';

/**
 * `/alta` step 2 (`/alta/pagos/:storeId`): paste Al Tiro's webhook URL into pey, hand over the
 * merchant's own key and signing secret once, and follow the CoDi activation until it goes live.
 */
export const merchantPaymentsFeature: FeatureDefinition = {
  id: 'merchant-payments',
  path: '/alta/pagos/:storeId',
  order: 6,
  access: 'seller',
  audience: 'merchant',
  title: (strings) => strings.merchantPayments.title,
  load: async () => {
    const [{ MerchantPaymentsView }] = await Promise.all([
      import('./merchant-payments-view'),
      import('./merchant-payments.css'),
    ]);
    return defineView('at-merchant-payments', MerchantPaymentsView);
  },
};
