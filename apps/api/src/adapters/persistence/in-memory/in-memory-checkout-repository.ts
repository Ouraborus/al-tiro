import type { Checkout, CheckoutId, CheckoutStatus, PaymentRequestId, SessionId } from '@al-tiro/domain';
import type {
  CheckoutRepository,
  CheckoutSaveResult,
} from '../../../application/ports/repositories/index.js';

/** Checkout states that occupy the session's single active slot (migration 13). */
const ACTIVE: ReadonlySet<CheckoutStatus> = new Set(['created', 'requested', 'paid']);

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

  /**
   * Same guards as the SQLite upsert, so the contract suite proves adapter parity: a stored
   * `paid` checkout is terminal, and a session holds at most one active checkout.
   */
  async save(checkout: Checkout): Promise<CheckoutSaveResult> {
    const stored = this.checkouts.get(checkout.id) ?? null;
    if (stored?.status === 'paid') {
      return { saved: false, refusal: 'paid-is-terminal', stored };
    }
    if (ACTIVE.has(checkout.status)) {
      for (const other of this.checkouts.values()) {
        if (other.id === checkout.id || other.sessionId !== checkout.sessionId) continue;
        if (ACTIVE.has(other.status)) {
          return { saved: false, refusal: 'active-checkout-exists', stored };
        }
      }
    }
    this.checkouts.set(checkout.id, checkout);
    return { saved: true };
  }
}
