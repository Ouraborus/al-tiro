import {
  Checkout,
  checkoutId,
  err,
  ok,
  type Cart,
  type Clock,
  type IdGenerator,
  type SessionId,
  type StoreId,
} from '@al-tiro/domain';
import type { ErrorCode, PaymentChannelDto } from '@al-tiro/contracts';
import type { EventPublisher } from '../../ports/event-publisher.js';
import type { Logger } from '../../ports/logger.js';
import type { OperationCounters } from '../../ports/operation-counters.js';
import type { CreateRequestError, PaymentChannel } from '../../ports/payment-gateway.js';
import type { PaymentGatewayResolver } from '../../ports/payment-gateway-resolver.js';
import type { CheckoutSaveResult, Repositories } from '../../ports/repositories/index.js';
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
  // A refused key is a payment rejection for the shopper, but the store is suspended so the next
  // attempt fails fast without calling pey with credentials that no longer work.
  'key-rejected': 'payment-rejected',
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
  /** Money-path counters (#187): checkouts created and charges requested. */
  readonly counters: OperationCounters;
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

    // A suspended account has no usable credentials: refuse before touching the provider (and
    // before locking the cart), instead of failing a charge that cannot be paid.
    if (store.suspended) return err('store-not-connected');

    const current = await this.deps.repos.checkouts.findLatestBySessionId(sessionId);
    if (
      current &&
      (current.status === 'created' || current.status === 'requested' || current.status === 'paid')
    ) {
      return err('checkout-in-progress');
    }

    const gateway = await this.deps.gateways.forStore(store.id);
    if (!gateway.ok) return err('store-not-connected');

    const lockedCart = await this.lockCart(cart);
    if (!lockedCart.ok) return lockedCart;
    const now = this.deps.clock.now();
    const opened = Checkout.open({
      id: checkoutId(this.deps.ids.next()),
      cart: lockedCart.value,
      now,
    });
    if (!opened.ok) return err('empty-cart');
    const openedSave = await this.deps.repos.checkouts.save(opened.value);
    if (!openedSave.saved) {
      // The check-then-act race: another request inserted its active checkout for this session
      // between our read above and this write. The unique index refused ours; answer the same
      // 409 as the pre-check instead of a 500, and leave the winner's locked cart untouched.
      this.deps.logger.warn('checkout creation lost the race', {
        storeId: store.id,
        sessionId,
        refusal: openedSave.refusal,
      });
      return err(openedSave.refusal === 'active-checkout-exists' ? 'checkout-in-progress' : 'internal-error');
    }
    this.deps.counters.increment('checkoutsCreated');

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
      if (failed.ok)
        await this.saveTransition(opened.value, failed.value.checkout, (fresh) =>
          fresh.fail(request.error, this.deps.clock.now()),
        );
      // The cart is unlocked with the version this request locked it at (#175); a concurrent
      // edit is not overwritten with a stale snapshot.
      await this.deps.repos.carts.save(lockedCart.value.unlock(), lockedCart.value.version);
      // The provider refused the store's key: suspend the account so no further charge is
      // attempted through it until the merchant reconnects or a refresh proves it works again.
      if (request.error === 'key-rejected') await this.suspendStore(store.id, opened.value.id);
      return err(PROVIDER_ERRORS[request.error]);
    }

    const paymentRequest = {
      id: request.value.id,
      expiresAt: request.value.expiresAt,
      channel: request.value.channel,
      link: request.value.link,
      qrPayload: request.value.qrPayload,
    };
    const requestedAt = this.deps.clock.now();
    const requested = opened.value.markRequested(paymentRequest, requestedAt);
    if (!requested.ok) return err('internal-error');
    const requestedSave = await this.saveTransition(opened.value, requested.value.checkout, (fresh) =>
      fresh.markRequested(paymentRequest, requestedAt),
    );
    if (!requestedSave.saved) return err('internal-error');
    if (requested.value.event) this.deps.events.publish(requested.value.event);
    this.deps.counters.increment('chargesRequested');
    return ok(requested.value.checkout);
  }

  /**
   * Locks the cart with a versioned save (#175). A concurrent cart edit reloads the cart and
   * retries the lock once; a second conflict is answered like the existing 409 path.
   */
  private async lockCart(cart: Cart, retriesLeft = 1): Promise<AppResult<Cart>> {
    const locked = cart.lock();
    if (!locked.ok) return err(locked.error === 'empty-cart' ? 'empty-cart' : 'cart-locked');
    const saved = await this.deps.repos.carts.save(locked.value, cart.version);
    if (saved === 'saved') return ok(locked.value);
    if (retriesLeft === 0) return err('checkout-in-progress');
    const fresh = await this.deps.repos.carts.findById(cart.id);
    if (!fresh) return err('session-not-found');
    return this.lockCart(fresh, retriesLeft - 1);
  }

  /**
   * Persists a `created → requested/failed` transition with its write version (#175). A stale
   * save reloads the checkout and re-applies the transition once, so a concurrent metadata write
   * (e.g. a needs-review mark) is not lost.
   */
  private async saveTransition(
    base: Checkout,
    updated: Checkout,
    retry: (fresh: Checkout) => { ok: true; value: { checkout: Checkout } } | { ok: false },
  ): Promise<CheckoutSaveResult> {
    const saved = await this.deps.repos.checkouts.save(updated, base.version);
    if (saved.saved || saved.refusal !== 'stale' || !saved.stored) return saved;
    const again = retry(saved.stored);
    if (!again.ok) return saved;
    return this.deps.repos.checkouts.save(again.value.checkout, saved.stored.version);
  }

  /**
   * Marks the store's account suspended (`key-rejected`) and degrades it to the simulated
   * provider. The checkout is already failed: this only decides the next request's answer.
   */
  private async suspendStore(storeIdValue: StoreId, checkoutIdValue: string): Promise<void> {
    const record = await this.deps.repos.stores.findById(storeIdValue);
    // A store without an account (the simulated provider) has no key to reject.
    if (!record || record.paymentAccount === null) return;
    await this.deps.repos.stores.save(
      record.suspend('key-rejected', this.deps.clock.now()).withPaymentMode('demo'),
    );
    this.deps.logger.warn('merchant payment account suspended', {
      storeId: storeIdValue,
      checkoutId: checkoutIdValue,
      reason: 'key-rejected',
    });
  }
}

const toChannel = (channel: PaymentChannelDto): PaymentChannel =>
  channel.kind === 'push' ? { kind: 'push', phone: channel.phone } : { kind: channel.kind };
