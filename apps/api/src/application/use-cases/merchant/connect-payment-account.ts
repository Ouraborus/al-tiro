import {
  defaultSecretRef,
  err,
  ok,
  paymentAccount,
  paymentAccountSecretRefs,
  type Clock,
  type CodiStatus,
  type MerchantId,
  type Result,
  type Store,
  type StoreId,
} from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { PaymentAccountVerifier } from '../../ports/payment-account-verifier.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import type { SecretStore } from '../../ports/secret-store.js';
import { findOwnedStore } from './store-access.js';

export interface ConnectPaymentAccountInput {
  readonly merchantId: MerchantId;
  readonly storeId: StoreId;
  readonly apiKey: string;
  readonly webhookSecret: string;
  readonly apiKeyId: string | null;
  readonly bankAccountId: string | null;
  /** Derived from the request by the HTTP layer: the URL we hand the merchant for pey. */
  readonly webhookUrl: string;
}

export type ConnectPaymentAccountError =
  | 'store-not-found'
  | 'validation-failed'
  | 'payment-rejected'
  | 'payment-provider-unavailable'
  | 'internal-error';

export interface ConnectPaymentAccountDependencies {
  readonly stores: StoreRepository;
  readonly secrets: SecretStore;
  readonly verifier: PaymentAccountVerifier;
  readonly clock: Clock;
  readonly logger?: Logger;
  /**
   * `true` when this deployment may only record a connection whose credentials survive a restart
   * (`ADAPTERS=production`). Fake and sandbox keep the simulated/in-memory path (#177).
   */
  readonly requireDurableSecrets?: boolean;
}

/**
 * Connects the merchant's own pey account to one of their stores (`/alta` step 2).
 *
 * 1. The store must belong to the signed-in merchant (otherwise: not found).
 * 2. The key is verified against pey before anything is stored.
 * 3. When the merchant sends their bank account id (the CoDi account), its `codiStatus` is read.
 * 4. The API key and the webhook secret go to the `SecretStore`; the store record keeps only
 *    their ref plus identifiers, never the secrets.
 * 5. The store only goes `live` when pey reports the account `ACTIVE`; otherwise it stays in
 *    `demo` (simulated) while the bank activates it, and `refresh` flips it later.
 */
export class ConnectPaymentAccount {
  constructor(private readonly deps: ConnectPaymentAccountDependencies) {}

  async execute(input: ConnectPaymentAccountInput): Promise<Result<Store, ConnectPaymentAccountError>> {
    const owned = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!owned.ok) return err(owned.error);
    const store = owned.value;

    // Belt and braces for the production boot guard (#177): never mark a store connected while
    // its credentials would vanish on the next restart, because the store record would outlive
    // them and charging would fail with an opaque `internal-error`. Checked before calling pey.
    if (this.deps.requireDurableSecrets === true && !this.deps.secrets.durable) {
      this.deps.logger?.error('payment credentials cannot be stored durably; connection refused', {
        code: 'secrets-not-durable',
        storeId: store.id,
        merchantId: input.merchantId,
        hint: 'SECRETS_MASTER_KEY is required in production; see docs/OPERATIONS.md',
      });
      return err('internal-error');
    }

    const key = await this.deps.verifier.verifyApiKey(input.apiKey);
    if (!key.ok) return err(VERIFIER_ERRORS[key.error]);

    let codiStatus: CodiStatus | null = null;
    if (input.bankAccountId !== null) {
      const status = await this.deps.verifier.readCodiStatus(input.apiKey, input.bankAccountId);
      if (!status.ok) return err(VERIFIER_ERRORS[status.error]);
      codiStatus = status.value;
    }

    const account = paymentAccount({
      provider: 'pey',
      apiKeyId: input.apiKeyId,
      bankAccountId: input.bankAccountId,
      secretRef: defaultSecretRef(store.id),
      webhookUrl: input.webhookUrl,
      codiStatus,
      connectedAt: this.deps.clock.now(),
    });
    if (!account.ok) {
      // Derived values cannot be wrong; only the merchant-supplied ids can be, and they are a
      // validation problem (the contract validates their shape too).
      return err(account.error === 'invalid-account-id' ? 'validation-failed' : 'internal-error');
    }

    // The credentials are written before the store record: a crash in between leaves an
    // unreferenced secret (harmless), never a store claiming credentials that are not there.
    const refs = paymentAccountSecretRefs(account.value);
    const [apiKey, webhookSecret] = await Promise.all([
      this.deps.secrets.put(refs.apiKey, input.apiKey),
      this.deps.secrets.put(refs.webhookSecret, input.webhookSecret),
    ]);
    if (!apiKey.ok || !webhookSecret.ok) return err('internal-error');

    const paymentMode = codiStatus === 'ACTIVE' ? 'live' : 'demo';
    const connected = store.connectPaymentAccount(account.value).withPaymentMode(paymentMode);
    await this.deps.stores.save(connected);

    // Logs carry the ref and the state, never the key or the secret.
    this.deps.logger?.info('merchant payment account connected', {
      storeId: connected.id,
      merchantId: input.merchantId,
      secretRef: account.value.secretRef,
      codiStatus,
      paymentMode,
    });

    return ok(connected);
  }
}

const VERIFIER_ERRORS = {
  'invalid-key': 'payment-rejected',
  'invalid-account': 'validation-failed',
  'provider-unavailable': 'payment-provider-unavailable',
} as const satisfies Record<string, ConnectPaymentAccountError>;
