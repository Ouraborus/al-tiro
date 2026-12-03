import {
  Receipt,
  receiptId,
  type Checkout,
  type Clock,
  type IdGenerator,
  type Money,
  type PaymentRequestId,
} from '@al-tiro/domain';
import type { EventPublisher } from '../ports/event-publisher.js';
import type { Logger } from '../ports/logger.js';
import type { OperationCounters } from '../ports/operation-counters.js';
import type { Repositories } from '../ports/repositories/index.js';

/** A payment outcome reported by the provider (webhook) or found by reconciliation. */
export type PaymentOutcome =
  | {
      readonly type: 'paid';
      readonly paymentRequestId: PaymentRequestId;
      readonly amount: Money;
      readonly reference: string | null;
      readonly paidAt: Date;
    }
  | { readonly type: 'expired'; readonly paymentRequestId: PaymentRequestId }
  | { readonly type: 'failed'; readonly paymentRequestId: PaymentRequestId; readonly reason: string };

/**
 * - `applied`: the checkout changed.
 * - `duplicate`: already settled — a repeated webhook, or this writer lost the race to one that
 *   stored the outcome first (e.g. reconciliation vs. the webhook). Nothing to do.
 * - `needs-review`: the provider reports something our state cannot accept (e.g. a different
 *   amount, or the stored checkout is in a state a fresh outcome cannot be reconciled with).
 *   The checkout gets a persisted mark and one `error` line with the stable code
 *   `payment-needs-review`; operations lists it per store (#180). A later accepted outcome clears
 *   the mark. Never silently applied.
 */
export type SettlementResult = 'applied' | 'duplicate' | 'needs-review';

export interface PaymentSettlementDependencies {
  readonly repos: Repositories;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly events: EventPublisher;
  readonly logger: Logger;
  /** Money-path counters (#187): settlements the checkout state cannot accept. */
  readonly counters: OperationCounters;
}

/**
 * Applies a provider outcome to a checkout. The only code path that can mark a checkout paid and
 * issue a receipt. Idempotent: running it twice with the same outcome changes nothing.
 */
export class PaymentSettlement {
  constructor(private readonly deps: PaymentSettlementDependencies) {}

  async apply(checkout: Checkout, outcome: PaymentOutcome): Promise<SettlementResult> {
    return this.settle(checkout, outcome, 1);
  }

  /**
   * Applies the outcome to `checkout`. When the save loses a write-version race (#175) the
   * canonical row is reloaded and the outcome applied once more; a second conflict is reported
   * as `needs-review`/`duplicate`, never overwritten.
   */
  private async settle(
    checkout: Checkout,
    outcome: PaymentOutcome,
    retriesLeft: number,
  ): Promise<SettlementResult> {
    const now = this.deps.clock.now();
    const transition = this.transition(checkout, outcome, now);

    if (!transition.ok) {
      // The money may have moved at the provider while we have no receipt: an error line is not
      // enough, the checkout keeps a queryable mark until a human reconciles it (#180).
      // Metadata-only, so it also sticks on a `paid` checkout the guarded save would refuse.
      await this.deps.repos.checkouts.markNeedsReview(checkout.id, {
        reason: transition.error,
        outcome: outcome.type,
        recordedAt: now,
      });
      this.deps.counters.increment('settlementsNeedsReview');
      this.deps.logger.error('payment needs review', {
        code: 'payment-needs-review',
        storeId: checkout.storeId,
        checkoutId: checkout.id,
        paymentRequestId: outcome.paymentRequestId,
        outcome: outcome.type,
        reason: transition.error,
        status: checkout.status,
      });
      return 'needs-review';
    }

    const { checkout: updated, event } = transition.value;
    if (event) {
      const saved = await this.deps.repos.checkouts.save(updated, checkout.version);
      if (!saved.saved && saved.refusal === 'stale' && retriesLeft > 0) {
        // Another writer moved the checkout since this outcome was read (#175): reload and apply
        // the outcome to the current state instead of overwriting it.
        const fresh = await this.deps.repos.checkouts.findById(checkout.id);
        if (fresh) {
          this.deps.logger.info('payment outcome reloaded after a stale save', {
            checkoutId: checkout.id,
            storeId: checkout.storeId,
            outcome: outcome.type,
          });
          // `paid` is terminal (#174): a stale non-paid outcome that reloads onto a settled
          // payment is the duplicate answer, not a needs-review error.
          if (fresh.status === 'paid' && outcome.type !== 'paid') {
            this.deps.logger.warn('payment outcome lost the write race', {
              checkoutId: checkout.id,
              storeId: checkout.storeId,
              outcome: outcome.type,
              refusal: saved.refusal,
              storedStatus: fresh.status,
            });
            return 'duplicate';
          }
          return this.settle(fresh, outcome, retriesLeft - 1);
        }
      }
      if (!saved.saved) {
        // Another writer settled this checkout first (usually the webhook beating reconciliation).
        // The stored row is canonical: re-read from it, publish no second event and issue no
        // second receipt. A stale `expired` outcome here must never undo the paid state.
        this.deps.logger.warn('payment outcome lost the write race', {
          checkoutId: checkout.id,
          storeId: checkout.storeId,
          outcome: outcome.type,
          refusal: saved.refusal,
          storedStatus: saved.stored?.status ?? null,
        });
        return saved.stored?.status === 'paid' ? 'duplicate' : 'needs-review';
      }
      this.deps.events.publish(event);
    }

    // An accepted outcome resolves a previous mark (corrected/replayed webhook or successful
    // reconciliation). Metadata-only, so it also clears a mark on an already `paid` checkout.
    if (checkout.needsReview !== null) await this.deps.repos.checkouts.clearNeedsReview(checkout.id);

    if (updated.status === 'paid') {
      const issued = await this.ensureReceipt(updated, now);
      await this.completeSession(updated, retriesLeft);
      return event || issued ? 'applied' : 'duplicate';
    }
    if (event && (updated.status === 'expired' || updated.status === 'failed')) {
      await this.reopenCart(updated, retriesLeft);
    }
    return event ? 'applied' : 'duplicate';
  }

