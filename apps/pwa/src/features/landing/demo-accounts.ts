/**
 * The demo accounts published for the judges (#362). Kept in one constant so the list is easy to
 * remove after the hackathon: `HACKATHON(#31)`.
 *
 * These credentials are intentionally public (`docs/OPERATIONS.md`, `README.md`); the store they
 * open is the fictional `demo` fixture and its payments are simulated. The source of truth for the
 * accounts is the deployment seed (`apps/api/src/main/seed/demo-sales.ts`).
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
