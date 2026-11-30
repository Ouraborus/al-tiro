import type { Clock } from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { PaymentGatewayResolver } from '../../ports/payment-gateway-resolver.js';
import type { Repositories } from '../../ports/repositories/index.js';
import type { PaymentSettlement } from '../../services/payment-settlement.js';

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
 * Safety net for late or lost webhooks: asks the provider for the status of checkouts still
 * waiting, and applies the same settlement as the webhook would.
 */
export class ReconcilePayments {
  constructor(private readonly deps: ReconcilePaymentsDependencies) {}

  async execute(): Promise<{ checked: number; applied: number }> {
    const now = this.deps.clock.now().getTime();
    const waiting = (await this.deps.repos.checkouts.listRequested()).filter(
      (c) => now - c.createdAt.getTime() >= RECONCILE_AFTER_MS,
    );

    let applied = 0;
    for (const checkout of waiting) {
      const request = checkout.paymentRequest;
      const gateway = this.deps.gateways.forStore(checkout.storeId);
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
      const result =
        snapshot.status === 'paid'
          ? await this.deps.settlement.apply(checkout, {
              type: 'paid',
              paymentRequestId: request.id,
              amount: snapshot.amount,
              reference: snapshot.reference,
              paidAt: snapshot.paidAt ?? this.deps.clock.now(),
            })
          : snapshot.status === 'expired' ||
              (snapshot.status === 'pending' && now >= request.expiresAt.getTime())
            ? await this.deps.settlement.apply(checkout, { type: 'expired', paymentRequestId: request.id })
            : snapshot.status === 'failed'
              ? await this.deps.settlement.apply(checkout, {
                  type: 'failed',
                  paymentRequestId: request.id,
                  reason: 'reported-by-provider',
                })
              : 'duplicate';
      if (result === 'applied') applied += 1;
    }
    return { checked: waiting.length, applied };
  }
}