  /** The state transition the provider outcome asks for, if the checkout can accept it. */
  private transition(
    checkout: Checkout,
    outcome: PaymentOutcome,
    now: Date,
  ): ReturnType<Checkout['confirmPayment']> {
    if (outcome.type === 'paid') {
      return checkout.confirmPayment(
        {
          paymentRequestId: outcome.paymentRequestId,
          amount: outcome.amount,
          reference: outcome.reference,
          paidAt: outcome.paidAt,
        },
        now,
      );
    }
    if (outcome.type === 'expired') {
      // Provider clocks may run slightly ahead of ours: never expire before the deadline we set.
      const notBefore =
        checkout.paymentRequest && now < checkout.paymentRequest.expiresAt
          ? checkout.paymentRequest.expiresAt
          : now;
      return checkout.expire(notBefore);
    }
    return checkout.fail(outcome.reason, now);
  }

  /** Issues the receipt once per checkout. Returns true when it was issued now. */
  private async ensureReceipt(checkout: Checkout, now: Date): Promise<boolean> {
    if (await this.deps.repos.receipts.findByCheckoutId(checkout.id)) return false;
    const issued = Receipt.issue({ id: receiptId(this.deps.ids.next()), checkout, now });
    if (!issued.ok) return false; // unreachable: the checkout is paid
    // A concurrent delivery may have issued the receipt between the check above and this save:
    // the repository reports `duplicate` instead of throwing, and only the winner publishes.
    if ((await this.deps.repos.receipts.save(issued.value.receipt)) !== 'saved') return false;
    this.deps.events.publish(issued.value.event);
    return true;
  }

  private async completeSession(checkout: Checkout, retriesLeft: number): Promise<void> {
    const session = await this.deps.repos.sessions.findById(checkout.sessionId);
    const completed = session?.complete();
    if (!session || !completed?.ok) return;
    const saved = await this.deps.repos.sessions.save(completed.value, session.version);
    if (saved === 'stale' && retriesLeft > 0) {
      // The session changed under us (#175): reload, complete the fresh one and retry once.
      const fresh = await this.deps.repos.sessions.findById(checkout.sessionId);
      const retry = fresh?.complete();
      if (fresh && retry?.ok) await this.deps.repos.sessions.save(retry.value, fresh.version);
    }
  }

  /** After an expired or failed request the shopper can edit the cart and try again. */
  private async reopenCart(checkout: Checkout, retriesLeft: number): Promise<void> {
    const cart = await this.deps.repos.carts.findById(checkout.cartId);
    if (cart?.status !== 'locked') return;
    const saved = await this.deps.repos.carts.save(cart.unlock(), cart.version);
    if (saved === 'stale' && retriesLeft > 0) {
      // A concurrent cart edit won (#175): reload, unlock the fresh cart and retry once.
      const fresh = await this.deps.repos.carts.findById(checkout.cartId);
      if (fresh?.status === 'locked') {
        await this.deps.repos.carts.save(fresh.unlock(), fresh.version);
      }
    }
  }
}
