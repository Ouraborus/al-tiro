/**
 * What a signed-in account is allowed to do (ADR-0020). One account has exactly one role, so the
 * role is part of the account itself and the session never has to ask a second system.
 *
 * - `buyer`: shops in a store (scan, cart, CoDi payment, receipt).
 * - `seller`: owns stores, manages catalog, payments and the sales dashboard.
 * - `reviewer`: verifies exit passes at the counter of one store.
 * - `admin`: reads the platform-wide picture (every store and its numbers), never changes it.
 *
 * The list is ordered from the widest audience to the narrowest so screens can group it without
 * a second table. A role is never inferred from an email or an environment list: it is stored.
 */
export const ACCOUNT_ROLES = ['buyer', 'seller', 'reviewer', 'admin'] as const;

export type AccountRole = (typeof ACCOUNT_ROLES)[number];

/** The roles a person may choose when creating their own account. */
export const SELF_SIGNUP_ROLES = ['buyer', 'seller'] as const;

export type SelfSignupRole = (typeof SELF_SIGNUP_ROLES)[number];

export function isAccountRole(value: unknown): value is AccountRole {
  return typeof value === 'string' && (ACCOUNT_ROLES as readonly string[]).includes(value);
}

export function isSelfSignupRole(value: unknown): value is SelfSignupRole {
  return typeof value === 'string' && (SELF_SIGNUP_ROLES as readonly string[]).includes(value);
}

/** Only a reviewer needs a store to verify at; every other role is store-independent. */
export function roleRequiresStore(role: AccountRole): boolean {
  return role === 'reviewer';
}
