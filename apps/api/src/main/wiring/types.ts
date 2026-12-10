import type { Clock, IdGenerator, Random } from '@al-tiro/domain';
import type { Express } from 'express';
import type { SseClients } from '../../adapters/http/sse-clients.js';
import type { FakeGoogleIdentityVerifier } from '../../adapters/auth/fake-google-identity-verifier.js';
import type { InMemoryJobRunRegistry } from '../../adapters/observability/job-run-registry.js';
import type { FakePaymentAccountVerifier } from '../../adapters/payments/fake-payment-account-verifier.js';
import type { FakePaymentGateway } from '../../adapters/payments/fake-payment-gateway.js';
import type { InvoicingGateway } from '../../application/ports/invoicing-gateway.js';
import type { Logger } from '../../application/ports/logger.js';
import type { OperationCounters } from '../../application/ports/operation-counters.js';
import type { Repositories } from '../../application/ports/repositories/index.js';
import type { SecretStore } from '../../application/ports/secret-store.js';
import type { ReconcilePayments } from '../../application/use-cases/payments/reconcile-payments.js';
import type { RunMaintenance } from '../../application/use-cases/maintenance/run-maintenance.js';

/** Optional overrides so tests can swap any adapter without touching the rest of the wiring. */
export interface CompositionOverrides {
  readonly clock?: Clock;
  readonly ids?: IdGenerator;
  readonly logger?: Logger;
  readonly repositories?: Repositories;
  /**
   * The environment the app was configured from (#336): used only to warn about retired
   * variables. Defaults to `process.env`, so a deployment still carrying `OPERATOR_REVIEWERS`
   * logs one warning without failing to boot; tests pass the same env they loaded the config from.
   */
  readonly env?: NodeJS.ProcessEnv;
  readonly sseHeartbeatMs?: number;
  /**
   * This process's instance id: the `JobLease` owner and the `instanceId` `/health` reports
   * (#221). Generated once per process when omitted; tests pin it so payloads are reproducible.
   */
  readonly instanceId?: string;
  /** Randomness for the exit check; scripted in tests so a decision is reproducible. */
  readonly random?: Random;
  /**
   * Test seam: pey API base URL, so integration tests can point live stores at a local fake
   * (configuration only accepts HTTPS). Never set in production code.
   */
  readonly peyBaseUrl?: string;
}

/** What `composeApp` returns: the process-wide objects `server.ts` and integration tests drive. */
export interface ComposedApp {
  readonly app: Express;
  readonly repositories: Repositories;
  /** Run periodically: settles checkouts whose webhook is late or lost. */
  readonly reconcile: ReconcilePayments;
  /** Run at boot and hourly: the one maintenance entry point (#109, #113, #114, #115). */
  readonly maintenance: RunMaintenance;
  /** The simulated provider (fake mode): lets tests and demos act as the shopper's bank. */
  readonly fakeGateway: FakePaymentGateway;
  /**
   * The simulated pey account checker in fake mode, so integration tests can script the CoDi
   * status (`PENDING` by default, `ACTIVE` to prove a store flips to live). `null` otherwise.
   */
  readonly fakePaymentAccountVerifier: FakePaymentAccountVerifier | null;
  /**
   * The scriptable Google identity verifier in fake mode, so integration tests (and E2E builds)
   * can register tokens and script `provider-unavailable`. `null` with real adapters.
   */
  readonly fakeGoogleIdentityVerifier: FakeGoogleIdentityVerifier | null;
  /** Per-store credentials, encrypted at rest when `SECRETS_MASTER_KEY` is set. */
  readonly secrets: SecretStore;
  /** Open SSE streams, so `server.ts` can drain them before closing the HTTP server (#178). */
  readonly sseClients: SseClients;
  /** The application logger, for process-level shutdown and fatal-error lines. */
  readonly logger: Logger;
  /** This process's instance id: the `JobLease` owner and the `instanceId` `/health` reports (#221). */
  readonly instanceId: string;
  /** The last tick of every scheduled job, written by `server.ts` and served by `/health` (#221). */
  readonly jobRuns: InMemoryJobRunRegistry;
  /** Money-path counters served by `/health` (#187); counts only, no personal data. */
  readonly counters: OperationCounters;
  /**
   * The PAC behind CFDI invoicing (#121, ADR-0013), or `null` when `INVOICING_PROVIDER=off`
   * (the default): no use case may issue a CFDI then.
   */
  readonly invoicing: InvoicingGateway | null;
  /** Resolves when startup work (demo catalog seed) is done. Await before serving traffic. */
  readonly ready: Promise<void>;
  /** Closes the database once; safe to call more than once (repeated shutdown signals, #178). */
  close(): void;
}
