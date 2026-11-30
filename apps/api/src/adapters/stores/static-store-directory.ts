import type { StoreId } from '@al-tiro/domain';
import type { StoreDirectory, StoreProfile } from '../../application/ports/store-directory.js';

/** Stores defined at startup (demo store). Replaced by a repository-backed adapter in #33. */
export class StaticStoreDirectory implements StoreDirectory {
  private readonly stores: readonly StoreProfile[];

  constructor(stores: readonly StoreProfile[]) {
    this.stores = [...stores];
  }

  async findByEntryCode(entryCode: string): Promise<StoreProfile | null> {
    return this.stores.find((s) => s.entryCode === entryCode) ?? null;
  }

  async findById(id: StoreId): Promise<StoreProfile | null> {
    return this.stores.find((s) => s.id === id) ?? null;
  }
}
