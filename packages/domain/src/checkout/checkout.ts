import type { Cart, CartLine } from '../cart/cart.js';
import type { Money } from '../money/money.js';
import type { DomainEvent } from '../shared/events.js';
import type { CartId, CheckoutId, PaymentRequestId, SessionId, StoreId } from '../shared/ids.js';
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

export interface CheckoutSnapshot {
  readonly id: CheckoutId;
  readonly storeId: StoreId;
  readonly sessionId: SessionId;
  readonly cartId: CartId;
  readonly lines: readonly CartLine[];
  readonly amount: Money;
  readonly createdAt: Date;
  readonly status: CheckoutStatus;
  readonly paymentRequest: PaymentRequest | null;
  readonly payment: PaymentConfirmation | null;
  readonly failureReason: string | null;
}

export class Checkout {
  private constructor(private readonly state: CheckoutSnapshot) {}

  /** Rebuilds a checkout from persistence. Trusts the snapshot (written by `toSnapshot`). */
  static restore(snapshot: CheckoutSnapshot): Checkout {
    return new Checkout(snapshot);
  }

  toSnapshot(): CheckoutSnapshot {
    return this.state;
  }

  /** Snapshots a locked cart. The amount to charge can no longer change. */
  static open(props: { id: CheckoutId; cart: Cart; now: Date }): Result<Checkout, CheckoutError> {
    const { cart } = props;
    if (cart.isEmpty) return err('empty-cart');
    if (cart.status !== 'locked') return err('cart-not-locked');
    return ok(
      new Checkout({
        id: props.id,
        storeId: cart.storeId,
        sessionId: cart.sessionId,
        cartId: cart.id,
        lines: cart.lines,
        amount: cart.total,
        createdAt: props.now,
        status: 'created',
        paymentRequest: null,
        payment: null,
        failureReason: null,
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
    if (this.status === 'paid') return ok({ checkout: this, event: null });
    if (this.status !== 'requested' && this.status !== 'expired') return err('invalid-transition');
    if (!confirmation.amount.equals(this.amount)) return err('amount-mismatch');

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
    return new Checkout({ ...this.state, ...changes });
  }
}
