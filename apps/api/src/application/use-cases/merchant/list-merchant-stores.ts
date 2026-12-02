import type { MerchantId, Store } from '@al-tiro/domain';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';

export interface ListMerchantStoresInput {
  /** The signed-in merchant whose stores are listed. */
  readonly merchantId: MerchantId;
}

export interface ListMerchantStoresDependencies {
  readonly stores: StoreRepository;
}

/**
 * Every store the signed-in merchant owns, oldest first. Listing is infallible: a merchant with
 * no stores is not an error, `/alta` shows the empty state and the link to register the first
 * one. The query is scoped by merchant in the repository, so another merchant's store can never
 * be included (AGENTS.md §2.10).
 */
export class ListMerchantStores {
  constructor(private readonly deps: ListMerchantStoresDependencies) {}

  execute(input: ListMerchantStoresInput): Promise<readonly Store[]> {
    return this.deps.stores.findByMerchantId(input.merchantId);
  }
}
