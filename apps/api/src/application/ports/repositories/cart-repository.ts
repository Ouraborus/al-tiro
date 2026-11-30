import type { Cart, CartId, SessionId } from '@al-tiro/domain';

/** Port: carts. A shopping session has at most one cart. */
export interface CartRepository {
  findById(id: CartId): Promise<Cart | null>;
  findBySessionId(sessionId: SessionId): Promise<Cart | null>;
  /** Inserts or replaces by id. */
  save(cart: Cart): Promise<void>;
}
