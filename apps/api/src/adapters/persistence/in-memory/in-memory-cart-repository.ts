import type { Cart, CartId, SessionId } from '@al-tiro/domain';
import type { CartRepository } from '../../../application/ports/repositories/cart-repository.js';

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

  async save(cart: Cart): Promise<void> {
    this.carts.set(cart.id, cart);
  }
}
