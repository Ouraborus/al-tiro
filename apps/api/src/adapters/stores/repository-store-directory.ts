import type { StoreProfile } from '../../application/ports/store-directory.js';
import type { StoreDirectory } from '../../application/ports/store-directory.js';
import type { StoreRepository } from '../../application/ports/repositories/store-repository.js';

/** Maps a store record to the profile the shopping flow consumes. */
export const profileOf = (store: {
  readonly id: StoreProfile['id'];
  readonly name: string;
  readonly entryCode: string;
  readonly paymentMode: StoreProfile['paymentMode'];
  readonly isSuspended: boolean;
}): StoreProfile => ({
  id: store.id,
  name: store.name,
  entryCode: store.entryCode,
  // Stores do not choose a scale-label format yet; the demo store and every new store embed weight.
  scaleLabels: 'weight',
  paymentMode: store.paymentMode,
  suspended: store.isSuspended,
});

/** Adapter: the store directory backed by the store repository (onboarding writes to it). */
export class RepositoryStoreDirectory implements StoreDirectory {
  constructor(private readonly stores: StoreRepository) {}

  async findByEntryCode(entryCode: string): Promise<StoreProfile | null> {
    const store = await this.stores.findByEntryCode(entryCode);
    // An archived store's code stays reserved but opens nothing (#385).
    return store && !store.isArchived ? profileOf(store) : null;
  }

  async findById(id: StoreProfile['id']): Promise<StoreProfile | null> {
    const store = await this.stores.findById(id);
    return store ? profileOf(store) : null;
  }
}
