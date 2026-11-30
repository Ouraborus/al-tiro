import type { SessionId, ShoppingSession } from '@al-tiro/domain';

/** Port: shopping sessions. */
export interface SessionRepository {
  findById(id: SessionId): Promise<ShoppingSession | null>;
  /** Inserts or replaces by id. */
  save(session: ShoppingSession): Promise<void>;
}
