import { PATHS } from '../../app/paths';
import { defineView, type FeatureDefinition } from '../../app/feature';

/**
 * Screen — the one login (`/entrar`). Every role signs in here with the same email and password;
 * the role stored on the account decides the UI inside (ADR-0020). `/alta/acceso` was the
 * seller-only address and keeps working through the router's legacy redirect.
 */
export const accessFeature: FeatureDefinition = {
  id: 'access',
  path: PATHS.access,
  order: 4,
  access: 'public',
  title: (strings) => strings.access.title,
  load: async () => {
    const [{ MerchantAuthView }] = await Promise.all([
      import('./merchant-auth-view'),
      import('./merchant-auth.css'),
    ]);
    return defineView('at-merchant-auth', MerchantAuthView);
  },
};
