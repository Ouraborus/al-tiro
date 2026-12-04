import {
  EntryCode,
  MerchantSession,
  Store,
  WEBHOOK_SECRET_OVERLAP_MS,
  err,
  merchantId,
  paymentAccount,
  storeId,
  type MerchantId,
  type PaymentMode,
  type Result,
  type StoreId,
  type SuspensionReason,
} from '@al-tiro/domain';
import { FixedClock } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { gate } from '../../support/concurrency.js';
import type { InMemoryAuthAttemptStore } from '../../../src/adapters/persistence/in-memory/in-memory-auth-attempt-store.js';
import { InMemorySecretStore } from '../../../src/adapters/secrets/in-memory-secret-store.js';
import type { Logger } from '../../../src/application/ports/logger.js';
import type { AuditCheckRepository } from '../../../src/application/ports/repositories/audit-check-repository.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import type { MerchantSessionRepository } from '../../../src/application/ports/repositories/merchant-session-repository.js';
import type {
  SecretReadError,
  SecretStore,
  SecretWriteError,
} from '../../../src/application/ports/secret-store.js';
import { AUDIT_EVIDENCE_RETENTION_DAYS } from '../../../src/application/services/audit-window.js';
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

    expect(counts.sessionsDeleted).toBe(1);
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
          sessionsDeleted: 1,
          throttleRowsDeleted: 1,
          auditChecksDeleted: 0,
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
      sessionsDeleted: 1,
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

    expect(await run).toMatchObject({ sessionsDeleted: 1 });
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
      sessionsDeleted: 1,
      throttleRowsDeleted: 1,
      longSuspendedStores: 0,
      globalInvoicesStamped: 0,
      globalInvoicesAtRisk: 0,
      storesDemoted: 0,
      credentialsPurged: 0,
    });
    expect(await maintenance.execute()).toMatchObject({
      retiredSecretsDeleted: 0,
      orphanSecretsDeleted: 0,
      sessionsDeleted: 0,
      throttleRowsDeleted: 0,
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
      deleteExpired: () => Promise.reject(new Error('database is locked')),
    };

    const counts = await maintenanceWith({ merchantSessions: failingSessions }).execute();

    expect(counts.sessionsDeleted).toBe(0);
    expect(counts.throttleRowsDeleted).toBe(1);
    const failure = storeLogs('could not purge expired rows; will retry');
    expect(failure).toHaveLength(1);
    expect(failure[0]?.context).toEqual({ table: 'merchant_sessions', reason: 'database is locked' });
  });

  it('deletes exit-check evidence older than the retention window (#85)', async () => {
    const check = (id: string, checkedAt: Date) =>
      repos.auditChecks.record({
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
      record: (check) => repos.auditChecks.record(check),
      summary: (id, since) => repos.auditChecks.summary(id, since),
      recent: (id, query) => repos.auditChecks.recent(id, query),
      deleteOlderThan: () => Promise.reject(new Error('database is locked')),
    };
    const counts = await maintenanceWith({ auditChecks: failingChecks }).execute();

    expect(counts.auditChecksDeleted).toBe(0);
    expect(counts.sessionsDeleted).toBe(1);
    expect(
      logs.find((l) => l.message === 'could not purge old exit-check evidence; will retry')?.context,
    ).toEqual({ reason: 'database is locked' });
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
        sessionsDeleted: 1,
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
        sessionsDeleted: 1,
        globalInvoicesStamped: 0,
        globalInvoicesAtRisk: 0,
      });
      expect(logs.find((l) => l.message === 'global invoice run failed; will retry')?.context).toEqual({
        reason: 'pac exploded',
      });
    });
  });
});
