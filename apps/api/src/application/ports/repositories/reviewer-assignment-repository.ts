import type { MerchantId, StoreId } from '@al-tiro/domain';

/**
 * Port: which stores a reviewer may verify receipts in (#336).
 *
 * The pair `(reviewerId, storeId)` is the identity, so a reviewer may serve several stores and a
 * store may have several reviewers. Assignments belong to the seller who created the reviewer
 * (`Merchant.employerId`); the use cases re-check that ownership before writing.
 *
 * Contract:
 * - `storesOf` returns the reviewer's stores sorted by store id; `[]` when it has none.
 * - `reviewersOf` returns the store's reviewers sorted by reviewer id; `[]` when none.
 * - `replace` sets exactly `storeIds` for one reviewer in one atomic write: a store left out of
 *   the list is no longer assigned, and a failure writes nothing.
 * - `removeAll` is idempotent.
 */
export interface ReviewerAssignmentRepository {
  storesOf(reviewerId: MerchantId): Promise<readonly StoreId[]>;
  reviewersOf(storeId: StoreId): Promise<readonly MerchantId[]>;
  replace(
    reviewerId: MerchantId,
    storeIds: readonly StoreId[],
    assignedBy: MerchantId,
    now: Date,
  ): Promise<void>;
  removeAll(reviewerId: MerchantId): Promise<void>;
}
