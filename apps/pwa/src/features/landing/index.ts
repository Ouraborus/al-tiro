import type { FeatureDefinition } from '../../app/feature';
import { defineView } from '../../app/feature';
import { PATHS } from '../../app/paths';

/**
 * Public presentation screen (`/`, #362): what Al Tiro is, the project videos, the demo accounts
 * and the "Inicio" button into the platform. It is the first screen a visitor sees and it never
 * redirects a signed-in account, so anyone can come back to it.
 */
export const landingFeature: FeatureDefinition = {
  id: 'landing',
  path: PATHS.landing,
  order: -10,
  access: 'public',
  title: (strings) => strings.landing.title,
  load: async () => {
    const [{ LandingView }] = await Promise.all([
      import('./landing-view'),
      import('./landing.css'),
      import('./landing-test-guide.css'),
    ]);
    return defineView('at-landing', LandingView);
  },
};
