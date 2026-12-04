import type { SessionId, ShoppingSession } from '@al-tiro/domain';
import type { SaveOutcome } from './save-result.js';

/** Port: shopping sessions. */
export interface SessionRepository {
  findById(id: SessionId): Promise<ShoppingSession | null>;
  /**
   * Inserts or replaces by id, guarded by the session's write version (#175). Pass the
   * `session.version` that was loaded; a mismatch is reported as `stale` and nothing is written.
   */
  save(session: ShoppingSession, expectedVersion?: number): Promise<SaveOutcome>;
}
