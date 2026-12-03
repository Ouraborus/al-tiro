import type { CheckoutStatus, Clock, SessionId, StoreId, CheckoutId } from '@al-tiro/domain';
import type { CheckoutRepository } from '../../ports/repositories/checkout-repository.js';

/** One checkout the provider reported an outcome for that the state machine could not accept. */
export interface NeedsReviewPayment {
  readonly checkoutId: CheckoutId;
  readonly sessionId: SessionId;
  /** Integer centavos, like every amount in the system. */
  readonly totalCentavos: number;
  /** The checkout's own status; `needs-review` is metadata on top of it, not a state. */
  readonly checkoutStatus: CheckoutStatus;
  /** What the provider reported: `paid`, `expired` or `failed`. */
  readonly outcome: 'paid' | 'expired' | 'failed';
  /** Stable machine reason (`CheckoutError`) the outcome was rejected with. */
  readonly reason: string;
  readonly detectedAt: Date;
  /** Whole minutes since detection, computed from the injected clock. */
  readonly ageMinutes: number;
}

export interface NeedsReviewPayments {
  readonly storeId: StoreId;
  readonly count: number;
  readonly payments: readonly NeedsReviewPayment[];
}

export interface ListNeedsReviewPaymentsDependencies {
  readonly checkouts: CheckoutRepository;
  readonly clock: Clock;
}

/**
 * The operations read behind a rejected settlement (#180): which of this store's checkouts are
 * waiting for a human, oldest first. Contains no provider payload and no shopper data: ids,
 * integer centavos, the checkout status, the rejection reason and its age only.
 */
export class ListNeedsReviewPayments {
  constructor(private readonly deps: ListNeedsReviewPaymentsDependencies) {}

  async execute(storeId: StoreId): Promise<NeedsReviewPayments> {
    const now = this.deps.clock.now().getTime();
    const checkouts = await this.deps.checkouts.findNeedsReview(storeId);
    const payments: NeedsReviewPayment[] = [];
    for (const checkout of checkouts) {
      const mark = checkout.needsReview;
      // The repository only returns marked checkouts; skip keeps the loop total anyway.
      if (mark === null) continue;
      payments.push({
        checkoutId: checkout.id,
        sessionId: checkout.sessionId,
        totalCentavos: checkout.amount.centavos,
        checkoutStatus: checkout.status,
        outcome: mark.outcome,
        reason: mark.reason,
        detectedAt: mark.recordedAt,
        ageMinutes: Math.max(0, Math.floor((now - mark.recordedAt.getTime()) / 60_000)),
      });
    }
    return { storeId, count: payments.length, payments };
  }
}
