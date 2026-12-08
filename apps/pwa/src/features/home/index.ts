import { defineView, type FeatureDefinition } from '../../app/feature';

/** Landing page — where a shopper without an open store starts, and where the demo stores are. */
export const homeFeature: FeatureDefinition = {
  id: 'home',
  path: '/',
  order: 0,
  access: 'buyer',
  title: (strings) => strings.home.title,
  load: async () => {
    const [{ HomeView }] = await Promise.all([import('./home-view'), import('./home.css')]);
    return defineView('at-home', HomeView);
  },
};
