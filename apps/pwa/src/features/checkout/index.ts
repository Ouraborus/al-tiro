import { defineView, type FeatureDefinition } from '../../app/feature';

/** Screen 4 — paying with CoDi. */
export const checkoutFeature: FeatureDefinition = {
  id: 'checkout',
  path: '/pagar',
  order: 40,
  access: 'buyer',
  audience: 'shopper',
  title: (strings) => strings.checkout.title,
  load: async () => {
    const [{ CheckoutScreen }] = await Promise.all([import('./checkout-view'), import('./checkout.css')]);
    return defineView('at-checkout', CheckoutScreen);
  },
};
