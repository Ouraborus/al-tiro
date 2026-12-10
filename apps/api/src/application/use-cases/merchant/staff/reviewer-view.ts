import type { MerchantId, StoreId } from '@al-tiro/domain';
import type { StoreRepository } from '../../../ports/repositories/store-repository.js';

/** One store of the seller's staff list, as the seller screen shows it. */
export interface ReviewerStoreView {
  readonly id: StoreId;
  readonly name: string;
}

/** One reviewer of a seller, with the stores it may verify in and its recent activity. */
export interface ReviewerView {
  readonly id: MerchantId;
  readonly name: string;
  readonly email: string;
  /** The assigned stores of this seller, sorted by name. Never another seller's store. */
  readonly stores: readonly ReviewerStoreView[];
  /** Checks the reviewer recorded inside the audit window (#336). */
  readonly checksInWindow: number;
  readonly createdAt: Date;
}

/**
 * Loads the stores behind the given ids, dropping the ones that disappeared, and sorts them by
 * name so both the seller screen and the reviewer's staff session answer the same order.
 */
export async function reviewerStoresView(
  stores: StoreRepository,
  storeIds: readonly StoreId[],
): Promise<readonly ReviewerStoreView[]> {
  const found = await Promise.all(storeIds.map((id) => stores.findById(id)));
  return found
    .filter((store): store is NonNullable<typeof store> => store !== null)
    .map((store) => ({ id: store.id, name: store.name }))
    .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
}
