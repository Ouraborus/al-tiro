import { paymentAccountSecretRefs, type Clock, type Store, type StoreId } from '@al-tiro/domain';
import type { AuthAttemptStore } from '../../ports/auth-attempt-store.js';
import type { Logger } from '../../ports/logger.js';
import type { AuditCheckRepository } from '../../ports/repositories/audit-check-repository.js';
import type { CartRepository } from '../../ports/repositories/cart-repository.js';
import type { CheckoutRepository } from '../../ports/repositories/checkout-repository.js';
import type { MerchantSessionRepository } from '../../ports/repositories/merchant-session-repository.js';
import type { ReceiptRepository } from '../../ports/repositories/receipt-repository.js';
import type { SessionRepository } from '../../ports/repositories/session-repository.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import type { ProviderEventStore } from '../../ports/provider-event-store.js';
import type { SecretStore } from '../../ports/secret-store.js';
import type { IssueGlobalInvoices } from '../invoicing/issue-global-invoices.js';
import type { EnforceLivePaymentsPolicy } from '../payments/enforce-live-payments-policy.js';
import type { CleanupRetiredWebhookSecrets } from '../merchant/cleanup-retired-webhook-secrets.js';
import {
  RETENTION_BATCH_SIZE,
  RETENTION_MAX_BATCHES_PER_SWEEP,
  RETENTION_PROVIDER_EVENT_DAYS,
  type RetentionWindows,
} from '../../services/retention-policy.js';

/** Which retention bucket a failed batch belongs to; logged instead of a table or row. */
type RetentionBucket = 'sessions' | 'carts' | 'unpaid-checkouts' | 'receipts' | 'provider-events';

/** Shopper rows removed by the retention sweep (#105), summed over every store. */
interface ShopperRetentionCounts {
  readonly sessionsDeleted: number;
  readonly cartsDeleted: number;
  readonly unpaidCheckoutsDeleted: number;
  readonly receiptsDeleted: number;
}

export interface RunMaintenanceDependencies {
  /** The rotation clean-up of #109/ADR-0010: it owns the retired-secret window logic. */
  readonly cleanupRetiredWebhookSecrets: CleanupRetiredWebhookSecrets;
  readonly stores: StoreRepository;
  readonly secrets: SecretStore;
  readonly merchantSessions: MerchantSessionRepository;
  readonly authAttempts: AuthAttemptStore;
  /** Exit-check evidence (#85): the retention sweep deletes the checks older than the window. */
  readonly auditChecks: AuditCheckRepository;
  /** Shopper purchase data (#105): the sweep deletes expired sessions, carts and old rows. */
  readonly shoppingSessions: SessionRepository;
  readonly carts: CartRepository;
  readonly checkouts: CheckoutRepository;
  readonly receipts: ReceiptRepository;
  /** Completed provider webhook delivery identities (#283): bounded by their own window. */
  readonly providerEvents: ProviderEventStore;
  /**
   * The operator's windows for the shopper purchase-data sweep (#105). Defaults live in
   * `application/services/retention-policy.ts`; the runbook is `docs/OPERATIONS.md`.
   */
  readonly retention: RetentionWindows;
  readonly clock: Clock;
  readonly logger?: Logger;
  /**
   * How long a store may stay suspended before one `error` line is logged per store and run
   * (#115). `0` disables the alert.
   */
  readonly suspendedAlertAfterMs: number;
  /**
   * Days the exit-check evidence is kept (#85). The staff panel only lists checks inside this
   * window and this sweep deletes the older ones; the value comes from
   * `AUDIT_EVIDENCE_RETENTION_DAYS`.
   */
  readonly auditEvidenceRetentionDays: number;
  /** Stamps owed global invoices (#125); `null` or absent when no PAC is configured. */
  readonly issueGlobalInvoices?: IssueGlobalInvoices | null;
  /**
   * Refreshes the demonstration sales (#293). Wired from the composition root only when
   * `SEED_DEMO_SALES` is on, so this use case never knows about seed data; `null` or absent means
   * "no demonstration data on this deployment".
   */
  readonly refreshDemoSales?: (() => Promise<void>) | null;
  /**
   * HACKATHON(#31): remove after Hackatón México 2026. Re-applies the live-payments allowlist on
   * every pass, so a store connected with a third party's key after boot is purged within the hour.
   */
  readonly enforceLivePayments?: EnforceLivePaymentsPolicy | null;
}

