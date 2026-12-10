import {
  Cart,
  Checkout,
  DEFAULT_TIME_ZONE,
  EntryCode,
  MerchantSession,
  Receipt,
  ShoppingSession,
  Store,
  WEBHOOK_SECRET_OVERLAP_MS,
  cartId,
  checkoutId,
  err,
  merchantId,
  paymentAccount,
  paymentRequestId,
  receiptId,
  sessionId,
  storeId,
  type MerchantId,
  type PaymentMode,
  type Result,
  type StoreId,
  type SuspensionReason,
} from '@al-tiro/domain';
import { FixedClock, aPaidCheckout, aRequestedCheckout } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { gate } from '../../support/concurrency.js';
import type { InMemoryAuthAttemptStore } from '../../../src/adapters/persistence/in-memory/in-memory-auth-attempt-store.js';
import { InMemorySecretStore } from '../../../src/adapters/secrets/in-memory-secret-store.js';
import type { Logger } from '../../../src/application/ports/logger.js';
import type { AuditCheckRepository } from '../../../src/application/ports/repositories/audit-check-repository.js';
import type { CartRepository } from '../../../src/application/ports/repositories/cart-repository.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import type { ProviderEventStore } from '../../../src/application/ports/provider-event-store.js';
import type { MerchantSessionRepository } from '../../../src/application/ports/repositories/merchant-session-repository.js';
import type { SessionRepository } from '../../../src/application/ports/repositories/session-repository.js';
import type {
  SecretReadError,
  SecretStore,
  SecretWriteError,
} from '../../../src/application/ports/secret-store.js';
import { AUDIT_EVIDENCE_RETENTION_DAYS } from '../../../src/application/services/audit-window.js';
import {
  RETENTION_BATCH_SIZE,
  RETENTION_RECEIPT_DAYS,
  RETENTION_SESSION_CART_HOURS,
  RETENTION_UNPAID_CHECKOUT_DAYS,
} from '../../../src/application/services/retention-policy.js';
import { CleanupRetiredWebhookSecrets } from '../../../src/application/use-cases/merchant/cleanup-retired-webhook-secrets.js';
import type { EnforceLivePaymentsPolicy } from '../../../src/application/use-cases/payments/enforce-live-payments-policy.js';
import type { IssueGlobalInvoices } from '../../../src/application/use-cases/invoicing/issue-global-invoices.js';
import {
  RunMaintenance,
  type RunMaintenanceDependencies,
} from '../../../src/application/use-cases/maintenance/run-maintenance.js';

const OWNER = merchantId('merchant-katia');
const BASE = new Date('2026-12-02T12:00:00.000Z');
const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;
const RETIRED_SECRET = 'whsec_retired_value_never_logged';
const THROTTLE_LIMIT = { limit: 5, windowMs: HOUR } as const;

const unwrapCode = (raw: string) => {
  const parsed = EntryCode.parse(raw);
  if (!parsed.ok) throw new Error(parsed.error);
  return parsed.value;
};

/** Records every probe and delete, so a test can prove a branch never touched a ref. */
class RecordingSecretStore implements SecretStore {
  readonly durable = true;
  readonly reads: string[] = [];
  readonly deleted: string[] = [];

  constructor(private readonly inner: SecretStore) {}

  get(ref: string): Promise<Result<string, SecretReadError>> {
    this.reads.push(ref);
    return this.inner.get(ref);
  }

  put(ref: string, value: string): Promise<Result<void, SecretWriteError>> {
    return this.inner.put(ref, value);
  }

  delete(ref: string): Promise<Result<void, SecretWriteError>> {
    this.deleted.push(ref);
    return this.inner.delete(ref);
  }
}

