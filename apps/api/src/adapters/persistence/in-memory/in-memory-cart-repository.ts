import type { Cart, CartId, SessionId } from '@al-tiro/domain';
import type { CartRepository } from '../../../application/ports/repositories/cart-repository.js';
import type { SaveOutcome } from '../../../application/ports/repositories/save-result.js';

export class InMemoryCartRepository implements CartRepository {
  private readonly carts = new Map<CartId, Cart>();

  async findById(id: CartId): Promise<Cart | null> {
    return this.carts.get(id) ?? null;
  }

  async findBySessionId(sessionId: SessionId): Promise<Cart | null> {
    for (const cart of this.carts.values()) {
      if (cart.sessionId === sessionId) return cart;
    }
    return null;
  }

  /** Same version guard as SQLite's conditional upsert (#175). */
  async save(cart: Cart, expectedVersion?: number): Promise<SaveOutcome> {
    const stored = this.carts.get(cart.id);
    if (stored && expectedVersion !== undefined && stored.version !== expectedVersion) return 'stale';
    this.carts.set(cart.id, cart);
    return 'saved';
  }
}
