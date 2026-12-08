import { createPublicKey } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { defaultSecretRef, paymentAccountSecretRefs } from '@al-tiro/domain';
import { Ed25519ReceiptSigner } from '../../adapters/crypto/ed25519-receipt-signer.js';
import { HmacReceiptSigner } from '../../adapters/crypto/hmac-receipt-signer.js';
import { FakePaymentAccountVerifier } from '../../adapters/payments/fake-payment-account-verifier.js';
import { FakePaymentGateway } from '../../adapters/payments/fake-payment-gateway.js';
import { FakePaymentAccountWebhookParsers } from '../../adapters/payments/fake-payment-account-webhook-parsers.js';
import {
  AllowAllLivePayments,
  AllowlistLivePayments,
} from '../../adapters/payments/live-payments-policies.js';
import { BankAccountUpdatedHint } from '../../adapters/payments/bank-account-updated-hint.js';
import { PeyGatewayFactory } from '../../adapters/payments/pey-gateway-factory.js';
import { PeyPaymentAccountVerifier } from '../../adapters/payments/pey-payment-account-verifier.js';
import { PeyPaymentAccountWebhookParsers } from '../../adapters/payments/pey-payment-account-webhook-parsers.js';
import { StoreAwarePaymentGatewayResolver } from '../../adapters/payments/store-aware-payment-gateway-resolver.js';
import { PeyWebhookAccountHint } from '../../adapters/payments/webhook-account-hints.js';
import { EnvSecretStore } from '../../adapters/secrets/env-secret-store.js';
import { EncryptedSecretStore } from '../../adapters/secrets/encrypted-secret-store.js';
import { InMemorySecretStore } from '../../adapters/secrets/in-memory-secret-store.js';
import { LayeredSecretReader } from '../../adapters/secrets/layered-secret-reader.js';
import { InMemorySecretRecords } from '../../adapters/secrets/secret-records.js';
import { SqliteSecretRecords } from '../../adapters/secrets/sqlite-secret-records.js';
import type { LivePaymentsPolicy } from '../../application/ports/live-payments-policy.js';
import type { PaymentAccountVerifier } from '../../application/ports/payment-account-verifier.js';
import type { PaymentAccountWebhookParsers } from '../../application/ports/payment-account-webhook.js';
import type { ReceiptSigner } from '../../application/ports/receipt-signer.js';
import type { SecretReader, SecretStore } from '../../application/ports/secret-store.js';
import { PaymentSettlement } from '../../application/services/payment-settlement.js';
import { ReceiptQrService } from '../../application/services/receipt-qr-service.js';
import { webhookSecretStatus, type WebhookSecretStatus } from '../../application/services/webhook-secret.js';
import { HandleBankAccountWebhook } from '../../application/use-cases/payments/handle-bank-account-webhook.js';
import { HandlePaymentWebhook } from '../../application/use-cases/payments/handle-payment-webhook.js';
import { HandleProviderWebhook } from '../../application/use-cases/payments/handle-provider-webhook.js';
import { EnforceLivePaymentsPolicy } from '../../application/use-cases/payments/enforce-live-payments-policy.js';
import { ReconcilePayments } from '../../application/use-cases/payments/reconcile-payments.js';
import { KATIA_STORE } from '../demo-store.js';
import type { AppConfig, ReceiptSigningConfig } from '../config.js';
import type { Persistence } from './persistence.js';
import type { Runtime } from './runtime.js';
import type { CompositionOverrides } from './types.js';

/**
 * Everything the platform needs to move money: which stores may charge real money, the
 * store-resolved gateways (live and simulated), settlement, the receipt QR service, webhook
 * verification and reconciliation, plus the secret store the merchant credentials live in.
 */
