import { defineView, type FeatureDefinition } from '../../app/feature';

/** Screen 3 — reviewing the cart before paying. */
export const cartFeature: FeatureDefinition = {
  id: 'cart',
  path: '/carrito',
  order: 30,
  access: 'buyer',
  audience: 'shopper',
  title: (strings) => strings.cart.title,
  load: async () => {
    const [{ CartView }] = await Promise.all([import('./cart-view'), import('./cart.css')]);
    return defineView('at-cart', CartView);
  },
};