/** What one maintenance run did. All counts are rows/refs removed or alerts emitted. */
export interface MaintenanceCounts {
  /** Retired webhook secrets whose overlap window closed (the #109 clean-up). */
  readonly retiredSecretsDeleted: number;
  /** Retired webhook refs deleted because no ownership window exists (#114). */
  readonly orphanSecretsDeleted: number;
  /** Expired `merchant_sessions` rows deleted (#113). */
  readonly merchantSessionsDeleted: number;
  /** Expired `auth_throttle` rows deleted (#113). */
  readonly throttleRowsDeleted: number;
  /** Exit checks deleted because they fell outside the evidence retention window (#85). */
  readonly auditChecksDeleted: number;
  /** Shopping sessions deleted after their retention window (#105). */
  readonly shoppingSessionsDeleted: number;
  /** Carts deleted with the expired session that owned them (#105). */
  readonly shoppingCartsDeleted: number;
  /** Checkouts that never produced a receipt, deleted after the retention window (#105). */
  readonly unpaidCheckoutsDeleted: number;
  /** Receipts deleted together with their paid checkout after the receipt window (#105). */
  readonly receiptsDeleted: number;
  /** Completed provider webhook delivery identities older than their window (#283). */
  readonly providerEventsDeleted: number;
  /** Stores suspended for at least `suspendedAlertAfterMs` that were alerted on (#115). */
  readonly longSuspendedStores: number;
  /** Global invoices stamped in this run (#125). */
  readonly globalInvoicesStamped: number;
  /** Owed global invoices still not stamped within 6 h of their deadline (#125). */
  readonly globalInvoicesAtRisk: number;
  /** HACKATHON(#31): stores moved from live to simulated payments by the allowlist. */
  readonly storesDemoted: number;
  /** HACKATHON(#31): stores outside the allowlist whose third-party credentials were dropped. */
  readonly credentialsPurged: number;
}

/**
 * The single scheduled maintenance entry point (#113, #114, #115). `server.ts` runs it once at
 * boot and then hourly; every step is idempotent and safe on more than one instance:
 *
 * - **Retired webhook secrets** (#109, ADR-0010): delegates to `CleanupRetiredWebhookSecrets`,
 *   which drops the ref once its overlap window closed and clears the account's deadline.
 * - **Orphan webhook secrets** (#114): a crash between copying the current secret to
 *   `<secretRef>/webhook-secret.previous` and saving the rotated account leaves a ref with no
 *   owner (`previousWebhookSecretRetiredAt === null`), so the window clean-up never looks at it.
 *   For every such account the job probes that single ref and deletes it when present. Accounts
 *   with a live overlap window are never touched here: the previous ref belongs to them until
 *   their window closes.
 * - **Expired sessions and throttle rows** (#113): `merchant_sessions` and `auth_throttle` rows
 *   whose expiry passed are deleted. Expiry is still enforced on authentication, so this is data
 *   hygiene, not a security boundary.
 * - **Exit-check evidence retention** (#85): checks older than `AUDIT_EVIDENCE_RETENTION_DAYS`
 *   (90 by default) are deleted. The receipt id and amount of a difference stay available for the
 *   staff panel inside the window and stop existing outside it; no shopper data is involved.
 * - **Shopper purchase-data retention** (#105): the persistent database keeps visits, baskets and
 *   purchases until this sweep deletes them, store by store and in bounded batches. Cart and
 *   session rows go 24 h after the session expired, checkouts that never produced a receipt after
 *   7 days, and receipts (with the paid checkouts they certify) after 12 months. Logged per store
 *   as counts, never row contents.
 * - **Global invoices** (#125): stamps each store's global CFDI for the last closed period and
 *   retries unfinished ones (`IssueGlobalInvoices`, idempotent and leased per period).
 * - **Long-suspended stores** (#115): logs one stable `error` line per store and run so Render's
 *   log alerting can page the operator without parsing free text. Suspension stops real charges
 *   and degrades the store to simulated payments; nobody else is told.
 *
 * One failing step (a store's secret store unavailable, one repository throwing) is logged and
 * skipped: it must not stop the other buckets from being cleaned. Only ids, refs and reasons are
 * logged, never a secret value.
 */
export class RunMaintenance {
  constructor(private readonly deps: RunMaintenanceDependencies) {}

