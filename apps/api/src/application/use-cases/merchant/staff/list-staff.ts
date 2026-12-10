import type { Clock, MerchantId } from '@al-tiro/domain';
import type { AuditCheckRepository } from '../../../ports/repositories/audit-check-repository.js';
import type { MerchantRepository } from '../../../ports/repositories/merchant-repository.js';
import type { ReviewerAssignmentRepository } from '../../../ports/repositories/reviewer-assignment-repository.js';
import type { StoreRepository } from '../../../ports/repositories/store-repository.js';
import { auditWindowStart } from '../../../services/audit-window.js';
import { reviewerStoresView, type ReviewerView } from './reviewer-view.js';

export interface ListStaffDependencies {
  readonly merchants: MerchantRepository;
  readonly reviewerAssignments: ReviewerAssignmentRepository;
  readonly stores: StoreRepository;
  readonly auditChecks: AuditCheckRepository;
  readonly clock: Clock;
}

/**
 * The seller's reviewers (#336): every active account the seller created, with the stores it may
 * verify in and how many checks it recorded inside the audit window.
 *
 * The store list is filtered to stores the seller still owns, so a store that moved to another
 * seller never leaks through the reviewer's history. A removed reviewer is not listed at all.
 */
export class ListStaff {
  constructor(private readonly deps: ListStaffDependencies) {}

  async execute(input: { readonly sellerId: MerchantId }): Promise<readonly ReviewerView[]> {
    const reviewers = await this.deps.merchants.listByEmployer(input.sellerId);
    const active = reviewers.filter((reviewer) => reviewer.role === 'reviewer' && !reviewer.isDisabled);
    const checks = await this.deps.auditChecks.countByReviewer(
      active.map((reviewer) => reviewer.id),
      auditWindowStart(this.deps.clock),
    );

    return Promise.all(
      active.map(async (reviewer): Promise<ReviewerView> => {
        const assigned = await this.deps.reviewerAssignments.storesOf(reviewer.id);
        const owned = await Promise.all(
          assigned.map(async (store) => {
            const found = await this.deps.stores.findById(store);
            return found !== null && found.ownedBy(input.sellerId) ? store : null;
          }),
        );
        return {
          id: reviewer.id,
          name: reviewer.name,
          email: reviewer.email,
          stores: await reviewerStoresView(
            this.deps.stores,
            owned.filter((store): store is NonNullable<typeof store> => store !== null),
          ),
          checksInWindow: checks.get(reviewer.id) ?? 0,
          createdAt: reviewer.createdAt,
        };
      }),
    );
  }
}
