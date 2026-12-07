/**
 * Every string the shopper or staff sees, in Spanish (es-MX), grouped by feature.
 * Rules and glossary: docs/UX_WRITING.md. Never hard-code copy in components; import `esMX`
 * (or `Strings`) from this file only — the namespace modules under `./es-MX/` are an
 * implementation detail of this single public surface (#194).
 */
import { app, errorSystem, shell } from './es-MX/app';
import { home, storeEntry, scanner, cart, checkout, exitPass } from './es-MX/shopper';
import { staff } from './es-MX/staff';
import { merchantAuth, merchantOnboarding, merchantPayments, merchantMetrics } from './es-MX/merchant';
import { privacy } from './es-MX/legal';
import { impact } from './es-MX/impact';

export const esMX = {
  app,
  errorSystem,
  home,
  storeEntry,
  scanner,
  cart,
  checkout,
  exitPass,
  staff,
  merchantAuth,
  merchantOnboarding,
  merchantPayments,
  merchantMetrics,
  privacy,
  impact,
  shell,
} as const;

export type Strings = typeof esMX;
