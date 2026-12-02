import type { Store, StoreId } from '@al-tiro/domain';
import type { StoreRepository } from '../../../application/ports/repositories/store-repository.js';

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

  async list(): Promise<readonly Store[]> {
    return [...this.stores.values()].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  }

  async save(store: Store): Promise<void> {
    this.stores.set(store.id, store);
  }
}
