import type { Clock } from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { OperationCounters } from '../../ports/operation-counters.js';
import type { PaymentGatewayResolver } from '../../ports/payment-gateway-resolver.js';
import type { Repositories } from '../../ports/repositories/index.js';
import type { PaymentSettlement, PaymentOutcome } from '../../services/payment-settlement.js';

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
 * One sweep is bounded (#176) and oldest-first: the checkouts that have waited longest are the
 * ones a late payment is most likely to move, and settling them rids the queue the next sweep
 * has to walk. Sweeps never overlap on one instance: `server.ts` schedules this through
 * `startRecurring`.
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
    // queues before the per-run cap is applied.
    const checkouts = [...waiting, ...late]
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .slice(0, this.deps.maxCheckoutsPerRun ?? DEFAULT_MAX_CHECKOUTS_PER_RUN);

    let applied = 0;
    let needsReview = 0;
    let failed = 0;
    for (const checkout of checkouts) {
      const request = checkout.paymentRequest;
      const gateway = await this.deps.gateways.forStore(checkout.storeId);
      if (!request || !gateway.ok) continue;

      // Built from the persisted checkout, never from gateway memory: after a restart or on another
      // instance the adapter must still be able to answer (#290).
      const status = await gateway.value.getStatus({
        paymentRequestId: request.id,
        checkoutId: checkout.id,
        amount: checkout.amount,
        channel: request.channel,
      });
      if (!status.ok) {
        failed += 1;
        this.deps.logger.warn('reconciliation status failed', {
          checkoutId: checkout.id,
          error: status.error,
        });
        continue;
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
            : snapshot.status === 'expired' ||
                (snapshot.status === 'pending' && now >= request.expiresAt.getTime())
              ? { type: 'expired', paymentRequestId: request.id }
              : snapshot.status === 'failed'
                ? { type: 'failed', paymentRequestId: request.id, reason: 'reported-by-provider' }
                : null;
      if (outcome === null) continue;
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
      const settled = await this.deps.settlement.apply(checkout, outcome);
      if (settled === 'applied') applied += 1;
      else if (settled === 'needs-review') needsReview += 1;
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
}
