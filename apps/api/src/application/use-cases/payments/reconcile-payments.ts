import type { Checkout, Clock, PaymentRequestId } from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { OperationCounters } from '../../ports/operation-counters.js';
import type { PaymentGatewayResolver } from '../../ports/payment-gateway-resolver.js';
import type { Repositories } from '../../ports/repositories/index.js';
import type {
  PaymentSettlement,
  PaymentOutcome,
  SettlementResult,
} from '../../services/payment-settlement.js';

export interface ReconcilePaymentsDependencies {
  readonly repos: Repositories;
  readonly gateways: PaymentGatewayResolver;
  readonly settlement: PaymentSettlement;
  readonly clock: Clock;
  readonly logger: Logger;
  /**
   * Upper bound for one sweep (#176). Provider calls are sequential, so an unbounded sweep can take
   * minutes on a backlog; a bounded one keeps each run short and lets a new sweep start clean.
   * Defaults to {@link DEFAULT_MAX_CHECKOUTS_PER_RUN}.
   */
  readonly maxCheckoutsPerRun?: number;
  /** Money-path counters (#187): sweeps run and sweeps that failed. */
  readonly counters: OperationCounters;
}

/** Only checkouts that have waited at least this long are polled (webhooks usually win). */
export const RECONCILE_AFTER_MS = 20_000;

/**
 * How long we keep asking the provider about a request that already expired. A shopper can pay
 * seconds before the deadline and the webhook can arrive late or be lost; the money moved, so the
 * sale must still settle.
 */
export const LATE_PAYMENT_GRACE_MS = 30 * 60_000;

/**
 * How many checkouts one sweep may poll. At 15 s between sweeps this keeps a healthy instance
 * close to the interval even when the provider is slow; the scheduler's overlap guard (#176)
 * covers the rest, and the oldest pending checkouts are always covered first.
 */
export const DEFAULT_MAX_CHECKOUTS_PER_RUN = 50;

/** What one sweep did; also the structured line it logs, one per sweep. */
export interface ReconciliationCounts {
  /** Checkouts considered in this sweep (before any per-checkout skip). Bounded by the limit. */
  readonly checked: number;
  /** Checkouts whose state changed (settlement `applied`). */
  readonly applied: number;
  /** Provider answers the checkout state cannot accept; a human must look (never applied). */
  readonly needsReview: number;
  /** Provider status calls that errored; retried by the next sweep. */
  readonly failed: number;
  readonly durationMs: number;
}

/**
 * Safety net for late or lost webhooks: asks the provider for the status of checkouts still
 * waiting, and applies the same settlement as the webhook would. Expired checkouts are polled
 * for a grace window too, so a late confirmation becomes a `paid` checkout instead of a lost sale.
 *
 * One sweep is bounded (#176) and oldest-first, but split fairly between checkouts before and
 * past their deadline (#295): see `selectCandidates`. Sweeps never overlap on one instance:
 * `server.ts` schedules this through `startRecurring`.
 */
export class ReconcilePayments {
  constructor(private readonly deps: ReconcilePaymentsDependencies) {}

  async execute(): Promise<ReconciliationCounts> {
    this.deps.counters.increment('reconciliationsRun');
    try {
      return await this.sweep();
    } catch (error) {
      // The scheduler logs and retries; the counter keeps an incident visible between retries.
      this.deps.counters.increment('reconciliationsFailed');
      throw error;
    }
  }

  private async sweep(): Promise<ReconciliationCounts> {
    const startedAt = this.deps.clock.now().getTime();
    const now = startedAt;
    const waiting = (await this.deps.repos.checkouts.listRequested()).filter(
      (c) => now - c.createdAt.getTime() >= RECONCILE_AFTER_MS,
    );
    const late = await this.deps.repos.checkouts.listExpiredSince(new Date(now - LATE_PAYMENT_GRACE_MS));
    // The two repositories already answer oldest-first; merging them keeps that order across both
    // queues before the fair split and the per-run cap are applied.
    const candidates = [...waiting, ...late].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
    const checkouts = this.selectCandidates(candidates, now);

    let applied = 0;
    let needsReview = 0;
    let failed = 0;
    for (const checkout of checkouts) {
      const result = await this.reconcileCheckout(checkout, now);
      if (result === 'applied') applied += 1;
      else if (result === 'needs-review') needsReview += 1;
      else if (result === 'failed') failed += 1;
    }

    const counts: ReconciliationCounts = {
      checked: checkouts.length,
      applied,
      needsReview,
      failed,
      durationMs: this.deps.clock.now().getTime() - startedAt,
    };
    // One structured line per sweep, ids only (#176). Operators read the trend, not the rows.
    this.deps.logger.info('reconciliation run finished', { ...counts });
    return counts;
  }

