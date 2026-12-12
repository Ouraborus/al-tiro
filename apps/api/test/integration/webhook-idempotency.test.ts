import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import {
  Checkout,
  checkoutId,
  paymentRequestId,
  sessionId,
  type DomainEvent,
  type StoreId,
} from '@al-tiro/domain';
import {
  DEMO_STORE,
  FixedClock,
  OTHER_STORE,
  SequentialIds,
  StaticPaymentGatewayResolver,
  aRequestedCheckout,
} from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { InMemoryOperationCounters } from '../../src/adapters/observability/in-memory-operation-counters.js';
import { openSqliteDatabase } from '../../src/adapters/persistence/sqlite/sqlite-database.js';
import { sqliteRepositories } from '../../src/adapters/persistence/sqlite/sqlite-repositories.js';
import { FakeWebhookAccountHint } from '../../src/adapters/payments/webhook-account-hints.js';
import { InMemoryEventBus } from '../../src/adapters/realtime/in-memory-event-bus.js';
import type { PaymentGateway, PaymentWebhookEvent } from '../../src/application/ports/payment-gateway.js';
import { PaymentSettlement } from '../../src/application/services/payment-settlement.js';
import { HandlePaymentWebhook } from '../../src/application/use-cases/payments/handle-payment-webhook.js';

/**
 * Webhook idempotency across API instances (#222, ADR-0017 phase 4).
 *
 * Two independent SQLite connections to one database file stand in for two API processes sharing
 * one database: separate repositories, separate event buses, separate in-memory state. Only the
 * database is shared, so a duplicate delivery can only be a no-op if the delivery identity lives
 * there. The clock is fixed; the claim TTL is much longer than any test, which is exactly the point
 * — these tests never rely on lease expiry.
 */

const NOW = new Date('2026-12-01T12:00:00.000Z');
const rawWebhook = { headers: {}, body: '{}' };

const aPaidEvent = (checkout: Checkout, eventId: string): PaymentWebhookEvent => ({
  type: 'paid',
  eventId,
  checkoutId: checkout.id,
  paymentRequestId: null,
  accountId: null,
  amount: checkout.amount,
  reference: 'SPEI-CROSS-1',
  occurredAt: new Date('2026-12-01T12:01:00.000Z'),
});

const gatewayReturning = (event: PaymentWebhookEvent): PaymentGateway => ({
  simulated: false,
  createRequest: () => {
    throw new Error('not used');
  },
  getStatus: () => {
    throw new Error('not used');
  },
  parseWebhook: () => ({ ok: true, value: event }),
});

/** One API instance: its own connection, repositories, event bus and handler over the shared file. */
function instance(
  file: string,
  gateways: Iterable<readonly [StoreId, PaymentGateway]>,
  settlementOverride?: PaymentSettlement,
) {
  const db = openSqliteDatabase(file);
  const repos = sqliteRepositories(db);
  const logger = new MemoryLogger();
  const bus = new InMemoryEventBus();
  const published: DomainEvent[] = [];
  bus.subscribe((event) => published.push(event));
  const clock = new FixedClock(NOW.toISOString());
  const settlement =
    settlementOverride ??
    new PaymentSettlement({
      repos,
      clock,
      ids: new SequentialIds('instance'),
      events: bus,
      logger,
      counters: new InMemoryOperationCounters(),
    });
  const webhook = new HandlePaymentWebhook({
    repos,
    gateways: new StaticPaymentGatewayResolver(gateways),
    settlement,
    logger,
    accountHint: new FakeWebhookAccountHint(),
    clock,
  });
  return { db, repos, logger, published, webhook };
}

const countReceipts = (db: DatabaseSync, checkout: Checkout): number =>
  Number(
    (
      db.prepare('SELECT COUNT(*) AS receipts FROM receipts WHERE checkout_id = ?').get(checkout.id) as {
        receipts: number;
      }
    ).receipts,
  );

const deliveryStatus = (db: DatabaseSync, eventId: string): string | null => {
  const row = db.prepare('SELECT status FROM provider_events WHERE event_id = ?').get(eventId) as
    { status: string } | undefined;
  return row?.status ?? null;
};

const paymentsConfirmed = (published: readonly DomainEvent[]): number =>
  published.filter((event) => event.type === 'PaymentConfirmed').length;

/** A requested checkout whose session and request ids are distinct from the shared builders. */
const aCheckoutFor = (store: StoreId, id: string, session: string, request: string): Checkout => {
  const base = aRequestedCheckout();
  const snapshot = base.toSnapshot();
  return Checkout.restore({
    ...snapshot,
    id: checkoutId(id),
    storeId: store,
    sessionId: sessionId(session),
    paymentRequest: snapshot.paymentRequest && {
      ...snapshot.paymentRequest,
      id: paymentRequestId(request),
    },
  });
};

