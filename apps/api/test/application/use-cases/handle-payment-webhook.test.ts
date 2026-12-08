import {
  Money,
  checkoutId,
  err,
  ok,
  paymentRequestId,
  type Checkout,
  type CheckoutId,
  type PaymentRequestId,
} from '@al-tiro/domain';
import { DEMO_STORE, FixedClock, StaticPaymentGatewayResolver, aRequestedCheckout } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { FakeWebhookAccountHint } from '../../../src/adapters/payments/webhook-account-hints.js';
import type { PaymentGateway, PaymentWebhookEvent } from '../../../src/application/ports/payment-gateway.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import type {
  PaymentOutcome,
  PaymentSettlement,
} from '../../../src/application/services/payment-settlement.js';
import { HandlePaymentWebhook } from '../../../src/application/use-cases/payments/handle-payment-webhook.js';

const CHECKOUT_ID = checkoutId('co-1');
const NOW = '2026-12-01T12:00:00.000Z';
const rawWebhook = { headers: {}, body: '{}' };

const aPaidEvent = (overrides: {
  checkoutId: CheckoutId | null;
  paymentRequestId: PaymentRequestId | null;
}): PaymentWebhookEvent => ({
  type: 'paid',
  eventId: 'evt-1',
  amount: Money.of(5_300),
  reference: 'SPEI-1',
  occurredAt: new Date('2026-12-01T12:01:00.000Z'),
  accountId: null,
  ...overrides,
});

const gatewayReturning = (event: PaymentWebhookEvent): PaymentGateway => ({
  createRequest: () => {
    throw new Error('not used');
  },
  getStatus: () => {
    throw new Error('not used');
  },
  parseWebhook: () => ok(event),
});

describe('HandlePaymentWebhook', () => {
  let repos: Repositories;
  let outcomes: PaymentOutcome[];
  let logger: MemoryLogger;
  let clock: FixedClock;

  const settlement: PaymentSettlement = {
    apply: async (_checkout: Checkout, outcome: PaymentOutcome) => {
      outcomes.push(outcome);
      return 'applied' as const;
    },
  } as unknown as PaymentSettlement;

  const handlerWith = (
    event: PaymentWebhookEvent | PaymentGateway,
    appliedSettlement: PaymentSettlement = settlement,
  ): HandlePaymentWebhook =>
    new HandlePaymentWebhook({
      repos,
      gateways: new StaticPaymentGatewayResolver([
        [DEMO_STORE, 'parseWebhook' in event ? event : gatewayReturning(event)],
      ]),
      settlement: appliedSettlement,
      logger,
      accountHint: new FakeWebhookAccountHint(),
      clock,
    });

  beforeEach(async () => {
    repos = inMemoryRepositories();
    outcomes = [];
    logger = new MemoryLogger();
    clock = new FixedClock(NOW);
    await repos.checkouts.save(aRequestedCheckout());
  });

  it('settles by our checkout id when the provider sends no request id (pey push)', async () => {
    const event = aPaidEvent({ checkoutId: CHECKOUT_ID, paymentRequestId: null });
    const result = await handlerWith(event).execute(DEMO_STORE, rawWebhook);

    expect(result).toEqual({ status: 'applied' });
    expect(outcomes).toHaveLength(1);
    // The stored checkout still knows the provider request id it created.
    expect(outcomes[0]).toMatchObject({ type: 'paid', paymentRequestId: 'pr-1' });
  });

  it('still settles by the provider request id when the event has no checkout id', async () => {
    const event = aPaidEvent({ checkoutId: null, paymentRequestId: paymentRequestId('pr-1') });
    expect(await handlerWith(event).execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'applied' });
    expect(outcomes[0]).toMatchObject({ paymentRequestId: 'pr-1' });
  });

  it('ignores an event whose checkout id is unknown', async () => {
    const event = aPaidEvent({ checkoutId: CHECKOUT_ID, paymentRequestId: null });
    repos = inMemoryRepositories(); // a fresh repo: no checkout saved

    expect(await handlerWith(event).execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'ignored' });
    expect(outcomes).toHaveLength(0);
  });

  it('rejects a webhook that fails signature verification', async () => {
    const gateway: PaymentGateway = {
      createRequest: () => {
        throw new Error('not used');
      },
      getStatus: () => {
        throw new Error('not used');
      },
      parseWebhook: () => err('invalid-signature'),
    };

    expect(await handlerWith(gateway).execute(DEMO_STORE, rawWebhook)).toEqual({
      status: 'rejected',
      reason: 'invalid-webhook',
    });
    expect(outcomes).toHaveLength(0);
  });

  it('answers duplicate and settles once when the provider delivers the same event twice (#222)', async () => {
    const event = aPaidEvent({ checkoutId: CHECKOUT_ID, paymentRequestId: null });
    const handler = handlerWith(event);

    expect(await handler.execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'applied' });
    expect(await handler.execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'duplicate' });
    expect(outcomes).toHaveLength(1);
    expect(
      logger.entries.find((entry) => entry.message === 'duplicate webhook delivery')?.context,
    ).toMatchObject({ storeId: DEMO_STORE, checkoutId: CHECKOUT_ID, eventId: 'evt-1', reason: 'completed' });
  });

  it('completes the claim on needs-review too, so a replay is a no-op (#222)', async () => {
    const needsReview = {
      apply: async () => 'needs-review' as const,
    } as unknown as PaymentSettlement;
    const event = aPaidEvent({ checkoutId: CHECKOUT_ID, paymentRequestId: null });
    const handler = handlerWith(event, needsReview);

    expect(await handler.execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'needs-review' });
    expect(await handler.execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'duplicate' });
  });

  it('leaves an ignored delivery unclaimed, so a later retry can still settle it (#222)', async () => {
    const event = aPaidEvent({ checkoutId: CHECKOUT_ID, paymentRequestId: null });
    repos = inMemoryRepositories(); // the checkout is not visible yet
    const handler = handlerWith(event);
    expect(await handler.execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'ignored' });
    expect(outcomes).toHaveLength(0);

    // The checkout appears; the same delivery must now be processed, not mistaken for a replay.
    await repos.checkouts.save(aRequestedCheckout());
    expect(await handler.execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'applied' });
    expect(outcomes).toHaveLength(1);
  });

  it('releases the claim when settlement throws, so the provider retry processes the delivery (#222)', async () => {
    let attempts = 0;
    const flaky = {
      apply: async (_checkout: Checkout, outcome: PaymentOutcome) => {
        attempts += 1;
        if (attempts === 1) throw new Error('database unavailable');
        outcomes.push(outcome);
        return 'applied' as const;
      },
    } as unknown as PaymentSettlement;
    const event = aPaidEvent({ checkoutId: CHECKOUT_ID, paymentRequestId: null });
    const handler = handlerWith(event, flaky);

    await expect(handler.execute(DEMO_STORE, rawWebhook)).rejects.toThrow('database unavailable');
    // The claim was dropped, so the same delivery is claimable again immediately (no TTL wait).
    expect(await handler.execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'applied' });
    expect(outcomes).toHaveLength(1);
  });
});
