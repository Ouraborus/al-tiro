import { createPublicKey } from 'node:crypto';
import { existsSync } from 'node:fs';
import type { DatabaseSync } from 'node:sqlite';
import {
  RiskBasedAuditPolicy,
  Store,
  storeId,
  type Clock,
  type IdGenerator,
  type Random,
  defaultSecretRef,
  paymentAccount,
  paymentAccountSecretRefs,
  type PaymentAccount,
} from '@al-tiro/domain';
import type { Express } from 'express';
import { FakeGoogleIdentityVerifier } from '../adapters/auth/fake-google-identity-verifier.js';
import { GoogleJwksIdentityVerifier } from '../adapters/auth/google-identity-verifier.js';
import { HashedMerchantTokens } from '../adapters/auth/hashed-merchant-tokens.js';
import { SessionMerchantAuthenticator } from '../adapters/auth/session-merchant-authenticator.js';
import { StaticStaffAuthenticator } from '../adapters/auth/static-staff-authenticator.js';
import { RepositoryStaffAuthenticator } from '../adapters/auth/repository-staff-authenticator.js';
import { HashedStaffTokens } from '../adapters/auth/hashed-staff-tokens.js';
import { StaticStaffCredentials } from '../adapters/auth/static-staff-credentials.js';
import { Ed25519ReceiptSigner } from '../adapters/crypto/ed25519-receipt-signer.js';
import { HmacReceiptSigner } from '../adapters/crypto/hmac-receipt-signer.js';
import { ScryptPasswordHasher } from '../adapters/crypto/scrypt-password-hasher.js';
import { BankAccountUpdatedHint } from '../adapters/payments/bank-account-updated-hint.js';
import { FakePaymentAccountWebhookParsers } from '../adapters/payments/fake-payment-account-webhook-parsers.js';
import { PeyPaymentAccountWebhookParsers } from '../adapters/payments/pey-payment-account-webhook-parsers.js';
import { createHttpApp } from '../adapters/http/create-http-app.js';
import { devRoutes, type SimulatePayment, type SimulateSessionPayment } from '../adapters/http/dev-routes.js';
import { merchantRoutes } from '../adapters/http/merchant-routes.js';
import { shopperRoutes } from '../adapters/http/shopper-routes.js';
import { staffRoutes } from '../adapters/http/staff-routes.js';
import { storeRoutes } from '../adapters/http/store-routes.js';
import { webhookRoutes } from '../adapters/http/webhook-routes.js';
import { SseClients } from '../adapters/http/sse-clients.js';
import { JsonLogger } from '../adapters/logging/json-logger.js';
import { InMemoryOperationCounters } from '../adapters/observability/in-memory-operation-counters.js';
import { FakePaymentAccountVerifier } from '../adapters/payments/fake-payment-account-verifier.js';
import { FakePaymentGateway } from '../adapters/payments/fake-payment-gateway.js';
import { PeyPaymentAccountVerifier } from '../adapters/payments/pey-payment-account-verifier.js';
import { StoreAwarePaymentGatewayResolver } from '../adapters/payments/store-aware-payment-gateway-resolver.js';
import { PeyWebhookAccountHint } from '../adapters/payments/webhook-account-hints.js';
import { PeyGatewayFactory } from '../adapters/payments/pey-gateway-factory.js';
import { EncryptedSecretStore } from '../adapters/secrets/encrypted-secret-store.js';
import { EnvSecretStore } from '../adapters/secrets/env-secret-store.js';
import { InMemorySecretStore } from '../adapters/secrets/in-memory-secret-store.js';
import { LayeredSecretReader } from '../adapters/secrets/layered-secret-reader.js';
import { InMemorySecretRecords } from '../adapters/secrets/secret-records.js';
import { SqliteSecretRecords } from '../adapters/secrets/sqlite-secret-records.js';
import type { GoogleIdentityVerifier } from '../application/ports/google-identity-verifier.js';
import type { PaymentAccountVerifier } from '../application/ports/payment-account-verifier.js';
import type { PaymentAccountWebhookParsers } from '../application/ports/payment-account-webhook.js';
import type { SecretReader, SecretStore } from '../application/ports/secret-store.js';
import { inMemoryRepositories } from '../adapters/persistence/in-memory/in-memory-repositories.js';
import { openSqliteDatabase } from '../adapters/persistence/sqlite/sqlite-database.js';
import { sqliteRepositories } from '../adapters/persistence/sqlite/sqlite-repositories.js';
import { InMemoryEventBus } from '../adapters/realtime/in-memory-event-bus.js';
import { RepositoryStoreDirectory } from '../adapters/stores/repository-store-directory.js';
import { SecureIds } from '../adapters/system/secure-ids.js';
import { SecureRandom } from '../adapters/system/secure-random.js';
import { SystemClock } from '../adapters/system/system-clock.js';
import type { Logger } from '../application/ports/logger.js';
import type { OperationCounters } from '../application/ports/operation-counters.js';
import { AuthThrottle } from '../application/services/auth-throttle.js';
import { webhookSecretStatus } from '../application/services/webhook-secret.js';
import { ReadAuditSummary } from '../application/use-cases/audit/read-audit-summary.js';
import { ReadRecentDifferences } from '../application/use-cases/audit/read-recent-differences.js';
import { ReadStaffReceipt } from '../application/use-cases/audit/read-staff-receipt.js';
import { RecordAuditCheck } from '../application/use-cases/audit/record-audit-check.js';
import { IssueGlobalInvoices } from '../application/use-cases/invoicing/issue-global-invoices.js';
import { RunMaintenance } from '../application/use-cases/maintenance/run-maintenance.js';
import { CleanupRetiredWebhookSecrets } from '../application/use-cases/merchant/cleanup-retired-webhook-secrets.js';
import { AllowAllLivePayments, AllowlistLivePayments } from '../adapters/payments/live-payments-policies.js';
import { EnforceLivePaymentsPolicy } from '../application/use-cases/payments/enforce-live-payments-policy.js';
import { ConnectPaymentAccount } from '../application/use-cases/merchant/connect-payment-account.js';
import { DisconnectPaymentAccount } from '../application/use-cases/merchant/disconnect-payment-account.js';
import { ListMerchantStores } from '../application/use-cases/merchant/list-merchant-stores.js';
import { ReadInvoicingSetup } from '../application/use-cases/merchant/read-invoicing-setup.js';
import {
  ConfirmProductTax,
  ListMerchantProducts,
} from '../application/use-cases/catalog/merchant-products.js';
import { ReadPaymentAccount } from '../application/use-cases/merchant/read-payment-account.js';
import { RefreshPaymentAccount } from '../application/use-cases/merchant/refresh-payment-account.js';
import { RotatePaymentAccount } from '../application/use-cases/merchant/rotate-payment-account.js';
import { RegisterStore } from '../application/use-cases/merchant/register-store.js';
import { SignInMerchant } from '../application/use-cases/merchant/sign-in-merchant.js';
import { SignInMerchantWithGoogle } from '../application/use-cases/merchant/sign-in-merchant-with-google.js';
import { SignOutMerchant } from '../application/use-cases/merchant/sign-out-merchant.js';
import { SignUpMerchant } from '../application/use-cases/merchant/sign-up-merchant.js';
import { GetMerchantMetrics } from '../application/use-cases/metrics/get-merchant-metrics.js';
import { StaffSignIn } from '../application/use-cases/staff/staff-sign-in.js';
import type { ReceiptSigner } from '../application/ports/receipt-signer.js';
import type { Repositories } from '../application/ports/repositories/index.js';
import type { StoreProfile } from '../application/ports/store-directory.js';
import { PaymentSettlement } from '../application/services/payment-settlement.js';
import { ReceiptQrService } from '../application/services/receipt-qr-service.js';
import { HandleBankAccountWebhook } from '../application/use-cases/payments/handle-bank-account-webhook.js';
import { HandlePaymentWebhook } from '../application/use-cases/payments/handle-payment-webhook.js';
import { HandleProviderWebhook } from '../application/use-cases/payments/handle-provider-webhook.js';
import { ListNeedsReviewPayments } from '../application/use-cases/payments/list-needs-review-payments.js';
import { ReconcilePayments } from '../application/use-cases/payments/reconcile-payments.js';
import { ShopperReceipt } from '../application/use-cases/receipts/shopper-receipt.js';
import { CreateCheckout } from '../application/use-cases/shopping/create-checkout.js';
import { ShopperCart } from '../application/use-cases/shopping/shopper-cart.js';
import { StartSession } from '../application/use-cases/shopping/start-session.js';
import { VerifyReceipt } from '../application/use-cases/verify-receipt/verify-receipt.js';
import { MISSING_PRODUCTION_SECRETS_MESSAGE, type AppConfig, type ReceiptSigningConfig } from './config.js';
import { ConfigureInvoicing } from '../application/use-cases/merchant/configure-invoicing.js';
import { RegisterInvoicingCertificate } from '../application/use-cases/merchant/register-invoicing-certificate.js';
import { FakeInvoicingGateway } from '../adapters/invoicing/fake-invoicing-gateway.js';
import type { InvoicingGateway } from '../application/ports/invoicing-gateway.js';
import { KATIA_STORE, fixtureStores } from './demo-store.js';
import { seedDemoCatalog } from './seed/demo-catalog.js';
import { seedDemoSales } from './seed/demo-sales.js';

