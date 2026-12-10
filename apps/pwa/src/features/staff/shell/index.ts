import { defineView, type FeatureDefinition } from '../../../app/feature';

/**
 * Screen 6 — staff entry (`/staff`) for a reviewer and for the seller who owns the stores (#339):
 * the account session names the stores, then the account lands on the staff home. There is no
 * PIN form (ADR-0020).
 */
export const staffShellFeature: FeatureDefinition = {
  id: 'staff-shell',
  path: '/staff',
  order: 60,
  access: ['reviewer', 'seller'],
  title: (strings) => strings.staff.home.title,
  load: async () => {
    const [{ StaffShellView }] = await Promise.all([
      import('./staff-shell-view'),
      import('./staff-shell.css'),
    ]);
    return defineView('at-staff-shell', StaffShellView);
  },
};
