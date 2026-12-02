import type { AuditSample, StoreId } from '@al-tiro/domain';
import type {
  AuditCheckRecord,
  AuditCheckRepository,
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

  /** Read-model seam: every recorded check, in recording order. Used by the metrics adapter. */
  all(): readonly AuditCheckRecord[] {
    return [...this.checks];
  }
}
