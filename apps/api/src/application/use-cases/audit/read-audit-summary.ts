import type { AuditSample, Clock, StoreId } from '@al-tiro/domain';
import type { AuditCheckRepository } from '../../ports/repositories/audit-check-repository.js';
import { auditWindowStart } from '../../services/audit-window.js';

/** The store's check numbers for the staff panel. */
export class ReadAuditSummary {
  constructor(private readonly deps: { readonly checks: AuditCheckRepository; readonly clock: Clock }) {}

  execute(storeId: StoreId): Promise<AuditSample> {
    return this.deps.checks.summary(storeId, auditWindowStart(this.deps.clock));
  }
}
