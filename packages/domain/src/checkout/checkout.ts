import type { Cart, CartLine } from '../cart/cart.js';
import type { Money } from '../money/money.js';
import { priceBasket, type Discount, type DiscountPolicy } from '../pricing/discount.js';
import type { DomainEvent } from '../events/events.js';
import type { CartId, CheckoutId, MerchantId, PaymentRequestId, SessionId, StoreId } from '../shared/ids.js';
import { err, ok, type Result } from '../shared/result.js';

/**
 * Payment lifecycle (AGENTS.md §2.7):
 *
 *   created ──request──▶ requested ──confirm──▶ paid
 *                            │  ├──expire──▶ expired ──confirm (late)──▶ paid
 *                            └──fail────▶ failed
 *
 * `paid` is terminal and only reachable through a payment confirmation (the pey webhook),
 * never through the shopper's device. Confirmations are idempotent.
 */
export type CheckoutStatus = 'created' | 'requested' | 'paid' | 'expired' | 'failed';

export type CheckoutError =
  | 'cart-not-locked'
  | 'empty-cart'
  | 'invalid-transition'
  | 'unknown-payment-request'
  | 'amount-mismatch'
  | 'not-yet-expired';

export interface PaymentRequest {
  readonly id: PaymentRequestId;
  readonly expiresAt: Date;
  /** How the shopper receives it: straight to their banking app, a link, or a QR. */
  readonly channel: 'push' | 'link' | 'qr';
  readonly link: string | null;
  readonly qrPayload: string | null;
}

export interface PaymentConfirmation {
  readonly paymentRequestId: PaymentRequestId;
  readonly amount: Money;
  /** Reference from the payment network (e.g. SPEI tracking key), when available. */
  readonly reference: string | null;
  readonly paidAt: Date;
}

/** Result of a transition: the new state and the event it produced (null when nothing changed). */
export interface Transition {
  readonly checkout: Checkout;
  readonly event: DomainEvent | null;
}

/**
 * A provider outcome the checkout could not apply (amount mismatch, an impossible transition).
 * It is metadata, not a state: the checkout keeps its status, and a human reconciles it (#180).
 */
export interface CheckoutNeedsReview {
  /** Stable machine reason: the `CheckoutError` that rejected the outcome. */
  readonly reason: string;
  /** What the provider reported when the checkout could not accept it. */
  readonly outcome: 'paid' | 'expired' | 'failed';
  readonly recordedAt: Date;
}

export interface CheckoutSnapshot {
  readonly id: CheckoutId;
  readonly storeId: StoreId;
  readonly sessionId: SessionId;
  readonly cartId: CartId;
  readonly lines: readonly CartLine[];
  /** What the goods are worth (Σ line totals), before discounts. */
  readonly subtotal?: Money;
  /** The discounts applied when the checkout opened; absent on snapshots written before #329. */
  readonly discounts?: readonly Discount[];
  /** The amount charged: `subtotal − Σ discounts`. */
  readonly amount: Money;
  readonly createdAt: Date;
  readonly status: CheckoutStatus;
  readonly paymentRequest: PaymentRequest | null;
  readonly payment: PaymentConfirmation | null;
  readonly failureReason: string | null;
  /**
   * Set when the provider reported an outcome this checkout could not accept. `null` for every
   * normal checkout and for snapshots written before the mark existed (#180).
   */
  readonly needsReview: CheckoutNeedsReview | null;
  /**
   * The buyer account that made the purchase (#342): copied from the visit when the checkout is
   * opened, so paid purchases stay readable after the shopping session is swept. `null` for an
   * anonymous visit (an API client) and for snapshots written before the field existed.
   */
  readonly buyerAccountId?: MerchantId | null;
  /**
   * True when the purchase was created against the simulated bank (#397): no money moves, the
   * receipt and every DTO that transports the purchase say so, and merchant/admin money metrics
   * never count it as a real sale. Decided once at creation, never changed. Absent on snapshots
   * written before the flag existed; restored as `false` (a real checkout).
   */
  readonly simulated?: boolean;
  /** Monotonic write version (#175): a save must state the version it loaded. */
  readonly version?: number;
}

