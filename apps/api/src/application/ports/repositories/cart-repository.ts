import type { Cart, CartId, SessionId } from '@al-tiro/domain';

/** Port: carts. A shopping session has at most one cart. */
export interface CartRepository {
  findById(id: CartId): Promise<Cart | null>;
  findBySessionId(sessionId: SessionId): Promise<Cart | null>;
  /**
   * Inserts or replaces by id. Known gap (#175): the whole snapshot is written with no version
   * check, so two concurrent read-modify-write edits can lose one. Closing it needs versioned
   * saves; `apps/api/test/application/use-cases/shopper-cart-race.test.ts` documents the gap
   * until then.
   */
  save(cart: Cart): Promise<void>;
}
