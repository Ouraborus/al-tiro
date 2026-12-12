import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Checkout,
  EntryCode,
  ShoppingSession,
  Store,
  checkoutId,
  noDiscounts,
  paymentRequestId,
  sessionId,
  type Cart,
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
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { InMemoryOperationCounters } from '../../../src/adapters/observability/in-memory-operation-counters.js';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { openSqliteDatabase } from '../../../src/adapters/persistence/sqlite/sqlite-database.js';
import { sqliteRepositories } from '../../../src/adapters/persistence/sqlite/sqlite-repositories.js';
import { RepositoryStoreDirectory } from '../../../src/adapters/stores/repository-store-directory.js';
import type { PaymentGateway } from '../../../src/application/ports/payment-gateway.js';
import type {
  CheckoutRepository,
  CheckoutSaveResult,
  Repositories,
} from '../../../src/application/ports/repositories/index.js';
import { CreateCheckout } from '../../../src/application/use-cases/shopping/create-checkout.js';

const SESSION = sessionId('session-1');
const NOW = new Date('2026-12-01T12:00:00.000Z');

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

/** A provider stub: records the charges attempted and answers a scripted request. */
const gatewayStub = () => {
  const calls: unknown[] = [];
  const gateway: PaymentGateway = {
    simulated: false,
    createRequest: (input) => {
      calls.push(input);
      return Promise.resolve({
        ok: true as const,
        value: {
          id: paymentRequestId('pr-ours'),
          expiresAt: new Date('2026-12-01T12:06:00.000Z'),
          channel: 'push' as const,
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

/** A requested checkout that another request could have inserted for the same session. */
function requestedFor(cart: Cart, id: string, request: string): Checkout {
  const locked = cart.lock();
  if (!locked.ok) throw new Error(`fixture: ${locked.error}`);
  const opened = Checkout.open({
    id: checkoutId(id),
    cart: locked.value,
    now: NOW,
    discounts: noDiscounts,
  });
  if (!opened.ok) throw new Error(`fixture: ${opened.error}`);
  const requested = opened.value.markRequested(
    {
      id: paymentRequestId(request),
      expiresAt: new Date('2026-12-01T12:06:00.000Z'),
      channel: 'push',
      link: null,
      qrPayload: null,
    },
    NOW,
  );
  if (!requested.ok) throw new Error(`fixture: ${requested.error}`);
  return requested.value.checkout;
}

/**
 * A repository that lets another request insert its active checkout between the CreateCheckout
 * pre-check and our insert: the check-then-act race the partial unique index must catch.
 */
class RaceInjectingCheckouts implements CheckoutRepository {
  private injected = false;

  constructor(
    private readonly inner: CheckoutRepository,
    private readonly winner: () => Checkout,
  ) {}

  findById: CheckoutRepository['findById'] = (id) => this.inner.findById(id);
  findByPaymentRequestId: CheckoutRepository['findByPaymentRequestId'] = (id) =>
    this.inner.findByPaymentRequestId(id);
  findLatestBySessionId: CheckoutRepository['findLatestBySessionId'] = (id) =>
    this.inner.findLatestBySessionId(id);
  listPaidByBuyer: CheckoutRepository['listPaidByBuyer'] = (buyerId, query) =>
    this.inner.listPaidByBuyer(buyerId, query);
  listRequested: CheckoutRepository['listRequested'] = () => this.inner.listRequested();
  listExpiredSince: CheckoutRepository['listExpiredSince'] = (since) => this.inner.listExpiredSince(since);
  findNeedsReview: CheckoutRepository['findNeedsReview'] = (store) => this.inner.findNeedsReview(store);
  countNeedsReview: CheckoutRepository['countNeedsReview'] = () => this.inner.countNeedsReview();
  markNeedsReview: CheckoutRepository['markNeedsReview'] = (id, mark) => this.inner.markNeedsReview(id, mark);
  clearNeedsReview: CheckoutRepository['clearNeedsReview'] = (id) => this.inner.clearNeedsReview(id);
  deleteUnpaidBefore: CheckoutRepository['deleteUnpaidBefore'] = (store, cutoff, limit) =>
    this.inner.deleteUnpaidBefore(store, cutoff, limit);

  async save(checkout: Checkout): Promise<CheckoutSaveResult> {
    if (!this.injected) {
      this.injected = true;
      // The other request won the insert while this one was between its check and its write.
      await this.inner.save(this.winner());
    }
    return this.inner.save(checkout);
  }
}

describe('CreateCheckout under a concurrent request (#174)', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let logger: MemoryLogger;
  let cart: Cart;

  beforeEach(async () => {
    repos = inMemoryRepositories();
    clock = new FixedClock(NOW.toISOString());
    logger = new MemoryLogger();
    const store = Store.register({
      id: DEMO_STORE,
      name: 'Súper Al Tiro Demo',
      branch: null,
      entryCode: unwrapCode('demo'),
      paymentMode: 'demo',
      now: new Date(0),
    });
    if (!store.ok) throw new Error(store.error);
    await repos.stores.save(store.value);
    await repos.sessions.save(ShoppingSession.start({ id: SESSION, storeId: DEMO_STORE, now: NOW }));
    const withItem = anOpenCart().addUnits(aUnitProduct(), 1);
    if (!withItem.ok) throw new Error(withItem.error);
    cart = withItem.value;
    await repos.carts.save(cart);
    await repos.catalog.save(aUnitProduct());
  });

  const createCheckout = (checkouts: CheckoutRepository, gateway: PaymentGateway) =>
    new CreateCheckout({
      repos: { ...repos, checkouts },
      stores: new RepositoryStoreDirectory(repos.stores),
      gateways: new StaticPaymentGatewayResolver([[DEMO_STORE, gateway]]),
      clock,
      ids: new SequentialIds('t'),
      events: new RecordingEventPublisher(),
      logger,
      counters: new InMemoryOperationCounters(),
      discounts: noDiscounts,
    });

  it('answers checkout-in-progress, not 500, when another request inserted first', async () => {
    const winner = requestedFor(cart, 'co-winner', 'pr-winner');
    const checkouts = new RaceInjectingCheckouts(repos.checkouts, () => winner);
    const { gateway, calls } = gatewayStub();

    const result = await createCheckout(checkouts, gateway).execute(SESSION, {
      kind: 'push',
      phone: '5512345678',
    });

    expect(result).toEqual({ ok: false, error: 'checkout-in-progress' });
    // The losing request never reached the provider: the shopper cannot be charged twice.
    expect(calls).toHaveLength(0);
    expect(await repos.checkouts.listRequested()).toHaveLength(1);
    expect(logger.entries.map((entry) => entry.message)).toContain('checkout creation lost the race');
  });
});

/**
 * Provider request idempotency does not depend on process memory (#222, second bullet).
 *
 * The deterministic idempotency key is the checkout id (`CreateCheckout`), and the one-active-
 * checkout-per-session invariant (#174, migration 13) is what stops a second instance from
 * creating a *second checkout* — therefore a second provider request — even though the in-process
 * gateway cache (and the request it remembers) is lost between instances. These instances share
 * only the database file.
 */
describe('CreateCheckout provider idempotency across instances (#222)', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const tempFile = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-checkout-idem-'));
    dirs.push(dir);
    return join(dir, 'al-tiro.db');
  };

  /** One API instance: its own connection, repositories, gateway and id generator. */
  const instance = (file: string, gateway: PaymentGateway, idsPrefix: string) => {
    const db = openSqliteDatabase(file);
    const repos = sqliteRepositories(db);
    const clock = new FixedClock(NOW.toISOString());
    const createCheckout = new CreateCheckout({
      repos,
      stores: new RepositoryStoreDirectory(repos.stores),
      gateways: new StaticPaymentGatewayResolver([[DEMO_STORE, gateway]]),
      clock,
      ids: new SequentialIds(idsPrefix),
      events: new RecordingEventPublisher(),
      logger: new MemoryLogger(),
      counters: new InMemoryOperationCounters(),
      discounts: noDiscounts,
    });
    return { db, repos, createCheckout };
  };

  it('creates exactly one provider request for one session across two instances', async () => {
    const file = tempFile();
    const setup = instance(file, gatewayStub().gateway, 'setup');
    const store = Store.register({
      id: DEMO_STORE,
      name: 'Súper Al Tiro Demo',
      branch: null,
      entryCode: unwrapCode('demo'),
      paymentMode: 'demo',
      now: new Date(0),
    });
    if (!store.ok) throw new Error(store.error);
    await setup.repos.stores.save(store.value);
    await setup.repos.sessions.save(ShoppingSession.start({ id: SESSION, storeId: DEMO_STORE, now: NOW }));
    const withItem = anOpenCart().addUnits(aUnitProduct(), 1);
    if (!withItem.ok) throw new Error(withItem.error);
    await setup.repos.carts.save(withItem.value);
    await setup.repos.catalog.save(aUnitProduct());

    const gatewayA = gatewayStub();
    const gatewayB = gatewayStub();
    const first = instance(file, gatewayA.gateway, 'instance-a');
    const second = instance(file, gatewayB.gateway, 'instance-b');
    const channel = { kind: 'push' as const, phone: '5512345678' };

    const results = await Promise.all([
      first.createCheckout.execute(SESSION, channel),
      second.createCheckout.execute(SESSION, channel),
    ]);

    // Exactly one checkout was created (the other request lost the active-checkout invariant),
    // so exactly one provider request left the API: two gateway caches did not duplicate it.
    const winners = results.filter((result) => result.ok);
    expect(winners).toHaveLength(1);
    const calls = [...gatewayA.calls, ...gatewayB.calls];
    expect(calls).toHaveLength(1);
    const winner = winners[0];
    if (!winner?.ok) throw new Error('a checkout must win');
    // The key is the checkout id, deterministic without any in-process state.
    expect(calls[0]).toMatchObject({
      checkoutId: winner.value.id,
      idempotencyKey: winner.value.id,
    });
    expect((await first.repos.checkouts.listRequested()).map((checkout) => checkout.id)).toEqual([
      winner.value.id,
    ]);

    // A later attempt from either instance is refused before it can reach the provider.
    expect(await second.createCheckout.execute(SESSION, channel)).toEqual({
      ok: false,
      error: 'checkout-in-progress',
    });
    expect([...gatewayA.calls, ...gatewayB.calls]).toHaveLength(1);

    first.db.close();
    second.db.close();
    setup.db.close();
  });
});