export interface Payments {
  readonly livePayments: LivePaymentsPolicy;
  readonly fakeGateway: FakePaymentGateway;
  readonly secrets: SecretStore;
  /** HACKATHON(#31): demotes/disarms every store outside the live allowlist. */
  readonly enforceLivePayments: EnforceLivePaymentsPolicy;
  readonly gateways: StoreAwarePaymentGatewayResolver;
  /** State of the deployment webhook secret; `null` when no real provider is wired. Never the value. */
  readonly webhookStatus: WebhookSecretStatus | null;
  readonly paymentAccountVerifier: PaymentAccountVerifier;
  readonly fakePaymentAccountVerifier: FakePaymentAccountVerifier | null;
  /** HACKATHON(#31): verifier for stores outside the live allowlist (answers ACTIVE at once). */
  readonly simulatedPaymentAccountVerifier: FakePaymentAccountVerifier;
  readonly settlement: PaymentSettlement;
  readonly qr: ReceiptQrService;
  readonly handleWebhook: HandleProviderWebhook;
  readonly reconcile: ReconcilePayments;
}

export interface PaymentsDeps {
  readonly config: AppConfig;
  readonly overrides: CompositionOverrides;
  readonly runtime: Runtime;
  readonly persistence: Persistence;
}

export function wirePayments({ config, overrides, runtime, persistence }: PaymentsDeps): Payments {
  const { clock, ids, logger, counters, events } = runtime;

  // Which stores may charge real money: during the hackathon, only the team's own store (#31).
  // HACKATHON(#31): remove after Hackatón México 2026
  const livePayments =
    config.livePaymentStores === 'all'
      ? new AllowAllLivePayments()
      : new AllowlistLivePayments(config.livePaymentStores);
  const fakeGateway = new FakePaymentGateway({ clock, ids, webhookSecret: config.fakeWebhookSecret });
  const secrets = secretStore(config, persistence.database, logger);
  // HACKATHON(#31): remove after Hackatón México 2026
  const enforceLivePayments = new EnforceLivePaymentsPolicy({
    stores: persistence.repositories.stores,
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
    stores: persistence.repositories.stores,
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
  const webhookStatus = config.pey === null ? null : webhookSecretStatus(config.pey.webhookSecret);
  if (webhookStatus !== null && webhookStatus !== 'ok') {
    logger.warn('payment webhook secret is not usable: real payments will not settle', {
      webhook: webhookStatus,
      hint: 'copy the whsec_… secret from the pey portal (Developer → key → Webhooks) into PEY_WEBHOOK_SECRET',
    });
  }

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

  const settlement = new PaymentSettlement({
    repos: persistence.repositories,
    clock,
    ids,
    events,
    logger,
    counters,
  });
  const qr = new ReceiptQrService(receiptSigner(config.receiptSigning));
  const handlePaymentsWebhook = new HandlePaymentWebhook({
    repos: persistence.repositories,
    gateways,
    settlement,
    logger,
    // Only pey routes by account; the simulated provider's payloads carry none and fall back to
    // the store in the URL.
    accountHint: new PeyWebhookAccountHint(),
    // The provider-event claim lease (#222) is measured against the injected clock.
    clock,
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
    repos: persistence.repositories,
    parsers: paymentAccountWebhookParsers,
    hint: new BankAccountUpdatedHint(),
    clock,
    logger,
    // HACKATHON(#31): remove after Hackatón México 2026
    livePayments,
  });
  const handleWebhook = new HandleProviderWebhook({
    payments: handlePaymentsWebhook,
    bankAccounts: handleAccountWebhook,
    counters,
  });
  const reconcile = new ReconcilePayments({
    repos: persistence.repositories,
    gateways,
    settlement,
    clock,
    logger,
    counters,
  });

  return {
    livePayments,
    fakeGateway,
    secrets,
    enforceLivePayments,
    gateways,
    webhookStatus,
    paymentAccountVerifier,
    fakePaymentAccountVerifier,
    simulatedPaymentAccountVerifier,
    settlement,
    qr,
    handleWebhook,
    reconcile,
  };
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
function secretStore(
  config: AppConfig,
  database: DatabaseSync | null,
  logger: Runtime['logger'],
): SecretStore {
  if (config.secrets === null) return new InMemorySecretStore();
  return new EncryptedSecretStore({
    records: database ? new SqliteSecretRecords(database) : new InMemorySecretRecords(),
    activeKey: config.secrets.activeKey,
    previousKeys: config.secrets.previousKeys,
    logger,
  });
}
