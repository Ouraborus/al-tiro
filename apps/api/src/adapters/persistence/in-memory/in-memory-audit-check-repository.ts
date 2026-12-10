import type { AuditSample, MerchantId, StoreId } from '@al-tiro/domain';
import type {
  AuditCheckEvidence,
  AuditCheckRecord,
  AuditCheckRepository,
  AuditCheckUpsertResult,
  RecentChecksQuery,
} from '../../../application/ports/repositories/audit-check-repository.js';

export class InMemoryAuditCheckRepository implements AuditCheckRepository {
  private readonly checks: AuditCheckRecord[] = [];

  /** One row per `(storeId, receiptId)`; a mismatch is sticky (#307). */
  async upsert(check: AuditCheckRecord): Promise<AuditCheckUpsertResult> {
    const index = this.checks.findIndex(
      (stored) => stored.storeId === check.storeId && stored.receiptId === check.receiptId,
    );
    const existing = index === -1 ? undefined : this.checks[index];
    if (existing === undefined) {
      this.checks.push(check);
      return 'created';
    }
    if (existing.outcome === 'mismatch' || check.outcome === 'matched') return 'unchanged';
    this.checks[index] = {
      ...existing,
      outcome: 'mismatch',
      checkedAt: check.checkedAt,
      reviewerAccountId: check.reviewerAccountId ?? null,
    };
    return 'escalated';
  }

  async summary(storeId: StoreId, since: Date): Promise<AuditSample> {
    const window = this.checks.filter(
      (c) => c.storeId === storeId && c.checkedAt.getTime() >= since.getTime(),
    );
    return {
      checks: window.length,
      mismatches: window.filter((c) => c.outcome === 'mismatch').length,
    };
  }

  /** Newest first; ties break on the id, descending, so both adapters answer the same order. */
  async recent(storeId: StoreId, query: RecentChecksQuery): Promise<readonly AuditCheckEvidence[]> {
    return this.checks
      .filter(
        (c) =>
          c.storeId === storeId &&
          c.checkedAt.getTime() >= query.since.getTime() &&
          (query.outcome === undefined || c.outcome === query.outcome),
      )
      .sort(
        (left, right) =>
          right.checkedAt.getTime() - left.checkedAt.getTime() || right.id.localeCompare(left.id),
      )
      .slice(0, query.limit)
      .map((c) => ({
        receiptId: c.receiptId,
        totalCentavos: c.totalCentavos,
        outcome: c.outcome,
        checkedAt: c.checkedAt,
      }));
  }

  async countByReviewer(
    reviewerAccountIds: readonly MerchantId[],
    since: Date,
  ): Promise<ReadonlyMap<MerchantId, number>> {
    const counts = new Map<MerchantId, number>(reviewerAccountIds.map((id) => [id, 0]));
    for (const check of this.checks) {
      const reviewer = check.reviewerAccountId;
      if (reviewer === undefined || reviewer === null) continue;
      if (check.checkedAt.getTime() < since.getTime()) continue;
      const current = counts.get(reviewer);
      if (current !== undefined) counts.set(reviewer, current + 1);
    }
    return counts;
  }

  async deleteOlderThan(cutoff: Date): Promise<number> {
    const before = this.checks.length;
    for (let index = this.checks.length - 1; index >= 0; index -= 1) {
      const check = this.checks[index];
      if (check !== undefined && check.checkedAt.getTime() < cutoff.getTime()) this.checks.splice(index, 1);
    }
    return before - this.checks.length;
  }

  /** Read-model seam: every recorded check, in recording order. Used by the metrics adapter. */
  all(): readonly AuditCheckRecord[] {
    return [...this.checks];
  }
}
