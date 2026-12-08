import { defineView, type FeatureDefinition } from '../../app/feature';

/**
 * `/admin`: the platform's read-only overview for an admin account (ADR-0020) — every store with
 * its owner and numbers over the API's window, the platform totals and the account count per role.
 */
export const adminFeature: FeatureDefinition = {
  id: 'admin',
  path: '/admin',
  order: 5,
  access: 'admin',
  title: (strings) => strings.admin.title,
  load: async () => {
    const [{ AdminView }] = await Promise.all([import('./admin-view'), import('./admin.css')]);
    return defineView('at-admin', AdminView);
  },
};