  async execute(): Promise<MaintenanceCounts> {
    const now = this.deps.clock.now();
    const policy = await this.enforceLivePayments();
    const retiredSecretsDeleted = await this.deleteRetiredWebhookSecrets();
    // The window clean-up runs first, so the accounts whose deadline it cleared are already
    // orphan candidates for the probe below (their previous ref is gone: the probe is cheap).
    const stores = await this.listStores();
    const orphanSecretsDeleted = await this.sweepOrphanWebhookSecrets(stores);
    const longSuspendedStores = this.alertLongSuspendedStores(stores, now);
    const retention = await this.purgeShopperPurchaseData(stores, now);
    const providerEventsDeleted = await this.purgeProviderEvents(stores, now);
    const merchantSessionsDeleted = await this.purgeExpiredRows('merchant_sessions', () =>
      this.deps.merchantSessions.deleteExpired(now),
    );
    const throttleRowsDeleted = await this.purgeExpiredRows('auth_throttle', () =>
      this.deps.authAttempts.deleteExpired(now),
    );
    const auditChecksDeleted = await this.purgeAuditEvidence(now);

    const globalInvoices = await this.issueGlobalInvoices();
    await this.refreshDemoSales();

    const counts: MaintenanceCounts = {
      retiredSecretsDeleted,
      orphanSecretsDeleted,
      merchantSessionsDeleted,
      throttleRowsDeleted,
      auditChecksDeleted,
      shoppingSessionsDeleted: retention.sessionsDeleted,
      shoppingCartsDeleted: retention.cartsDeleted,
      unpaidCheckoutsDeleted: retention.unpaidCheckoutsDeleted,
      receiptsDeleted: retention.receiptsDeleted,
      providerEventsDeleted,
      longSuspendedStores,
      globalInvoicesStamped: globalInvoices.stamped,
      globalInvoicesAtRisk: globalInvoices.atRisk,
      storesDemoted: policy.demoted,
      credentialsPurged: policy.purged,
    };
    if (Object.values(counts).some((count) => count > 0)) {
      this.deps.logger?.info('maintenance run finished', { ...counts });
    }
    return counts;
  }

  /** HACKATHON(#31): remove after Hackatón México 2026. Runs first so later steps see the purged accounts. */
  private async enforceLivePayments(): Promise<{ demoted: number; purged: number }> {
    if (!this.deps.enforceLivePayments) return { demoted: 0, purged: 0 };
    try {
      return await this.deps.enforceLivePayments.execute();
    } catch (error) {
      this.deps.logger?.error('live-payments allowlist enforcement failed; will retry', {
        reason: describeError(error),
      });
      return { demoted: 0, purged: 0 };
    }
  }

  /**
   * The demonstration week rolls with the calendar (#293), so it is refreshed on the same hourly
   * cadence: each new day and each remaining slot of today appears without a redeploy. Wired only
   * in the debug deployment; a failure is logged and the next pass retries.
   */
  private async refreshDemoSales(): Promise<void> {
    if (!this.deps.refreshDemoSales) return;
    try {
      await this.deps.refreshDemoSales();
    } catch (error) {
      this.deps.logger?.error('could not refresh the demonstration sales; will retry', {
        reason: describeError(error),
      });
    }
  }

  /** The evidence window is one boundary for every store; a missing sweep is repaired next run. */
  private async purgeAuditEvidence(now: Date): Promise<number> {
    try {
      const cutoff = new Date(now.getTime() - this.deps.auditEvidenceRetentionDays * 24 * 60 * 60 * 1_000);
      return await this.deps.auditChecks.deleteOlderThan(cutoff);
    } catch (error) {
      this.deps.logger?.error('could not purge old exit-check evidence; will retry', {
        reason: describeError(error),
      });
      return 0;
    }
  }

