import type { Checkout, Clock, StoreId } from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { PaymentGateway, PaymentWebhookEvent, RawWebhook } from '../../ports/payment-gateway.js';
import type { PaymentGatewayResolver } from '../../ports/payment-gateway-resolver.js';
import { PROVIDER_EVENT_CLAIM_TTL_MS, type ProviderEventIdentity } from '../../ports/provider-event-store.js';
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
  /** The claim lease is measured against this clock, never the process clock. */
  readonly clock: Clock;
}

/** Provider family recorded with the delivery identity when the store uses the simulated provider. */
const SIMULATED_PROVIDER = 'simulated';

/** Which store's credentials verify a delivery, and which account the event must carry. */
interface Route {
  readonly storeId: StoreId;
  /** The store's provider key id; the verified event must match it. `null`: no account linked. */
  readonly expectedAccountId: string | null;
  /** Provider family that assigned the event id, so identities of different providers never mix. */
  readonly provider: string;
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
 *
 * Idempotency (#222): once the delivery is authenticated and matched to a store's payment, its
 * identity `(storeId, provider, eventId)` is claimed in the database before any effect. A duplicate
 * — a retry, or the same event delivered to another API instance — is answered
 * `{ status: 'duplicate' }` without touching the checkout. The claim is completed on every
 * successful settlement (`applied`, `duplicate`, `needs-review`) and released if settlement throws,
 * so the provider's retry can process the delivery without waiting for the lease to expire.
 * Deliveries that cannot be matched to a checkout are ignored **without claiming**, so they stay
 * processable if the checkout appears later (e.g. a webhook arriving before its checkout write
 * becomes visible).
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

    return this.apply(gateway.value, storeId, route.provider, route.expectedAccountId, webhook);
  }

  /**
   * Settles a checkout created against the simulated bank (#397) with the signed webhook the
   * simulated provider produced. Only the dev/demo-bank route calls it: it resolves the simulated
   * provider directly, never the store's live gateway, so no simulated settlement can reach a
   * merchant's pey account. Idempotency, the provider-event claim and the settlement counters are
   * the same as the real path.
   */
  async settleSimulated(storeId: StoreId, webhook: RawWebhook): Promise<WebhookResult> {
    const gateway = await this.deps.gateways.forCheckout({ storeId, simulated: true });
    if (!gateway.ok) return { status: 'rejected', reason: 'store-not-connected' };
    return this.apply(gateway.value, storeId, SIMULATED_PROVIDER, null, webhook);
  }

  /**
   * Verifies and applies one delivery with the gateway that must serve it. `expectedAccountId`
   * is the store's provider key the event must match, or `null` for the simulated provider,
   * whose deliveries carry no merchant account.
   */
  private async apply(
    gateway: PaymentGateway,
    storeId: StoreId,
    provider: string,
    expectedAccountId: string | null,
    webhook: RawWebhook,
  ): Promise<WebhookResult> {
    const parsed = gateway.parseWebhook(webhook);
    if (!parsed.ok) {
      this.deps.logger.warn('webhook rejected', { storeId, reason: parsed.error });
      // Unsupported event types are acknowledged so the provider does not retry them forever.
      return parsed.error === 'unsupported-event'
        ? { status: 'ignored' }
        : { status: 'rejected', reason: 'invalid-webhook' };
    }

    const event = parsed.value;
    if (expectedAccountId !== null && event.accountId !== expectedAccountId) {
      // A rotation (#109) retires the previous key but keeps its webhook secret for the overlap
      // window: a delivery created before the rotation is signed with that retired secret and
      // names the retired key id. Authentic for this store, so it still settles. Anything else
      // that claims another key is rejected before it can touch a checkout.
      if (event.verifiedWith === 'previous') {
        this.deps.logger.info('webhook from the previous payment key', {
          storeId,
          apiKeyId: event.accountId,
          currentApiKeyId: expectedAccountId,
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

    // The money path never crosses payment modes (#397): a checkout created simulated settles
    // only through the simulated provider, and a real checkout only through the store's live
    // provider. A delivery for the other mode is a routing or attack signal: log it, settle
    // nothing and acknowledge so a real provider stops retrying.
    const simulatedProvider = gateway.simulated === true;
    if (checkout.simulated !== simulatedProvider) {
      this.deps.logger.warn('webhook provider does not match the checkout payment mode', {
        storeId,
        checkoutId: checkout.id,
        eventId: event.eventId,
        checkoutSimulated: checkout.simulated,
        provider: simulatedProvider ? 'simulated' : 'live',
      });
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

    // Authenticated and matched to one of this store's payments: from here on the delivery can
    // have effects, so its identity is claimed in the database before any of them. The claim is
    // what makes a duplicate handled by another instance a no-op; the settlement guards (#174/#175)
    // remain the last line of defence for a replay whose claim expired after a crash.
    const eventIdentity: ProviderEventIdentity = {
      storeId,
      provider,
      eventId: event.eventId,
    };
    const claimed = await this.deps.repos.providerEvents.claim(
      eventIdentity,
      this.deps.clock.now(),
      PROVIDER_EVENT_CLAIM_TTL_MS,
    );
    if (claimed.outcome === 'duplicate') {
      // The provider retries until it gets a 2xx answer, and it may deliver the same event to
      // whichever instance answers first. Opaque ids only: no shopper data in the line.
      this.deps.logger.info('duplicate webhook delivery', {
        storeId,
        checkoutId: checkout.id,
        eventId: event.eventId,
        reason: claimed.reason,
      });
      return { status: 'duplicate' };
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

    try {
      const result = await this.deps.settlement.apply(checkout, outcome);
      // Applied, already settled by another writer, or flagged for review: this delivery did its
      // work and must never be processed again. Completed before logging: a log failure after a
      // completed settlement would otherwise leave the delivery claimable and replayed.
      await this.deps.repos.providerEvents.complete(eventIdentity);
      this.deps.logger.info('webhook processed', {
        storeId,
        checkoutId: checkout.id,
        eventId: event.eventId,
        result,
      });
      return { status: result };
    } catch (error) {
      // Settlement threw: release the claim so the provider's retry processes the same delivery
      // immediately instead of waiting for the lease to expire. Replaying is safe even if the
      // settlement wrote something before throwing: it is idempotent (#174/#175).
      await this.deps.repos.providerEvents.release(eventIdentity);
      throw error;
    }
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
        return {
          storeId: owner.id,
          expectedAccountId: claimed,
          provider: owner.paymentAccount?.provider ?? SIMULATED_PROVIDER,
        };
      }
      // The key id is not a secret: logging it lets an operator link the key to its store.
      this.deps.logger.warn('webhook for an unregistered payment account', {
        apiKeyId: claimed,
        pathStoreId,
      });
    }
    if (pathStoreId === null) return null;
    const store = await this.deps.repos.stores.findById(pathStoreId);
    return {
      storeId: pathStoreId,
      expectedAccountId: store?.paymentAccount?.apiKeyId ?? null,
      // A store without a pey account is served by the simulated provider, whose event ids are
      // namespaced apart from pey's.
      provider: store?.paymentAccount?.provider ?? SIMULATED_PROVIDER,
    };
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
