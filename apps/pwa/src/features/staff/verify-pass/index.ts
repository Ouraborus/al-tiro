import { defineView, type FeatureDefinition } from '../../../app/feature';

/** Screen 7 — staff verification (`/staff/verificar`): scan the receipt, show the verdict. */
export const staffVerifyFeature: FeatureDefinition = {
  id: 'staff-verify-pass',
  path: '/staff/verificar',
  order: 61,
  access: 'reviewer',
  title: (strings) => strings.staff.verify.title,
  load: async () => {
    const [{ VerifyPassView }] = await Promise.all([
      import('./verify-pass-view'),
      import('./verify-pass.css'),
    ]);
    return defineView('at-staff-verify-pass', VerifyPassView);
  },
};
