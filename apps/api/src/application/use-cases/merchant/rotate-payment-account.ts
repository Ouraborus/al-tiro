import {
  clearPreviousWebhookSecret,
  err,
  isValidPaymentAccountId,
  ok,
  paymentAccountSecretRefs,
  previousWebhookSecretExpiresAt,
  rotatePaymentAccountSecrets,
  type Clock,
  type CodiStatus,
  type MerchantId,
  type PaymentMode,
  type Result,
  type Store,
  type StoreId,
} from '@al-tiro/domain';
import type { LivePaymentsPolicy } from '../../ports/live-payments-policy.js';
import type { Logger } from '../../ports/logger.js';
import type { PaymentAccountVerifier } from '../../ports/payment-account-verifier.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import type { SecretStore } from '../../ports/secret-store.js';
import { forgetStoredCredentials, SIMULATED_CODI_STATUS, validSubmittedIds } from './hackathon-demo-mode.js';
import { findOwnedStore } from './store-access.js';

export interface RotatePaymentAccountInput {
  readonly merchantId: MerchantId;
  readonly storeId: StoreId;
  /** The merchant's new pey API key. It replaces `<secretRef>/api-key`; the old one is never used. */
  readonly apiKey: string;
  /** The new webhook secret; the previous one keeps verifying deliveries for the overlap window. */
  readonly webhookSecret: string;
  /**
   * pey's id for the **new** key. `null` when the merchant does not know it: webhook routing then
   * falls back to the store URL, as it does for the connection.
   */
  readonly apiKeyId: string | null;
  /** The CoDi account when it changed; `null` keeps the one already on file. */
  readonly bankAccountId: string | null;
}

export type RotatePaymentAccountError =
  | 'store-not-found'
  | 'fixture-store-managed'
  | 'store-not-connected'
  | 'validation-failed'
  | 'payment-rejected'
  | 'payment-provider-unavailable'
  | 'internal-error';

export interface RotatePaymentAccountDependencies {
  readonly stores: StoreRepository;
  /**
   * The deployment's fixture stores (`demo`, `katia`): their payment account is rebuilt from the
   * environment on every boot, so none of these use cases may change it (#332). Empty when the
   * deployment seeds no fixtures (ADR-0021), e.g. a production tenant deployment.
   */
  readonly fixtureStoreIds?: readonly StoreId[];
  readonly secrets: SecretStore;
  readonly verifier: PaymentAccountVerifier;
  readonly clock: Clock;
  /**
   * HACKATHON(#31): remove after Hackatón México 2026
   * Which stores may use their merchant's credentials with pey; the rest rotate in demo mode
   * through `simulatedVerifier`, and their keys are never stored.
   */
  readonly livePayments: LivePaymentsPolicy;
  readonly simulatedVerifier: PaymentAccountVerifier;
  readonly logger?: Logger;
  /** The configured overlap window: the deadline the merchant is shown is its end. */
  readonly overlapMs?: number;
}

/**
 * Replaces a store's pey key and webhook secret **without losing in-flight payments** (#109,
 * ADR-0010). It is deliberately not a reconnect: a reconnect overwrites the webhook secret, so
 * a delivery for a charge created before it would be rejected.
 *
 * 1. The store must belong to the signed-in merchant and have an account (`409 store-not-connected`
 *    otherwise), and the merchant-supplied ids must be valid before any provider call.
 * 2. The **new** API key is verified against pey, and with the CoDi account known its status is
 *    re-read with that key. Any provider failure aborts **before any write**.
 * 3. The current webhook secret is copied to `<secretRef>/webhook-secret.previous` **before** the
 *    pair is overwritten: a crash in between leaves a harmless duplicate, never a lost secret.
 *    A second rotation inside the window replaces the previous slot (one 24 h window, ADR-0010).
 * 4. The new `api-key` and `webhook-secret` are written and the account saved with the new ids,
 *    the re-read status and both rotation instants.
 *
 * Charging always reads `<secretRef>/api-key`, so the retired key is never used again. The store
 * goes `live` only on an `ACTIVE` CoDi account and when it can charge; a rotation resumes a
 * `key-rejected` suspension (pey just accepted the key), clears an `account-error` only on
 * `ACTIVE`, and keeps a `merchant` pause.
 *
 * A store outside the `LivePaymentsPolicy` rotates in hackathon demo mode: the simulated verifier
 * checks the new key, nothing is written to the `SecretStore` (anything stored before the policy
 * is dropped), and the account records the rotation instant so the screen shows the real flow.
 */