/** Optional overrides so tests can swap any adapter without touching the rest of the wiring. */
export interface CompositionOverrides {
  readonly clock?: Clock;
  readonly ids?: IdGenerator;
  readonly logger?: Logger;
  readonly repositories?: Repositories;
  readonly sseHeartbeatMs?: number;
  /** Randomness for the exit check; scripted in tests so a decision is reproducible. */
  readonly random?: Random;
  /**
   * Test seam: pey API base URL, so integration tests can point live stores at a local fake
   * (configuration only accepts HTTPS). Never set in production code.
   */
  readonly peyBaseUrl?: string;
}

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
  /** Money-path counters served by `/health` (#187); counts only, no personal data. */
  readonly counters: OperationCounters;
  /**
   * The PAC behind CFDI invoicing (#121, ADR-0013), or `null` when `INVOICING_PROVIDER=off`
   * (the default): no use case may issue a CFDI then.
   */
  readonly invoicing: InvoicingGateway | null;
  /** Resolves when startup work (demo catalog and demonstration-sales seeds) is done. */
  readonly ready: Promise<void>;
  /** Closes the database once; safe to call more than once (repeated shutdown signals, #178). */
  close(): void;
}

/**
 * The only place where adapters are chosen and wired (AGENTS.md §2.5).
 * `fake`: everything runs locally; the demo store charges through the fake provider.
 * `sandbox` / `production`: the real pey adapter, with the merchant's own API key (#8).
 */
