import type { Checkout, CheckoutId, PaymentRequestId, SessionId } from '@al-tiro/domain';
import type { CheckoutRepository } from '../../../application/ports/repositories/checkout-repository.js';

export class InMemoryCheckoutRepository implements CheckoutRepository {
  private readonly checkouts = new Map<CheckoutId, Checkout>();

  async findById(id: CheckoutId): Promise<Checkout | null> {
    return this.checkouts.get(id) ?? null;
  }

  async findByPaymentRequestId(id: PaymentRequestId): Promise<Checkout | null> {
    for (const checkout of this.checkouts.values()) {
      if (checkout.paymentRequest?.id === id) return checkout;
    }
    return null;
  }

  async findLatestBySessionId(sessionId: SessionId): Promise<Checkout | null> {
    const ofSession = [...this.checkouts.values()].filter((c) => c.sessionId === sessionId);
    return ofSession.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;
  }

  async listRequested(): Promise<readonly Checkout[]> {
    return [...this.checkouts.values()]
      .filter((c) => c.status === 'requested')
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async listExpiredSince(since: Date): Promise<readonly Checkout[]> {
    return [...this.checkouts.values()]
      .filter(
        (c) => c.status === 'expired' && (c.paymentRequest?.expiresAt.getTime() ?? 0) >= since.getTime(),
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async save(checkout: Checkout): Promise<void> {
    this.checkouts.set(checkout.id, checkout);
  }
}
