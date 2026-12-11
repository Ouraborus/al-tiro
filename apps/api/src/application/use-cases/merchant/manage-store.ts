import {
  err,
  ok,
  paymentAccountSecretRefs,
  type MerchantId,
  type Result,
  type Store,
  type StoreId,
} from '@al-tiro/domain';
import type { Clock } from '../../ports/clock.js';
import type { Logger } from '../../ports/logger.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import type { SecretStore } from '../../ports/secret-store.js';
import { findOwnedStore } from './store-access.js';

export type RenameStoreError = 'store-not-found' | 'store-archived' | 'invalid-name' | 'invalid-branch';

export interface RenameStoreDependencies {
  readonly stores: StoreRepository;
}

/**
 * The owner changes the name and branch of a store (#385). The entry code stays: it is printed on
 * the door. Another merchant's store, or an archived one, answers `store-not-found` like an
 * unknown id (`findOwnedStore`).
 */
export class RenameStore {
  constructor(private readonly deps: RenameStoreDependencies) {}

  async execute(input: {
    readonly merchantId: MerchantId;
    readonly storeId: StoreId;
    readonly name: string;
    readonly branch: string | null;
  }): Promise<Result<Store, RenameStoreError>> {
    const owned = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!owned.ok) return err(owned.error);
    const renamed = owned.value.rename(input.name, input.branch);
    if (!renamed.ok) return err(renamed.error);
    await this.deps.stores.save(renamed.value);
    return ok(renamed.value);
  }
}

/** Who archives: the store's owner, or the platform admin for support (#385). */
export type StoreArchiver =
  | { readonly kind: 'merchant'; readonly merchantId: MerchantId }
  | { readonly kind: 'admin'; readonly accountId: string };

export type ArchiveStoreError = 'store-not-found' | 'invalid-reason' | 'internal-error';

export interface ArchiveStoreDependencies {
  readonly stores: StoreRepository;
  readonly secrets: SecretStore;
  readonly clock: Clock;
  readonly logger?: Logger;
}

/**
 * Takes a store out of Al Tiro (#385): out of the directory, the seller's lists and the staff
 * stores; its entry code opens nothing but stays reserved; its receipts stay verifiable.
 *
 * Offboarding first, as `DisconnectPaymentAccount` does: every provider credential is deleted
 * from the `SecretStore` before the store forgets the account, so a crash in between leaves
 * unreferenced secrets (harmless), never an archived store that could still charge.
 *
 * The owner archives their own store (another merchant's answers `store-not-found`); the
 * platform admin may archive any store and must say why. Idempotent.
 */
export class ArchiveStore {
  constructor(private readonly deps: ArchiveStoreDependencies) {}

  async execute(input: {
    readonly by: StoreArchiver;
    readonly storeId: StoreId;
    readonly reason: string | null;
  }): Promise<Result<Store, ArchiveStoreError>> {
    const store = await this.deps.stores.findById(input.storeId);
    if (!store) return err('store-not-found');
    if (input.by.kind === 'merchant' && !store.ownedBy(input.by.merchantId)) return err('store-not-found');
    if (store.isArchived) return ok(store);

    const account = store.paymentAccount;
    if (account !== null) {
      const refs = paymentAccountSecretRefs(account);
      for (const ref of [refs.apiKey, refs.webhookSecret, refs.previousWebhookSecret]) {
        const deleted = await this.deps.secrets.delete(ref);
        if (!deleted.ok) return err('internal-error');
      }
    }

    const by = input.by.kind === 'merchant' ? input.by.merchantId : input.by.accountId;
    const archived = store.archiveBy(by, input.reason, this.deps.clock.now());
    if (!archived.ok) return err(archived.error);
    await this.deps.stores.save(archived.value);

    // Ids and refs only, never secret values.
    this.deps.logger?.info('store archived', {
      storeId: store.id,
      by,
      role: input.by.kind,
      hadPaymentAccount: account !== null,
    });
    return ok(archived.value);
  }
}