// eslint-disable-next-line complexity, max-lines-per-function -- splitting the wiring is a separate refactor (#184)
export function composeApp(config: AppConfig, overrides: CompositionOverrides = {}): ComposedApp {
  // Belt and braces for the config guard: no composition may run production on in-memory
  // merchant secrets, because the store record would outlive the credentials (#177).
  if (config.adapters === 'production' && config.secrets === null) {
    throw new Error(MISSING_PRODUCTION_SECRETS_MESSAGE);
  }
  const clock = overrides.clock ?? new SystemClock();
  const ids = overrides.ids ?? new SecureIds();
  const logger = overrides.logger ?? new JsonLogger();
  /** When this process started composing; `/health` reports it so a restart is visible (#187). */
  const startedAt = clock.now();
  /** Process-local money-path counters, served by `/health` (#187). */
  const counters = new InMemoryOperationCounters();
  const database = overrides.repositories ? null : openDatabase(config.databasePath);
  const repos = overrides.repositories ?? (database ? sqliteRepositories(database) : inMemoryRepositories());
  const bus = new InMemoryEventBus();
  const stores = new RepositoryStoreDirectory(repos.stores);
  /** The two demonstration stores every deployment offers on its landing page. */
  const fixtures = fixtureStores({ realPayments: config.pey !== null });

  // Which stores may charge real money: during the hackathon, only the team's own store (#31).
  // HACKATHON(#31): remove after Hackatón México 2026
  const livePayments =
    config.livePaymentStores === 'all'
      ? new AllowAllLivePayments()
      : new AllowlistLivePayments(config.livePaymentStores);
  const fakeGateway = new FakePaymentGateway({ clock, ids, webhookSecret: config.fakeWebhookSecret });
  const secrets = secretStore(config, database, logger);
  // HACKATHON(#31): remove after Hackatón México 2026
  const enforceLivePayments = new EnforceLivePaymentsPolicy({
    stores: repos.stores,
    secrets,
    livePayments,
    logger,
  });
  if (config.pey !== null && config.secrets === null) {
    logger.warn('SECRETS_MASTER_KEY is not set: merchant pey credentials cannot be stored durably', {
      hint: 'only the seeded katia store (environment credentials) can charge; see docs/OPERATIONS.md',
    });
  }
  // Each live store charges with its own credentials. The seeded `katia` store's come from the
  // deployment's environment; every other store's from the (encrypted) secret store. The same
  // reader authenticates each store's account-lifecycle webhook (its webhook secret is there too).
  const secretReader = new LayeredSecretReader(
    config.pey === null ? [secrets] : [fixtureSecrets(config.pey), secrets],
  );
  const gateways = new StoreAwarePaymentGatewayResolver({
    stores: repos.stores,
    live:
      config.pey === null
        ? null
        : new PeyGatewayFactory({
            baseUrl: overrides.peyBaseUrl ?? config.pey.baseUrl,
            secrets: secretReader,
            clock,
            ids,
            logger,
            webhookSecretOverlapMs: config.webhookSecretOverlapMs,
          }),
    demo: fakeGateway,
    livePayments,
  });
  const webhook = config.pey === null ? null : webhookSecretStatus(config.pey.webhookSecret);
  if (webhook !== null && webhook !== 'ok') {
    logger.warn('payment webhook secret is not usable: real payments will not settle', {
      webhook,
      hint: 'copy the whsec_… secret from the pey portal (Developer → key → Webhooks) into PEY_WEBHOOK_SECRET',
    });
  }

  const staffCredentials = new StaticStaffCredentials({
    pins: config.staffPins.map((p) => ({ storeId: storeId(p.storeId), pin: p.pin })),
    tokens: config.staffTokens.map((t) => ({ storeId: storeId(t.storeId), token: t.token })),
  });

  // Merchant accounts: scrypt password hashes and opaque database sessions, separate from the
  // staff PIN/token path above.
  const merchantTokens = new HashedMerchantTokens();
  const passwords = new ScryptPasswordHasher();
  const merchantAuth = new SessionMerchantAuthenticator({
    merchants: repos.merchants,
    sessions: repos.merchantSessions,
    tokens: merchantTokens,
    clock,
  });
  // One throttle for the three anonymous credential routes. The policy lives in the service; the
  // counters live in `auth_throttle`, so a second API instance sees the same windows (#110).
  const authThrottle = new AuthThrottle({
    attempts: repos.authAttempts,
    clock,
    logger,
    limits: config.authThrottle,
  });
  // Google sign-in (#117): fake mode always wires the scriptable stand-in, so the route exists
  // (unknown token → 401) even without GOOGLE_CLIENT_ID. Real modes verify ID tokens only when a
  // client id is configured; without one the use case answers `identity-provider-unavailable`.
  const fakeGoogleIdentityVerifier = config.adapters === 'fake' ? new FakeGoogleIdentityVerifier() : null;
  const googleIdentityVerifier: GoogleIdentityVerifier | null =
    fakeGoogleIdentityVerifier ??
    (config.googleClientId === null
      ? null
      : new GoogleJwksIdentityVerifier({ clientId: config.googleClientId, clock, logger }));

  // Fake mode gets the scriptable stand-in; sandbox/production ask pey with the merchant's key.
  const fakePaymentAccountVerifier =
    config.adapters === 'fake' ? new FakePaymentAccountVerifier({ defaultCodiStatus: 'PENDING' }) : null;
  const paymentAccountVerifier: PaymentAccountVerifier =
    fakePaymentAccountVerifier ??
    new PeyPaymentAccountVerifier({
      baseUrl: overrides.peyBaseUrl ?? config.pey?.baseUrl ?? 'https://api.pey.mx',
      logger,
    });
  // HACKATHON(#31): remove after Hackatón México 2026
  // Stores outside `livePayments` connect, refresh and rotate against this in-memory verifier: a
  // merchant's key never reaches pey, and the simulated account answers ACTIVE at once.
  const simulatedPaymentAccountVerifier = new FakePaymentAccountVerifier({ defaultCodiStatus: 'ACTIVE' });

  const settlement = new PaymentSettlement({ repos, clock, ids, events: bus, logger, counters });
  const qr = new ReceiptQrService(receiptSigner(config.receiptSigning));
  const handlePaymentsWebhook = new HandlePaymentWebhook({
    repos,
    gateways,
    settlement,
    logger,
    // Only pey routes by account; the simulated provider's payloads carry none and fall back to
    // the store in the URL.
    accountHint: new PeyWebhookAccountHint(),
  });
  // `bank.account.updated` arrives on the same URL as payments. Fake mode verifies it with the
  // simulated provider's secret, exactly like its payment webhooks; production reads the store's
  // own `whsec_…` from the secret store.
  const paymentAccountWebhookParsers: PaymentAccountWebhookParsers =
    config.adapters === 'fake'
      ? new FakePaymentAccountWebhookParsers({ webhookSecret: config.fakeWebhookSecret })
      : new PeyPaymentAccountWebhookParsers({
          secrets: secretReader,
          clock,
          logger,
          webhookSecretOverlapMs: config.webhookSecretOverlapMs,
        });
  const handleAccountWebhook = new HandleBankAccountWebhook({
    repos,
    parsers: paymentAccountWebhookParsers,
    hint: new BankAccountUpdatedHint(),
    clock,
    logger,
    livePayments,
  });
  const handleWebhook = new HandleProviderWebhook({
    payments: handlePaymentsWebhook,
    bankAccounts: handleAccountWebhook,
    counters,
  });
  const reconcile = new ReconcilePayments({ repos, gateways, settlement, clock, logger, counters });
  const invoicing: InvoicingGateway | null =
    config.invoicingProvider === 'fake' ? new FakeInvoicingGateway({ clock, ids }) : null;
  // Global invoices ride on the hourly maintenance run (#125); nothing to stamp without a PAC.
  const issueGlobalInvoices =
    invoicing === null
      ? null
      : new IssueGlobalInvoices({
          stores: repos.stores,
          receipts: repos.receipts,
          catalog: repos.catalog,
          globalInvoices: repos.globalInvoices,
          leases: repos.jobLeases,
          invoicing,
          clock,
          instanceId: `api-${ids.next()}`,
          logger,
        });
  const cleanupRetiredWebhookSecrets = new CleanupRetiredWebhookSecrets({
    stores: repos.stores,
    secrets,
    clock,
    logger,
    overlapMs: config.webhookSecretOverlapMs,
  });
  // One scheduled entry point for retention, orphan refs and the suspension alert (#113-#115):
  // `server.ts` runs it at boot and hourly, and tests drive it deterministically with a FixedClock.
  const maintenance = new RunMaintenance({
    cleanupRetiredWebhookSecrets,
    stores: repos.stores,
    secrets,
    merchantSessions: repos.merchantSessions,
    authAttempts: repos.authAttempts,
    auditChecks: repos.auditChecks,
    clock,
    logger,
    suspendedAlertAfterMs: config.suspendedAlertAfterMs,
    auditEvidenceRetentionDays: config.auditEvidenceRetentionDays,
    issueGlobalInvoices,
    enforceLivePayments,
  });

  /** Only a store in demo mode resolves to the simulated gateway; anything else is refused. */
  const isDemoStore = async (id: Parameters<typeof gateways.forStore>[0]): Promise<boolean> => {
    const gateway = await gateways.forStore(id);
    return gateway.ok && gateway.value === fakeGateway;
  };

  const simulatePayment: SimulatePayment = async (paymentRequestId, outcome) => {
    const checkout = await repos.checkouts.findByPaymentRequestId(paymentRequestId);
    if (!checkout || !(await isDemoStore(checkout.storeId))) return null;
    const webhook = fakeGateway.settle(paymentRequestId, { type: outcome });
    return handleWebhook.execute(checkout.storeId, webhook);
  };
  const simulateSessionPayment: SimulateSessionPayment = async (sessionId, outcome) => {
    const checkout = await repos.checkouts.findLatestBySessionId(sessionId);
    return checkout?.paymentRequest ? simulatePayment(checkout.paymentRequest.id, outcome) : null;
  };

  const pwa = config.pwaDistPath !== null ? pwaDist(config.pwaDistPath, logger) : null;
  // One registry of open checkout streams for the whole process: shutdown ends them before
  // waiting for `server.close` (#178).
  const sseClients = new SseClients();
  const app = createHttpApp({
    clock,
    adapters: config.adapters,
    build: config.build,
    startedAt,
    counters: () => counters.snapshot(),
    webhook,
    database: config.databasePath === ':memory:' ? 'memory' : 'file',
    secrets: config.secrets === null ? 'memory' : 'encrypted',
    needsReview: () => repos.checkouts.countNeedsReview(),
    logger,
    allowedOrigins: config.allowedOrigins,
    ...(pwa ? { pwa } : {}),
    rawRouters: [webhookRoutes({ handleWebhook })],
    routers: [
      shopperRoutes({
        startSession: new StartSession({ repos, stores, clock, secureIds: ids }),
        throttle: authThrottle,
        cart: new ShopperCart({ repos, stores, clock }),
        createCheckout: new CreateCheckout({
          repos,
          stores,
          gateways,
          clock,
          ids,
          events: bus,
          logger,
          counters,
        }),
        receipts: new ShopperReceipt({ repos, qr, clock }),
        events: bus,
        demoStores: fixtures.map(({ name, entryCode, paymentMode }) => ({
          name,
          entryCode,
          paymentMode,
        })),
        ...(overrides.sseHeartbeatMs ? { sseHeartbeatMs: overrides.sseHeartbeatMs } : {}),
        sseClients,
      }),
      staffRoutes({
        // Repository-issued staff tokens first (#191); the environment list is the deprecated
        // bootstrap fallback that keeps the demo working without a database write.
        auth: new RepositoryStaffAuthenticator({
          tokens: repos.staffTokens,
          secrets: new HashedStaffTokens(),
          clock,
          fallback: new StaticStaffAuthenticator(
            config.staffTokens.map((t) => ({ token: t.token, storeId: storeId(t.storeId) })),
          ),
        }),
        signIn: new StaffSignIn({ stores, credentials: staffCredentials }),
        throttle: authThrottle,
        verifyReceipt: new VerifyReceipt({
          qr,
          receipts: repos.receipts,
          checkouts: repos.checkouts,
          catalog: repos.catalog,
          auditChecks: repos.auditChecks,
          audit: new RiskBasedAuditPolicy(overrides.random ?? new SecureRandom()),
          clock,
          events: bus,
        }),
        recordAuditCheck: new RecordAuditCheck({
          checks: repos.auditChecks,
          receipts: repos.receipts,
          clock,
          ids,
        }),
        readAuditSummary: new ReadAuditSummary({ checks: repos.auditChecks, clock }),
        readRecentDifferences: new ReadRecentDifferences({
          checks: repos.auditChecks,
          clock,
          retentionDays: config.auditEvidenceRetentionDays,
        }),
        readStaffReceipt: new ReadStaffReceipt({ receipts: repos.receipts }),
        listNeedsReviewPayments: new ListNeedsReviewPayments({ checkouts: repos.checkouts, clock }),
      }),
      devRoutes(simulatePayment, simulateSessionPayment),
      merchantRoutes({
        auth: merchantAuth,
        signUp: new SignUpMerchant({
          merchants: repos.merchants,
          sessions: repos.merchantSessions,
          passwords,
          tokens: merchantTokens,
          clock,
          ids,
        }),
        signIn: new SignInMerchant({
          merchants: repos.merchants,
          sessions: repos.merchantSessions,
          passwords,
          tokens: merchantTokens,
          clock,
        }),
        signInWithGoogle: new SignInMerchantWithGoogle({
          verifier: googleIdentityVerifier,
          identities: repos.merchantIdentities,
          merchants: repos.merchants,
          sessions: repos.merchantSessions,
          tokens: merchantTokens,
          clock,
          ids,
        }),
        // Revokes the presented session by its digest on sign-out (#116); the route clears the
        // browser cookie. Idempotent, so a lost cookie still signs out cleanly.
        signOut: new SignOutMerchant({ sessions: repos.merchantSessions, tokens: merchantTokens }),
        clock,
        throttle: authThrottle,
        readPaymentAccount: new ReadPaymentAccount({ stores: repos.stores }),
        readInvoicingSetup: new ReadInvoicingSetup({ stores: repos.stores }),
        listMerchantProducts: new ListMerchantProducts({ stores: repos.stores, catalog: repos.catalog }),
        confirmProductTax: new ConfirmProductTax({ stores: repos.stores, catalog: repos.catalog, clock }),
        listMerchantStores: new ListMerchantStores({ stores: repos.stores }),
        connectPaymentAccount: new ConnectPaymentAccount({
          stores: repos.stores,
          secrets,
          verifier: paymentAccountVerifier,
          clock,
          livePayments,
          simulatedVerifier: simulatedPaymentAccountVerifier,
          logger,
          // Production never boots without the encrypted store (config guard); this makes the
          // use case refuse too if a future composition ever miswires it (#177).
          requireDurableSecrets: config.adapters === 'production',
        }),
        refreshPaymentAccount: new RefreshPaymentAccount({
          stores: repos.stores,
          secrets,
          verifier: paymentAccountVerifier,
          clock,
          livePayments,
          logger,
        }),
        rotatePaymentAccount: new RotatePaymentAccount({
          stores: repos.stores,
          secrets,
          verifier: paymentAccountVerifier,
          clock,
          livePayments,
          simulatedVerifier: simulatedPaymentAccountVerifier,
          logger,
          overlapMs: config.webhookSecretOverlapMs,
        }),
        disconnectPaymentAccount: new DisconnectPaymentAccount({
          stores: repos.stores,
          secrets,
          logger,
        }),
        getMerchantMetrics: new GetMerchantMetrics({
          stores: repos.stores,
          metrics: repos.metrics,
        }),
        configureInvoicing: new ConfigureInvoicing({
          stores: repos.stores,
          globalInvoices: repos.globalInvoices,
          clock,
        }),
        registerInvoicingCertificate: new RegisterInvoicingCertificate({
          stores: repos.stores,
          invoicing,
          clock,
          logger,
        }),
        invoicingAvailable: invoicing !== null,
        webhookSecretOverlapMs: config.webhookSecretOverlapMs,
        livePayments,
      }),
      storeRoutes({
        merchantAuth,
        livePayments,
        registerStore: new RegisterStore({
          stores: repos.stores,
          catalog: repos.catalog,
          directory: stores,
          clock,
          ids,
        }),
      }),
    ],
  });

  const ready = seedFixtureStores(repos, fixtures, fixtureAccount(config, clock.now())).then(async () => {
    // Only the allowed stores may be recorded live (#31): fix any record from before the policy.
    // HACKATHON(#31): remove after Hackatón México 2026
    await enforceLivePayments.execute();
    if (config.seedDemoCatalog) {
      for (const store of fixtures) {
        const count = await seedDemoCatalog(repos, store.id);
        if (count > 0) logger.info('demo catalog loaded (test data)', { storeId: store.id, products: count });
      }
    }
    // Demonstration sales (#108): a deterministic week of data for the fictional store, so
    // `/panel` has something to show. Off by default; the public demo opts in. The seed writes
    // only to `store-demo` and is idempotent, so a restart never duplicates it.
    if (!config.seedDemoSales) return;
    const demo = await seedDemoSales({ repos, passwords, clock });
    if (demo.skipped === null) {
      logger.info('demo sales loaded (test data)', {
        storeId: demo.storeId,
        merchantId: demo.merchantId,
        receipts: demo.receipts,
        checks: demo.checks,
      });
    } else if (demo.skipped !== 'already-seeded') {
      logger.warn('demo sales seed skipped (test data)', {
        storeId: demo.storeId,
        reason: demo.skipped,
      });
    }
  });

  let databaseClosed = false;
  const close = (): void => {
    if (databaseClosed) return;
    databaseClosed = true;
    database?.close();
  };

  return {
    app,
    repositories: repos,
    reconcile,
    maintenance,
    fakeGateway,
    fakePaymentAccountVerifier,
    fakeGoogleIdentityVerifier,
    secrets,
    sseClients,
    logger,
    counters,
    invoicing,
    ready,
    close,
  };
}

