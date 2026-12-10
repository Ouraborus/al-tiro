/**
 * Every string the shopper or staff sees, in Spanish (es-MX), grouped by feature.
 * Rules and glossary: docs/UX_WRITING.md. Never hard-code copy in components; import `esMX`
 * (or `Strings`) from this file only — the namespace modules under `./es-MX/` are an
 * implementation detail of this single public surface (#194).
 */
import { app, errorSystem, shell } from './es-MX/app';
import { pricing } from './es-MX/pricing';
import { home, storeEntry, scanner, cart, checkout, exitPass, purchases } from './es-MX/shopper';
import { staff } from './es-MX/staff';
import {
  access,
  merchantOnboarding,
  merchantPayments,
  merchantMetrics,
  merchantEntry,
  merchantProducts,
  merchantStaff,
} from './es-MX/merchant';
import { admin } from './es-MX/admin';
import { privacy } from './es-MX/legal';
import { impact } from './es-MX/impact';

export const esMX = {
  app,
  errorSystem,
  pricing,
  home,
  storeEntry,
  scanner,
  cart,
  checkout,
  exitPass,
  purchases,
  staff,
  access,
  merchantOnboarding,
  merchantEntry,
  merchantPayments,
  merchantMetrics,
  merchantProducts,
  merchantStaff,
  admin,
  privacy,
  impact,
  shell,
} as const;

export type Strings = typeof esMX;
