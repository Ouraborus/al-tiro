import {
  Checkout,
  checkoutId,
  err,
  ok,
  paymentRequestId,
  type Cart,
  type Clock,
  type DiscountPolicy,
  type IdGenerator,
  type PaymentRequest,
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

/**
 * Marks a request id as "the provider never confirmed it": a push create that timed out. The id is
 * ours, so it is never sent to the provider and can only correlate through our own checkoutId
 * (#294); `PeyCodiGateway` refuses to match it by `payableId` for the same reason.
 */
export const PROVISIONAL_REQUEST_PREFIX = 'unconfirmed-';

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
  /**
   * The deployment's discount policy (#330, ADR-0024): the demo discount in a debug environment,
   * `noDiscounts` in production. Injected, never imported: a production deployment never builds it.
   */
  readonly discounts: DiscountPolicy;
}

/**
 * Locks the cart and sends a CoDi Payment Request through the store's own payment account.
 * If the provider fails, the cart is unlocked so the shopper can retry. A push request that times
 * out is the exception: the provider may have created it before the connection dropped, so the
 * checkout stays `requested` with a provisional request and the cart stays locked until the
 * webhook or reconciliation settles or expires it (#294).
 */
export class CreateCheckout {
  constructor(private readonly deps: CreateCheckoutDependencies) {}

  /**
   * Opens a checkout and sends its payment request. `simulated` is the shopper's explicit
   * choice (#397): a checkout created simulated charges nothing through the deployment's
   * simulated bank and is marked so end to end. A store whose payments are simulated (the demo
   * store, or a store outside the hackathon live allowlist) forces the flag: no client can create
   * a real checkout there.
   */
  async execute(
    sessionId: SessionId,
    channel: PaymentChannelDto,
    simulatedRequest = false,
  ): Promise<AppResult<Checkout>> {
    const context = await loadShopperContext(this.deps, sessionId);
    if (!context.ok) return context;
    const { session, store, cart } = context.value;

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

    // A simulated checkout resolves the simulated provider directly (#397): a live store with no
    // usable live gateway can still offer the simulation, and a real checkout keeps today's
    // store-resolved gateway and its `store-not-connected` refusal.
    const resolved = simulatedRequest
      ? await this.deps.gateways.forCheckout({ storeId: store.id, simulated: true })
      : await this.deps.gateways.forStore(store.id);
    if (!resolved.ok) return err('store-not-connected');
    const gateway = resolved.value;
    // The server decides the immutable mode: a demo store (or any store the deployment serves
    // with the simulated provider) can never create a real checkout, whatever the client asked.
    const simulated = simulatedRequest || store.paymentMode === 'demo' || gateway.simulated === true;
    if (simulated && !simulatedRequest) {
      this.deps.logger.info('checkout forced simulated: the store does not charge real money', {
        storeId: store.id,
        paymentMode: store.paymentMode,
      });
    }

    const lockedCart = await this.lockCart(cart);
    if (!lockedCart.ok) return lockedCart;
    const now = this.deps.clock.now();
    const opened = Checkout.open({
      id: checkoutId(this.deps.ids.next()),
      cart: lockedCart.value,
      now,
      discounts: this.deps.discounts,
      // The purchase keeps the visit's owner (#342): the shopping session is swept by retention,
      // so the checkout is the durable place the buyer's history is read from.
      buyerAccountId: session.buyerAccountId,
      // Immutable from here on: every settlement and metric path reads this flag (#397).
      simulated,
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
    // One line per discounted checkout, so operations can prove the demo charged the setting and
    // not the cart (ADR-0024). No shopper data: ids and integer centavos only.
    if (opened.value.discounts.length > 0) {
      this.deps.logger.info('demo discount applied', {
        storeId: store.id,
        checkoutId: opened.value.id,
        subtotalCentavos: opened.value.subtotal.centavos,
        chargedCentavos: opened.value.amount.centavos,
      });
    }

    const request = await gateway.createRequest({
      storeId: store.id,
      checkoutId: opened.value.id,
      amount: opened.value.amount,
      concept: `Compra en ${store.name}`.slice(0, 40),
      channel: toChannel(channel),
      expiresInSeconds: PAYMENT_REQUEST_TTL_SECONDS,
      idempotencyKey: opened.value.id,
    });

    if (!request.ok) {
      // A timed-out push create may still have reached pey: the adapter does not retry, so the only
      // safe reading is "possibly requested". Keep the checkout open with a provisional request id
      // and the cart locked; the signed webhook correlates by our checkoutId and reconciliation
      // settles or expires it. Failing here would let the shopper pay again while the first charge
      // can still be accepted (#294).
      if (request.error === 'timeout' && channel.kind === 'push') {
        const timedOutAt = this.deps.clock.now();
        this.deps.logger.warn('payment request timed out; kept open for webhook or reconciliation', {
          storeId: store.id,
          checkoutId: opened.value.id,
          channel: 'push',
        });
        return this.markRequested(opened.value, {
          id: paymentRequestId(`${PROVISIONAL_REQUEST_PREFIX}${opened.value.id}`),
          expiresAt: new Date(timedOutAt.getTime() + PAYMENT_REQUEST_TTL_SECONDS * 1000),
          channel: 'push',
          link: null,
          qrPayload: null,
        });
      }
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

    return this.markRequested(opened.value, {
      id: request.value.id,
      expiresAt: request.value.expiresAt,
      channel: request.value.channel,
      link: request.value.link,
      qrPayload: request.value.qrPayload,
    });
  }

  /**
   * Persists `created → requested` with the request the shopper will wait on. A stale write version
   * re-applies the transition once, so a concurrent metadata write is not lost. The event and the
   * money-path `chargesRequested` counter are recorded exactly once per request we act on; a
   * timed-out push counts because the charge may already exist at the provider (#294).
   */
  private async markRequested(
    checkout: Checkout,
    paymentRequest: PaymentRequest,
  ): Promise<AppResult<Checkout>> {
    const requestedAt = this.deps.clock.now();
    const requested = checkout.markRequested(paymentRequest, requestedAt);
    if (!requested.ok) return err('internal-error');
    const requestedSave = await this.saveTransition(checkout, requested.value.checkout, (fresh) =>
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