describe('webhook idempotency across API instances (#222)', () => {
  const dirs: string[] = [];
  const databases: DatabaseSync[] = [];

  const tempDatabase = (): string => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-webhook-idem-'));
    dirs.push(dir);
    return join(dir, 'al-tiro.db');
  };

  const track = <T extends { db: DatabaseSync }>(created: T): T => {
    databases.push(created.db);
    return created;
  };

  /** Seeds a database through a short-lived connection, as a first instance would have. */
  const seed = async (file: string, checkouts: readonly Checkout[]): Promise<void> => {
    const db = openSqliteDatabase(file);
    const repos = sqliteRepositories(db);
    for (const checkout of checkouts) await repos.checkouts.save(checkout);
    db.close();
  };

  afterEach(() => {
    for (const db of databases.splice(0)) {
      try {
        db.close();
      } catch {
        // Already closed by a "restart" test.
      }
    }
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('settles once and answers duplicate when two instances receive the same delivery', async () => {
    const file = tempDatabase();
    const checkout = aRequestedCheckout();
    await seed(file, [checkout]);
    const event = aPaidEvent(checkout, 'evt-cross-duplicate');
    const first = track(instance(file, [[DEMO_STORE, gatewayReturning(event)]]));
    const second = track(instance(file, [[DEMO_STORE, gatewayReturning(event)]]));

    const results = await Promise.all([
      first.webhook.execute(DEMO_STORE, rawWebhook),
      second.webhook.execute(DEMO_STORE, rawWebhook),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual(['applied', 'duplicate']);
    expect(countReceipts(first.db, checkout)).toBe(1);
    expect(paymentsConfirmed([...first.published, ...second.published])).toBe(1);
    expect((await first.repos.checkouts.findById(checkout.id))?.status).toBe('paid');
    // The delivery identity is completed in the database, not just in the winner's memory.
    expect(deliveryStatus(second.db, 'evt-cross-duplicate')).toBe('completed');
  });

  it('still detects the duplicate after a restart (new repositories over the reopened file)', async () => {
    const file = tempDatabase();
    const checkout = aRequestedCheckout();
    await seed(file, [checkout]);
    const event = aPaidEvent(checkout, 'evt-cross-restart');

    const before = instance(file, [[DEMO_STORE, gatewayReturning(event)]]);
    expect(await before.webhook.execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'applied' });
    before.db.close();

    const restarted = track(instance(file, [[DEMO_STORE, gatewayReturning(event)]]));
    expect(await restarted.webhook.execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'duplicate' });
    expect(countReceipts(restarted.db, checkout)).toBe(1);
    expect(restarted.published).toEqual([]);
  });

  it('releases the claim when settlement throws, so another instance processes the retry', async () => {
    const file = tempDatabase();
    const checkout = aRequestedCheckout();
    await seed(file, [checkout]);
    const event = aPaidEvent(checkout, 'evt-cross-retry');
    const throwingSettlement = {
      apply: async () => {
        throw new Error('settlement exploded');
      },
    } as unknown as PaymentSettlement;

    const failed = track(instance(file, [[DEMO_STORE, gatewayReturning(event)]], throwingSettlement));
    await expect(failed.webhook.execute(DEMO_STORE, rawWebhook)).rejects.toThrow('settlement exploded');
    // The claim was dropped immediately: the retry does not wait for the lease TTL.
    expect(deliveryStatus(failed.db, 'evt-cross-retry')).toBeNull();

    const retry = track(instance(file, [[DEMO_STORE, gatewayReturning(event)]]));
    expect(await retry.webhook.execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'applied' });
    expect(countReceipts(retry.db, checkout)).toBe(1);
    expect(deliveryStatus(retry.db, 'evt-cross-retry')).toBe('completed');
  });

  it('processes the same event id for a different store as its own delivery', async () => {
    const file = tempDatabase();
    const checkoutA = aRequestedCheckout();
    const checkoutB = aCheckoutFor(OTHER_STORE, 'co-other', 'session-2', 'pr-other');
    await seed(file, [checkoutA, checkoutB]);
    const eventA = aPaidEvent(checkoutA, 'evt-cross-shared');
    const eventB = aPaidEvent(checkoutB, 'evt-cross-shared');
    const api = track(
      instance(file, [
        [DEMO_STORE, gatewayReturning(eventA)],
        [OTHER_STORE, gatewayReturning(eventB)],
      ]),
    );

    expect(await api.webhook.execute(DEMO_STORE, rawWebhook)).toEqual({ status: 'applied' });
    // Same provider event id, other store: a different identity, so it is not a duplicate.
    expect(await api.webhook.execute(OTHER_STORE, rawWebhook)).toEqual({ status: 'applied' });
    expect(countReceipts(api.db, checkoutA)).toBe(1);
    expect(countReceipts(api.db, checkoutB)).toBe(1);
    expect(
      (
        api.db
          .prepare("SELECT COUNT(*) AS total FROM provider_events WHERE event_id = 'evt-cross-shared'")
          .get() as {
          total: number;
        }
      ).total,
    ).toBe(2);
  });
});
