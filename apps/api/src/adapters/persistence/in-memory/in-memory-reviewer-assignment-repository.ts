import { ReviewerAssignment, type MerchantId, type StoreId } from '@al-tiro/domain';
import type { ReviewerAssignmentRepository } from '../../../application/ports/repositories/reviewer-assignment-repository.js';

/** In-memory assignments, keyed by reviewer then store, like the SQLite primary key (#336). */
export class InMemoryReviewerAssignmentRepository implements ReviewerAssignmentRepository {
  private readonly byReviewer = new Map<MerchantId, Map<StoreId, ReviewerAssignment>>();

  async storesOf(reviewerId: MerchantId): Promise<readonly StoreId[]> {
    return [...(this.byReviewer.get(reviewerId)?.keys() ?? [])].sort();
  }

  async reviewersOf(storeId: StoreId): Promise<readonly MerchantId[]> {
    const reviewers: MerchantId[] = [];
    for (const [reviewerId, stores] of this.byReviewer) {
      if (stores.has(storeId)) reviewers.push(reviewerId);
    }
    return reviewers.sort();
  }

  /**
   * Builds the whole set first and swaps it in once, so a caller never observes a half-replaced
   * reviewer: the same atomicity the SQLite adapter gets from one transaction.
   */
  async replace(
    reviewerId: MerchantId,
    storeIds: readonly StoreId[],
    assignedBy: MerchantId,
    now: Date,
  ): Promise<void> {
    const next = new Map<StoreId, ReviewerAssignment>();
    for (const storeId of storeIds) {
      next.set(storeId, ReviewerAssignment.create({ reviewerId, storeId, assignedBy, now }));
    }
    this.byReviewer.set(reviewerId, next);
  }

  async removeAll(reviewerId: MerchantId): Promise<void> {
    this.byReviewer.delete(reviewerId);
  }
}
