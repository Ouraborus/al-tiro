import {
  err,
  ok,
  paymentAccountSecretRefs,
  type MerchantId,
  type Result,
  type Store,
  type StoreId,
} from '@al-tiro/domain';
import type { Logger } from '../../ports/logger.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import type { SecretStore } from '../../ports/secret-store.js';
import { findOwnedStore } from './store-access.js';

export interface DisconnectPaymentAccountInput {
  readonly merchantId: MerchantId;
  readonly storeId: StoreId;
}

export type DisconnectPaymentAccountError = 'store-not-found' | 'fixture-store-managed' | 'internal-error';

export interface DisconnectPaymentAccountDependencies {
  readonly stores: StoreRepository;
  /**
   * The deployment's fixture stores (`demo`, `katia`): their payment account is rebuilt from the
   * environment on every boot, so none of these use cases may change it (#332). Empty when the
   * deployment seeds no fixtures (ADR-0021), e.g. a production tenant deployment.
   */
  readonly fixtureStoreIds?: readonly StoreId[];
  readonly secrets: SecretStore;
  readonly logger?: Logger;
}

/**
 * Offboarding: removes the merchant's pey account from a store.
 *
 * 1. The store must belong to the signed-in merchant (otherwise: not found, never a leak).
 * 2. Every credential ref is deleted from the `SecretStore` — the API key, the current webhook
 *    secret and the retired one a rotation may keep for its overlap window — **before** the
 *    account is forgotten: a crash in between leaves unreferenced secrets (harmless), never a
 *    store that keeps charging with credentials its merchant asked us to drop.
 * 3. The store returns to the simulated provider with the account, the CoDi status and any
 *    suspension cleared. Receipts stay verifiable: they are our signature, not pey's.
 *
 * Idempotent: a store with no connected account is already disconnected and answers success.
 */
export class DisconnectPaymentAccount {
  constructor(private readonly deps: DisconnectPaymentAccountDependencies) {}

  async execute(input: DisconnectPaymentAccountInput): Promise<Result<Store, DisconnectPaymentAccountError>> {
    const owned = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!owned.ok) return err(owned.error);
    const store = owned.value;

    // A fixture store's pey account belongs to the deployment (rebuilt from PEY_* at boot): its
    // operator owner may read it, manage the catalog and metrics, but never this money route.
    if (this.deps.fixtureStoreIds?.includes(store.id) === true) return err('fixture-store-managed');

    const account = store.paymentAccount;
    if (account === null) return ok(store);

    const refs = paymentAccountSecretRefs(account);
    // Offboarding deletes every ref the account owns: the key, the current webhook secret and the
    // retired one a rotation may still keep for its overlap window (#109). Deleting is idempotent,
    // so a retry after a crash works.
    for (const ref of [refs.apiKey, refs.webhookSecret, refs.previousWebhookSecret]) {
      const deleted = await this.deps.secrets.delete(ref);
      if (!deleted.ok) return err('internal-error');
    }

    const disconnected = store.disconnectPaymentAccount().withPaymentMode('demo');
    await this.deps.stores.save(disconnected);

    // Logs carry refs and key ids, never the secret values.
    this.deps.logger?.info('merchant payment account disconnected', {
      storeId: disconnected.id,
      merchantId: input.merchantId,
      secretRef: account.secretRef,
      apiKeyId: account.apiKeyId,
    });
    return ok(disconnected);
  }
}
