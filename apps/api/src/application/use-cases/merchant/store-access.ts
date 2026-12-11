import { err, ok, type MerchantId, type Result, type Store, type StoreId } from '@al-tiro/domain';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';

/**
 * Loads a store only when it belongs to the signed-in merchant. Another merchant's store answers
 * exactly like an unknown id (`store-not-found`): the API never reveals that someone else's
 * store exists, let alone its name or payment state (AGENTS.md §2.10, §10). An archived store
 * answers the same way (#385).
 */
export async function findOwnedStore(
  stores: StoreRepository,
  merchantId: MerchantId,
  storeId: StoreId,
): Promise<Result<Store, 'store-not-found'>> {
  const store = await stores.findById(storeId);
  // An archived store left Al Tiro (#385): its owner can no longer change it either.
  if (!store || !store.ownedBy(merchantId) || store.isArchived) return err('store-not-found');
  return ok(store);
}
