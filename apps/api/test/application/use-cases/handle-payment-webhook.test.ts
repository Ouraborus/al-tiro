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
import { DEMO_STORE, aRequestedCheckout } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { StaticPaymentGatewayResolver } from '../../../src/adapters/payments/static-payment-gateway-resolver.js';
import { FakeWebhookAccountHint } from '../../../src/adapters/payments/webhook-account-hints.js';
import type { Logger } from '../../../src/application/ports/logger.js';
import type { PaymentGateway, PaymentWebhookEvent } from '../../../src/application/ports/payment-gateway.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import type {
  PaymentOutcome,
  PaymentSettlement,
} from '../../../src/application/services/payment-settlement.js';
import { HandlePaymentWebhook } from '../../../src/application/use-cases/payments/handle-payment-webhook.js';

const CHECKOUT_ID = checkoutId('co-1');
const noop = () => undefined;
const silent: Logger = { info: noop, warn: noop, error: noop };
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

  const settlement: PaymentSettlement = {
    apply: async (_checkout: Checkout, outcome: PaymentOutcome) => {
      outcomes.push(outcome);
      return 'applied' as const;
    },
  } as unknown as PaymentSettlement;

  const build = (event: PaymentWebhookEvent): HandlePaymentWebhook =>
    new HandlePaymentWebhook({
      repos,
      gateways: new StaticPaymentGatewayResolver([[DEMO_STORE, gatewayReturning(event)]]),
      settlement,
      logger: silent,
      accountHint: new FakeWebhookAccountHint(),
    });

  const buildWith = (gateway: PaymentGateway): HandlePaymentWebhook =>
    new HandlePaymentWebhook({
      repos,
      gateways: new StaticPaymentGatewayResolver([[DEMO_STORE, gateway]]),
      settlement,
      logger: silent,
      accountHint: new FakeWebhookAccountHint(),
    });

  beforeEach(async () => {
    repos = inMemoryRepositories();
    outcomes = [];
    await repos.checkouts.save(aRequestedCheckout());
  });

  it('settles by our checkout id when the provider sends no request id (pey push)', async () => {
    const event = aPaidEvent({ checkoutId: CHECKOUT_ID, paymentRequestId: null });
    const result = await build(event).execute(DEMO_STORE, rawWebhook);

    expect(result).toEqual({ status: 'applied' });
    expect(outcomes).toHaveLength(1);
    // The stored checkout still knows the provider request id it created.
    expect(outcomes[0]).toMatchObject({ type: 'paid', paymentRequestId: 'pr-1' });
  });

  it('still settles by the provider request id when the event has no checkout id', async () => {
    const event = aPaidEvent({ checkoutId: null, paymentRequestId: paymentRequestId('pr-1') });
    expect(await build(event).execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'applied' });
    expect(outcomes[0]).toMatchObject({ paymentRequestId: 'pr-1' });
  });

  it('ignores an event whose checkout id is unknown', async () => {
    const event = aPaidEvent({ checkoutId: CHECKOUT_ID, paymentRequestId: null });
    repos = inMemoryRepositories(); // a fresh repo: no checkout saved

    expect(await build(event).execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'ignored' });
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

    expect(await buildWith(gateway).execute(DEMO_STORE, rawWebhook)).toEqual({
      status: 'rejected',
      reason: 'invalid-webhook',
    });
    expect(outcomes).toHaveLength(0);
  });
});
