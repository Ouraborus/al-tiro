/**
 * The demo accounts published for the judges (#362, #383). Kept in one constant so the list is
 * easy to remove after the hackathon: `HACKATHON(#31)`.
 *
 * These credentials are intentionally public (`docs/OPERATIONS.md`, `README.md`); the store they
 * open is the fictional `demo` fixture and its payments are simulated. The source of truth for the
 * accounts is the deployment seed (`apps/api/src/main/seed/demo-sales.ts`).
 *
 * Living in `src/app` lets both the public landing and the one login share one list without a
 * feature importing another feature's internals (AGENTS.md §4.3).
 */

/** HACKATHON(#31): remove the demo account list after Hackatón México 2026. */
export const DEMO_PASSWORD = 'al-tiro-demo';

export type DemoAccountRole = 'buyer' | 'seller' | 'reviewer' | 'admin';

export interface DemoAccount {
  readonly role: DemoAccountRole;
  readonly email: string;
}

export const DEMO_ACCOUNTS: readonly DemoAccount[] = [
  { role: 'buyer', email: 'comprador@al-tiro.mx' },
  { role: 'seller', email: 'demo@al-tiro.mx' },
  { role: 'reviewer', email: 'revisor@al-tiro.mx' },
  { role: 'admin', email: 'admin@al-tiro.mx' },
];

/**
 * The card starts collapsed on phones and expanded from 48rem. The login screen uses the visitor's
 * stored choice when there is one; otherwise this width default decides (#383).
 */
export function defaultDemoAccountsCollapsed(win: Pick<Window, 'matchMedia'> = window): boolean {
  try {
    return !win.matchMedia('(min-width: 48rem)').matches;
  } catch {
    // No matchMedia (an old embedded webview): the phone-first default is the safe one.
    return true;
  }
}
