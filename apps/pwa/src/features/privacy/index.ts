import { defineView, type FeatureDefinition } from '../../app/feature';

/**
 * Privacy notice (`/privacidad`, #118): what Al Tiro keeps about shoppers and merchants today.
 * Static and public; it is also the privacy policy URL of the Google OAuth consent screen.
 */
export const privacyFeature: FeatureDefinition = {
  id: 'privacy',
  path: '/privacidad',
  order: 1,
  title: (strings) => strings.privacy.title,
  load: async () => {
    const [{ PrivacyView }] = await Promise.all([import('./privacy-view'), import('./privacy.css')]);
    return defineView('at-privacy', PrivacyView);
  },
};
