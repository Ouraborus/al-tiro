import { PAYMENT_REQUEST, aLockedCart, aRequestedCheckout, aUnitProduct, anOpenCart } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { Money } from '../money/money.js';
import { demoDiscount, noDiscounts } from '../pricing/discount.js';
import { checkoutId, merchantId, paymentRequestId } from '../shared/ids.js';
import type { Result } from '../shared/result.js';
import { Checkout, type PaymentConfirmation } from './checkout.js';

const value = <T>(result: Result<T>): T => {
  if (!result.ok) throw new Error(`Expected ok, got ${result.error}`);
  return result.value;
};

const t0 = new Date('2026-12-01T12:00:00.000Z');
const at = (ms: number) => new Date(t0.getTime() + ms);
const confirmation = (
  checkout: Checkout,
  overrides: Partial<PaymentConfirmation> = {},
): PaymentConfirmation => ({
  paymentRequestId: PAYMENT_REQUEST,
  amount: checkout.amount,
  reference: 'SPEI-TRACK-1',
  paidAt: at(30_000),
  ...overrides,
});

describe('Checkout.open', () => {
  it('snapshots a locked cart: lines and amount', () => {
    const cart = aLockedCart();
    const checkout = value(Checkout.open({ id: checkoutId('co-1'), cart, now: t0, discounts: noDiscounts }));
    expect(checkout.status).toBe('created');
    expect(checkout.amount.centavos).toBe(5_300);
    expect(checkout.lines).toEqual(cart.lines);
    expect(checkout.storeId).toBe(cart.storeId);
    expect(checkout.cartId).toBe(cart.id);
    expect(checkout.sessionId).toBe(cart.sessionId);
    expect(checkout.createdAt).toEqual(t0);
  });

  it('refuses an open or empty cart', () => {
    const open = value(anOpenCart().addUnits(aUnitProduct()));
    expect(Checkout.open({ id: checkoutId('co'), cart: open, now: t0, discounts: noDiscounts })).toEqual({
      ok: false,
      error: 'cart-not-locked',
    });
    expect(
      Checkout.open({ id: checkoutId('co'), cart: anOpenCart(), now: t0, discounts: noDiscounts }),
    ).toEqual({
      ok: false,
      error: 'empty-cart',
    });
  });

  it('copies the visit buyer onto the checkout, and an anonymous visit stays unowned (#342)', () => {
    const cart = aLockedCart();
    const owned = value(
      Checkout.open({
        id: checkoutId('co-owned'),
        cart,
        now: t0,
        discounts: noDiscounts,
        buyerAccountId: merchantId('buyer-1'),
      }),
    );
    expect(owned.buyerAccountId).toBe('buyer-1');

    const anonymous = value(
      Checkout.open({ id: checkoutId('co-anonymous'), cart, now: t0, discounts: noDiscounts }),
    );
    expect(anonymous.buyerAccountId).toBeNull();

    // Snapshots written before the field existed restore as unowned.
    const legacy = owned.toSnapshot() as unknown as Record<string, unknown>;
    delete legacy['buyerAccountId'];
    expect(Checkout.restore(legacy as never).buyerAccountId).toBeNull();
  });

  it('counts items like the cart it was opened from (#342)', () => {
    const cart = aLockedCart();
    const checkout = value(
      Checkout.open({ id: checkoutId('co-count'), cart, now: t0, discounts: noDiscounts }),
    );
    expect(checkout.itemCount).toBe(cart.itemCount);
    expect(checkout.itemCount).toBe(2);
  });
});