  /**
   * Applies whatever the provider says about one listed checkout, or nothing.
   *
   * `failed` means the status call itself errored (retried next sweep); `skipped` means the
   * checkout is not actionable yet or the provider reports it pending.
   */
  private async reconcileCheckout(
    checkout: Checkout,
    now: number,
  ): Promise<SettlementResult | 'failed' | 'skipped'> {
    const request = checkout.paymentRequest;
    if (!request) return 'skipped';
    const pastDeadline = now >= request.expiresAt.getTime();
    // The checkout's immutable mode chooses the gateway (#397): a simulated checkout is polled
    // through the simulated provider, never through the live store's pey account.
    const gateway = await this.deps.gateways.forCheckout(checkout);
    if (!gateway.ok) {
      // No gateway to ask (suspended store, or credentials rebuilt away): a requested checkout
      // past its deadline can never be confirmed here, so expire it instead of leaving it
      // `requested` and its cart locked (#295).
      return checkout.status === 'requested' && pastDeadline
        ? this.expireStranded(checkout, request.id, 'provider-unavailable')
        : 'skipped';
    }

    // Built from the persisted checkout, never from gateway memory: after a restart or on another
    // instance the adapter must still be able to answer (#290).
    const status = await gateway.value.getStatus({
      paymentRequestId: request.id,
      checkoutId: checkout.id,
      amount: checkout.amount,
      channel: request.channel,
    });
    if (!status.ok) {
      // `not-found` past the deadline is the restart case: the checkout survives in SQLite, the
      // provider's memory does not. Expire it; before the deadline today's retry stands (#295).
      if (status.error === 'not-found' && checkout.status === 'requested' && pastDeadline) {
        return this.expireStranded(checkout, request.id, 'not-found');
      }
      this.deps.logger.warn('reconciliation status failed', {
        checkoutId: checkout.id,
        error: status.error,
      });
      return 'failed';
    }
    const snapshot = status.value;
    const outcome: PaymentOutcome | null =
      snapshot.status === 'paid'
        ? {
            type: 'paid',
            paymentRequestId: request.id,
            amount: snapshot.amount,
            reference: snapshot.reference,
            paidAt: snapshot.paidAt ?? this.deps.clock.now(),
          }
        : checkout.status === 'expired'
          ? // Already settled as expired: only a payment can change it now.
            null
          : snapshot.status === 'expired' || (snapshot.status === 'pending' && pastDeadline)
            ? { type: 'expired', paymentRequestId: request.id }
            : snapshot.status === 'failed'
              ? { type: 'failed', paymentRequestId: request.id, reason: 'reported-by-provider' }
              : null;
    if (outcome === null) return 'skipped';
    // The snapshot above is what this sweep listed; `PaymentSettlement` reloads and retries
    // once if the write-version moved meanwhile (#175).
    if (outcome.type === 'paid' && checkout.status === 'expired') {
      this.deps.logger.info('late payment confirmed by reconciliation', {
        checkoutId: checkout.id,
        paymentRequestId: request.id,
        paidAt: outcome.paidAt.toISOString(),
        expiresAt: request.expiresAt.toISOString(),
      });
    }
    return this.deps.settlement.apply(checkout, outcome);
  }

  /**
   * The candidates one sweep polls, split fairly between the two groups (#295).
   *
   * A restart leaves `requested` rows whose provider memory is gone, and expired rows stay in the
   * late-payment grace queue for 30 minutes, so a deep backlog of past-deadline rows used to take
   * every slot: checkouts still before their deadline — the ones a lost webhook can still recover —
   * were never polled and their carts stayed locked. One sweep now gives each group up to
   * `Math.ceil(cap / 2)` slots and hands the unused capacity to the other group, so a small group
   * never wastes the run. Both lists are oldest-first, and the split reads only the persisted
   * queue and the clock: no per-process state, so every instance selects the same rows.
   */
  private selectCandidates(candidates: readonly Checkout[], now: number): readonly Checkout[] {
    const cap = this.deps.maxCheckoutsPerRun ?? DEFAULT_MAX_CHECKOUTS_PER_RUN;
    const share = Math.ceil(cap / 2);
    const beforeDeadline: Checkout[] = [];
    const pastDeadline: Checkout[] = [];
    for (const checkout of candidates) {
      const expiresAt = checkout.paymentRequest?.expiresAt.getTime();
      // A candidate without a request cannot be classified; treat it as past its deadline so the
      // loop skips it in the past-deadline half instead of spending the new-checkout quota.
      (expiresAt !== undefined && now < expiresAt ? beforeDeadline : pastDeadline).push(checkout);
    }
    let before = Math.min(share, beforeDeadline.length);
    let past = Math.min(share, pastDeadline.length, cap - before);
    let spare = cap - before - past;
    if (spare > 0) {
      // Unused capacity goes to the other group, oldest-first, instead of idling the sweep.
      const extraBefore = Math.min(spare, beforeDeadline.length - before);
      before += extraBefore;
      spare -= extraBefore;
      past += Math.min(spare, pastDeadline.length - past);
    }
    return [...beforeDeadline.slice(0, before), ...pastDeadline.slice(0, past)].sort(
      (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
    );
  }

  /**
   * Settles a stranded `requested` checkout as expired through `PaymentSettlement` (#295), the same
   * path a late webhook uses — so the event, the cart unlock and the idempotency are identical.
   * `expired` is not terminal: `confirmPayment` still accepts it, so a payment that did move at the
   * provider can settle the checkout later and issue its receipt.
   */
  private async expireStranded(
    checkout: Checkout,
    paymentRequestId: PaymentRequestId,
    reason: 'not-found' | 'provider-unavailable',
  ): Promise<SettlementResult> {
    const settled = await this.deps.settlement.apply(checkout, { type: 'expired', paymentRequestId });
    if (settled === 'applied') {
      this.deps.logger.info('requested checkout expired by reconciliation', {
        checkoutId: checkout.id,
        paymentRequestId,
        reason,
      });
    }
    return settled;
  }
}