  /**
   * The persistent-database retention sweep (#105). Every store is visited separately, so one
   * store's purge can never touch another store's rows, and every delete is bounded to
   * `RETENTION_BATCH_SIZE` so the single SQLite writer is released between batches instead of
   * being locked for the whole catch-up.
   *
   * Order matters: carts before sessions (a cart is dated by its session's expiry, so the session
   * row must still exist), unpaid checkouts next (a checkout referenced by a receipt is skipped
   * there and leaves with the receipt), and finally receipts, which delete their paid checkout in
   * the same adapter operation. Idempotent: a second run finds nothing to delete.
   */
  private async purgeShopperPurchaseData(
    stores: readonly Store[],
    now: Date,
  ): Promise<ShopperRetentionCounts> {
    const cutoffs = {
      sessions: new Date(now.getTime() - this.deps.retention.sessionCartHours * 60 * 60 * 1_000),
      checkouts: new Date(now.getTime() - this.deps.retention.unpaidCheckoutDays * 24 * 60 * 60 * 1_000),
      receipts: new Date(now.getTime() - this.deps.retention.receiptDays * 24 * 60 * 60 * 1_000),
    };
    const totals: Record<Exclude<RetentionBucket, 'provider-events'>, number> = {
      sessions: 0,
      carts: 0,
      'unpaid-checkouts': 0,
      receipts: 0,
    };

    for (const store of stores) {
      const cartsDeleted = await this.drainSweep(store.id, 'carts', (limit) =>
        this.deps.carts.deleteExpiredBefore(store.id, cutoffs.sessions, limit),
      );
      const sessionsDeleted = await this.drainSweep(store.id, 'sessions', (limit) =>
        this.deps.shoppingSessions.deleteExpiredBefore(store.id, cutoffs.sessions, limit),
      );
      const unpaidCheckoutsDeleted = await this.drainSweep(store.id, 'unpaid-checkouts', (limit) =>
        this.deps.checkouts.deleteUnpaidBefore(store.id, cutoffs.checkouts, limit),
      );
      const receiptsDeleted = await this.drainSweep(store.id, 'receipts', (limit) =>
        this.deps.receipts.deleteIssuedBefore(store.id, cutoffs.receipts, limit),
      );

      totals.carts += cartsDeleted;
      totals.sessions += sessionsDeleted;
      totals['unpaid-checkouts'] += unpaidCheckoutsDeleted;
      totals.receipts += receiptsDeleted;
      // One line per store and run with counts only: retention must never log who bought what.
      if (cartsDeleted + sessionsDeleted + unpaidCheckoutsDeleted + receiptsDeleted > 0) {
        this.deps.logger?.info('shopper data retention sweep', {
          storeId: store.id,
          cartsDeleted,
          sessionsDeleted,
          unpaidCheckoutsDeleted,
          receiptsDeleted,
        });
      }
    }

    return {
      sessionsDeleted: totals.sessions,
      cartsDeleted: totals.carts,
      unpaidCheckoutsDeleted: totals['unpaid-checkouts'],
      receiptsDeleted: totals.receipts,
    };
  }

  /**
   * Webhook delivery identities (#283) are not shopper data, but they are rows that exist only for
   * idempotency and would otherwise grow with every sale. Only completed deliveries older than the
   * window are deleted, store by store and in the same bounded batches; a `processing` claim stays,
   * because an expired one is reusable by a provider retry and a live one may still settle.
   */
  private async purgeProviderEvents(stores: readonly Store[], now: Date): Promise<number> {
    const cutoff = new Date(now.getTime() - RETENTION_PROVIDER_EVENT_DAYS * 24 * 60 * 60 * 1_000);
    let deleted = 0;
    for (const store of stores) {
      const forStore = await this.drainSweep(store.id, 'provider-events', (limit) =>
        this.deps.providerEvents.deleteCompletedBefore(store.id, cutoff, limit),
      );
      deleted += forStore;
      if (forStore > 0) {
        this.deps.logger?.info('provider event retention sweep', {
          storeId: store.id,
          providerEventsDeleted: forStore,
        });
      }
    }
    return deleted;
  }

  /**
   * Repeats one bounded delete until a batch comes back short, so a large catch-up purge never
   * holds the writer for long. A failing bucket is logged (store and bucket, never a row) and
   * skipped; the other buckets and stores still run, and the next hourly pass retries. The batch
   * cap only guards against an adapter that never shrinks its set.
   */
  private async drainSweep(
    storeId: StoreId,
    bucket: RetentionBucket,
    remove: (limit: number) => Promise<number>,
  ): Promise<number> {
    let deleted = 0;
    for (let batch = 0; batch < RETENTION_MAX_BATCHES_PER_SWEEP; batch += 1) {
      let removed: number;
      try {
        removed = await remove(RETENTION_BATCH_SIZE);
      } catch (error) {
        this.deps.logger?.error('could not purge shopper purchase data; will retry', {
          storeId,
          bucket,
          reason: describeError(error),
        });
        return deleted;
      }
      deleted += removed;
      if (removed < RETENTION_BATCH_SIZE) return deleted;
    }
    this.deps.logger?.warn('retention sweep hit its batch cap; it resumes next run', {
      storeId,
      bucket,
    });
    return deleted;
  }

