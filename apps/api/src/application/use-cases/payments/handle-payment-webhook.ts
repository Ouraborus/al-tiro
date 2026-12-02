import type { Checkout, StoreId } from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { PaymentWebhookEvent, RawWebhook } from '../../ports/payment-gateway.js';
import type { PaymentGatewayResolver } from '../../ports/payment-gateway-resolver.js';
import type { Repositories } from '../../ports/repositories/index.js';
import type {
  PaymentOutcome,
  PaymentSettlement,
  SettlementResult,
} from '../../services/payment-settlement.js';

export type WebhookResult =
  | { readonly status: 'rejected'; readonly reason: 'store-not-connected' | 'invalid-webhook' }
  | { readonly status: 'ignored' }
  | { readonly status: SettlementResult };

export interface HandlePaymentWebhookDependencies {
  readonly repos: Repositories;
  readonly gateways: PaymentGatewayResolver;
  readonly settlement: PaymentSettlement;
  readonly logger: Logger;
}

/**
 * Entry point for the provider's webhook. The webhook is authenticated by the gateway of the
 * store in the URL, so one store's credentials can never settle another store's checkout.
 */
export class HandlePaymentWebhook {
  constructor(private readonly deps: HandlePaymentWebhookDependencies) {}

  async execute(storeId: StoreId, webhook: RawWebhook): Promise<WebhookResult> {
    const gateway = await this.deps.gateways.forStore(storeId);
    if (!gateway.ok) return { status: 'rejected', reason: 'store-not-connected' };

    const parsed = gateway.value.parseWebhook(webhook);
    if (!parsed.ok) {
      this.deps.logger.warn('webhook rejected', { storeId, reason: parsed.error });
      // Unsupported event types are acknowledged so the provider does not retry them forever.
      return parsed.error === 'unsupported-event'
        ? { status: 'ignored' }
        : { status: 'rejected', reason: 'invalid-webhook' };
    }

    const event = parsed.value;
    const checkout = await this.checkoutFor(event);
    if (!checkout || checkout.storeId !== storeId) {
      this.deps.logger.warn('webhook for unknown payment request', { storeId, eventId: event.eventId });
      return { status: 'ignored' };
    }

    const paymentRequestId = event.paymentRequestId ?? checkout.paymentRequest?.id;
    if (!paymentRequestId) {
      this.deps.logger.warn('webhook cannot be matched to a payment request', {
        storeId,
        checkoutId: checkout.id,
        eventId: event.eventId,
      });
      return { status: 'ignored' };
    }

    const outcome: PaymentOutcome =
      event.type === 'paid'
        ? {
            type: 'paid',
            paymentRequestId,
            amount: event.amount,
            reference: event.reference,
            paidAt: event.occurredAt,
          }
        : event.type === 'expired'
          ? { type: 'expired', paymentRequestId }
          : { type: 'failed', paymentRequestId, reason: event.reason ?? 'failed' };

    const result = await this.deps.settlement.apply(checkout, outcome);
    this.deps.logger.info('webhook processed', {
      storeId,
      checkoutId: checkout.id,
      eventId: event.eventId,
      result,
    });
    return { status: result };
  }

  /**
   * A provider may echo our checkout id (pey puts it in the charge metadata) instead of its
   * own request id. Prefer our id when present: it is the only correlation for push charges,
   * whose webhook carries no request id at all.
   */
  private async checkoutFor(event: PaymentWebhookEvent): Promise<Checkout | null> {
    if (event.checkoutId) return this.deps.repos.checkouts.findById(event.checkoutId);
    return event.paymentRequestId
      ? this.deps.repos.checkouts.findByPaymentRequestId(event.paymentRequestId)
      : null;
  }
}
