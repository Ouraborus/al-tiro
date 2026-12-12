import { ok, type DomainEvent } from '@al-tiro/domain';
import {
  DEMO_STORE,
  FixedClock,
  PAYMENT_REQUEST,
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
import type { PaymentGateway, PaymentStatusSnapshot } from '../../src/application/ports/payment-gateway.js';
import type { Repositories } from '../../src/application/ports/repositories/index.js';
import { PaymentSettlement } from '../../src/application/services/payment-settlement.js';
import { HandlePaymentWebhook } from '../../src/application/use-cases/payments/handle-payment-webhook.js';
import { ReconcilePayments } from '../../src/application/use-cases/payments/reconcile-payments.js';
import type { DatabaseSync } from 'node:sqlite';

const NOW = new Date('2026-12-01T12:00:00.000Z');

/** The payment pipeline against SQLite, with a bus the test can inspect. */
function pipeline(repos: Repositories, gateway: PaymentGateway, clock: FixedClock) {
  const logger = new MemoryLogger();
  const counters = new InMemoryOperationCounters();
  const bus = new InMemoryEventBus();
  const published: DomainEvent[] = [];
  bus.subscribe((event) => published.push(event));
  const settlement = new PaymentSettlement({
    repos,
    clock,
    ids: new SequentialIds('t'),
    events: bus,
    logger,
    counters,
  });
  const gateways = new StaticPaymentGatewayResolver([[DEMO_STORE, gateway]]);
  return {
    published,
    logger,
    webhook: new HandlePaymentWebhook({
      repos,
      gateways,
      settlement,
      logger,
      accountHint: new FakeWebhookAccountHint(),
      clock,
    }),
    settlement,
    reconcile: new ReconcilePayments({ repos, gateways, settlement, clock, logger, counters }),
  };
}

const paidWebhookEvent = (checkout: ReturnType<typeof aRequestedCheckout>) => ({
  type: 'paid' as const,
  eventId: 'evt-race-1',
  checkoutId: checkout.id,
  paymentRequestId: null,
  accountId: null,
  amount: checkout.amount,
  reference: 'SPEI-RACE-1',
  occurredAt: new Date('2026-12-01T12:01:00.000Z'),
});

const rawWebhook = { headers: {}, body: '{}' };

const countReceipts = (db: DatabaseSync, checkoutId: string): number =>
  Number(
    (
      db.prepare('SELECT COUNT(*) AS receipts FROM receipts WHERE checkout_id = ?').get(checkoutId) as {
        receipts: number;
      }
    ).receipts,
  );

describe('payment settlement under concurrent writers (#174)', () => {
  const databases: DatabaseSync[] = [];

  const sqlite = () => {
    const db = openSqliteDatabase(':memory:');
    databases.push(db);
    return { db, repos: sqliteRepositories(db) };
  };

  afterEach(() => {
    for (const db of databases.splice(0)) db.close();
  });

  it('a webhook racing a stale reconciliation keeps `paid`, one receipt and one PaymentConfirmed', async () => {
    const { db, repos } = sqlite();
    const clock = new FixedClock(NOW.toISOString());
    const checkout = aRequestedCheckout();
    await repos.checkouts.save(checkout);

    // Reconciliation holds the stale `requested` snapshot while it waits on the provider.
    let releasePoll!: () => void;
    const pollGate = new Promise<void>((resolve) => (releasePoll = resolve));
    let pollStarted!: () => void;
    const started = new Promise<void>((resolve) => (pollStarted = resolve));

    const gateway: PaymentGateway = {
      simulated: false,
      createRequest: () => {
        throw new Error('not used');
      },
      parseWebhook: () => ok(paidWebhookEvent(checkout)),
      getStatus: async (query): Promise<{ ok: true; value: PaymentStatusSnapshot }> => {
        pollStarted();
        await pollGate;
        // Still pending, but past its deadline: the stale sweep would expire the checkout.
        return ok({
          paymentRequestId: query.paymentRequestId,
          status: 'pending',
          amount: checkout.amount,
          reference: null,
          paidAt: null,
        });
      },
    };
    const { logger, published, webhook, reconcile } = pipeline(repos, gateway, clock);

    // Past the reconciliation delay and past the request deadline.
    clock.advance(6 * 60_000);

    const reconciliation = reconcile.execute();
    await started;

    const webhookRun = (async () => {
      const result = await webhook.execute(DEMO_STORE, rawWebhook);
      releasePoll(); // only now may the stale sweep continue
      return result;
    })();
    const [webhookResult, reconcileResult] = await Promise.all([webhookRun, reconciliation]);

    expect(webhookResult).toEqual({ status: 'applied' });
    // The stale expiry lost the write: nothing was applied a second time.
    expect(reconcileResult).toMatchObject({ checked: 1, applied: 0 });
    const stored = await repos.checkouts.findById(checkout.id);
    expect(stored?.status).toBe('paid');
    expect(stored?.payment?.reference).toBe('SPEI-RACE-1');
    expect(countReceipts(db, checkout.id)).toBe(1);
    expect(published.filter((event) => event.type === 'PaymentConfirmed')).toHaveLength(1);
    expect(logger.entries.map((entry) => entry.message)).toContain('payment outcome lost the write race');
  });

  it('rejects the stale of two checkout writers, reloads once and reports duplicate (#175)', async () => {
    const { db, repos } = sqlite();
    const clock = new FixedClock(NOW.toISOString());
    const checkout = aRequestedCheckout();
    await repos.checkouts.save(checkout);
    const gateway: PaymentGateway = {
      simulated: false,
      createRequest: () => {
        throw new Error('not used');
      },
      parseWebhook: () => {
        throw new Error('not used');
      },
      getStatus: () => {
        throw new Error('not used');
      },
    };
    const { logger, published, settlement } = pipeline(repos, gateway, clock);
    const paidAt = new Date('2026-12-01T12:01:00.000Z');
    const paid = {
      type: 'paid' as const,
      paymentRequestId: PAYMENT_REQUEST,
      amount: checkout.amount,
      reference: 'SPEI-VERSION-WINNER',
      paidAt,
    };
    const cancelled = {
      type: 'failed' as const,
      paymentRequestId: PAYMENT_REQUEST,
      reason: 'cancelled-by-bank',
    };

    // Both writers read the same version and save at the same time: one mutation can survive.
    const [winner, loser] = await Promise.all([
      settlement.apply(checkout, paid),
      settlement.apply(checkout, cancelled),
    ]);

    expect(winner).toBe('applied');
    // The loser reloaded the settled checkout and answered `duplicate`, never `needs-review`.
    expect(loser).toBe('duplicate');
    const stored = await repos.checkouts.findById(checkout.id);
    expect(stored?.status).toBe('paid');
    expect(stored?.version).toBe(checkout.version + 1);
    expect(stored?.payment?.reference).toBe('SPEI-VERSION-WINNER');
    expect(countReceipts(db, checkout.id)).toBe(1);
    expect(published.filter((event) => event.type === 'PaymentConfirmed')).toHaveLength(1);
    expect(logger.entries.map((entry) => entry.message)).toContain(
      'payment outcome reloaded after a stale save',
    );
  });

  it('two simultaneous deliveries of the same webhook create one receipt and answer duplicate', async () => {
    const { db, repos } = sqlite();
    const clock = new FixedClock(NOW.toISOString());
    const checkout = aRequestedCheckout();
    await repos.checkouts.save(checkout);

    const gateway: PaymentGateway = {
      simulated: false,
      createRequest: () => {
        throw new Error('not used');
      },
      parseWebhook: () => ok(paidWebhookEvent(checkout)),
      getStatus: () => {
        throw new Error('not used');
      },
    };
    const { published, webhook } = pipeline(repos, gateway, clock);

    const [first, second] = await Promise.all([
      webhook.execute(DEMO_STORE, rawWebhook),
      webhook.execute(DEMO_STORE, rawWebhook),
    ]);

    // One delivery settles it; the other observes the settled state instead of crashing on the
    // receipts.checkout_id unique constraint.
    expect([first.status, second.status].sort()).toEqual(['applied', 'duplicate']);
    expect(countReceipts(db, checkout.id)).toBe(1);
    expect(published.filter((event) => event.type === 'PaymentConfirmed')).toHaveLength(1);
    expect((await repos.checkouts.findById(checkout.id))?.status).toBe('paid');
  });
});