describe('payment lifecycle', () => {
  it('created → requested emits CheckoutRequested', () => {
    const created = value(
      Checkout.open({ id: checkoutId('co-1'), cart: aLockedCart(), now: t0, discounts: noDiscounts }),
    );
    const { checkout, event } = value(
      created.markRequested(
        { id: PAYMENT_REQUEST, expiresAt: at(300_000), channel: 'push', link: null, qrPayload: null },
        t0,
      ),
    );
    expect(checkout.status).toBe('requested');
    expect(checkout.paymentRequest?.id).toBe(PAYMENT_REQUEST);
    expect(event).toMatchObject({ type: 'CheckoutRequested', paymentRequestId: PAYMENT_REQUEST });
    expect(
      checkout.markRequested(
        { id: PAYMENT_REQUEST, expiresAt: at(1), channel: 'push', link: null, qrPayload: null },
        t0,
      ),
    ).toEqual({
      ok: false,
      error: 'invalid-transition',
    });
  });

  it('requested → paid on a matching confirmation, emitting PaymentConfirmed', () => {
    const requested = aRequestedCheckout(t0);
    const { checkout, event } = value(requested.confirmPayment(confirmation(requested), at(30_000)));
    expect(checkout.status).toBe('paid');
    expect(checkout.payment?.reference).toBe('SPEI-TRACK-1');
    expect(event).toMatchObject({ type: 'PaymentConfirmed', lateConfirmation: false });
  });

  it('is idempotent: a duplicate confirmation changes nothing and emits no event', () => {
    const requested = aRequestedCheckout(t0);
    const paid = value(requested.confirmPayment(confirmation(requested), at(30_000))).checkout;
    const again = value(paid.confirmPayment(confirmation(requested), at(31_000)));
    expect(again.checkout).toBe(paid);
    expect(again.event).toBeNull();
  });

  it('rejects confirmations for another request or a different amount', () => {
    const requested = aRequestedCheckout(t0);
    expect(
      requested.confirmPayment(confirmation(requested, { paymentRequestId: paymentRequestId('pr-x') }), t0),
    ).toEqual({ ok: false, error: 'unknown-payment-request' });
    expect(requested.confirmPayment(confirmation(requested, { amount: Money.of(1) }), t0)).toEqual({
      ok: false,
      error: 'amount-mismatch',
    });
  });

  it('cannot be paid before a payment request exists', () => {
    const created = value(
      Checkout.open({ id: checkoutId('co-1'), cart: aLockedCart(), now: t0, discounts: noDiscounts }),
    );
    expect(created.confirmPayment(confirmation(created), t0)).toEqual({
      ok: false,
      error: 'invalid-transition',
    });
  });

  it('expires only after the request deadline', () => {
    const requested = aRequestedCheckout(t0); // expires at +5 min
    expect(requested.expire(at(299_999))).toEqual({ ok: false, error: 'not-yet-expired' });
    const { checkout, event } = value(requested.expire(at(300_000)));
    expect(checkout.status).toBe('expired');
    expect(event).toMatchObject({ type: 'PaymentExpired' });
    expect(value(checkout.expire(at(400_000))).event).toBeNull();
  });

  it('accepts a late confirmation after expiry, because the money already moved', () => {
    const expired = value(aRequestedCheckout(t0).expire(at(300_000))).checkout;
    const { checkout, event } = value(expired.confirmPayment(confirmation(expired), at(310_000)));
    expect(checkout.status).toBe('paid');
    expect(event).toMatchObject({ type: 'PaymentConfirmed', lateConfirmation: true });
  });

  it('fails with a reason, idempotently, and never from a terminal state', () => {
    const requested = aRequestedCheckout(t0);
    const failed = value(requested.fail('rejected-by-bank', at(1_000)));
    expect(failed.checkout.status).toBe('failed');
    expect(failed.checkout.failureReason).toBe('rejected-by-bank');
    expect(failed.event).toMatchObject({ type: 'PaymentFailed', reason: 'rejected-by-bank' });
    expect(value(failed.checkout.fail('again', at(2_000))).event).toBeNull();
    expect(failed.checkout.confirmPayment(confirmation(requested), at(3_000))).toEqual({
      ok: false,
      error: 'invalid-transition',
    });

    const paid = value(requested.confirmPayment(confirmation(requested), at(1_000))).checkout;
    expect(paid.fail('late', at(2_000))).toEqual({ ok: false, error: 'invalid-transition' });
    expect(paid.expire(at(999_999))).toEqual({ ok: false, error: 'invalid-transition' });
  });
});

describe('needs-review mark (#180)', () => {
  it('records reason, outcome and instant, and clears them without touching the status', () => {
    const checkout = aRequestedCheckout(t0);
    expect(checkout.needsReview).toBeNull();

    const marked = checkout.markNeedsReview({ reason: 'amount-mismatch', outcome: 'paid', now: at(1_000) });
    expect(marked.needsReview).toEqual({
      reason: 'amount-mismatch',
      outcome: 'paid',
      recordedAt: at(1_000),
    });
    // The mark is metadata: the payment state machine does not move.
    expect(marked.status).toBe('requested');
    expect(marked.toSnapshot().needsReview).toEqual(marked.needsReview);

    expect(marked.clearNeedsReview().needsReview).toBeNull();
    // Clearing an unmarked checkout returns the same instance: no spurious save.
    expect(checkout.clearNeedsReview()).toBe(checkout);
  });

  it('restores a snapshot written before the mark existed', () => {
    const legacy = aRequestedCheckout(t0).toSnapshot() as unknown as Record<string, unknown>;
    delete legacy['needsReview'];
    const restored = Checkout.restore(legacy as never);
    expect(restored.needsReview).toBeNull();
  });

  it('treats a paid checkout re-confirmed with a different amount as a mismatch, not a duplicate', () => {
    // The provider charging another amount is exactly the silent inconsistency a human must see.
    const requested = aRequestedCheckout(t0);
    const paid = value(requested.confirmPayment(confirmation(requested), at(30_000))).checkout;
    expect(paid.confirmPayment(confirmation(requested, { amount: Money.of(1) }), at(31_000))).toEqual({
      ok: false,
      error: 'amount-mismatch',
    });
    // The same amount stays an idempotent duplicate.
    expect(value(paid.confirmPayment(confirmation(requested), at(32_000))).event).toBeNull();
  });
});

