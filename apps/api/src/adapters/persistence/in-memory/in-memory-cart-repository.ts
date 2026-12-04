import type { Cart, CartId, SessionId, StoreId } from '@al-tiro/domain';
import type { CartRepository } from '../../../application/ports/repositories/cart-repository.js';
import type { SaveOutcome } from '../../../application/ports/repositories/save-result.js';
import { InMemoryPurchaseData } from './in-memory-purchase-data.js';

export class InMemoryCartRepository implements CartRepository {
  constructor(private readonly data = new InMemoryPurchaseData()) {}

  async findById(id: CartId): Promise<Cart | null> {
    return this.data.carts.get(id) ?? null;
  }

  async findBySessionId(sessionId: SessionId): Promise<Cart | null> {
    for (const cart of this.data.carts.values()) {
      if (cart.sessionId === sessionId) return cart;
    }
    return null;
  }

  /** Same version guard as SQLite's conditional upsert (#175). */
  async save(cart: Cart, expectedVersion?: number): Promise<SaveOutcome> {
    const stored = this.data.carts.get(cart.id);
    if (stored && expectedVersion !== undefined && stored.version !== expectedVersion) return 'stale';
    this.data.carts.set(cart.id, cart);
    return 'saved';
  }

  /**
   * Same semantics as the SQLite JOIN (#105): a cart's age is the expiry of its session, so a cart
   * whose session is missing or still inside the window survives.
   */
  async deleteExpiredBefore(storeId: StoreId, cutoff: Date, limit: number): Promise<number> {
    const expired = [...this.data.carts.values()]
      .flatMap((cart) => {
        if (cart.storeId !== storeId) return [];
        const session = this.data.sessions.get(cart.sessionId);
        if (session === undefined || session.expiresAt.getTime() >= cutoff.getTime()) return [];
        return [{ cart, expiresAt: session.expiresAt }];
      })
      .sort((a, b) => a.expiresAt.getTime() - b.expiresAt.getTime() || a.cart.id.localeCompare(b.cart.id))
      .slice(0, limit);
    for (const { cart } of expired) this.data.carts.delete(cart.id);
    return expired.length;
  }
}
