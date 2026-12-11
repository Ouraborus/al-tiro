import type { MerchantId, Store, StoreId } from '@al-tiro/domain';
import {
  ApiKeyInUseError,
  type StoreRepository,
} from '../../../application/ports/repositories/store-repository.js';

export class InMemoryStoreRepository implements StoreRepository {
  private readonly stores = new Map<StoreId, Store>();

  async findById(id: StoreId): Promise<Store | null> {
    return this.stores.get(id) ?? null;
  }

  async findByEntryCode(entryCode: string): Promise<Store | null> {
    for (const store of this.stores.values()) {
      if (store.entryCode === entryCode) return store;
    }
    return null;
  }

  async findByApiKeyId(apiKeyId: string): Promise<Store | null> {
    for (const store of this.stores.values()) {
      if (store.paymentAccount?.apiKeyId === apiKeyId) return store;
    }
    return null;
  }

  async findByBankAccountId(bankAccountId: string): Promise<Store | null> {
    for (const store of this.stores.values()) {
      if (store.paymentAccount?.bankAccountId === bankAccountId) return store;
    }
    return null;
  }

  async findByMerchantId(merchantId: MerchantId): Promise<readonly Store[]> {
    return [...this.stores.values()]
      .filter((store) => store.ownedBy(merchantId))
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  }

  async list(): Promise<readonly Store[]> {
    return [...this.stores.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async listActive(limit: number): Promise<readonly Store[]> {
    return (
      [...this.stores.values()]
        // A suspended store cannot charge, so it never offers itself to a new buyer (#341).
        // An archived store left Al Tiro (#385).
        .filter((store) => !store.isSuspended && !store.isArchived)
        .sort((a, b) => a.name.localeCompare(b.name, 'es'))
        .slice(0, limit)
    );
  }

  async save(store: Store): Promise<void> {
    const apiKeyId = store.paymentAccount?.apiKeyId ?? null;
    const owner = apiKeyId === null ? null : await this.findByApiKeyId(apiKeyId);
    if (apiKeyId !== null && owner && owner.id !== store.id) throw new ApiKeyInUseError(apiKeyId);
    this.stores.set(store.id, store);
  }
}
