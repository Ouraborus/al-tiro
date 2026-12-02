import type { Merchant } from '@al-tiro/domain';

/**
 * Port: resolves a merchant bearer credential to the merchant that owns it.
 *
 * Separate from `StaffAuthenticator` on purpose: staff credentials are per store and configured
 * from the environment, merchant sessions are opaque database records with an expiry. They must
 * never be interchangeable (a staff token cannot reach merchant routes, and vice versa).
 *
 * Contract: a missing, unknown or expired credential answers `null`, never an exception.
 */
export interface MerchantAuthenticator {
  authenticate(credential: string): Promise<Merchant | null>;
}