describe('RunMaintenance', () => {
  let repos: Repositories;
  let secrets: InMemorySecretStore;
  let clock: FixedClock;
  let logs: { level: string; message: string; context: Record<string, unknown> }[];
  let cleanup: CleanupRetiredWebhookSecrets;
  let maintenance: RunMaintenance;

  const logger: Logger = {
    info: (message, context = {}) => logs.push({ level: 'info', message, context }),
    warn: (message, context = {}) => logs.push({ level: 'warn', message, context }),
    error: (message, context = {}) => logs.push({ level: 'error', message, context }),
  };

  const maintenanceWith = (overrides: Partial<RunMaintenanceDependencies> = {}) =>
    new RunMaintenance({
      cleanupRetiredWebhookSecrets: cleanup,
      stores: repos.stores,
      secrets,
      merchantSessions: repos.merchantSessions,
      authAttempts: repos.authAttempts,
      auditChecks: repos.auditChecks,
      shoppingSessions: repos.sessions,
      carts: repos.carts,
      checkouts: repos.checkouts,
      receipts: repos.receipts,
      providerEvents: repos.providerEvents,
      retention: {
        sessionCartHours: RETENTION_SESSION_CART_HOURS,
        unpaidCheckoutDays: RETENTION_UNPAID_CHECKOUT_DAYS,
        receiptDays: RETENTION_RECEIPT_DAYS,
      },
      clock,
      logger,
      suspendedAlertAfterMs: DAY,
      auditEvidenceRetentionDays: AUDIT_EVIDENCE_RETENTION_DAYS,
      ...overrides,
    });

  const seedStore = async (options: {
    readonly id: StoreId;
    /** When the previous webhook secret was retired; `null` = never rotated. */
    readonly retiredAt?: Date | null;
    readonly suspendedAt?: Date | null;
    readonly suspensionReason?: SuspensionReason;
    readonly paymentMode?: PaymentMode;
    readonly merchantId?: MerchantId | null;
  }): Promise<void> => {
    const registered = Store.register({
      id: options.id,
      name: `Tienda ${String(options.id)}`,
      branch: null,
      entryCode: unwrapCode(`tienda-${String(options.id)}`),
      paymentMode: options.paymentMode ?? 'live',
      merchantId: options.merchantId === undefined ? OWNER : options.merchantId,
      now: BASE,
    });
    if (!registered.ok) throw new Error(registered.error);
    const retiredAt = options.retiredAt ?? null;
    const suspendedAt = options.suspendedAt ?? null;
    const account = paymentAccount({
      provider: 'pey',
      apiKeyId: null,
      secretRef: `store/${String(options.id)}/pey`,
      codiStatus: 'ACTIVE',
      connectedAt: BASE,
      suspendedAt,
      suspensionReason: suspendedAt === null ? null : (options.suspensionReason ?? 'key-rejected'),
      webhookSecretRotatedAt: retiredAt,
      previousWebhookSecretRetiredAt: retiredAt,
    });
    if (!account.ok) throw new Error(account.error);
    await repos.stores.save(registered.value.connectPaymentAccount(account.value));
  };

  const previousRef = (id: StoreId) => `store/${String(id)}/pey/webhook-secret.previous`;

  const session = (character: string, expiresAt: Date) =>
    MerchantSession.restore({
      tokenHash: character.repeat(64),
      merchantId: OWNER,
      createdAt: BASE,
      expiresAt,
    });

  const storeLogs = (message: string) => logs.filter((entry) => entry.message === message);

  beforeEach(() => {
    repos = inMemoryRepositories();
    secrets = new InMemorySecretStore();
    clock = new FixedClock(BASE);
    logs = [];
    cleanup = new CleanupRetiredWebhookSecrets({ stores: repos.stores, secrets, clock, logger });
    maintenance = maintenanceWith();
  });

  it('purges expired sessions and throttle rows but keeps valid ones', async () => {
    // Expired at the boundary: `isExpired`/SQL `expires_at <= now` both delete this one.
    await repos.merchantSessions.save(session('a', BASE));
    await repos.merchantSessions.save(session('b', new Date(BASE.getTime() + 12 * HOUR)));
    await repos.authAttempts.registerFailure('throttle-expired', THROTTLE_LIMIT, BASE);

    clock.advance(2 * HOUR);
    // A live window opened at the run instant: its expiry is still in the future.
    await repos.authAttempts.registerFailure('throttle-live', THROTTLE_LIMIT, clock.now());

    const counts = await maintenance.execute();

    expect(counts.merchantSessionsDeleted).toBe(1);
    expect(counts.throttleRowsDeleted).toBe(1);
    expect(await repos.merchantSessions.findByTokenHash('a'.repeat(64))).toBeNull();
    expect(await repos.merchantSessions.findByTokenHash('b'.repeat(64))).not.toBeNull();
    const attempts = repos.authAttempts as InMemoryAuthAttemptStore;
    expect(attempts.snapshot().map((row) => row.key)).toEqual(['throttle-live']);
    // The per-run counters are logged at info as one structured line.
    expect(storeLogs('maintenance run finished')).toEqual([
      {
        level: 'info',
        message: 'maintenance run finished',
        context: {
          retiredSecretsDeleted: 0,
          orphanSecretsDeleted: 0,
          merchantSessionsDeleted: 1,
          throttleRowsDeleted: 1,
          auditChecksDeleted: 0,
          providerEventsDeleted: 0,
          shoppingSessionsDeleted: 0,
          shoppingCartsDeleted: 0,
          unpaidCheckoutsDeleted: 0,
          receiptsDeleted: 0,
          longSuspendedStores: 0,
          globalInvoicesStamped: 0,
          globalInvoicesAtRisk: 0,
          storesDemoted: 0,
          credentialsPurged: 0,
        },
      },
    ]);
  });

  it('deletes an orphan previous ref when the account has no retired window', async () => {
    await seedStore({ id: storeId('store-a'), retiredAt: null });
    await secrets.put(previousRef(storeId('store-a')), RETIRED_SECRET);

    const counts = await maintenance.execute();

    expect(counts.orphanSecretsDeleted).toBe(1);
    expect(await secrets.get(previousRef(storeId('store-a')))).toEqual({ ok: false, error: 'not-found' });
    const logged = storeLogs('orphan retired webhook secret deleted');
    expect(logged).toHaveLength(1);
    expect(logged[0]?.context).toEqual({
      storeId: 'store-a',
      secretRef: 'store/store-a/pey',
      previousWebhookSecretRef: 'store/store-a/pey/webhook-secret.previous',
    });
    expect(JSON.stringify(logs)).not.toContain(RETIRED_SECRET);
  });

  it('deletes the retired window through the existing cleanup, then leaves no orphan', async () => {
    await seedStore({ id: storeId('store-a'), retiredAt: BASE });
    await secrets.put(previousRef(storeId('store-a')), RETIRED_SECRET);
    clock.advance(WEBHOOK_SECRET_OVERLAP_MS);

    expect(await maintenance.execute()).toMatchObject({
      retiredSecretsDeleted: 1,
      orphanSecretsDeleted: 0,
    });
    expect(await secrets.get(previousRef(storeId('store-a')))).toEqual({ ok: false, error: 'not-found' });
    const store = await repos.stores.findById(storeId('store-a'));
    expect(store?.paymentAccount?.previousWebhookSecretRetiredAt).toBeNull();
  });

  it('never probes or touches an account with a live overlap window', async () => {
    const recording = new RecordingSecretStore(secrets);
    await seedStore({ id: storeId('store-a'), retiredAt: BASE });
    await secrets.put(previousRef(storeId('store-a')), RETIRED_SECRET);
    clock.advance(WEBHOOK_SECRET_OVERLAP_MS - 1);

    const counts = await maintenanceWith({ secrets: recording }).execute();

    expect(counts.orphanSecretsDeleted).toBe(0);
    expect(counts.retiredSecretsDeleted).toBe(0);
    expect(recording.reads).not.toContain(previousRef(storeId('store-a')));
    expect(recording.deleted).not.toContain(previousRef(storeId('store-a')));
    expect(await secrets.get(previousRef(storeId('store-a')))).toEqual({ ok: true, value: RETIRED_SECRET });
  });

  it('does not write when there is no orphan ref', async () => {
    const recording = new RecordingSecretStore(secrets);
    await seedStore({ id: storeId('store-a'), retiredAt: null });

    const counts = await maintenanceWith({ secrets: recording }).execute();

    expect(counts.orphanSecretsDeleted).toBe(0);
    expect(recording.reads).toEqual([previousRef(storeId('store-a'))]);
    expect(recording.deleted).toEqual([]);
  });

  it('refreshes the demonstration sales on every pass when a refresher is wired (#293)', async () => {
    let calls = 0;
    const run = maintenanceWith({
      refreshDemoSales: async () => {
        calls += 1;
      },
    });

    await run.execute();
    await run.execute();

    // The hourly cadence is what keeps "Hoy" filling up and every new day seeded.
    expect(calls).toBe(2);
  });

  it('logs a failing demonstration refresh without failing the rest of the run (#293)', async () => {
    await seedStore({ id: storeId('store-a'), retiredAt: null });
    await secrets.put(previousRef(storeId('store-a')), RETIRED_SECRET);
    const run = maintenanceWith({
      refreshDemoSales: async () => {
        throw new Error('demo disk unavailable');
      },
    });

    const counts = await run.execute();

    // Every other bucket still ran; the refresh is retried on the next hourly pass.
    expect(counts.orphanSecretsDeleted).toBe(1);
    expect(storeLogs('could not refresh the demonstration sales; will retry')).toEqual([
      {
        level: 'error',
        message: 'could not refresh the demonstration sales; will retry',
        context: { reason: 'demo disk unavailable' },
      },
    ]);
  });

  it('tolerates an unavailable read and still purges the other buckets', async () => {
    await seedStore({ id: storeId('store-a'), retiredAt: null });
    await repos.merchantSessions.save(session('a', BASE));
    await repos.authAttempts.registerFailure('throttle-expired', THROTTLE_LIMIT, BASE);
    clock.advance(HOUR);
    const unavailable: SecretStore = {
      durable: true,
      get: () => Promise.resolve(err('unavailable')),
      put: () => Promise.resolve(err('unavailable')),
      delete: () => Promise.resolve(err('unavailable')),
    };

    const counts = await maintenanceWith({ secrets: unavailable }).execute();

    expect(counts).toMatchObject({
      orphanSecretsDeleted: 0,
      merchantSessionsDeleted: 1,
      throttleRowsDeleted: 1,
    });
    expect(storeLogs('could not probe an orphan retired webhook secret; will retry')).toHaveLength(1);
    expect(logs.some((entry) => entry.level === 'error')).toBe(false);
  });

  it('leaves an orphan ref for the next run when the delete fails', async () => {
    await seedStore({ id: storeId('store-a'), retiredAt: null });
    await secrets.put(previousRef(storeId('store-a')), RETIRED_SECRET);
    const refused: SecretStore = {
      durable: true,
      get: (ref) => secrets.get(ref),
      put: (ref, value) => secrets.put(ref, value),
      delete: () => Promise.resolve(err('unavailable')),
    };

    expect((await maintenanceWith({ secrets: refused }).execute()).orphanSecretsDeleted).toBe(0);
    expect(storeLogs('could not delete an orphan retired webhook secret; will retry')).toHaveLength(1);
    expect(await secrets.get(previousRef(storeId('store-a')))).toEqual({ ok: true, value: RETIRED_SECRET });

    expect((await maintenance.execute()).orphanSecretsDeleted).toBe(1);
    expect(await secrets.get(previousRef(storeId('store-a')))).toEqual({ ok: false, error: 'not-found' });
  });

  it('never deletes a live session written while the cleanup is running (#186)', async () => {
    await repos.merchantSessions.save(session('c', new Date(BASE.getTime() - 1_000)));
    const live = session('d', new Date(BASE.getTime() + 12 * HOUR));
    const inner = repos.merchantSessions;

    // Park the cleanup after it started but before its DELETE, write a live session, then let it
    // resume: the live row must survive the interleaving.
    const cleanupEntered = gate();
    const resumeCleanup = gate();
    const gatedSessions: MerchantSessionRepository = {
      findByTokenHash: (tokenHash) => inner.findByTokenHash(tokenHash),
      save: (merchantSession) => inner.save(merchantSession),
      deleteByTokenHash: (tokenHash) => inner.deleteByTokenHash(tokenHash),
      deleteByMerchantId: (merchantId) => inner.deleteByMerchantId(merchantId),
      async deleteExpired(now: Date): Promise<number> {
        cleanupEntered.open();
        await resumeCleanup.opened;
        return inner.deleteExpired(now);
      },
    };

    const run = maintenanceWith({ merchantSessions: gatedSessions }).execute();
    await cleanupEntered.opened;
    await inner.save(live);
    resumeCleanup.open();

    expect(await run).toMatchObject({ merchantSessionsDeleted: 1 });
    expect(await inner.findByTokenHash('c'.repeat(64))).toBeNull();
    expect(await inner.findByTokenHash('d'.repeat(64))).not.toBeNull();
  });

  describe('long-suspended stores (#115)', () => {
    it('logs exactly one error per long-suspended store and run, with stable fields', async () => {
      await seedStore({
        id: storeId('store-a'),
        suspendedAt: new Date(BASE.getTime() - DAY),
        suspensionReason: 'key-rejected',
        paymentMode: 'demo',
      });
      await seedStore({
        id: storeId('store-b'),
        suspendedAt: new Date(BASE.getTime() - 3 * DAY),
        suspensionReason: 'account-error',
        paymentMode: 'demo',
        merchantId: null,
      });
      // Under the threshold, and a resumed store whose suspension was cleared: nobody paged.
      await seedStore({ id: storeId('store-c'), suspendedAt: new Date(BASE.getTime() - HOUR) });
      await seedStore({ id: storeId('store-d'), suspendedAt: null });

      const first = await maintenance.execute();
      expect(first.longSuspendedStores).toBe(2);
      const alerts = storeLogs('store suspended for too long');
      expect(alerts).toHaveLength(2);
      expect(alerts.map((entry) => entry.level)).toEqual(['error', 'error']);
      expect(alerts[0]?.context).toEqual({
        storeId: 'store-a',
        merchantId: 'merchant-katia',
        suspensionReason: 'key-rejected',
        suspendedAt: new Date(BASE.getTime() - DAY).toISOString(),
        hoursSuspended: 24,
        paymentMode: 'demo',
      });
      expect(alerts[1]?.context).toMatchObject({
        storeId: 'store-b',
        merchantId: null,
        suspensionReason: 'account-error',
        hoursSuspended: 72,
      });
      expect(JSON.stringify(logs)).not.toContain(RETIRED_SECRET);

      // The alert is deliberately per run: one line per store on every hourly pass.
      expect((await maintenance.execute()).longSuspendedStores).toBe(2);
      expect(storeLogs('store suspended for too long')).toHaveLength(4);
    });

    it('alerts only at or after the threshold, never before', async () => {
      // -1 ms is still inside the threshold; the boundary instant itself already alerts.
      await seedStore({ id: storeId('store-a'), suspendedAt: new Date(BASE.getTime() - DAY + 1) });
      await seedStore({ id: storeId('store-b'), suspendedAt: new Date(BASE.getTime() - DAY) });
      await seedStore({ id: storeId('store-c'), suspendedAt: new Date(BASE.getTime() - DAY - 1) });

      expect((await maintenance.execute()).longSuspendedStores).toBe(2);
      expect(storeLogs('store suspended for too long').map((entry) => entry.context['storeId'])).toEqual([
        'store-b',
        'store-c',
      ]);
    });

    it('0 disables the alert', async () => {
      await seedStore({ id: storeId('store-a'), suspendedAt: new Date(BASE.getTime() - 30 * DAY) });

      const counts = await maintenanceWith({ suspendedAlertAfterMs: 0 }).execute();

      expect(counts.longSuspendedStores).toBe(0);
      expect(storeLogs('store suspended for too long')).toHaveLength(0);
    });
  });

  it('is idempotent: a second run has nothing left to do', async () => {
    await seedStore({ id: storeId('store-a'), retiredAt: BASE });
    await secrets.put(previousRef(storeId('store-a')), RETIRED_SECRET);
    await seedStore({ id: storeId('store-b'), retiredAt: null });
    await secrets.put(previousRef(storeId('store-b')), RETIRED_SECRET);
    await repos.merchantSessions.save(session('a', BASE));
    await repos.authAttempts.registerFailure('throttle-expired', THROTTLE_LIMIT, BASE);
    clock.advance(WEBHOOK_SECRET_OVERLAP_MS);

    expect(await maintenance.execute()).toMatchObject({
      retiredSecretsDeleted: 1,
      orphanSecretsDeleted: 1,
      merchantSessionsDeleted: 1,
      throttleRowsDeleted: 1,
      shoppingSessionsDeleted: 0,
      shoppingCartsDeleted: 0,
      unpaidCheckoutsDeleted: 0,
      receiptsDeleted: 0,
      longSuspendedStores: 0,
      globalInvoicesStamped: 0,
      globalInvoicesAtRisk: 0,
      storesDemoted: 0,
      credentialsPurged: 0,
    });
    expect(await maintenance.execute()).toMatchObject({
      retiredSecretsDeleted: 0,
      orphanSecretsDeleted: 0,
      merchantSessionsDeleted: 0,
      throttleRowsDeleted: 0,
      shoppingSessionsDeleted: 0,
      shoppingCartsDeleted: 0,
      unpaidCheckoutsDeleted: 0,
      receiptsDeleted: 0,
      longSuspendedStores: 0,
      globalInvoicesStamped: 0,
      globalInvoicesAtRisk: 0,
      storesDemoted: 0,
      credentialsPurged: 0,
    });
  });

  it('does not abort the run when one repository throws', async () => {
    await repos.merchantSessions.save(session('a', BASE));
    await repos.authAttempts.registerFailure('throttle-expired', THROTTLE_LIMIT, BASE);
    clock.advance(HOUR);
    const failingSessions: MerchantSessionRepository = {
      findByTokenHash: () => Promise.resolve(null),
      save: () => Promise.resolve('saved'),
      deleteByTokenHash: () => Promise.resolve(),
      deleteByMerchantId: () => Promise.resolve(),
      deleteExpired: () => Promise.reject(new Error('database is locked')),
    };

    const counts = await maintenanceWith({ merchantSessions: failingSessions }).execute();

    expect(counts.merchantSessionsDeleted).toBe(0);
    expect(counts.throttleRowsDeleted).toBe(1);
    const failure = storeLogs('could not purge expired rows; will retry');
    expect(failure).toHaveLength(1);
    expect(failure[0]?.context).toEqual({ table: 'merchant_sessions', reason: 'database is locked' });
  });

  it('deletes exit-check evidence older than the retention window (#85)', async () => {
    const check = (id: string, checkedAt: Date) =>
      repos.auditChecks.upsert({
        id,
        storeId: storeId('store-a'),
        receiptId: `r-${id}`,
        outcome: 'mismatch',
        totalCentavos: 2_650,
        checkedAt,
      });
    const old = new Date(BASE.getTime() - (AUDIT_EVIDENCE_RETENTION_DAYS + 1) * DAY);
    const inside = new Date(BASE.getTime() - (AUDIT_EVIDENCE_RETENTION_DAYS - 1) * DAY);
    await check('check-old', old);
    await check('check-inside', inside);

    const counts = await maintenance.execute();

    expect(counts.auditChecksDeleted).toBe(1);
    expect(
      (await repos.auditChecks.recent(storeId('store-a'), { since: new Date(0), limit: 10 })).map(
        (entry) => entry.receiptId,
      ),
    ).toEqual(['r-check-inside']);
  });

  it('keeps the other steps going when the evidence sweep fails (#85)', async () => {
    await repos.merchantSessions.save(session('a', BASE));
    clock.advance(2 * HOUR);
    const failingChecks: AuditCheckRepository = {
      upsert: (check) => repos.auditChecks.upsert(check),
      summary: (id, since) => repos.auditChecks.summary(id, since),
      recent: (id, query) => repos.auditChecks.recent(id, query),
      countByReviewer: (ids, since) => repos.auditChecks.countByReviewer(ids, since),
      deleteOlderThan: () => Promise.reject(new Error('database is locked')),
    };
    const counts = await maintenanceWith({ auditChecks: failingChecks }).execute();

    expect(counts.auditChecksDeleted).toBe(0);
    expect(counts.merchantSessionsDeleted).toBe(1);
    expect(
      logs.find((l) => l.message === 'could not purge old exit-check evidence; will retry')?.context,
    ).toEqual({ reason: 'database is locked' });
  });

  describe('shopper purchase-data retention (#105)', () => {
    const SHOPPER_STORE = storeId('store-a');
    const OTHER = storeId('store-b');
    const daysBefore = (days: number) => new Date(BASE.getTime() - days * DAY);

    const sessionOf = (id: string, store: StoreId, expiresAt: Date): ShoppingSession =>
      ShoppingSession.restore({
        id: sessionId(id),
        storeId: store,
        startedAt: new Date(expiresAt.getTime() - 2 * HOUR),
        expiresAt,
        status: 'active',
      });

    const cartOf = (id: string, store: StoreId, session: string): Cart =>
      Cart.open({ id: cartId(id), storeId: store, sessionId: sessionId(session) });

    /** A checkout with the age, store and session the test needs; the builders fix both. */
    const checkoutOf = (options: {
      id: string;
      store?: StoreId;
      session: string;
      request: string;
      createdDaysAgo: number;
      paid?: boolean;
    }): Checkout => {
      const snapshot = (options.paid ? aPaidCheckout() : aRequestedCheckout()).toSnapshot();
      return Checkout.restore({
        ...snapshot,
        id: checkoutId(options.id),
        storeId: options.store ?? SHOPPER_STORE,
        sessionId: sessionId(options.session),
        createdAt: daysBefore(options.createdDaysAgo),
        paymentRequest: snapshot.paymentRequest
          ? { ...snapshot.paymentRequest, id: paymentRequestId(options.request) }
          : null,
      });
    };

    const receiptOf = (id: string, checkout: Checkout, issuedAt: Date): Receipt => {
      const issued = Receipt.issue({ id: receiptId(id), checkout, now: issuedAt });
      if (!issued.ok) throw new Error(`fixture: ${issued.error}`);
      return issued.value.receipt;
    };

    it('deletes a session and its cart after the window, and keeps a fresh pair', async () => {
      await seedStore({ id: SHOPPER_STORE });
      // The cutoff is BASE - 24 h: expired 25 h ago leaves, expired 23 h ago stays.
      await repos.sessions.save(sessionOf('s-old', SHOPPER_STORE, new Date(BASE.getTime() - 25 * HOUR)));
      await repos.carts.save(cartOf('cart-old', SHOPPER_STORE, 's-old'));
      await repos.sessions.save(sessionOf('s-fresh', SHOPPER_STORE, new Date(BASE.getTime() - 23 * HOUR)));
      await repos.carts.save(cartOf('cart-fresh', SHOPPER_STORE, 's-fresh'));

      const counts = await maintenance.execute();

      expect(counts).toMatchObject({ shoppingSessionsDeleted: 1, shoppingCartsDeleted: 1 });
      expect(await repos.sessions.findById(sessionId('s-old'))).toBeNull();
      expect(await repos.carts.findById(cartId('cart-old'))).toBeNull();
      expect(await repos.sessions.findById(sessionId('s-fresh'))).not.toBeNull();
      expect(await repos.carts.findById(cartId('cart-fresh'))).not.toBeNull();
      // Counts are logged per store, never the rows themselves.
      expect(storeLogs('shopper data retention sweep')).toEqual([
        {
          level: 'info',
          message: 'shopper data retention sweep',
          context: {
            storeId: 'store-a',
            cartsDeleted: 1,
            sessionsDeleted: 1,
            unpaidCheckoutsDeleted: 0,
            receiptsDeleted: 0,
          },
        },
      ]);
      expect(JSON.stringify(logs)).not.toContain('cart-old');
    });

    it('deletes an unpaid checkout after 7 days and keeps a paid one with its receipt', async () => {
      await seedStore({ id: SHOPPER_STORE });
      const oldUnpaid = checkoutOf({
        id: 'co-unpaid',
        session: 's-unpaid',
        request: 'pr-unpaid',
        createdDaysAgo: RETENTION_UNPAID_CHECKOUT_DAYS + 1,
      });
      await repos.checkouts.save(oldUnpaid);
      const paid = checkoutOf({
        id: 'co-paid',
        session: 's-paid',
        request: 'pr-paid',
        createdDaysAgo: RETENTION_UNPAID_CHECKOUT_DAYS + 1,
        paid: true,
      });
      await repos.checkouts.save(paid);
      await repos.receipts.save(receiptOf('r-paid', paid, BASE));
      const recent = checkoutOf({
        id: 'co-recent',
        session: 's-recent',
        request: 'pr-recent',
        createdDaysAgo: RETENTION_UNPAID_CHECKOUT_DAYS - 1,
      });
      await repos.checkouts.save(recent);

      const counts = await maintenance.execute();

      expect(counts).toMatchObject({ unpaidCheckoutsDeleted: 1, receiptsDeleted: 0 });
      expect(await repos.checkouts.findById(checkoutId('co-unpaid'))).toBeNull();
      // A receipt inside its window protects its checkout: the unpaid sweep never orphans it.
      expect(await repos.checkouts.findById(checkoutId('co-paid'))).not.toBeNull();
      expect(await repos.receipts.findById(receiptId('r-paid'))).not.toBeNull();
      expect(await repos.checkouts.findById(checkoutId('co-recent'))).not.toBeNull();
    });

    it('deletes an old receipt together with its paid checkout, keeping a newer pair', async () => {
      await seedStore({ id: SHOPPER_STORE });
      const old = checkoutOf({
        id: 'co-old-paid',
        session: 's-old-paid',
        request: 'pr-old-paid',
        createdDaysAgo: RETENTION_RECEIPT_DAYS + 1,
        paid: true,
      });
      await repos.checkouts.save(old);
      await repos.receipts.save(receiptOf('r-old', old, daysBefore(RETENTION_RECEIPT_DAYS + 1)));

      const recent = checkoutOf({
        id: 'co-new-paid',
        session: 's-new-paid',
        request: 'pr-new-paid',
        createdDaysAgo: 30,
        paid: true,
      });
      await repos.checkouts.save(recent);
      await repos.receipts.save(receiptOf('r-new', recent, daysBefore(30)));

      const counts = await maintenance.execute();

      expect(counts.receiptsDeleted).toBe(1);
      // The pair leaves together: neither the receipt nor its paid checkout survives alone.
      expect(await repos.receipts.findById(receiptId('r-old'))).toBeNull();
      expect(await repos.checkouts.findById(checkoutId('co-old-paid'))).toBeNull();
      expect(await repos.receipts.findById(receiptId('r-new'))).not.toBeNull();
      expect(await repos.checkouts.findById(checkoutId('co-new-paid'))).not.toBeNull();
    });

    it('leaves the dashboard metrics of a sale inside the receipt window unchanged', async () => {
      await seedStore({ id: SHOPPER_STORE });
      const paid = checkoutOf({
        id: 'co-sale',
        session: 's-sale',
        request: 'pr-sale',
        createdDaysAgo: 30,
        paid: true,
      });
      await repos.checkouts.save(paid);
      await repos.receipts.save(receiptOf('r-sale', paid, daysBefore(30)));
      const window = { from: daysBefore(31), to: daysBefore(29) };
      const before = await repos.metrics.read(SHOPPER_STORE, window, DEFAULT_TIME_ZONE);
      expect(before.transactions).toBe(1);

      await maintenance.execute();

      // Receipts and their paid checkouts inside the window are money-path evidence: untouched.
      expect(await repos.metrics.read(SHOPPER_STORE, window, DEFAULT_TIME_ZONE)).toEqual(before);
      expect(await repos.checkouts.findById(checkoutId('co-sale'))).not.toBeNull();
      expect(await repos.receipts.findById(receiptId('r-sale'))).not.toBeNull();
    });

    it('sweeps the stores the store repository lists and nothing outside the window', async () => {
      await seedStore({ id: SHOPPER_STORE });
      await seedStore({ id: OTHER });
      // store-a has old rows: they go.
      await repos.sessions.save(
        sessionOf('s-old-store-a', SHOPPER_STORE, new Date(BASE.getTime() - 25 * HOUR)),
      );
      await repos.carts.save(cartOf('cart-old-store-a', SHOPPER_STORE, 's-old-store-a'));
      await repos.checkouts.save(
        checkoutOf({
          id: 'co-unpaid-store-a',
          session: 's-unpaid-store-a',
          request: 'pr-unpaid-a',
          createdDaysAgo: 8,
        }),
      );
      // store-b is listed but has only fresh rows: the same sweep must leave them alone.
      await repos.sessions.save(sessionOf('s-fresh-store-b', OTHER, new Date(BASE.getTime() + HOUR)));
      await repos.carts.save(cartOf('cart-fresh-store-b', OTHER, 's-fresh-store-b'));
      await repos.checkouts.save(
        checkoutOf({
          id: 'co-recent-store-b',
          store: OTHER,
          session: 's-recent-store-b',
          request: 'pr-recent-b',
          createdDaysAgo: 1,
        }),
      );
      // A store with rows but no entry in the store repository is never visited (#101 owns removal).
      await repos.sessions.save(
        sessionOf('s-orphan-store', storeId('store-gone'), new Date(BASE.getTime() - 25 * HOUR)),
      );

      const counts = await maintenance.execute();

      expect(counts).toMatchObject({
        shoppingSessionsDeleted: 1,
        shoppingCartsDeleted: 1,
        unpaidCheckoutsDeleted: 1,
      });
      expect(await repos.sessions.findById(sessionId('s-old-store-a'))).toBeNull();
      expect(await repos.sessions.findById(sessionId('s-fresh-store-b'))).not.toBeNull();
      expect(await repos.carts.findById(cartId('cart-fresh-store-b'))).not.toBeNull();
      expect(await repos.checkouts.findById(checkoutId('co-recent-store-b'))).not.toBeNull();
      expect(await repos.sessions.findById(sessionId('s-orphan-store'))).not.toBeNull();
      // Only the store it purged is logged, with counts and no row contents.
      expect(storeLogs('shopper data retention sweep').map((entry) => entry.context['storeId'])).toEqual([
        'store-a',
      ]);
    });

    it('is idempotent: a second run has nothing left to delete', async () => {
      await seedStore({ id: SHOPPER_STORE });
      await repos.sessions.save(sessionOf('s-old', SHOPPER_STORE, new Date(BASE.getTime() - 25 * HOUR)));
      await repos.carts.save(cartOf('cart-old', SHOPPER_STORE, 's-old'));
      await repos.checkouts.save(
        checkoutOf({ id: 'co-unpaid', session: 's-unpaid', request: 'pr-unpaid', createdDaysAgo: 8 }),
      );

      expect(await maintenance.execute()).toMatchObject({
        shoppingSessionsDeleted: 1,
        shoppingCartsDeleted: 1,
        unpaidCheckoutsDeleted: 1,
      });
      expect(await maintenance.execute()).toMatchObject({
        shoppingSessionsDeleted: 0,
        shoppingCartsDeleted: 0,
        unpaidCheckoutsDeleted: 0,
        receiptsDeleted: 0,
      });
    });

    it('deletes in bounded batches instead of one long write', async () => {
      await seedStore({ id: SHOPPER_STORE });
      const expired = new Date(BASE.getTime() - 25 * HOUR);
      for (let index = 0; index < RETENTION_BATCH_SIZE + 1; index += 1) {
        await repos.sessions.save(sessionOf(`s-batch-${index}`, SHOPPER_STORE, expired));
      }
      const limits: number[] = [];
      const batchedSessions: SessionRepository = {
        findById: (id) => repos.sessions.findById(id),
        save: (sessionToSave, expectedVersion) => repos.sessions.save(sessionToSave, expectedVersion),
        deleteExpiredBefore: (store, cutoff, limit) => {
          limits.push(limit);
          return repos.sessions.deleteExpiredBefore(store, cutoff, limit);
        },
      };

      const counts = await maintenanceWith({ shoppingSessions: batchedSessions }).execute();

      expect(counts.shoppingSessionsDeleted).toBe(RETENTION_BATCH_SIZE + 1);
      // 500 rows, then the last one: two bounded calls, never one unbounded delete.
      expect(limits).toEqual([RETENTION_BATCH_SIZE, RETENTION_BATCH_SIZE]);
    });

    it('keeps the other buckets going when one store bucket fails', async () => {
      await seedStore({ id: SHOPPER_STORE });
      await repos.sessions.save(sessionOf('s-old', SHOPPER_STORE, new Date(BASE.getTime() - 25 * HOUR)));
      await repos.carts.save(cartOf('cart-old', SHOPPER_STORE, 's-old'));
      await repos.checkouts.save(
        checkoutOf({ id: 'co-unpaid', session: 's-unpaid', request: 'pr-unpaid', createdDaysAgo: 8 }),
      );
      const failingCarts: CartRepository = {
        findById: (id) => repos.carts.findById(id),
        findBySessionId: (id) => repos.carts.findBySessionId(id),
        save: (cartToSave, expectedVersion) => repos.carts.save(cartToSave, expectedVersion),
        deleteExpiredBefore: () => Promise.reject(new Error('database is locked')),
      };

      const counts = await maintenanceWith({ carts: failingCarts }).execute();

      expect(counts).toMatchObject({
        shoppingCartsDeleted: 0,
        shoppingSessionsDeleted: 1,
        unpaidCheckoutsDeleted: 1,
      });
      expect(storeLogs('could not purge shopper purchase data; will retry')).toEqual([
        {
          level: 'error',
          message: 'could not purge shopper purchase data; will retry',
          context: { storeId: 'store-a', bucket: 'carts', reason: 'database is locked' },
        },
      ]);
    });
  });

  describe('global invoices (#125)', () => {
    it('reports what the global invoice step stamped and put at risk', async () => {
      const job = { execute: async () => ({ stamped: 2, pending: 1, blocked: 0, atRisk: 1 }) };
      const run = maintenanceWith({ issueGlobalInvoices: job as unknown as IssueGlobalInvoices });
      expect(await run.execute()).toMatchObject({ globalInvoicesStamped: 2, globalInvoicesAtRisk: 1 });
      expect(logs.find((l) => l.message === 'maintenance run finished')?.context).toMatchObject({
        globalInvoicesStamped: 2,
        globalInvoicesAtRisk: 1,
      });
    });

    // HACKATHON(#31): remove after Hackatón México 2026
    it('re-applies the live-payments allowlist on every run and reports what it did', async () => {
      const job = { execute: async () => ({ demoted: 2, purged: 1 }) };
      const run = maintenanceWith({ enforceLivePayments: job as unknown as EnforceLivePaymentsPolicy });
      expect(await run.execute()).toMatchObject({ storesDemoted: 2, credentialsPurged: 1 });
    });

    it('keeps the other steps going when the allowlist step throws', async () => {
      await repos.merchantSessions.save(session('a', BASE));
      clock.advance(DAY);
      const job = {
        execute: async () => {
          throw new Error('store list unavailable');
        },
      };
      const run = maintenanceWith({ enforceLivePayments: job as unknown as EnforceLivePaymentsPolicy });
      expect(await run.execute()).toMatchObject({
        merchantSessionsDeleted: 1,
        storesDemoted: 0,
        credentialsPurged: 0,
      });
      expect(
        logs.find((l) => l.message === 'live-payments allowlist enforcement failed; will retry')?.context,
      ).toEqual({ reason: 'store list unavailable' });
    });

    it('keeps the other steps going when the global invoice step throws', async () => {
      await repos.merchantSessions.save(session('a', BASE));
      clock.advance(DAY);
      const job = {
        execute: async () => {
          throw new Error('pac exploded');
        },
      };
      const run = maintenanceWith({ issueGlobalInvoices: job as unknown as IssueGlobalInvoices });
      expect(await run.execute()).toMatchObject({
        merchantSessionsDeleted: 1,
        globalInvoicesStamped: 0,
        globalInvoicesAtRisk: 0,
      });
      expect(logs.find((l) => l.message === 'global invoice run failed; will retry')?.context).toEqual({
        reason: 'pac exploded',
      });
    });
  });

  describe('provider event retention (#283)', () => {
    const EVENT_STORE = storeId('store-a');
    const OTHER_EVENT_STORE = storeId('store-b');
    const daysBefore = (days: number) => new Date(BASE.getTime() - days * DAY);
    const oldDelivery = { storeId: EVENT_STORE, provider: 'pey', eventId: 'evt-old' };
    const recentDelivery = { storeId: EVENT_STORE, provider: 'pey', eventId: 'evt-recent' };
    const processingDelivery = { storeId: EVENT_STORE, provider: 'pey', eventId: 'evt-processing' };
    const otherStoreDelivery = { storeId: OTHER_EVENT_STORE, provider: 'pey', eventId: 'evt-old' };

    const seedDeliveries = async (): Promise<void> => {
      await seedStore({ id: EVENT_STORE });
      // Old, completed: past the seven-day window.
      await repos.providerEvents.claim(oldDelivery, daysBefore(10), 60_000);
      await repos.providerEvents.complete(oldDelivery);
      // Recent, completed: inside the window.
      await repos.providerEvents.claim(recentDelivery, daysBefore(1), 60_000);
      await repos.providerEvents.complete(recentDelivery);
      // Old but still processing: never retention's (an expired claim is reusable).
      await repos.providerEvents.claim(processingDelivery, daysBefore(10), 60_000);
      // Old and completed, but another store: a store's sweep must not touch it.
      await repos.providerEvents.claim(otherStoreDelivery, daysBefore(10), 60_000);
      await repos.providerEvents.complete(otherStoreDelivery);
    };

    it('deletes completed identities after the window, store by store, and never a claim', async () => {
      await seedDeliveries();

      const counts = await maintenance.execute();

      expect(counts.providerEventsDeleted).toBe(1);
      expect(storeLogs('provider event retention sweep')).toEqual([
        expect.objectContaining({
          level: 'info',
          context: { storeId: EVENT_STORE, providerEventsDeleted: 1 },
        }),
      ]);
      // The deleted identity is claimable again; the recent completed one is not, the processing
      // claim is reusable on its own, and the other store kept its identity.
      expect(await repos.providerEvents.claim(oldDelivery, daysBefore(1), 60_000)).toEqual({
        outcome: 'new',
      });
      expect(await repos.providerEvents.claim(recentDelivery, daysBefore(1), 60_000)).toEqual({
        outcome: 'duplicate',
        reason: 'completed',
      });
      expect(await repos.providerEvents.claim(processingDelivery, daysBefore(1), 60_000)).toEqual({
        outcome: 'new',
      });
      expect(await repos.providerEvents.claim(otherStoreDelivery, daysBefore(1), 60_000)).toEqual({
        outcome: 'duplicate',
        reason: 'completed',
      });
    });

    it('is idempotent: the next run has nothing left to delete', async () => {
      await seedDeliveries();
      await maintenance.execute();
      expect((await maintenance.execute()).providerEventsDeleted).toBe(0);
    });

    it('keeps the other steps going when the provider event sweep fails', async () => {
      await seedStore({ id: EVENT_STORE });
      await repos.merchantSessions.save(session('a', BASE));
      clock.advance(DAY);
      const failing = {
        deleteCompletedBefore: async () => {
          throw new Error('provider events unavailable');
        },
      } as unknown as ProviderEventStore;
      const run = maintenanceWith({ providerEvents: failing });
      expect(await run.execute()).toMatchObject({ merchantSessionsDeleted: 1, providerEventsDeleted: 0 });
      expect(
        logs.find((l) => l.message === 'could not purge shopper purchase data; will retry')?.context,
      ).toEqual({
        storeId: EVENT_STORE,
        bucket: 'provider-events',
        reason: 'provider events unavailable',
      });
    });
  });
});
