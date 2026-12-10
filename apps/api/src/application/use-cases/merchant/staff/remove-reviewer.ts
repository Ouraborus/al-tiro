import type { Clock, MerchantId, Result } from '@al-tiro/domain';
import type { Logger } from '../../../ports/logger.js';
import type { MerchantRepository } from '../../../ports/repositories/merchant-repository.js';
import type { MerchantSessionRepository } from '../../../ports/repositories/merchant-session-repository.js';
import type { ReviewerAssignmentRepository } from '../../../ports/repositories/reviewer-assignment-repository.js';
import { findOwnedReviewer } from './owned-reviewer.js';

export interface RemoveReviewerDependencies {
  readonly merchants: MerchantRepository;
  readonly reviewerAssignments: ReviewerAssignmentRepository;
  readonly merchantSessions: MerchantSessionRepository;
  readonly clock: Clock;
  readonly logger: Logger;
}

/**
 * Removes one of the seller's reviewers (#336): the account is disabled (never deleted, so the
 * audit trail keeps reading `audit_checks.reviewer_account_id`), its assignments are cleared and
 * every session it holds is deleted, so the reviewer is signed out on the **next** request.
 *
 * Removing an unknown, disabled or another seller's reviewer answers `not-found` and changes
 * nothing.
 */
export class RemoveReviewer {
  constructor(private readonly deps: RemoveReviewerDependencies) {}

  async execute(input: {
    readonly sellerId: MerchantId;
    readonly reviewerId: MerchantId;
  }): Promise<Result<void, 'not-found'>> {
    const reviewer = await findOwnedReviewer(this.deps.merchants, input.sellerId, input.reviewerId);
    if (!reviewer.ok) return reviewer;

    await this.deps.merchants.save(reviewer.value.disable(this.deps.clock.now()));
    await this.deps.reviewerAssignments.removeAll(reviewer.value.id);
    await this.deps.merchantSessions.deleteByMerchantId(reviewer.value.id);

    this.deps.logger.info('reviewer removed', {
      reviewerId: reviewer.value.id,
      sellerId: input.sellerId,
    });
    return { ok: true, value: undefined };
  }
}