export class Checkout {
  private constructor(private readonly state: CheckoutSnapshot) {}

  /** Rebuilds a checkout from persistence. Trusts the snapshot (written by `toSnapshot`). */
  static restore(snapshot: CheckoutSnapshot): Checkout {
    // Snapshots written before #329 have no subtotal/discounts: default them; no data migration.
    // Snapshots written before #180/#175/#342 have no mark/version/buyer: default them too; no
    // data migration.
    return new Checkout({
      ...snapshot,
      subtotal: snapshot.subtotal ?? snapshot.amount,
      discounts: snapshot.discounts ?? [],
      needsReview: snapshot.needsReview ?? null,
      buyerAccountId: snapshot.buyerAccountId ?? null,
      // Snapshots written before #397 have no flag: they are real checkouts.
      simulated: snapshot.simulated ?? false,
      version: snapshot.version ?? 0,
    });
  }

  toSnapshot(): CheckoutSnapshot {
    return { ...this.state, subtotal: this.subtotal, discounts: this.discounts };
  }

  /**
   * Snapshots a locked cart. The amount to charge can no longer change.
   * A `DiscountPolicy` prices the basket: `subtotal` is what the goods are worth and `amount` is
   * what the payment request charges (issue #329).
   */
  static open(props: {
    id: CheckoutId;
    cart: Cart;
    now: Date;
    discounts: DiscountPolicy;
    /** The signed-in buyer that owns the visit; absent for an anonymous API client (#342). */
    buyerAccountId?: MerchantId | null;
    /**
     * The immutable payment mode chosen by the server when the checkout is created (#397):
     * `true` charges nothing through the simulated bank. Defaults to a real checkout.
     */
    simulated?: boolean;
  }): Result<Checkout, CheckoutError> {
    const { cart } = props;
    if (cart.isEmpty) return err('empty-cart');
    if (cart.status !== 'locked') return err('cart-not-locked');
    const priced = priceBasket(cart.total, props.discounts);
    return ok(
      new Checkout({
        id: props.id,
        storeId: cart.storeId,
        sessionId: cart.sessionId,
        cartId: cart.id,
        lines: cart.lines,
        subtotal: priced.subtotal,
        discounts: priced.discounts,
        amount: priced.total,
        createdAt: props.now,
        status: 'created',
        paymentRequest: null,
        payment: null,
        failureReason: null,
        needsReview: null,
        buyerAccountId: props.buyerAccountId ?? null,
        simulated: props.simulated ?? false,
        version: 0,
      }),
    );
  }

  get id(): CheckoutId {
    return this.state.id;
  }
  get storeId(): StoreId {
    return this.state.storeId;
  }
  get sessionId(): SessionId {
    return this.state.sessionId;
  }
  get cartId(): CartId {
    return this.state.cartId;
  }
  get lines(): readonly CartLine[] {
    return this.state.lines;
  }
  /**
   * Items in the purchase, counted like the cart's own `itemCount` (#342): each unit of a unit
   * line adds one, and a weighed line counts once whatever its grams.
   */
  get itemCount(): number {
    return this.state.lines.reduce((count, line) => count + (line.kind === 'unit' ? line.quantity : 1), 0);
  }
  /** What the goods are worth, before discounts. */
  get subtotal(): Money {
    return this.state.subtotal ?? this.state.amount;
  }
  /** The discounts applied to this checkout; empty when nothing was discounted. */
  get discounts(): readonly Discount[] {
    return this.state.discounts ?? [];
  }
  /** The amount charged: `subtotal − Σ discounts`. */
  get amount(): Money {
    return this.state.amount;
  }
  get createdAt(): Date {
    return this.state.createdAt;
  }
  get status(): CheckoutStatus {
    return this.state.status;
  }
  get paymentRequest(): PaymentRequest | null {
    return this.state.paymentRequest;
  }
  get payment(): PaymentConfirmation | null {
    return this.state.payment;
  }
  get failureReason(): string | null {
    return this.state.failureReason;
  }

  /** The buyer account that made this purchase, or `null` for an anonymous visit (#342). */
  get buyerAccountId(): MerchantId | null {
    return this.state.buyerAccountId ?? null;
  }

