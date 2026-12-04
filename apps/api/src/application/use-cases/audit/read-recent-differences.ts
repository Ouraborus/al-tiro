import type { Clock, StoreId } from '@al-tiro/domain';
import type {
  AuditCheckEvidence,
  AuditCheckRepository,
} from '../../ports/repositories/audit-check-repository.js';
import { auditEvidenceWindowStart } from '../../services/audit-window.js';

export interface ReadRecentDifferencesDependencies {
  readonly checks: AuditCheckRepository;
  readonly clock: Clock;
  /**
   * The evidence retention window (#85). The list never reads past it, even if the maintenance
   * job has not swept the rows yet; the operator can change it with
   * `AUDIT_EVIDENCE_RETENTION_DAYS`.
   */
  readonly retentionDays: number;
}

export interface RecentDifferences {
  readonly storeId: StoreId;
  readonly differences: readonly AuditCheckEvidence[];
}

/**
 * The last exit-check differences of one store, newest first, inside the retention window.
 *
 * It filters to `mismatch` on purpose: the panel exists so a merchant can act on a difference,
 * and a matched check offers no action. The repository query stays general (`outcome` is
 * optional) so a later surface can read the matched ones without a new port method.
 */
export class ReadRecentDifferences {
  constructor(private readonly deps: ReadRecentDifferencesDependencies) {}

  async execute(storeId: StoreId, limit: number): Promise<RecentDifferences> {
    const since = auditEvidenceWindowStart(this.deps.clock, this.deps.retentionDays);
    const differences = await this.deps.checks.recent(storeId, {
      since,
      limit,
      outcome: 'mismatch',
    });
    return { storeId, differences };
  }
}
