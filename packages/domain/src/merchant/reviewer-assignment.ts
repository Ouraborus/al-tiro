import type { MerchantId, StoreId } from '../shared/ids.js';

/**
 * One store a reviewer may verify receipts in (#336). The value object is the row of
 * `reviewer_store_assignments`: a reviewer may serve several stores, and one store may have
 * several reviewers, which is why the pair is the identity.
 *
 * `assignedBy` is the seller who made the assignment. It is `null` only for a row the migration
 * copied from the retired single `storeId` of an account, where the seller is unknown.
 */
export interface ReviewerAssignmentSnapshot {
  readonly reviewerId: MerchantId;
  readonly storeId: StoreId;
  readonly assignedBy: MerchantId | null;
  readonly assignedAt: Date;
}

export class ReviewerAssignment {
  private constructor(private readonly state: ReviewerAssignmentSnapshot) {}

  static restore(snapshot: ReviewerAssignmentSnapshot): ReviewerAssignment {
    return new ReviewerAssignment({ ...snapshot });
  }

  static create(props: {
    readonly reviewerId: MerchantId;
    readonly storeId: StoreId;
    readonly assignedBy: MerchantId | null;
    readonly now: Date;
  }): ReviewerAssignment {
    return new ReviewerAssignment({
      reviewerId: props.reviewerId,
      storeId: props.storeId,
      assignedBy: props.assignedBy,
      assignedAt: props.now,
    });
  }

  get reviewerId(): MerchantId {
    return this.state.reviewerId;
  }
  get storeId(): StoreId {
    return this.state.storeId;
  }
  get assignedBy(): MerchantId | null {
    return this.state.assignedBy;
  }
  get assignedAt(): Date {
    return this.state.assignedAt;
  }

  toSnapshot(): ReviewerAssignmentSnapshot {
    return this.state;
  }
}
