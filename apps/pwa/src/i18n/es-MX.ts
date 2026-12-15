/**
 * Every string the shopper or staff sees, in Spanish (es-MX), grouped by feature.
 * Rules and glossary: docs/UX_WRITING.md. Never hard-code copy in components; import `esMX`
 * (or `Strings`) from this file only — the namespace modules under `./es-MX/` are an
 * implementation detail of this single public surface (#194).
 */
import { app, demoAccounts, errorSystem, shell } from './es-MX/app';
import { pricing } from './es-MX/pricing';
import { home, storeEntry, scanner, cart, checkout, exitPass, purchases } from './es-MX/shopper';
import { landing } from './es-MX/landing';
import { market } from './es-MX/market';
import { testGuide } from './es-MX/test-guide';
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
import { mcp } from './es-MX/mcp';

export const esMX = {
  app,
  demoAccounts,
  errorSystem,
  pricing,
  landing,
  market,
  testGuide,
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
  mcp,
  shell,
} as const;

export type Strings = typeof esMX;
