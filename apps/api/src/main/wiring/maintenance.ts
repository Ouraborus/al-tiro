import { CleanupRetiredWebhookSecrets } from '../../application/use-cases/merchant/cleanup-retired-webhook-secrets.js';
import { RunMaintenance } from '../../application/use-cases/maintenance/run-maintenance.js';
import type { AppConfig } from '../config.js';
import type { Invoicing } from './invoicing.js';
import type { Payments } from './payments.js';
import type { Persistence } from './persistence.js';
import type { Runtime } from './runtime.js';

export interface MaintenanceDeps {
  readonly config: AppConfig;
  readonly runtime: Runtime;
  readonly persistence: Persistence;
  readonly payments: Payments;
  readonly invoicing: Invoicing;
}

/**
 * One scheduled entry point for retention, orphan refs, retired webhook secrets and the
 * suspension alert (#113-#115), plus the hourly global-invoice stamping (#125, part 2). `server.ts`
 * runs it at boot and hourly; tests drive it deterministically with a fixed clock.
 */
export function wireMaintenance({
  config,
  runtime,
  persistence,
  payments,
  invoicing,
}: MaintenanceDeps): RunMaintenance {
  const { clock, logger } = runtime;
  const cleanupRetiredWebhookSecrets = new CleanupRetiredWebhookSecrets({
    stores: persistence.repositories.stores,
    secrets: payments.secrets,
    clock,
    logger,
    overlapMs: config.webhookSecretOverlapMs,
  });
  return new RunMaintenance({
    cleanupRetiredWebhookSecrets,
    stores: persistence.repositories.stores,
    secrets: payments.secrets,
    merchantSessions: persistence.repositories.merchantSessions,
    authAttempts: persistence.repositories.authAttempts,
    // Exit-check evidence retention and the staff panel's window (#85).
    auditChecks: persistence.repositories.auditChecks,
    // Shopper purchase-data retention: sessions, carts, checkouts and receipts (#105).
    shoppingSessions: persistence.repositories.sessions,
    carts: persistence.repositories.carts,
    checkouts: persistence.repositories.checkouts,
    receipts: persistence.repositories.receipts,
    // Completed provider webhook identities (#283): bounded by their own retention window.
    providerEvents: persistence.repositories.providerEvents,
    retention: config.retention,
    clock,
    logger,
    suspendedAlertAfterMs: config.suspendedAlertAfterMs,
    auditEvidenceRetentionDays: config.auditEvidenceRetentionDays,
    issueGlobalInvoices: invoicing.issueGlobalInvoices,
    // HACKATHON(#31): remove after Hackatón México 2026
    enforceLivePayments: payments.enforceLivePayments,
  });
}
