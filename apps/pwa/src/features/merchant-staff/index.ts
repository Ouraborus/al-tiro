import { defineView, type FeatureDefinition } from '../../app/feature';

/**
 * `/alta/equipo` (#338): the seller's review staff. Lists the reviewers with the stores they may
 * verify in and their exit checks in the audit window; adding a reviewer creates the account with
 * a temporary password the screen shows once. Seller-only, like every `/alta` store screen.
 */
export const merchantStaffFeature: FeatureDefinition = {
  id: 'merchant-staff',
  path: '/alta/equipo',
  order: 8,
  access: 'seller',
  audience: 'merchant',
  title: (strings) => strings.merchantStaff.title,
  load: async () => {
    const [{ MerchantStaffView }] = await Promise.all([
      import('./merchant-staff-view'),
      import('./merchant-staff.css'),
    ]);
    return defineView('at-merchant-staff', MerchantStaffView);
  },
};
