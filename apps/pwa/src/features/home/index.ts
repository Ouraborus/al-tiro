import { defineView, type FeatureDefinition } from '../../app/feature';
import { PATHS } from '../../app/paths';

/** Buyer home (`/tiendas`) — where a shopper without an open store starts and finds the stores. */
export const homeFeature: FeatureDefinition = {
  id: 'home',
  path: PATHS.home,
  order: 0,
  access: 'buyer',
  title: (strings) => strings.home.title,
  load: async () => {
    const [{ HomeView }] = await Promise.all([import('./home-view'), import('./home.css')]);
    return defineView('at-home', HomeView);
  },
};
