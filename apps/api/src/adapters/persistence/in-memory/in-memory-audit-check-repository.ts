import type { AuditSample, StoreId } from '@al-tiro/domain';
import type {
  AuditCheckEvidence,
  AuditCheckRecord,
  AuditCheckRepository,
  RecentChecksQuery,
} from '../../../application/ports/repositories/audit-check-repository.js';

export class InMemoryAuditCheckRepository implements AuditCheckRepository {
  private readonly checks: AuditCheckRecord[] = [];

  async record(check: AuditCheckRecord): Promise<void> {
    this.checks.push(check);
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
