import { paymentAccountSecretRefs, type Clock, type Store } from '@al-tiro/domain';
import type { AuthAttemptStore } from '../../ports/auth-attempt-store.js';
import type { Logger } from '../../ports/logger.js';
import type { AuditCheckRepository } from '../../ports/repositories/audit-check-repository.js';
import type { MerchantSessionRepository } from '../../ports/repositories/merchant-session-repository.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import type { SecretStore } from '../../ports/secret-store.js';
import type { IssueGlobalInvoices } from '../invoicing/issue-global-invoices.js';
import type { EnforceLivePaymentsPolicy } from '../payments/enforce-live-payments-policy.js';
import type { CleanupRetiredWebhookSecrets } from '../merchant/cleanup-retired-webhook-secrets.js';

export interface RunMaintenanceDependencies {
  /** The rotation clean-up of #109/ADR-0010: it owns the retired-secret window logic. */
  readonly cleanupRetiredWebhookSecrets: CleanupRetiredWebhookSecrets;
  readonly stores: StoreRepository;
  readonly secrets: SecretStore;
  readonly merchantSessions: MerchantSessionRepository;
  readonly authAttempts: AuthAttemptStore;
  /** Exit-check evidence (#85): the retention sweep deletes the checks older than the window. */
  readonly auditChecks: AuditCheckRepository;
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
  readonly sessionsDeleted: number;
  /** Expired `auth_throttle` rows deleted (#113). */
  readonly throttleRowsDeleted: number;
  /** Exit checks deleted because they fell outside the evidence retention window (#85). */
  readonly auditChecksDeleted: number;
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
    const sessionsDeleted = await this.purgeExpiredRows('merchant_sessions', () =>
      this.deps.merchantSessions.deleteExpired(now),
    );
    const throttleRowsDeleted = await this.purgeExpiredRows('auth_throttle', () =>
      this.deps.authAttempts.deleteExpired(now),
    );
    const auditChecksDeleted = await this.purgeAuditEvidence(now);

    const globalInvoices = await this.issueGlobalInvoices();

    const counts: MaintenanceCounts = {
      retiredSecretsDeleted,
      orphanSecretsDeleted,
      sessionsDeleted,
      throttleRowsDeleted,
      auditChecksDeleted,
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
