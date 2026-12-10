import { defineView, type FeatureDefinition } from '../../app/feature';
import { PATHS } from '../../app/paths';

/**
 * The buyer's paid purchases (#343): the list (`/compras`) and one purchase
 * (`/compras/:checkoutId`). Both live in this folder because they share the service, the copy
 * namespace and the row shape; only the list is a destination of its own.
 *
 * Position 55 keeps the history after the exit pass in the journey order, so opening it from the
 * cart slides forward and opening the detail slides forward again.
 */
export const purchasesFeature: FeatureDefinition = {
  id: 'purchases',
  path: PATHS.purchases,
  order: 55,
  access: 'buyer',
  audience: 'shopper',
  title: (strings) => strings.purchases.title,
  load: async () => {
    const [{ PurchasesView }] = await Promise.all([import('./purchases-view'), import('./purchases.css')]);
    return defineView('at-purchases', PurchasesView);
  },
};

export const purchaseDetailFeature: FeatureDefinition = {
  id: 'purchase-detail',
  path: '/compras/:checkoutId',
  order: 56,
  access: 'buyer',
  audience: 'shopper',
  title: (strings) => strings.purchases.detail.title,
  load: async () => {
    const [{ PurchaseDetailView }] = await Promise.all([
      import('./purchase-detail-view'),
      import('./purchases.css'),
    ]);
    return defineView('at-purchase-detail', PurchaseDetailView);
  },
};
