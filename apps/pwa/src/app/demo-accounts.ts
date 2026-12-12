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
import { PATHS } from './paths';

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
 * The login opens the card expanded at every width (#399): the four accounts are in the page flow
 * as soon as `/entrar` loads, on the phone that is the reference device, too. Only the visitor's
 * own choice, stored for the session, folds it back to the chip (#383).
 */
export const DEMO_ACCOUNTS_OPEN_BY_DEFAULT = true;

/**
 * The landing's "Probar la demo" action opens the login with the accounts expanded even when this
 * visitor collapsed them earlier (#399). The flag is internal to the PWA: a query parameter keeps
 * the address shareable, reloadable and safe for the back button, and leaves the normal `/entrar`
 * behaviour untouched for everyone else.
 */
export const DEMO_ACCOUNTS_OPEN_QUERY = 'cuentas';
export const DEMO_ACCOUNTS_OPEN_VALUE = 'abiertas';

/** `/entrar?cuentas=abiertas`: the one login with the demo accounts card expanded. */
export const DEMO_ACCOUNTS_OPEN_HREF = `${PATHS.access}?${DEMO_ACCOUNTS_OPEN_QUERY}=${DEMO_ACCOUNTS_OPEN_VALUE}`;
