import type {
  Checkout,
  CheckoutId,
  CheckoutNeedsReview,
  CheckoutStatus,
  MerchantId,
  PaymentRequestId,
  SessionId,
  StoreId,
} from '@al-tiro/domain';
import type {
  BuyerPurchaseQuery,
  CheckoutRepository,
  CheckoutSaveResult,
} from '../../../application/ports/repositories/index.js';
import { InMemoryPurchaseData } from './in-memory-purchase-data.js';

/** Checkout states that occupy the session's single active slot (migration 13). */
const ACTIVE: ReadonlySet<CheckoutStatus> = new Set(['created', 'requested', 'paid']);

export class InMemoryCheckoutRepository implements CheckoutRepository {
  constructor(private readonly data = new InMemoryPurchaseData()) {}

  async findById(id: CheckoutId): Promise<Checkout | null> {
    return this.data.checkouts.get(id) ?? null;
  }

  async findByPaymentRequestId(id: PaymentRequestId): Promise<Checkout | null> {
    for (const checkout of this.data.checkouts.values()) {
      if (checkout.paymentRequest?.id === id) return checkout;
    }
    return null;
  }

  async findLatestBySessionId(sessionId: SessionId): Promise<Checkout | null> {
    const ofSession = [...this.data.checkouts.values()].filter((c) => c.sessionId === sessionId);
    return ofSession.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0] ?? null;
  }

  async listRequested(): Promise<readonly Checkout[]> {
    return [...this.data.checkouts.values()]
      .filter((c) => c.status === 'requested')
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  /**
   * Same answer as the SQLite query (#342): only this buyer's `paid` purchases, newest first,
   * with the exclusive `before` cursor and the checkout id as the tie-break.
   */
  async listPaidByBuyer(
    buyerId: MerchantId,
    { before, limit }: BuyerPurchaseQuery,
  ): Promise<readonly Checkout[]> {
    return [...this.data.checkouts.values()]
      .filter(
        (checkout) =>
          checkout.status === 'paid' &&
          checkout.buyerAccountId === buyerId &&
          checkout.payment !== null &&
          (before === undefined || checkout.payment.paidAt.getTime() < before.getTime()),
      )
      .sort(
        (a, b) =>
          (b.payment?.paidAt.getTime() ?? 0) - (a.payment?.paidAt.getTime() ?? 0) || b.id.localeCompare(a.id),
      )
      .slice(0, limit);
  }

  async listExpiredSince(since: Date): Promise<readonly Checkout[]> {
    return [...this.data.checkouts.values()]
      .filter(
        (c) => c.status === 'expired' && (c.paymentRequest?.expiresAt.getTime() ?? 0) >= since.getTime(),
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async findNeedsReview(storeId: StoreId): Promise<readonly Checkout[]> {
    return [...this.data.checkouts.values()]
      .filter((checkout) => checkout.storeId === storeId && checkout.needsReview !== null)
      .sort(
        (a, b) => (a.needsReview?.recordedAt.getTime() ?? 0) - (b.needsReview?.recordedAt.getTime() ?? 0),
      );
  }

  async countNeedsReview(): Promise<number> {
    return [...this.data.checkouts.values()].filter((checkout) => checkout.needsReview !== null).length;
  }

  async markNeedsReview(id: CheckoutId, mark: CheckoutNeedsReview): Promise<void> {
    const stored = this.data.checkouts.get(id);
    if (!stored) return;
    this.data.checkouts.set(
      id,
      stored.markNeedsReview({ reason: mark.reason, outcome: mark.outcome, now: mark.recordedAt }),
    );
  }

  async clearNeedsReview(id: CheckoutId): Promise<void> {
    const stored = this.data.checkouts.get(id);
    if (stored) this.data.checkouts.set(id, stored.clearNeedsReview());
  }

  /**
   * Same guards as the SQLite upsert, so the contract suite proves adapter parity: a stored
   * `paid` checkout is terminal, and a session holds at most one active checkout.
   */
  async save(checkout: Checkout, expectedVersion?: number): Promise<CheckoutSaveResult> {
    const stored = this.data.checkouts.get(checkout.id) ?? null;
    // Same order as the SQLite guard (#175 before #174): a writer on an old version reloads.
    if (stored && expectedVersion !== undefined && stored.version !== expectedVersion) {
      return { saved: false, refusal: 'stale', stored };
    }
    if (stored?.status === 'paid') {
      return { saved: false, refusal: 'paid-is-terminal', stored };
    }
    if (ACTIVE.has(checkout.status)) {
      for (const other of this.data.checkouts.values()) {
        if (other.id === checkout.id || other.sessionId !== checkout.sessionId) continue;
        if (ACTIVE.has(other.status)) {
          return { saved: false, refusal: 'active-checkout-exists', stored };
        }
      }
    }
    this.data.checkouts.set(checkout.id, checkout);
    return { saved: true };
  }

  /**
   * Same rule as SQLite's NOT EXISTS (#105): a checkout referenced by a receipt is skipped, never
   * cascaded; that pair belongs to the receipt sweep. A `paid` checkout is never old-and-unsettled
   * evidence, so it is skipped too.
   */
  async deleteUnpaidBefore(storeId: StoreId, cutoff: Date, limit: number): Promise<number> {
    const withReceipt = new Set([...this.data.receipts.values()].map((receipt) => receipt.checkoutId));
    const expired = [...this.data.checkouts.values()]
      .filter(
        (checkout) =>
          checkout.storeId === storeId &&
          checkout.status !== 'paid' &&
          checkout.createdAt.getTime() < cutoff.getTime() &&
          !withReceipt.has(checkout.id),
      )
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id))
      .slice(0, limit);
    for (const checkout of expired) this.data.checkouts.delete(checkout.id);
    return expired.length;
  }
}
