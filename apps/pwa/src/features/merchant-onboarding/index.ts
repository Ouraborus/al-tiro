import { defineView, type FeatureDefinition } from '../../app/feature';

/** Screen 8 — merchant onboarding (`/alta`): register a store and print its entry QR. */
export const merchantOnboardingFeature: FeatureDefinition = {
  id: 'merchant-onboarding',
  path: '/alta',
  order: 5,
  access: 'seller',
  audience: 'merchant',
  title: (strings) => strings.merchantOnboarding.title,
  load: async () => {
    const [{ MerchantOnboardingView }] = await Promise.all([
      import('./merchant-onboarding-view'),
      import('./merchant-onboarding.css'),
    ]);
    return defineView('at-merchant-onboarding', MerchantOnboardingView);
  },
};