function pwaDist(path: string, logger: Logger): { distPath: string } | null {
  if (existsSync(path)) return { distPath: path };
  logger.warn('PWA_DIST_PATH does not exist; the API will not serve the PWA', { path });
  return null;
}

function openDatabase(path: string) {
  return path === ':memory:' ? null : openSqliteDatabase(path);
}

function receiptSigner(config: ReceiptSigningConfig): ReceiptSigner {
  if (config.kind === 'hmac')
    return new HmacReceiptSigner(new Map([[config.keyId, config.secret]]), config.keyId);
  const publicKeyPem = createPublicKey(config.privateKeyPem)
    .export({ type: 'spki', format: 'pem' })
    .toString();
  return new Ed25519ReceiptSigner(
    [
      { keyId: config.keyId, privateKeyPem: config.privateKeyPem, publicKeyPem },
      ...config.previousPublicKeys,
    ],
    config.keyId,
  );
}

/**
 * Boots the demonstration stores so the public demo always has somewhere to shop. They are
 * stored like any other store, so the same code path serves them; their payment mode is fixed
 * by the fixture (`demo` is always simulated, `katia` is real when pey credentials exist).
 */
async function seedFixtureStores(
  repos: Repositories,
  fixtures: readonly StoreProfile[],
  accountOf: (fixture: StoreProfile) => PaymentAccount | null,
): Promise<void> {
  for (const fixture of fixtures) {
    const account = accountOf(fixture);
    const existing = await repos.stores.findById(fixture.id);
    // A durable database may hold the mode or account from an earlier boot (the real store used
    // to be the `demo` one; the key id may have been added since): keep the store and its
    // catalog, but bring its payment mode and account up to date with the deployment.
    if (existing) {
      if (existing.paymentMode === fixture.paymentMode && sameAccount(existing.paymentAccount, account)) {
        continue;
      }
      await repos.stores.save(
        Store.restore({
          ...existing.toSnapshot(),
          paymentMode: fixture.paymentMode,
          paymentAccount: account,
        }),
      );
      continue;
    }
    await repos.stores.save(
      Store.restore({
        id: fixture.id,
        name: fixture.name,
        branch: null,
        entryCode: fixture.entryCode,
        paymentMode: fixture.paymentMode,
        createdAt: new Date(0),
        paymentAccount: account,
      }),
    );
  }
}

