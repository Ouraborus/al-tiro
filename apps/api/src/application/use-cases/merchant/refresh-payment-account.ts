import {
  err,
  ok,
  paymentAccount,
  paymentAccountSecretRefs,
  type Clock,
  type CodiStatus,
  type MerchantId,
  type PaymentAccount,
  type Result,
  type Store,
  type StoreId,
} from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { PaymentAccountVerifier } from '../../ports/payment-account-verifier.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import type { SecretReader } from '../../ports/secret-store.js';
import { findOwnedStore } from './store-access.js';

export interface RefreshPaymentAccountInput {
  readonly merchantId: MerchantId;
  readonly storeId: StoreId;
}

export type RefreshPaymentAccountError =
  'store-not-found' | 'store-not-connected' | 'payment-provider-unavailable' | 'internal-error';

export interface RefreshPaymentAccountDependencies {
  readonly stores: StoreRepository;
  readonly secrets: SecretReader;
  readonly verifier: PaymentAccountVerifier;
  readonly clock: Clock;
  readonly logger?: Logger;
}

/**
 * Re-reads the merchant's account at pey after the bank has had time to activate the CoDi
 * registration (up to 5 business days) and flips the store when it can actually charge.
 *
 * - Key still valid and `codiStatus` exactly `ACTIVE`: `live`.
 * - Key valid but `PENDING` / `PROCESSING` / `ERROR`, or unknown (`null`, no bank account linked):
 *   stays `demo`. Unknown is not activation: without the account id we cannot confirm it.
 * - Key rejected: the store degrades to `demo` (`store-not-connected`), so a revoked key can
 *   never leave a store charging into a dead account.
 */
export class RefreshPaymentAccount {
  constructor(private readonly deps: RefreshPaymentAccountDependencies) {}

  async execute(input: RefreshPaymentAccountInput): Promise<Result<Store, RefreshPaymentAccountError>> {
    const owned = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!owned.ok) return err(owned.error);
    const store = owned.value;

    const account = store.paymentAccount;
    if (account === null) return err('store-not-connected');

    const credentials = await this.readApiKey(account);
    if (credentials === null) return err('store-not-connected');

    const key = await this.deps.verifier.verifyApiKey(credentials);
    if (!key.ok) {
      if (key.error === 'provider-unavailable') return err('payment-provider-unavailable');
      // The key is revoked or wrong: the account cannot charge through it any more.
      await this.degrade(store, 'key-rejected');
      return err('store-not-connected');
    }

    let codiStatus = account.codiStatus;
    if (account.bankAccountId !== null) {
      const status = await this.deps.verifier.readCodiStatus(credentials, account.bankAccountId);
      if (!status.ok) {
        if (status.error === 'provider-unavailable') return err('payment-provider-unavailable');
        // The bank account is gone or revoked: same degradation as a revoked key.
        await this.degrade(store, status.error);
        return err('store-not-connected');
      }
      codiStatus = status.value;
    }

    const refreshed = this.rebuild(account, codiStatus);
    if (!refreshed.ok) return err('internal-error');
    const paymentMode = codiStatus === 'ACTIVE' ? 'live' : 'demo';
    const updated = store.connectPaymentAccount(refreshed.value).withPaymentMode(paymentMode);
    await this.deps.stores.save(updated);

    this.deps.logger?.info('merchant payment account refreshed', {
      storeId: updated.id,
      merchantId: input.merchantId,
      secretRef: account.secretRef,
      codiStatus,
      paymentMode,
    });
    return ok(updated);
  }

  private async readApiKey(account: PaymentAccount): Promise<string | null> {
    const refs = paymentAccountSecretRefs(account);
    const apiKey = await this.deps.secrets.get(refs.apiKey);
    return apiKey.ok ? apiKey.value : null;
  }

  /** Forgets that the store can charge: it falls back to the simulated provider. */
  private async degrade(store: Store, reason: string): Promise<void> {
    if (store.paymentMode === 'demo') return;
    await this.deps.stores.save(store.withPaymentMode('demo'));
    this.deps.logger?.warn('merchant payment account degraded to demo', {
      storeId: store.id,
      secretRef: store.paymentAccount?.secretRef ?? null,
      reason,
    });
  }

  private rebuild(account: PaymentAccount, codiStatus: CodiStatus | null) {
    return paymentAccount({
      provider: account.provider,
      apiKeyId: account.apiKeyId,
      bankAccountId: account.bankAccountId,
      secretRef: account.secretRef,
      webhookUrl: account.webhookUrl,
      codiStatus,
      connectedAt: account.connectedAt,
    });
  }
}
