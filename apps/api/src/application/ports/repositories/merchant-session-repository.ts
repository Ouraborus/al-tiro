import type { MerchantId, MerchantSession } from '@al-tiro/domain';
import type { SaveOutcome } from './save-result.js';

/**
 * Port: merchant sessions, stored by token digest.
 *
 * Expiry is checked by the caller (`MerchantSession.isExpired`), so the repository only stores
 * and returns records: a cleanup job can delete old rows without changing authentication.
 */
export interface MerchantSessionRepository {
  findByTokenHash(tokenHash: string): Promise<MerchantSession | null>;
  /**
   * Inserts or replaces by token digest, guarded by the session's write version (#175). A
   * merchant session is immutable today, so the version is always 0; the guard is here for
   * parity with the other snapshots and future session state.
   */
  save(session: MerchantSession, expectedVersion?: number): Promise<SaveOutcome>;
  /**
   * Revokes one session by its token digest (sign-out, #116). Idempotent: deleting a session
   * that does not exist, or deleting it twice, resolves without an error. The caller has
   * already hashed the presented token, so a raw token never reaches persistence.
   */
  deleteByTokenHash(tokenHash: string): Promise<void>;
  /**
   * Revokes every session of one account (#336): removing a reviewer signs it out on the **next
   * request**, without needing the token. Idempotent.
   */
  deleteByMerchantId(merchantId: MerchantId): Promise<void>;
  /** Removes sessions whose expiry is at or before `now`; returns how many were deleted. */
  deleteExpired(now: Date): Promise<number>;
}
