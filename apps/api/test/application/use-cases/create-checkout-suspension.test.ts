import { EntryCode, ShoppingSession, Store, paymentAccount, sessionId, type StoreId } from '@al-tiro/domain';
import { DEMO_STORE, FixedClock, SequentialIds, aUnitProduct, anOpenCart } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { RecordingEventPublisher } from '../../../src/adapters/events/recording-event-publisher.js';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { InMemoryOperationCounters } from '../../../src/adapters/observability/in-memory-operation-counters.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { StaticPaymentGatewayResolver } from '../../../src/adapters/payments/static-payment-gateway-resolver.js';
import { RepositoryStoreDirectory } from '../../../src/adapters/stores/repository-store-directory.js';
import type { PaymentGateway } from '../../../src/application/ports/payment-gateway.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { CreateCheckout } from '../../../src/application/use-cases/shopping/create-checkout.js';

const SESSION = sessionId('session-1');
const ACCOUNT_REF = `store/${DEMO_STORE}/pey`;

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

/** A provider stub: records how many charges were attempted and answers the scripted result. */
const gatewayStub = (result: Awaited<ReturnType<PaymentGateway['createRequest']>>) => {
  const calls: unknown[] = [];
  const gateway: PaymentGateway = {
    createRequest: (input) => {
      calls.push(input);
      return Promise.resolve(result);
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

describe('CreateCheckout and suspended payment accounts', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let logger: MemoryLogger;

  const seed = async (
    options: { suspended?: boolean; mode?: 'demo' | 'live'; withAccount?: boolean } = {},
  ): Promise<StoreId> => {
    const registered = Store.register({
      id: DEMO_STORE,
      name: 'Súper Al Tiro Demo',
      branch: null,
      entryCode: unwrapCode('demo'),
      paymentMode: options.mode ?? 'demo',
      now: new Date(0),
    });
    if (!registered.ok) throw new Error(registered.error);
    let store = registered.value;
    if (options.withAccount !== false) {
      const account = paymentAccount({
        provider: 'pey',
        secretRef: ACCOUNT_REF,
        apiKeyId: '01JKEY',
        connectedAt: new Date(0),
      });
      if (!account.ok) throw new Error(account.error);
      store = store.connectPaymentAccount(account.value);
      if (options.suspended) store = store.suspend('key-rejected', new Date('2026-12-01T11:00:00.000Z'));
    }
    await repos.stores.save(store);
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
      counters: new InMemoryOperationCounters(),
    });

  beforeEach(() => {
    repos = inMemoryRepositories();
    clock = new FixedClock('2026-12-01T12:00:00.000Z');
    logger = new MemoryLogger();
  });

  it('refuses a suspended account before asking the provider or locking the cart', async () => {
    await seed({ suspended: true });
    const { gateway, calls } = gatewayStub({ ok: true, value: {} as never });

    const result = await createCheckout(gateway).execute(SESSION, { kind: 'push', phone: '5512345678' });

    expect(result).toEqual({ ok: false, error: 'store-not-connected' });
    expect(calls).toHaveLength(0);
    expect(await repos.checkouts.findLatestBySessionId(SESSION)).toBeNull();
    expect((await repos.carts.findBySessionId(SESSION))?.status).toBe('open');
  });

  it('suspends the store as key-rejected when the provider refuses its key', async () => {
    await seed();
    const { gateway } = gatewayStub({ ok: false, error: 'key-rejected' });

    const result = await createCheckout(gateway).execute(SESSION, { kind: 'push', phone: '5512345678' });

    expect(result).toEqual({ ok: false, error: 'payment-rejected' });
    const store = await repos.stores.findById(DEMO_STORE);
    expect(store?.isSuspended).toBe(true);
    expect(store?.suspensionReason).toBe('key-rejected');
    expect(store?.paymentMode).toBe('demo');
    // The shopper can retry: the cart was unlocked and the checkout failed.
    expect((await repos.carts.findBySessionId(SESSION))?.status).toBe('open');
    expect((await repos.checkouts.findLatestBySessionId(SESSION))?.status).toBe('failed');
    expect(logger.entries.map((e) => e.message)).toContain('merchant payment account suspended');
  });

  it('does not suspend on a validation rejection by the provider', async () => {
    await seed();
    const { gateway } = gatewayStub({ ok: false, error: 'provider-rejected' });

    expect(await createCheckout(gateway).execute(SESSION, { kind: 'push', phone: '5512345678' })).toEqual({
      ok: false,
      error: 'payment-rejected',
    });
    expect((await repos.stores.findById(DEMO_STORE))?.isSuspended).toBe(false);
  });

  it('does not suspend when the provider is merely unavailable', async () => {
    await seed();
    const { gateway } = gatewayStub({ ok: false, error: 'provider-unavailable' });

    expect(await createCheckout(gateway).execute(SESSION, { kind: 'push', phone: '5512345678' })).toEqual({
      ok: false,
      error: 'payment-provider-unavailable',
    });
    expect((await repos.stores.findById(DEMO_STORE))?.isSuspended).toBe(false);
  });
});
