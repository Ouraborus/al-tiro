import type { Checkout, StoreId } from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { PaymentWebhookEvent, RawWebhook } from '../../ports/payment-gateway.js';
import type { PaymentGatewayResolver } from '../../ports/payment-gateway-resolver.js';
import type { Repositories } from '../../ports/repositories/index.js';
import type { WebhookAccountHint } from '../../ports/webhook-account-hint.js';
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
  /** Reads the provider account a delivery claims, so it can be routed without the URL. */
  readonly accountHint: WebhookAccountHint;
}

/** Which store's credentials verify a delivery, and which account the event must carry. */
interface Route {
  readonly storeId: StoreId;
  /** The store's provider key id; the verified event must match it. `null`: no account linked. */
  readonly expectedAccountId: string | null;
}

/**
 * Entry point for the provider's webhook.
 *
 * pey allows one webhook per API key, so the store is found from the key the delivery claims
 * (`apiKeyId`) rather than from the URL: one endpoint then serves every merchant. That claim is
 * read before verification, so it only chooses **whose** secret checks the signature; a forged
 * claim fails verification with the claimed store's secret. Deliveries without a known key fall
 * back to the store in the URL (the path the first merchants configured). Either way the
 * verified event must carry the store's own key and settle one of that store's checkouts, so one
 * store's credentials can never settle another store's checkout.
 */
export class HandlePaymentWebhook {
  constructor(private readonly deps: HandlePaymentWebhookDependencies) {}

  /** `pathStoreId` is the store named in the URL, or `null` on the store-independent endpoint. */
  async execute(pathStoreId: StoreId | null, webhook: RawWebhook): Promise<WebhookResult> {
    const route = await this.route(pathStoreId, webhook);
    // On the store-independent endpoint an unknown or missing key answers like a bad signature,
    // so the endpoint does not reveal which provider keys are registered.
    if (!route) return { status: 'rejected', reason: 'invalid-webhook' };
    const { storeId } = route;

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
    if (route.expectedAccountId !== null && event.accountId !== route.expectedAccountId) {
      // A rotation (#109) retires the previous key but keeps its webhook secret for the overlap
      // window: a delivery created before the rotation is signed with that retired secret and
      // names the retired key id. Authentic for this store, so it still settles. Anything else
      // that claims another key is rejected before it can touch a checkout.
      if (event.verifiedWith === 'previous') {
        this.deps.logger.info('webhook from the previous payment key', {
          storeId,
          apiKeyId: event.accountId,
          currentApiKeyId: route.expectedAccountId,
          eventId: event.eventId,
        });
      } else {
        // Signed with this store's secret but for another key: never settle across accounts.
        this.deps.logger.warn('webhook rejected', {
          storeId,
          reason: 'account-mismatch',
          apiKeyId: event.accountId,
        });
        return { status: 'rejected', reason: 'invalid-webhook' };
      }
    }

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

  private async route(pathStoreId: StoreId | null, webhook: RawWebhook): Promise<Route | null> {
    const claimed = this.deps.accountHint.accountOf(webhook);
    if (claimed !== null) {
      const owner = await this.deps.repos.stores.findByApiKeyId(claimed);
      if (owner) {
        if (pathStoreId !== null && pathStoreId !== owner.id) {
          this.deps.logger.info('webhook routed by payment account', {
            pathStoreId,
            storeId: owner.id,
            apiKeyId: claimed,
          });
        }
        return { storeId: owner.id, expectedAccountId: claimed };
      }
      // The key id is not a secret: logging it lets an operator link the key to its store.
      this.deps.logger.warn('webhook for an unregistered payment account', {
        apiKeyId: claimed,
        pathStoreId,
      });
    }
    if (pathStoreId === null) return null;
    const store = await this.deps.repos.stores.findById(pathStoreId);
    // A `demo` store is served by the simulated provider, whose deliveries carry no provider
    // account: expecting the merchant's key id there would reject every simulated payment and
    // leave it to reconciliation (#31). Only the provider's own signature authenticates them.
    if (store?.paymentMode === 'demo') return { storeId: pathStoreId, expectedAccountId: null };
    return { storeId: pathStoreId, expectedAccountId: store?.paymentAccount?.apiKeyId ?? null };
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
