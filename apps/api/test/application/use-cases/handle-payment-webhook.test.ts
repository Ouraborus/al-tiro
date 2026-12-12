import {
  Checkout,
  Money,
  checkoutId,
  err,
  ok,
  paymentRequestId,
  type CheckoutId,
  type PaymentRequestId,
} from '@al-tiro/domain';
import {
  DEMO_STORE,
  FixedClock,
  SequentialIds,
  StaticPaymentGatewayResolver,
  aRequestedCheckout,
} from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { InMemoryOperationCounters } from '../../../src/adapters/observability/in-memory-operation-counters.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { FakeWebhookAccountHint } from '../../../src/adapters/payments/webhook-account-hints.js';
import { InMemoryEventBus } from '../../../src/adapters/realtime/in-memory-event-bus.js';
import type { PaymentGateway, PaymentWebhookEvent } from '../../../src/application/ports/payment-gateway.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import type {
  PaymentOutcome,
  PaymentSettlement,
} from '../../../src/application/services/payment-settlement.js';
import { PaymentSettlement as RealPaymentSettlement } from '../../../src/application/services/payment-settlement.js';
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
  simulated: false,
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
      simulated: false,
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

  // #294: a push create that timed out left the checkout `requested` with no provider request id
  // to store. The signed webhook carries only our checkoutId in the metadata, so the stored
  // provisional id is the correlation — and the sale must end in a receipt, never `ignored`.
  it('settles a timed-out push checkout by its checkout id and issues the receipt (#294)', async () => {
    const base = aRequestedCheckout().toSnapshot();
    const timedOut = Checkout.restore({
      ...base,
      paymentRequest: base.paymentRequest && {
        ...base.paymentRequest,
        id: paymentRequestId('unconfirmed-co-1'),
      },
    });
    await repos.checkouts.save(timedOut);
    const realSettlement = new RealPaymentSettlement({
      repos,
      clock,
      ids: new SequentialIds('receipt'),
      events: new InMemoryEventBus(),
      logger,
      counters: new InMemoryOperationCounters(),
    });
    // pey's push webhook: our checkoutId in the metadata, no provider request id at all.
    const event = aPaidEvent({ checkoutId: CHECKOUT_ID, paymentRequestId: null });

    expect(await handlerWith(event, realSettlement).execute(DEMO_STORE, rawWebhook)).toEqual({
      status: 'applied',
    });
    expect((await repos.checkouts.findById(CHECKOUT_ID))?.status).toBe('paid');
    expect(await repos.receipts.findByCheckoutId(CHECKOUT_ID)).not.toBeNull();
    expect((await repos.checkouts.findById(CHECKOUT_ID))?.needsReview).toBeNull();
  });

  describe('simulated and real settlements never cross (#397)', () => {
    let crossingRepos: Repositories;
    let crossingLogger: MemoryLogger;
    let crossingOutcomes: PaymentOutcome[];
    const crossingSettlement = {
      apply: async (_checkout: Checkout, outcome: PaymentOutcome) => {
        crossingOutcomes.push(outcome);
        return 'applied' as const;
      },
    } as unknown as PaymentSettlement;

    const handlerFor = (gateway: PaymentGateway) =>
      new HandlePaymentWebhook({
        repos: crossingRepos,
        gateways: new StaticPaymentGatewayResolver([[DEMO_STORE, gateway]], { simulated: gateway }),
        settlement: crossingSettlement,
        logger: crossingLogger,
        accountHint: new FakeWebhookAccountHint(),
        clock: new FixedClock(NOW),
      });

    const paidEvent = aPaidEvent({ checkoutId: CHECKOUT_ID, paymentRequestId: paymentRequestId('pr-1') });
    const fakeProvider = (): PaymentGateway => ({ ...gatewayReturning(paidEvent), simulated: true });
    const liveProvider = (): PaymentGateway => gatewayReturning(paidEvent);

    beforeEach(async () => {
      crossingRepos = inMemoryRepositories();
      crossingLogger = new MemoryLogger();
      crossingOutcomes = [];
    });

    it('settles a simulated checkout through the demo bank route only', async () => {
      await crossingRepos.checkouts.save(aRequestedCheckout(undefined, { simulated: true }));

      expect(await handlerFor(fakeProvider()).settleSimulated(DEMO_STORE, rawWebhook)).toEqual({
        status: 'applied',
      });
      expect(crossingOutcomes).toHaveLength(1);
    });

    it('ignores a real provider webhook for a simulated checkout, writes nothing and logs it', async () => {
      await crossingRepos.checkouts.save(aRequestedCheckout(undefined, { simulated: true }));

      expect(await handlerFor(liveProvider()).execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'ignored' });
      expect(crossingOutcomes).toHaveLength(0);
      expect(
        crossingLogger.entries.find(
          (entry) => entry.message === 'webhook provider does not match the checkout payment mode',
        )?.context,
      ).toMatchObject({ storeId: DEMO_STORE, checkoutId: CHECKOUT_ID, provider: 'live' });
    });

    it('ignores a demo-bank settlement of a real checkout and a fake webhook for it', async () => {
      await crossingRepos.checkouts.save(aRequestedCheckout());

      expect(await handlerFor(fakeProvider()).settleSimulated(DEMO_STORE, rawWebhook)).toEqual({
        status: 'ignored',
      });
      expect(await handlerFor(fakeProvider()).execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'ignored' });
      expect(crossingOutcomes).toHaveLength(0);
    });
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
