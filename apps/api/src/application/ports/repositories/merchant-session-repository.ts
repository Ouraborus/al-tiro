import type { MerchantSession } from '@al-tiro/domain';

/**
 * Port: merchant sessions, stored by token digest.
 *
 * Expiry is checked by the caller (`MerchantSession.isExpired`), so the repository only stores
 * and returns records: a cleanup job can delete old rows without changing authentication.
 */
export interface MerchantSessionRepository {
  findByTokenHash(tokenHash: string): Promise<MerchantSession | null>;
  save(session: MerchantSession): Promise<void>;
  /** Removes sessions whose expiry is at or before `now`; returns how many were deleted. */
  deleteExpired(now: Date): Promise<number>;
}
