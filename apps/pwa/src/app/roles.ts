import type { AccountRoleDto } from '@al-tiro/contracts';
import { PATHS } from './paths';

/**
 * Where each role lands after signing in, and the only place the mapping lives (ADR-0020). The
 * router also uses it when a signed-in account opens a screen of another role, so a seller never
 * falls into a shopper screen by typing an address.
 */
export const ROLE_HOME: Readonly<Record<AccountRoleDto, string>> = {
  buyer: PATHS.home,
  seller: PATHS.merchantOnboarding,
  reviewer: PATHS.staff,
  admin: PATHS.admin,
};

export function roleHome(role: AccountRoleDto): string {
  return ROLE_HOME[role];
}

/** The role as a value, for stored hints written by an older app version. */
export function isAccountRole(value: unknown): value is AccountRoleDto {
  return value === 'buyer' || value === 'seller' || value === 'reviewer' || value === 'admin';
}
