import { defineView, type FeatureDefinition } from '../../app/feature';

/**
 * `/panel/productos?tienda=<storeId>`: the seller's catalog (#334). Scan a product's barcode and
 * label it with its real name and price, or change the price of one already loaded.
 */
export const merchantProductsFeature: FeatureDefinition = {
  id: 'merchant-products',
  path: '/panel/productos',
  order: 8,
  access: 'seller',
  audience: 'merchant',
  title: (strings) => strings.merchantProducts.title,
  load: async () => {
    const [{ MerchantProductsView }] = await Promise.all([
      import('./merchant-products-view'),
      import('./merchant-products.css'),
    ]);
    return defineView('at-merchant-products', MerchantProductsView);
  },
};