export class RotatePaymentAccount {
  constructor(private readonly deps: RotatePaymentAccountDependencies) {}

  // Documented exception to the complexity ceiling (#184): the provider/rollback branches must
  // stay in one transaction sequence; splitting them is a separate account-lifecycle refactor.
  // eslint-disable-next-line complexity -- see the exceptions list in eslint.config.js
  async execute(input: RotatePaymentAccountInput): Promise<Result<Store, RotatePaymentAccountError>> {
    const owned = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!owned.ok) return err(owned.error);
    const store = owned.value;

    // A fixture store's pey account belongs to the deployment (rebuilt from PEY_* at boot): its
    // operator owner may read it, manage the catalog and metrics, but never this money route.
    if (this.deps.fixtureStoreIds?.includes(store.id) === true) return err('fixture-store-managed');

    const account = store.paymentAccount;
    if (account === null) return err('store-not-connected');

    // HACKATHON(#31): remove after Hackatón México 2026
    if (!this.deps.livePayments.allowsLive(store.id)) return this.rotateSimulated(store, input);

    const apiKeyId = input.apiKeyId?.trim() || null;
    const bankAccountId = (input.bankAccountId?.trim() || null) ?? account.bankAccountId;
    if (apiKeyId !== null && !isValidPaymentAccountId(apiKeyId)) return err('validation-failed');
    if (bankAccountId !== null && !isValidPaymentAccountId(bankAccountId)) {
      return err('validation-failed');
    }

    // Nothing is written until pey has accepted the new key, and (when the account is known) its
    // status has been read with it: a rejected key must not replace a working pair.
    const key = await this.deps.verifier.verifyApiKey(input.apiKey);
    if (!key.ok) return err(VERIFIER_ERRORS[key.error]);

    let codiStatus: CodiStatus | null = account.codiStatus;
    // With the CoDi account on file, its status is re-read with the new key; without it the
    // rotation cannot know the status, so the payment mode is kept (ADR-0010).
    const statusRead = bankAccountId !== null;
    if (bankAccountId !== null) {
      const status = await this.deps.verifier.readCodiStatus(input.apiKey, bankAccountId);
      if (!status.ok) return err(VERIFIER_ERRORS[status.error]);
      codiStatus = status.value;
    }

    const refs = paymentAccountSecretRefs(account);
    const copied = await this.copyCurrentWebhookSecret(refs);
    if (!copied.ok) return err(copied.error);

    const [apiKeyWritten, webhookSecretWritten] = await Promise.all([
      this.deps.secrets.put(refs.apiKey, input.apiKey),
      this.deps.secrets.put(refs.webhookSecret, input.webhookSecret),
    ]);
    if (!apiKeyWritten.ok) {
      // A retry of the rotation converges: the copy is idempotent and the writes are overwrites.
      this.deps.logger?.error('merchant payment account rotation could not write the new API key', {
        storeId: store.id,
        secretRef: account.secretRef,
        apiKeyRef: refs.apiKey,
        reason: apiKeyWritten.error,
      });
      return err('internal-error');
    }
    if (!webhookSecretWritten.ok) {
      this.deps.logger?.error('merchant payment account rotation could not write the new webhook secret', {
        storeId: store.id,
        secretRef: account.secretRef,
        webhookSecretRef: refs.webhookSecret,
        reason: webhookSecretWritten.error,
      });
      return err('internal-error');
    }

    const now = this.deps.clock.now();
    const rotated = rotatePaymentAccountSecrets(account, { apiKeyId, bankAccountId, codiStatus, now });
    let updated = store.connectPaymentAccount(rotated);
    // A key pey just accepted is the fix for a key-rejected suspension. An account-error clears
    // only when pey reports the CoDi account ACTIVE; a merchant pause is never cleared here.
    if (updated.suspensionReason === 'key-rejected') updated = updated.resume();
    else if (updated.suspensionReason === 'account-error' && codiStatus === 'ACTIVE') {
      updated = updated.resume();
    }
    const paymentMode = rotatedPaymentMode(updated, codiStatus, statusRead);
    updated = updated.withPaymentMode(paymentMode);
    await this.deps.stores.save(updated);

    // Logs carry refs, key ids and the deadline, never a key or a secret.
    this.deps.logger?.info('merchant payment account rotated', {
      storeId: updated.id,
      merchantId: input.merchantId,
      secretRef: account.secretRef,
      apiKeyId: rotated.apiKeyId,
      previousApiKeyId: account.apiKeyId,
      bankAccountId: rotated.bankAccountId,
      codiStatus: rotated.codiStatus,
      codiStatusRead: statusRead,
      paymentMode,
      webhookSecretRotatedAt: now.toISOString(),
      previousWebhookSecretExpiresAt:
        previousWebhookSecretExpiresAt(rotated, this.deps.overlapMs)?.toISOString() ?? null,
    });

