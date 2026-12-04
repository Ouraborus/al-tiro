import type { SessionId, ShoppingSession, StoreId } from '@al-tiro/domain';
import type { SaveOutcome } from './save-result.js';

/** Port: shopping sessions. */
export interface SessionRepository {
  findById(id: SessionId): Promise<ShoppingSession | null>;
  /**
   * Inserts or replaces by id, guarded by the session's write version (#175). Pass the
   * `session.version` that was loaded; a mismatch is reported as `stale` and nothing is written.
   */
  save(session: ShoppingSession, expectedVersion?: number): Promise<SaveOutcome>;
  /**
   * Deletes up to `limit` sessions of one store whose expiry is before `cutoff`, oldest first,
   * and returns how many rows went (#105). Store-scoped so a purge for one store never touches
   * another's rows, and bounded so the single SQLite writer is released between batches. A cart
   * is swept before its session, so the session row is still there to date the cart.
   */
  deleteExpiredBefore(storeId: StoreId, cutoff: Date, limit: number): Promise<number>;
}
