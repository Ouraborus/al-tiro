import {
  EntryCode,
  ShoppingSession,
  Store,
  noDiscounts,
  paymentRequestId,
  sessionId,
  storeId,
  type PaymentMode,
  type StoreId,
} from '@al-tiro/domain';
import {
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
import type { PaymentGateway } from '../../../src/application/ports/payment-gateway.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { CreateCheckout } from '../../../src/application/use-cases/shopping/create-checkout.js';

const SESSION = sessionId('session-1');
const NOW = '2026-12-01T12:00:00.000Z';
const LIVE_STORE = storeId('store-live');
const DEMO_STORE = storeId('store-demo');

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

/** A provider stub that records the charges attempted and answers a request. */
const gatewayStub = (simulated: boolean) => {
  const calls: { readonly simulated: boolean; readonly idempotencyKey: string }[] = [];
  const gateway: PaymentGateway = {
    simulated,
    createRequest: (input) => {
      calls.push({ simulated, idempotencyKey: input.idempotencyKey });
      return Promise.resolve({
        ok: true as const,
        value: {
          id: paymentRequestId(simulated ? `fake-pr-${input.checkoutId}` : `pey-pr-${input.checkoutId}`),
          expiresAt: new Date('2026-12-01T12:06:00.000Z'),
          channel: input.channel.kind,
          link: null,
          qrPayload: null,
        },
      });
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

/**
 * #397: the checkout's immutable payment mode is decided at creation. A live store defaults to
 * real CoDi and may be asked for a simulated purchase; a store whose payments are simulated (the
 * demo store) always produces simulated checkouts, whatever the client sends.
 */
describe('CreateCheckout simulated mode (#397)', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let logger: MemoryLogger;
  let counters: InMemoryOperationCounters;

  const seedStore = async (id: StoreId, mode: PaymentMode): Promise<void> => {
    const registered = Store.register({
      id,
      name: `Tienda ${id}`,
      branch: null,
      entryCode: unwrapCode(id === LIVE_STORE ? 'live-store' : 'demo'),
      paymentMode: mode,
      now: new Date(0),
    });
    if (!registered.ok) throw new Error(registered.error);
    await repos.stores.save(registered.value);
    await repos.sessions.save(ShoppingSession.start({ id: SESSION, storeId: id, now: clock.now() }));
    const withItem = anOpenCart({ store: id }).addUnits(aUnitProduct({ store: id }), 1);
    if (!withItem.ok) throw new Error(withItem.error);
    await repos.carts.save(withItem.value);
  };

  const createCheckout = (
    live: ReturnType<typeof gatewayStub> | null,
    demo: ReturnType<typeof gatewayStub>,
  ) =>
    new CreateCheckout({
      repos,
      stores: new RepositoryStoreDirectory(repos.stores),
      gateways: new StaticPaymentGatewayResolver(
        // The production resolver serves a demo store the simulated provider (#397 forces the
        // checkout simulated from that answer); the table keeps that wiring shape for the test.
        [
          ...(live === null ? [] : [[LIVE_STORE, live.gateway] as const]),
          [DEMO_STORE, demo.gateway] as const,
        ],
        { simulated: demo.gateway },
      ),
      clock,
      ids: new SequentialIds('t'),
      events: new RecordingEventPublisher(),
      logger,
      counters,
      discounts: noDiscounts,
    });

  const channel = { kind: 'qr' as const };

  beforeEach(() => {
    repos = inMemoryRepositories();
    clock = new FixedClock(NOW);
    logger = new MemoryLogger();
    counters = new InMemoryOperationCounters();
  });

  it('a live store opens a real CoDi checkout by default', async () => {
    await seedStore(LIVE_STORE, 'live');
    const live = gatewayStub(false);
    const demo = gatewayStub(true);

    const result = await createCheckout(live, demo).execute(SESSION, channel);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.simulated).toBe(false);
    expect(live.calls).toHaveLength(1);
    // A simulated checkout must never create a provider request.
    expect(demo.calls).toHaveLength(0);
  });

  it('a live store opens a simulated checkout when the shopper asks for it', async () => {
    await seedStore(LIVE_STORE, 'live');
    const live = gatewayStub(false);
    const demo = gatewayStub(true);

    const result = await createCheckout(live, demo).execute(SESSION, channel, true);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.simulated).toBe(true);
    expect(result.value.status).toBe('requested');
    // The simulated provider created the request; the merchant's live account never saw it.
    expect(demo.calls).toHaveLength(1);
    expect(live.calls).toHaveLength(0);
  });

  it('a live store can simulate even when its live gateway cannot be built (ADAPTERS=fake)', async () => {
    await seedStore(LIVE_STORE, 'live');
    const demo = gatewayStub(true);

    const result = await createCheckout(null, demo).execute(SESSION, channel, true);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.simulated).toBe(true);
    expect(demo.calls).toHaveLength(1);
  });

  it('keeps the store-not-connected refusal for a real checkout of a live store without a gateway', async () => {
    await seedStore(LIVE_STORE, 'live');
    const demo = gatewayStub(true);

    expect(await createCheckout(null, demo).execute(SESSION, channel)).toEqual({
      ok: false,
      error: 'store-not-connected',
    });
    expect(demo.calls).toHaveLength(0);
    // No checkout was opened and the cart was not locked.
    expect(await repos.checkouts.findLatestBySessionId(SESSION)).toBeNull();
  });

  it('forces simulated when the resolved store gateway is the simulated provider (#397)', async () => {
    await seedStore(LIVE_STORE, 'live');
    const fakeAsStore = gatewayStub(true);

    const result = await createCheckout(fakeAsStore, fakeAsStore).execute(SESSION, channel, false);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // The live store record resolves to the simulated provider (e.g. outside the live-payments
    // policy): the server must not create a real checkout the fake bank would settle.
    expect(result.value.simulated).toBe(true);
    expect(fakeAsStore.calls).toHaveLength(1);
  });
  it('forces simulated on a demo store and ignores a client trying to make it real', async () => {
    for (const requested of [undefined, false]) {
      repos = inMemoryRepositories();
      await seedStore(DEMO_STORE, 'demo');
      const live = gatewayStub(false);
      const demo = gatewayStub(true);
      const result = await createCheckout(live, demo).execute(SESSION, channel, requested);
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.value.simulated).toBe(true);
      expect(demo.calls).toHaveLength(1);
      expect(live.calls).toHaveLength(0);
    }
  });
});