    return ok(updated);
  }

  /**
   * HACKATHON(#31): remove after Hackatón México 2026
   * The demo-mode rotation: same validation and the same recorded instants, no pey call and no
   * secret written. A key-rejected or account-error suspension clears (the simulated account is
   * `ACTIVE`); a merchant pause is kept, like the real path.
   */
  private async rotateSimulated(
    store: Store,
    input: RotatePaymentAccountInput,
  ): Promise<Result<Store, RotatePaymentAccountError>> {
    const account = store.paymentAccount;
    if (account === null) return err('store-not-connected');
    if (!validSubmittedIds(input.apiKeyId, input.bankAccountId)) return err('validation-failed');
    const key = await this.deps.simulatedVerifier.verifyApiKey(input.apiKey);
    if (!key.ok) return err(VERIFIER_ERRORS[key.error]);

    const forgotten = await forgetStoredCredentials(this.deps.secrets, account, this.deps.logger);
    if (!forgotten.ok) return err('internal-error');

    const now = this.deps.clock.now();
    // Nothing was stored, so nothing is retired: no overlap window to advertise.
    const rotated = clearPreviousWebhookSecret(
      rotatePaymentAccountSecrets(account, {
        apiKeyId: null,
        bankAccountId: null,
        codiStatus: SIMULATED_CODI_STATUS,
        now,
      }),
    );
    let updated = store.connectPaymentAccount(rotated);
    if (updated.suspensionReason !== 'merchant') updated = updated.resume();
    updated = updated.withPaymentMode('demo');
    await this.deps.stores.save(updated);
    this.deps.logger?.info('merchant payment account rotated in hackathon demo mode', {
      storeId: updated.id,
      merchantId: input.merchantId,
      codiStatus: SIMULATED_CODI_STATUS,
      paymentMode: 'demo',
      webhookSecretRotatedAt: now.toISOString(),
    });
    return ok(updated);
  }

  /**
   * Copies the current webhook secret to the previous slot **before** the new pair overwrites it,
   * so a crash cannot lose the only copy of the secret in-flight deliveries are signed with. A
   * second rotation inside the window replaces it (one window needs one previous slot).
   */
  private async copyCurrentWebhookSecret(
    refs: ReturnType<typeof paymentAccountSecretRefs>,
  ): Promise<Result<void, 'internal-error'>> {
    const current = await this.deps.secrets.get(refs.webhookSecret);
    if (!current.ok) {
      if (current.error === 'not-found') {
        // Nothing to preserve; rotating a half-written account must still be able to repair it.
        this.deps.logger?.warn('rotating an account without a current webhook secret', {
          webhookSecretRef: refs.webhookSecret,
        });
        return ok(undefined);
      }
      this.deps.logger?.error('could not read the current webhook secret; refusing to rotate', {
        webhookSecretRef: refs.webhookSecret,
        reason: current.error,
      });
      return err('internal-error');
    }
    const copied = await this.deps.secrets.put(refs.previousWebhookSecret, current.value);
    if (!copied.ok) {
      this.deps.logger?.error('could not preserve the previous webhook secret', {
        previousWebhookSecretRef: refs.previousWebhookSecret,
        reason: copied.error,
      });
      return err('internal-error');
    }
    return ok(undefined);
  }
}

/**
 * The mode after a rotation. A suspension always blocks real charges. When the CoDi account was
 * on file its status was re-read with the new key: `ACTIVE` goes `live`, anything else `demo`
 * (and a payload without a status keeps the mode, like an unknown account). Without a bank
 * account on file the rotation keeps the current mode: the verified new key is enough to keep
 * charging for a merchant who never linked the account id (ADR-0010).
 */
function rotatedPaymentMode(store: Store, codiStatus: CodiStatus | null, statusRead: boolean): PaymentMode {
  if (store.isSuspended) return 'demo';
  if (!statusRead) return store.paymentMode;
  if (codiStatus === 'ACTIVE') return 'live';
  if (codiStatus !== null) return 'demo';
  return store.paymentMode;
}

const VERIFIER_ERRORS = {
  'invalid-key': 'payment-rejected',
  'invalid-account': 'validation-failed',
  'provider-unavailable': 'payment-provider-unavailable',
} as const satisfies Record<string, RotatePaymentAccountError>;
