import { cartFeature } from '../features/cart';
import { checkoutFeature } from '../features/checkout';
import { exitPassFeature } from '../features/exit-pass';
import { homeFeature } from '../features/home';
import { merchantAuthFeature } from '../features/merchant-auth';
import { merchantMetricsFeature } from '../features/merchant-metrics';
import { merchantOnboardingFeature } from '../features/merchant-onboarding';
import { merchantPaymentsFeature } from '../features/merchant-payments';
import { privacyFeature } from '../features/privacy';
import { scannerFeature } from '../features/scanner';
import { staffShellFeature } from '../features/staff/shell';
import { staffVerifyFeature } from '../features/staff/verify-pass';
import { storeEntryFeature } from '../features/store-entry';
import type { FeatureDefinition } from './feature';

/**
 * Every screen of the PWA, in journey order. Adding a screen = a new `features/<name>/` folder
 * plus one line here (import its definition from `../features/<name>`).
 */
export const FEATURES: readonly FeatureDefinition[] = [
  homeFeature,
  privacyFeature,
  merchantAuthFeature,
  merchantOnboardingFeature,
  merchantPaymentsFeature,
  merchantMetricsFeature,
  storeEntryFeature,
  scannerFeature,
  cartFeature,
  checkoutFeature,
  exitPassFeature,
  staffShellFeature,
  staffVerifyFeature,
];