  private async deleteRetiredWebhookSecrets(): Promise<number> {
    try {
      const result = await this.deps.cleanupRetiredWebhookSecrets.execute();
      return result.cleaned;
    } catch (error) {
      this.deps.logger?.error('retired webhook secret cleanup failed; will retry', {
        reason: describeError(error),
      });
      return 0;
    }
  }

  private async issueGlobalInvoices(): Promise<{ stamped: number; atRisk: number }> {
    if (!this.deps.issueGlobalInvoices) return { stamped: 0, atRisk: 0 };
    try {
      return await this.deps.issueGlobalInvoices.execute();
    } catch (error) {
      this.deps.logger?.error('global invoice run failed; will retry', { reason: describeError(error) });
      return { stamped: 0, atRisk: 0 };
    }
  }

  private async listStores(): Promise<readonly Store[]> {
    try {
      return await this.deps.stores.list();
    } catch (error) {
      this.deps.logger?.error('could not list stores for maintenance; will retry', {
        reason: describeError(error),
      });
      return [];
    }
  }

  /**
   * Deletes `<secretRef>/webhook-secret.previous` when the account has no retired window. The
   * probe is a single known ref (never a `list()` on the whole store) so the port stays small.
   * An `unavailable` read or a refused delete leaves the ref for the next run.
   */
  private async sweepOrphanWebhookSecrets(stores: readonly Store[]): Promise<number> {
    let deleted = 0;
    for (const store of stores) {
      const account = store.paymentAccount;
      if (account === null || account.previousWebhookSecretRetiredAt !== null) continue;

      const previousWebhookSecretRef = paymentAccountSecretRefs(account).previousWebhookSecret;
      const probe = await this.deps.secrets.get(previousWebhookSecretRef);
      if (!probe.ok && probe.error === 'unavailable') {
        this.deps.logger?.warn('could not probe an orphan retired webhook secret; will retry', {
          storeId: store.id,
          secretRef: account.secretRef,
          previousWebhookSecretRef,
        });
        continue;
      }
      // `not-found` is the normal case: nothing to sweep. `corrupted` still means a record is
      // stored, and a record with no owner is exactly what retention asks us not to leave around.
      if (!probe.ok && probe.error === 'not-found') continue;

      const result = await this.deps.secrets.delete(previousWebhookSecretRef);
      if (!result.ok) {
        this.deps.logger?.warn('could not delete an orphan retired webhook secret; will retry', {
          storeId: store.id,
          secretRef: account.secretRef,
          previousWebhookSecretRef,
        });
        continue;
      }
      deleted += 1;
      this.deps.logger?.info('orphan retired webhook secret deleted', {
        storeId: store.id,
        secretRef: account.secretRef,
        previousWebhookSecretRef,
      });
    }
    return deleted;
  }

  /**
   * One `error` per store and run, with stable field names so it can be wired to log alerting
   * (#115). `suspendedAlertAfterMs === 0` disables it; the boundary instant counts as too long.
   */
  private alertLongSuspendedStores(stores: readonly Store[], now: Date): number {
    const thresholdMs = this.deps.suspendedAlertAfterMs;
    if (thresholdMs === 0) return 0;

    let alerted = 0;
    for (const store of stores) {
      const account = store.paymentAccount;
      if (account === null || account.suspendedAt === null) continue;

      const suspendedMs = now.getTime() - account.suspendedAt.getTime();
      if (suspendedMs < thresholdMs) continue;

      alerted += 1;
      this.deps.logger?.error('store suspended for too long', {
        storeId: store.id,
        merchantId: store.merchantId,
        suspensionReason: account.suspensionReason,
        suspendedAt: account.suspendedAt.toISOString(),
        hoursSuspended: Math.floor(suspendedMs / (60 * 60 * 1_000)),
        paymentMode: store.paymentMode,
      });
    }
    return alerted;
  }

  /** One bucket throwing must not keep the other rows around for another hour. */
  private async purgeExpiredRows(
    table: 'merchant_sessions' | 'auth_throttle',
    remove: () => Promise<number>,
  ): Promise<number> {
    try {
      return await remove();
    } catch (error) {
      this.deps.logger?.error('could not purge expired rows; will retry', {
        table,
        reason: describeError(error),
      });
      return 0;
    }
  }
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
