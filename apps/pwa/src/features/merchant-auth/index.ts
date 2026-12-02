import { defineView, type FeatureDefinition } from '../../app/feature';

/**
 * Screen — merchant account (`/alta/acceso`): create an account or sign in. The only way into
 * `/alta`: stores belong to a merchant, so every call after this carries the merchant's session.
 */
export const merchantAuthFeature: FeatureDefinition = {
  id: 'merchant-auth',
  path: '/alta/acceso',
  order: 4,
  title: (strings) => strings.merchantAuth.title,
  load: async () => {
    const [{ MerchantAuthView }] = await Promise.all([
      import('./merchant-auth-view'),
      import('./merchant-auth.css'),
    ]);
    return defineView('at-merchant-auth', MerchantAuthView);
  },
};