/**
 * The real demonstration store's pey account is the deployment's (`PEY_API_KEY`,
 * `PEY_WEBHOOK_SECRET`, optional `PEY_API_KEY_ID`). `katia` is a fixture, never a merchant
 * tenant, so its account is rebuilt from the environment on every boot; merchants' accounts live
 * only in their store records. Every other fixture has none.
 */
function fixtureAccount(config: AppConfig, now: Date): (fixture: StoreProfile) => PaymentAccount | null {
  return (fixture) => {
    if (fixture.id !== KATIA_STORE.id || fixture.paymentMode !== 'live' || config.pey === null) return null;
    const account = paymentAccount({
      provider: 'pey',
      apiKeyId: config.pey.apiKeyId,
      secretRef: defaultSecretRef(KATIA_STORE.id),
      connectedAt: now,
    });
    return account.ok ? account.value : null;
  };
}

/** `katia`'s credentials, read from the deployment's configuration under its account's refs. */
function fixtureSecrets(pey: NonNullable<AppConfig['pey']>): SecretReader {
  const refs = paymentAccountSecretRefs({ secretRef: defaultSecretRef(KATIA_STORE.id) });
  return new EnvSecretStore(
    { PEY_API_KEY: pey.apiKey, PEY_WEBHOOK_SECRET: pey.webhookSecret },
    { [refs.apiKey]: 'PEY_API_KEY', [refs.webhookSecret]: 'PEY_WEBHOOK_SECRET' },
  );
}

/**
 * Encrypted at rest with the configured master key (ADR-0006), in the same database as the
 * aggregates. Without a master key nothing can be stored durably: an in-memory store keeps the
 * process working (fake mode, tests) and onboarding of real credentials is not possible.
 */
function secretStore(config: AppConfig, database: DatabaseSync | null, logger: Logger): SecretStore {
  if (config.secrets === null) return new InMemorySecretStore();
  return new EncryptedSecretStore({
    records: database ? new SqliteSecretRecords(database) : new InMemorySecretRecords(),
    activeKey: config.secrets.activeKey,
    previousKeys: config.secrets.previousKeys,
    logger,
  });
}

function sameAccount(a: PaymentAccount | null, b: PaymentAccount | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.provider === b.provider &&
    a.apiKeyId === b.apiKeyId &&
    a.bankAccountId === b.bankAccountId &&
    a.secretRef === b.secretRef
  );
}
