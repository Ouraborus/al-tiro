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
import { CreateCheckoutRequest } from '@al-tiro/contracts';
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
 * #397, product rule: the checkout's immutable payment mode is the server's answer, never the
 * shopper's. A demo store (or any store this deployment serves with the simulated provider) opens
 * a simulated checkout; a genuine live store always charges real CoDi through its own pey account.
 */
describe('CreateCheckout simulated mode derives from the store gateway (#397)', () => {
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

  /** The test double of the composition root: the demo store always resolves the simulated bank. */
  const createCheckout = (
    live: ReturnType<typeof gatewayStub> | null,
    demo: ReturnType<typeof gatewayStub>,
  ) =>
    new CreateCheckout({
      repos,
      stores: new RepositoryStoreDirectory(repos.stores),
      gateways: new StaticPaymentGatewayResolver(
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

  it('a live store opens a real CoDi checkout through its own provider', async () => {
    await seedStore(LIVE_STORE, 'live');
    const live = gatewayStub(false);
    const demo = gatewayStub(true);

    const result = await createCheckout(live, demo).execute(SESSION, channel);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.simulated).toBe(false);
    expect(result.value.status).toBe('requested');
    expect(live.calls).toHaveLength(1);
    // The simulated provider must never see a live store's charge.
    expect(demo.calls).toHaveLength(0);
  });

  it('a demo store opens a simulated checkout against the simulated provider', async () => {
    await seedStore(DEMO_STORE, 'demo');
    const live = gatewayStub(false);
    const demo = gatewayStub(true);

    const result = await createCheckout(live, demo).execute(SESSION, channel);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.simulated).toBe(true);
    expect(demo.calls).toHaveLength(1);
    expect(live.calls).toHaveLength(0);
  });

  it('a live store this deployment serves simulated opens a simulated checkout', async () => {
    await seedStore(LIVE_STORE, 'live');
    const simulated = gatewayStub(true);

    // The resolver answers the simulated provider for a live-mode store: that is the deployment's
    // answer (e.g. the store is outside the live-payments policy), so the checkout is simulated.
    const result = await createCheckout(simulated, simulated).execute(SESSION, channel);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // A live store can never create a real checkout the fake bank would settle.
    expect(result.value.simulated).toBe(true);
    expect(simulated.calls).toHaveLength(1);
  });

  it('a live store without a usable gateway refuses instead of falling back to the simulation', async () => {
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

  it('cannot be asked for by the client: the request schema strips any simulated field', async () => {
    await seedStore(LIVE_STORE, 'live');
    const live = gatewayStub(false);
    const demo = gatewayStub(true);

    // What the HTTP layer hands the use case: zod drops the unknown field instead of passing it on.
    const parsed = CreateCheckoutRequest.parse({ channel, simulated: true });
    expect(parsed).toEqual({ channel });

    const result = await createCheckout(live, demo).execute(SESSION, parsed.channel);

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.simulated).toBe(false);
    expect(live.calls).toHaveLength(1);
    expect(demo.calls).toHaveLength(0);
  });
});
