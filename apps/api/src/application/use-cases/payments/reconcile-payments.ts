import type { Clock } from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { PaymentGatewayResolver } from '../../ports/payment-gateway-resolver.js';
import type { Repositories } from '../../ports/repositories/index.js';
import type { PaymentSettlement, PaymentOutcome } from '../../services/payment-settlement.js';

export interface ReconcilePaymentsDependencies {
  readonly repos: Repositories;
  readonly gateways: PaymentGatewayResolver;
  readonly settlement: PaymentSettlement;
  readonly clock: Clock;
  readonly logger: Logger;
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
 * Safety net for late or lost webhooks: asks the provider for the status of checkouts still
 * waiting, and applies the same settlement as the webhook would. Expired checkouts are polled
 * for a grace window too, so a late confirmation becomes a `paid` checkout instead of a lost sale.
 */
export class ReconcilePayments {
  constructor(private readonly deps: ReconcilePaymentsDependencies) {}

  async execute(): Promise<{ checked: number; applied: number }> {
    const now = this.deps.clock.now().getTime();
    const waiting = (await this.deps.repos.checkouts.listRequested()).filter(
      (c) => now - c.createdAt.getTime() >= RECONCILE_AFTER_MS,
    );
    const late = await this.deps.repos.checkouts.listExpiredSince(new Date(now - LATE_PAYMENT_GRACE_MS));

    let applied = 0;
    for (const checkout of [...waiting, ...late]) {
      const request = checkout.paymentRequest;
      const gateway = await this.deps.gateways.forStore(checkout.storeId);
      if (!request || !gateway.ok) continue;

      const status = await gateway.value.getStatus(request.id);
      if (!status.ok) {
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
      if (outcome.type === 'paid' && checkout.status === 'expired') {
        this.deps.logger.info('late payment confirmed by reconciliation', {
          checkoutId: checkout.id,
          paymentRequestId: request.id,
          paidAt: outcome.paidAt.toISOString(),
          expiresAt: request.expiresAt.toISOString(),
        });
      }
      if ((await this.deps.settlement.apply(checkout, outcome)) === 'applied') applied += 1;
    }
    return { checked: waiting.length + late.length, applied };
  }
}