describe('write versions (#175)', () => {
  it('bumps on every accepted transition and not on an idempotent repeat', () => {
    const requested = aRequestedCheckout();
    expect(requested.version).toBe(1);
    const now = new Date('2026-12-01T12:01:00.000Z');
    const paid = requested.confirmPayment(
      {
        paymentRequestId: PAYMENT_REQUEST,
        amount: requested.amount,
        reference: 'SPEI-1',
        paidAt: now,
      },
      now,
    );
    if (!paid.ok) throw new Error('setup');
    expect(paid.value.checkout.version).toBe(2);

    const repeat = paid.value.checkout.confirmPayment(
      {
        paymentRequestId: PAYMENT_REQUEST,
        amount: requested.amount,
        reference: 'SPEI-2',
        paidAt: now,
      },
      now,
    );
    if (!repeat.ok) throw new Error('setup');
    expect(repeat.value.checkout).toBe(paid.value.checkout);
    expect(repeat.value.checkout.version).toBe(2);
  });
});

describe('simulated flag (#397)', () => {
  const open = (simulated?: boolean) =>
    value(
      Checkout.open({
        id: checkoutId('co-1'),
        cart: aLockedCart(),
        now: t0,
        discounts: noDiscounts,
        ...(simulated === undefined ? {} : { simulated }),
      }),
    );

  it('opens real by default and simulated when the creation says so', () => {
    expect(open().simulated).toBe(false);
    expect(open(false).simulated).toBe(false);
    expect(open(true).simulated).toBe(true);
  });

  it('keeps the flag through the state machine and the snapshot round-trip', () => {
    const requested = value(
      open(true).markRequested(
        { id: PAYMENT_REQUEST, expiresAt: at(300_000), channel: 'push', link: null, qrPayload: null },
        t0,
      ),
    ).checkout;
    expect(requested.simulated).toBe(true);
    const paid = value(requested.confirmPayment(confirmation(requested), at(30_000))).checkout;
    expect(paid.simulated).toBe(true);
    expect(paid.toSnapshot().simulated).toBe(true);
    expect(Checkout.restore(paid.toSnapshot()).simulated).toBe(true);
  });

  it('restores a snapshot written before the flag existed as a real checkout', () => {
    const legacy = aRequestedCheckout(t0).toSnapshot() as unknown as Record<string, unknown>;
    delete legacy['simulated'];
    expect(Checkout.restore(legacy as never).simulated).toBe(false);
  });
});

describe('discounts (#329)', () => {
  const open = (discounts = noDiscounts) =>
    value(Checkout.open({ id: checkoutId('co-1'), cart: aLockedCart(), now: t0, discounts }));

  it('with no policy keeps today’s snapshot values: subtotal equals amount, no discounts', () => {
    const checkout = open();
    expect(checkout.subtotal.centavos).toBe(5_300);
    expect(checkout.amount.centavos).toBe(5_300);
    expect(checkout.discounts).toEqual([]);
    expect(checkout.toSnapshot()).toMatchObject({
      subtotal: Money.of(5_300),
      amount: Money.of(5_300),
      discounts: [],
    });
  });

  it('opens a discounted checkout: amount is what is charged, subtotal is what the goods are worth', () => {
    const checkout = open(demoDiscount(Money.of(1)));
    expect(checkout.subtotal.centavos).toBe(5_300);
    expect(checkout.discounts).toEqual([{ code: 'demo', amount: Money.of(5_299) }]);
    expect(checkout.amount.centavos).toBe(1);
  });

  it('confirms a payment of the discounted amount and rejects the subtotal', () => {
    const requested = value(
      open(demoDiscount(Money.of(1))).markRequested(
        { id: PAYMENT_REQUEST, expiresAt: at(300_000), channel: 'push', link: null, qrPayload: null },
        t0,
      ),
    ).checkout;

    expect(
      requested.confirmPayment(confirmation(requested, { amount: Money.of(5_300) }), at(30_000)),
    ).toEqual({ ok: false, error: 'amount-mismatch' });

    const paid = value(
      requested.confirmPayment(confirmation(requested, { amount: Money.of(1) }), at(30_000)),
    );
    expect(paid.checkout.status).toBe('paid');
    expect(paid.checkout.payment?.amount).toEqual(Money.of(1));
    expect(paid.event).toMatchObject({ type: 'PaymentConfirmed', amount: Money.of(1) });
  });

  it('keeps the charged amount on the requested event', () => {
    const { event } = value(
      open(demoDiscount(Money.of(1))).markRequested(
        { id: PAYMENT_REQUEST, expiresAt: at(300_000), channel: 'push', link: null, qrPayload: null },
        t0,
      ),
    );
    expect(event).toMatchObject({ type: 'CheckoutRequested', amount: Money.of(1) });
  });

  it('restores and round-trips a snapshot written before subtotal and discounts existed', () => {
    const legacy = aRequestedCheckout(t0).toSnapshot() as unknown as Record<string, unknown>;
    delete legacy['subtotal'];
    delete legacy['discounts'];
    const restored = Checkout.restore(legacy as never);
    expect(restored.subtotal).toEqual(restored.amount);
    expect(restored.discounts).toEqual([]);
    const roundTripped = restored.toSnapshot();
    expect(roundTripped.subtotal).toEqual(restored.amount);
    expect(roundTripped.discounts).toEqual([]);
  });
});