  /**
   * True when this purchase was created against the simulated bank (#397). Read-only: nothing can
   * turn a real checkout simulated or the other way around after creation.
   */
  get simulated(): boolean {
    return this.state.simulated ?? false;
  }

  /** The unresolved provider inconsistency, or `null` when there is nothing to reconcile (#180). */
  get needsReview(): CheckoutNeedsReview | null {
    return this.state.needsReview;
  }

  /** The write version loaded with this snapshot; a versioned save must pass it back (#175). */
  get version(): number {
    return this.state.version ?? 0;
  }

  /** Records that the provider reported an outcome this checkout cannot accept (#180). */
  markNeedsReview(props: { reason: string; outcome: 'paid' | 'expired' | 'failed'; now: Date }): Checkout {
    return this.with({
      needsReview: { reason: props.reason, outcome: props.outcome, recordedAt: props.now },
    });
  }

  /** Clears the mark once an outcome was accepted. A checkout without a mark is returned as is. */
  clearNeedsReview(): Checkout {
    return this.state.needsReview === null ? this : this.with({ needsReview: null });
  }

  /** The CoDi Payment Request was created with the payment provider. */
  markRequested(request: PaymentRequest, now: Date): Result<Transition, CheckoutError> {
    if (this.status !== 'created') return err('invalid-transition');
    const checkout = this.with({ status: 'requested', paymentRequest: request });
    return ok({
      checkout,
      event: {
        type: 'CheckoutRequested',
        storeId: this.storeId,
        checkoutId: this.id,
        paymentRequestId: request.id,
        amount: this.amount,
        occurredAt: now,
      },
    });
  }

  /**
   * Applies a payment confirmation from the provider. Idempotent: confirming an already-paid
   * checkout with the same request returns it unchanged. A late confirmation after expiry is
   * accepted, because the shopper's money has already moved.
   */
  confirmPayment(confirmation: PaymentConfirmation, now: Date): Result<Transition, CheckoutError> {
    const request = this.paymentRequest;
    if (request === null) return err('invalid-transition');
    if (request.id !== confirmation.paymentRequestId) return err('unknown-payment-request');
    // Before the idempotency short-circuit: a duplicate delivery for a different amount is a
    // provider inconsistency a human must see, not a harmless repeat (#180).
    if (!confirmation.amount.equals(this.amount)) return err('amount-mismatch');
    if (this.status === 'paid') return ok({ checkout: this, event: null });
    if (this.status !== 'requested' && this.status !== 'expired') return err('invalid-transition');

    const lateConfirmation = this.status === 'expired';
    const checkout = this.with({ status: 'paid', payment: confirmation });
    return ok({
      checkout,
      event: {
        type: 'PaymentConfirmed',
        storeId: this.storeId,
        checkoutId: this.id,
        amount: this.amount,
        lateConfirmation,
        occurredAt: now,
      },
    });
  }

  /** The payment request reached its deadline without confirmation. */
  expire(now: Date): Result<Transition, CheckoutError> {
    if (this.status === 'expired') return ok({ checkout: this, event: null });
    if (this.status !== 'requested' || this.paymentRequest === null) return err('invalid-transition');
    if (now < this.paymentRequest.expiresAt) return err('not-yet-expired');
    return ok({
      checkout: this.with({ status: 'expired' }),
      event: { type: 'PaymentExpired', storeId: this.storeId, checkoutId: this.id, occurredAt: now },
    });
  }

  /** The provider rejected or cancelled the payment request. */
  fail(reason: string, now: Date): Result<Transition, CheckoutError> {
    if (this.status === 'failed') return ok({ checkout: this, event: null });
    if (this.status !== 'created' && this.status !== 'requested') return err('invalid-transition');
    return ok({
      checkout: this.with({ status: 'failed', failureReason: reason }),
      event: { type: 'PaymentFailed', storeId: this.storeId, checkoutId: this.id, reason, occurredAt: now },
    });
  }

  private with(changes: Partial<CheckoutSnapshot>): Checkout {
    // Every mutation is a new state and a new write version (#175).
    return new Checkout({ ...this.state, ...changes, version: this.version + 1 });
  }
}
