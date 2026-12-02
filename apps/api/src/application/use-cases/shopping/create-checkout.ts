import { Checkout, checkoutId, err, ok, type Clock, type IdGenerator, type SessionId } from '@al-tiro/domain';
import type { ErrorCode, PaymentChannelDto } from '@al-tiro/contracts';
import type { EventPublisher } from '../../ports/event-publisher.js';
import type { Logger } from '../../ports/logger.js';
import type { CreateRequestError, PaymentChannel } from '../../ports/payment-gateway.js';
import type { PaymentGatewayResolver } from '../../ports/payment-gateway-resolver.js';
import type { Repositories } from '../../ports/repositories/index.js';
import type { StoreDirectory } from '../../ports/store-directory.js';
import type { AppResult } from '../app-result.js';
import { loadShopperContext } from './session-access.js';

/** How long the shopper has to accept the CoDi request in their banking app. */
// pey rejects a push request shorter than 360 s; the checkout and the request must expire
// together, or a payment made after our expiry would be taken with no receipt.
export const PAYMENT_REQUEST_TTL_SECONDS = 360;

const PROVIDER_ERRORS: Record<CreateRequestError, ErrorCode> = {
  'invalid-request': 'payment-rejected',
  'provider-rejected': 'payment-rejected',
  'provider-unavailable': 'payment-provider-unavailable',
  timeout: 'payment-provider-unavailable',
};

export interface CreateCheckoutDependencies {
  readonly repos: Repositories;
  readonly stores: StoreDirectory;
  readonly gateways: PaymentGatewayResolver;
  readonly clock: Clock;
  readonly ids: IdGenerator;
  readonly events: EventPublisher;
  readonly logger: Logger;
}

/**
 * Locks the cart and sends a CoDi Payment Request through the store's own payment account.
 * If the provider fails, the cart is unlocked so the shopper can retry.
 */
export class CreateCheckout {
  constructor(private readonly deps: CreateCheckoutDependencies) {}

  async execute(sessionId: SessionId, channel: PaymentChannelDto): Promise<AppResult<Checkout>> {
    const context = await loadShopperContext(this.deps, sessionId);
    if (!context.ok) return context;
    const { store, cart } = context.value;

    const current = await this.deps.repos.checkouts.findLatestBySessionId(sessionId);
    if (
      current &&
      (current.status === 'created' || current.status === 'requested' || current.status === 'paid')
    ) {
      return err('checkout-in-progress');
    }

    const gateway = await this.deps.gateways.forStore(store.id);
    if (!gateway.ok) return err('store-not-connected');

    const locked = cart.lock();
    if (!locked.ok) return err(locked.error === 'empty-cart' ? 'empty-cart' : 'cart-locked');
    const now = this.deps.clock.now();
    const opened = Checkout.open({ id: checkoutId(this.deps.ids.next()), cart: locked.value, now });
    if (!opened.ok) return err('empty-cart');
    await this.deps.repos.carts.save(locked.value);
    await this.deps.repos.checkouts.save(opened.value);

    const request = await gateway.value.createRequest({
      storeId: store.id,
      checkoutId: opened.value.id,
      amount: opened.value.amount,
      concept: `Compra en ${store.name}`.slice(0, 40),
      channel: toChannel(channel),
      expiresInSeconds: PAYMENT_REQUEST_TTL_SECONDS,
      idempotencyKey: opened.value.id,
    });

    if (!request.ok) {
      this.deps.logger.warn('payment request failed', {
        storeId: store.id,
        checkoutId: opened.value.id,
        error: request.error,
      });
      const failed = opened.value.fail(request.error, this.deps.clock.now());
      if (failed.ok) await this.deps.repos.checkouts.save(failed.value.checkout);
      await this.deps.repos.carts.save(locked.value.unlock());
      return err(PROVIDER_ERRORS[request.error]);
    }

    const requested = opened.value.markRequested(
      {
        id: request.value.id,
        expiresAt: request.value.expiresAt,
        channel: request.value.channel,
        link: request.value.link,
        qrPayload: request.value.qrPayload,
      },
      this.deps.clock.now(),
    );
    if (!requested.ok) return err('internal-error');
    await this.deps.repos.checkouts.save(requested.value.checkout);
    if (requested.value.event) this.deps.events.publish(requested.value.event);
    return ok(requested.value.checkout);
  }
}

const toChannel = (channel: PaymentChannelDto): PaymentChannel =>
  channel.kind === 'push' ? { kind: 'push', phone: channel.phone } : { kind: channel.kind };
