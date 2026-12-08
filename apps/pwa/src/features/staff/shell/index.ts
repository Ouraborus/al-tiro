import { defineView, type FeatureDefinition } from '../../../app/feature';

/** Screen 6 — staff entry (`/staff`): sign in with the store PIN, then the staff home. */
export const staffShellFeature: FeatureDefinition = {
  id: 'staff-shell',
  path: '/staff',
  order: 60,
  access: 'reviewer',
  title: (strings) => strings.staff.signIn.title,
  load: async () => {
    const [{ StaffShellView }] = await Promise.all([
      import('./staff-shell-view'),
      import('./staff-shell.css'),
    ]);
    return defineView('at-staff-shell', StaffShellView);
  },
};
