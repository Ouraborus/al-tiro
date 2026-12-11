import type { MerchantId, Store, StoreId } from '@al-tiro/domain';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';

export interface ListMerchantStoresInput {
  /** The signed-in merchant whose stores are listed. */
  readonly merchantId: MerchantId;
}

export interface ListMerchantStoresDependencies {
  readonly stores: StoreRepository;
  /**
   * The stores whose catalog any merchant may copy into a new one, if any. The composition root
   * injects the seeded `demo` fixture in `APP_ENV=debug` and nothing in production (ADR-0021);
   * it never contains a merchant's store (#296).
   */
  readonly catalogTemplateStoreIds: readonly StoreId[];
}

export interface ListMerchantStoresOutput {
  readonly stores: readonly Store[];
  /**
   * Entry code of the catalog template `/alta` may copy into a new store, or `null` when the
   * deployment offers none (production, ADR-0021). The screen sends it back as
   * `copyCatalogFrom` instead of guessing a code (#296).
   */
  readonly catalogTemplate: string | null;
}

/**
 * Every store the signed-in merchant owns, oldest first, plus the catalog template the
 * deployment offers to new stores. Listing is infallible: a merchant with no stores is not an
 * error, `/alta` shows the empty state and the link to register the first one. The query is
 * scoped by merchant in the repository, so another merchant's store can never be included
 * (AGENTS.md §2.10).
 */
export class ListMerchantStores {
  constructor(private readonly deps: ListMerchantStoresDependencies) {}

  async execute(input: ListMerchantStoresInput): Promise<ListMerchantStoresOutput> {
    // Archived stores leave the seller's lists (#385); their receipts stay verifiable.
    const stores = (await this.deps.stores.findByMerchantId(input.merchantId)).filter(
      (store) => !store.isArchived,
    );
    return { stores, catalogTemplate: await this.catalogTemplate() };
  }

  /** The first configured template that still exists; production has none, so no lookup happens. */
  private async catalogTemplate(): Promise<string | null> {
    for (const id of this.deps.catalogTemplateStoreIds) {
      const store = await this.deps.stores.findById(id);
      if (store !== null && !store.isArchived) return store.entryCode;
    }
    return null;
  }
}
