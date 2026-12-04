import type { Cart, CartId, SessionId, StoreId } from '@al-tiro/domain';
import type { SaveOutcome } from './save-result.js';

/** Port: carts. A shopping session has at most one cart. */
export interface CartRepository {
  findById(id: CartId): Promise<Cart | null>;
  findBySessionId(sessionId: SessionId): Promise<Cart | null>;
  /**
   * Inserts or replaces by id, guarded by the aggregate's write version (#175).
   *
   * Pass the `cart.version` the caller loaded. The adapter writes only when the stored row still
   * has that version and rejects with `stale` otherwise ("read-your-write or conflict"), so two
   * read-modify-write edits can never lose one. Omitting `expectedVersion` is the legacy
   * unversioned write and is only allowed outside the money path during the migration.
   */
  save(cart: Cart, expectedVersion?: number): Promise<SaveOutcome>;
  /**
   * Deletes up to `limit` carts of one store whose session expired before `cutoff`, and returns
   * how many rows went (#105). A cart has no clock of its own: its retention is its session's
   * expiry, so this runs before the session sweep and the session row still dates the cart.
   */
  deleteExpiredBefore(storeId: StoreId, cutoff: Date, limit: number): Promise<number>;
}
