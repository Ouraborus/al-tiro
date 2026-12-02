import { Checkout, Money, checkoutId, ok, paymentRequestId, type PaymentRequestId } from '@al-tiro/domain';
import { DEMO_STORE, FixedClock, SequentialIds, aRequestedCheckout } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { StaticPaymentGatewayResolver } from '../../../src/adapters/payments/static-payment-gateway-resolver.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { Logger } from '../../../src/application/ports/logger.js';
import type {
  PaymentGateway,
  PaymentStatusSnapshot,
} from '../../../src/application/ports/payment-gateway.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { PaymentSettlement } from '../../../src/application/services/payment-settlement.js';
import {
  LATE_PAYMENT_GRACE_MS,
  ReconcilePayments,
} from '../../../src/application/use-cases/payments/reconcile-payments.js';

const noop = () => undefined;
const silent: Logger = { info: noop, warn: noop, error: noop };

/** 2026-12-01T12:10:00Z: later than the requested-checkout delay and the grace window edge. */
const NOW = new Date('2026-12-01T12:10:00.000Z');

/** A checkout whose payment request expired 2 minutes before NOW. */
function anExpiredCheckout(overrides: { id: string; requestId: string }): Checkout {
  const base = aRequestedCheckout().toSnapshot();
  return Checkout.restore({
    ...base,
    id: checkoutId(overrides.id),
    status: 'expired',
    paymentRequest: base.paymentRequest && {
      ...base.paymentRequest,
      id: paymentRequestId(overrides.requestId),
      expiresAt: new Date(NOW.getTime() - 2 * 60_000),
    },
  });
}

describe('ReconcilePayments', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let statuses: Map<PaymentRequestId, PaymentStatusSnapshot>;
  let polled: PaymentRequestId[];

  const gateway: PaymentGateway = {
    createRequest: () => {
      throw new Error('reconciliation never creates requests');
    },
    getStatus: async (id: PaymentRequestId) => {
      polled.push(id);
      const snapshot = statuses.get(id);
      return ok(
        snapshot ?? {
          paymentRequestId: id,
          status: 'pending',
          amount: Money.of(5_300),
          reference: null,
          paidAt: null,
        },
      );
    },
    parseWebhook: () => {
      throw new Error('reconciliation never parses webhooks');
    },
  };

  const build = (): ReconcilePayments =>
    new ReconcilePayments({
      repos,
      gateways: new StaticPaymentGatewayResolver([[DEMO_STORE, gateway]]),
      settlement: new PaymentSettlement({
        repos,
        clock,
        ids: new SequentialIds('receipt'),
        events: { publish: noop },
        logger: silent,
      }),
      clock,
      logger: silent,
    });

  beforeEach(() => {
    repos = inMemoryRepositories();
    clock = new FixedClock(NOW);
    statuses = new Map();
    polled = [];
  });

  it('settles a payment that arrived after the request expired (lost webhook)', async () => {
    const expired = anExpiredCheckout({ id: 'co-late', requestId: 'pr-late' });
    await repos.checkouts.save(expired);
    statuses.set(paymentRequestId('pr-late'), {
      paymentRequestId: paymentRequestId('pr-late'),
      status: 'paid',
      amount: Money.of(5_300),
      reference: 'SPEI-LATE-1',
      paidAt: new Date(NOW.getTime() - 3 * 60_000),
    });

    const result = await build().execute();

    expect(result).toEqual({ checked: 1, applied: 1 });
    const settled = await repos.checkouts.findById(checkoutId('co-late'));
    expect(settled?.status).toBe('paid');
    expect(settled?.payment?.reference).toBe('SPEI-LATE-1');
    expect(await repos.receipts.findByCheckoutId(checkoutId('co-late'))).not.toBeNull();
  });

  it('keeps the late settlement idempotent: one receipt, nothing applied the second time', async () => {
    await repos.checkouts.save(anExpiredCheckout({ id: 'co-late', requestId: 'pr-late' }));
    statuses.set(paymentRequestId('pr-late'), {
      paymentRequestId: paymentRequestId('pr-late'),
      status: 'paid',
      amount: Money.of(5_300),
      reference: 'SPEI-LATE-1',
      paidAt: NOW,
    });

    await build().execute();
    const second = await build().execute();

    expect(second).toEqual({ checked: 0, applied: 0 });
    const receipts = await repos.receipts.findByCheckoutId(checkoutId('co-late'));
    expect(receipts).not.toBeNull();
  });

  it('stops polling expired checkouts outside the grace window', async () => {
    const stale = anExpiredCheckout({ id: 'co-stale', requestId: 'pr-stale' });
    const base = stale.toSnapshot();
    await repos.checkouts.save(
      Checkout.restore({
        ...base,
        paymentRequest: base.paymentRequest && {
          ...base.paymentRequest,
          expiresAt: new Date(NOW.getTime() - LATE_PAYMENT_GRACE_MS - 60_000),
        },
      }),
    );

    const result = await build().execute();

    expect(result).toEqual({ checked: 0, applied: 0 });
    expect(polled).toEqual([]);
  });

  it('leaves an expired checkout alone when the provider still reports it pending', async () => {
    await repos.checkouts.save(anExpiredCheckout({ id: 'co-late', requestId: 'pr-late' }));

    const result = await build().execute();

    expect(result).toEqual({ checked: 1, applied: 0 });
    expect((await repos.checkouts.findById(checkoutId('co-late')))?.status).toBe('expired');
  });

  it('skips waiting checkouts that were created a moment ago', async () => {
    clock.advance(-1_000);
    await repos.checkouts.save(anExpiredCheckout({ id: 'co-late', requestId: 'pr-late' }));
    await repos.checkouts.save(aRequestedCheckout(NOW));

    const result = await build().execute();

    // The requested checkout still has ~20 s to go; the expired one is polled.
    expect(result.checked).toBe(1);
    expect(polled).toEqual([paymentRequestId('pr-late')]);
  });
});
