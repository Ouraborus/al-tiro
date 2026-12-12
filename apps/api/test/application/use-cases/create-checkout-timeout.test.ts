import {
  EntryCode,
  ShoppingSession,
  Store,
  err,
  noDiscounts,
  sessionId,
  type StoreId,
} from '@al-tiro/domain';
import {
  DEMO_STORE,
  FixedClock,
  RecordingEventPublisher,
  SequentialIds,
  StaticPaymentGatewayResolver,
  aUnitProduct,
  anOpenCart,
} from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { InMemoryOperationCounters } from '../../../src/adapters/observability/in-memory-operation-counters.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { RepositoryStoreDirectory } from '../../../src/adapters/stores/repository-store-directory.js';
import type { CreateRequestError, PaymentGateway } from '../../../src/application/ports/payment-gateway.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import {
  CreateCheckout,
  PAYMENT_REQUEST_TTL_SECONDS,
} from '../../../src/application/use-cases/shopping/create-checkout.js';

const SESSION = sessionId('session-1');
const NOW = '2026-12-01T12:00:00.000Z';

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

/** A provider stub: records the charges attempted and answers the scripted create error. */
const gatewayFailing = (error: CreateRequestError) => {
  const calls: unknown[] = [];
  const gateway: PaymentGateway = {
    simulated: false,
    createRequest: (input) => {
      calls.push(input);
      return Promise.resolve(err(error));
    },
    parseWebhook: () => {
      throw new Error('not used');
    },
    getStatus: () => {
      throw new Error('not used');
    },
  };
  return { gateway, calls };
};

describe('CreateCheckout when the provider times out (#294)', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let logger: MemoryLogger;
  let counters: InMemoryOperationCounters;

  const seed = async (): Promise<StoreId> => {
    const registered = Store.register({
      id: DEMO_STORE,
      name: 'Súper Al Tiro Demo',
      branch: null,
      entryCode: unwrapCode('demo'),
      paymentMode: 'demo',
      now: new Date(0),
    });
    if (!registered.ok) throw new Error(registered.error);
    await repos.stores.save(registered.value);
    await repos.sessions.save(ShoppingSession.start({ id: SESSION, storeId: DEMO_STORE, now: clock.now() }));
    const withItem = anOpenCart().addUnits(aUnitProduct(), 1);
    if (!withItem.ok) throw new Error(withItem.error);
    await repos.carts.save(withItem.value);
    return DEMO_STORE;
  };

  const createCheckout = (gateway: PaymentGateway) =>
    new CreateCheckout({
      repos,
      stores: new RepositoryStoreDirectory(repos.stores),
      gateways: new StaticPaymentGatewayResolver([[DEMO_STORE, gateway]]),
      clock,
      ids: new SequentialIds('t'),
      events: new RecordingEventPublisher(),
      logger,
      counters,
      discounts: noDiscounts,
    });

  beforeEach(() => {
    repos = inMemoryRepositories();
    clock = new FixedClock(NOW);
    logger = new MemoryLogger();
    counters = new InMemoryOperationCounters();
  });

  it('keeps a timed-out push request open as requested and leaves the cart locked', async () => {
    await seed();
    const { gateway, calls } = gatewayFailing('timeout');

    const result = await createCheckout(gateway).execute(SESSION, { kind: 'push', phone: '5512345678' });

    expect(calls).toHaveLength(1);
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('unreachable');
    // The provider may have created the charge before the connection dropped: the checkout stays
    // open so the webhook or reconciliation can settle it, like a normal waiting screen.
    expect(result.value.status).toBe('requested');
    expect(result.value.paymentRequest).toEqual({
      id: `unconfirmed-${result.value.id}`,
      expiresAt: new Date(new Date(NOW).getTime() + PAYMENT_REQUEST_TTL_SECONDS * 1_000),
      channel: 'push',
      link: null,
      qrPayload: null,
    });
    expect((await repos.checkouts.findById(result.value.id))?.status).toBe('requested');
    expect((await repos.carts.findBySessionId(SESSION))?.status).toBe('locked');
    expect(logger.entries.map((entry) => entry.message)).toContain(
      'payment request timed out; kept open for webhook or reconciliation',
    );
    // A charge may have been requested at the provider: it counts as one.
    expect(counters.snapshot()).toMatchObject({ checkoutsCreated: 1, chargesRequested: 1 });
  });

  it('refuses a second checkout while the timed-out request may still be paid', async () => {
    await seed();
    const { gateway, calls } = gatewayFailing('timeout');
    const useCase = createCheckout(gateway);

    expect((await useCase.execute(SESSION, { kind: 'push', phone: '5512345678' })).ok).toBe(true);
    expect(await useCase.execute(SESSION, { kind: 'push', phone: '5512345678' })).toEqual({
      ok: false,
      error: 'checkout-in-progress',
    });
    // The provider was asked once: no second charge was sent for the same session.
    expect(calls).toHaveLength(1);
    expect((await repos.carts.findBySessionId(SESSION))?.status).toBe('locked');
  });

  it('still fails a qr request that times out and unlocks the cart', async () => {
    await seed();
    const { gateway } = gatewayFailing('timeout');

    const result = await createCheckout(gateway).execute(SESSION, { kind: 'qr' });

    expect(result).toEqual({ ok: false, error: 'payment-provider-unavailable' });
    expect((await repos.checkouts.findLatestBySessionId(SESSION))?.status).toBe('failed');
    expect((await repos.carts.findBySessionId(SESSION))?.status).toBe('open');
    expect(counters.snapshot()).toMatchObject({ checkoutsCreated: 1, chargesRequested: 0 });
  });

  it('still fails a push request when the provider is unavailable, not timed out', async () => {
    await seed();
    const { gateway } = gatewayFailing('provider-unavailable');

    const result = await createCheckout(gateway).execute(SESSION, { kind: 'push', phone: '5512345678' });

    expect(result).toEqual({ ok: false, error: 'payment-provider-unavailable' });
    expect((await repos.checkouts.findLatestBySessionId(SESSION))?.status).toBe('failed');
    expect((await repos.carts.findBySessionId(SESSION))?.status).toBe('open');
  });
});
