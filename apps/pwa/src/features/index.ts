import { cartFeature } from './cart';
import { checkoutFeature } from './checkout';
import { exitPassFeature } from './exit-pass';
import { homeFeature } from './home';
import { landingFeature } from './landing';
import { accessFeature } from './merchant-auth';
import { adminFeature } from './admin';
import { merchantMetricsFeature } from './merchant-metrics';
import { merchantEntryFeature } from './merchant-entry';
import { merchantOnboardingFeature } from './merchant-onboarding';
import { merchantPaymentsFeature } from './merchant-payments';
import { merchantProductsFeature } from './merchant-products';
import { merchantStaffFeature } from './merchant-staff';
import { privacyFeature } from './privacy';
import { mcpFeature } from './mcp';
import { purchaseDetailFeature, purchasesFeature } from './purchases';
import { scannerFeature } from './scanner';
import { staffShellFeature } from './staff/shell';
import { staffVerifyFeature } from './staff/verify-pass';
import { storeEntryFeature } from './store-entry';
import type { FeatureDefinition } from '../app/feature';

/**
 * Every screen of the PWA, in journey order. This registry lives in the feature layer and is
 * imported only by the entry point (`src/main.ts`), so `src/app` never imports `src/features`
 * and a feature can still import the shell (router, event bus, `defineView`) (#185).
 *
 * Adding a screen = a new `features/<name>/` folder plus one line here (import its definition
 * from `./<name>`).
 */
export const FEATURES: readonly FeatureDefinition[] = [
  landingFeature,
  homeFeature,
  privacyFeature,
  mcpFeature,
  accessFeature,
  merchantOnboardingFeature,
  merchantEntryFeature,
  merchantPaymentsFeature,
  merchantMetricsFeature,
  merchantProductsFeature,
  merchantStaffFeature,
  adminFeature,
  storeEntryFeature,
  scannerFeature,
  cartFeature,
  checkoutFeature,
  exitPassFeature,
  purchasesFeature,
  purchaseDetailFeature,
  staffShellFeature,
  staffVerifyFeature,
];
