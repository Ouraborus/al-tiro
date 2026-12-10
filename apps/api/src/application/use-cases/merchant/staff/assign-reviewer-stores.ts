import type { Clock, MerchantId, Result, StoreId } from '@al-tiro/domain';
import type { Logger } from '../../../ports/logger.js';
import type { AuditCheckRepository } from '../../../ports/repositories/audit-check-repository.js';
import type { MerchantRepository } from '../../../ports/repositories/merchant-repository.js';
import type { ReviewerAssignmentRepository } from '../../../ports/repositories/reviewer-assignment-repository.js';
import type { StoreRepository } from '../../../ports/repositories/store-repository.js';
import { auditWindowStart } from '../../../services/audit-window.js';
import { findOwnedStore } from '../store-access.js';
import { findOwnedReviewer } from './owned-reviewer.js';
import { reviewerStoresView, type ReviewerView } from './reviewer-view.js';

export type AssignReviewerStoresError = 'not-found' | 'store-not-found';

export interface AssignReviewerStoresInput {
  readonly sellerId: MerchantId;
  readonly reviewerId: MerchantId;
  readonly storeIds: readonly StoreId[];
}

export interface AssignReviewerStoresDependencies {
  readonly merchants: MerchantRepository;
  readonly reviewerAssignments: ReviewerAssignmentRepository;
  readonly stores: StoreRepository;
  readonly auditChecks: AuditCheckRepository;
  readonly clock: Clock;
  readonly logger: Logger;
}

/**
 * Replaces the stores the seller assigns to one of its reviewers (#336).
 *
 * Only the seller's own stores are touched: assignments to a store the seller does not own (for
 * example one that was transferred to another seller) stay as they were. A requested store the
 * seller does not own is `store-not-found`, like an unknown id.
 */
export class AssignReviewerStores {
  constructor(private readonly deps: AssignReviewerStoresDependencies) {}

  async execute(input: AssignReviewerStoresInput): Promise<Result<ReviewerView, AssignReviewerStoresError>> {
    const reviewer = await findOwnedReviewer(this.deps.merchants, input.sellerId, input.reviewerId);
    if (!reviewer.ok) return reviewer;

    for (const store of input.storeIds) {
      if (!(await findOwnedStore(this.deps.stores, input.sellerId, store)).ok) {
        return { ok: false, error: 'store-not-found' };
      }
    }

    // Keep the assignments this seller cannot touch, replace the rest.
    const existing = await this.deps.reviewerAssignments.storesOf(reviewer.value.id);
    const kept: StoreId[] = [];
    for (const store of existing) {
      if (!(await findOwnedStore(this.deps.stores, input.sellerId, store)).ok) kept.push(store);
    }
    const next = [...input.storeIds, ...kept.filter((store) => !input.storeIds.includes(store))];

    const now = this.deps.clock.now();
    await this.deps.reviewerAssignments.replace(reviewer.value.id, next, input.sellerId, now);

    this.deps.logger.info('reviewer stores assigned', {
      reviewerId: reviewer.value.id,
      sellerId: input.sellerId,
    });

    const checks = await this.deps.auditChecks.countByReviewer(
      [reviewer.value.id],
      auditWindowStart(this.deps.clock),
    );
    return {
      ok: true,
      value: {
        id: reviewer.value.id,
        name: reviewer.value.name,
        email: reviewer.value.email,
        // The list the seller can see: its own stores only.
        stores: await reviewerStoresView(this.deps.stores, input.storeIds),
        checksInWindow: checks.get(reviewer.value.id) ?? 0,
        createdAt: reviewer.value.createdAt,
      },
    };
  }
}
