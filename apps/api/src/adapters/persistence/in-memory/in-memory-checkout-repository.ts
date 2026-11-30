import type { Checkout, CheckoutId } from '@al-tiro/domain';
import type { CheckoutRepository } from '../../../application/ports/repositories/checkout-repository.js';

export class InMemoryCheckoutRepository implements CheckoutRepository {
  private readonly checkouts = new Map<CheckoutId, Checkout>();

  async findById(id: CheckoutId): Promise<Checkout | null> {
    return this.checkouts.get(id) ?? null;
  }

  async save(checkout: Checkout): Promise<void> {
    this.checkouts.set(checkout.id, checkout);
  }
}
