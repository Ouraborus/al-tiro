import type { AuditSample, Clock, IdGenerator, ReceiptId, StoreId } from '@al-tiro/domain';
import type { AuditCheckRepository, AuditOutcome } from '../../ports/repositories/audit-check-repository.js';
import type { ReceiptRepository } from '../../ports/repositories/receipt-repository.js';
import { auditWindowStart } from '../../services/audit-window.js';

export interface RecordAuditCheckInput {
  readonly receiptId: ReceiptId;
  readonly staffStoreId: StoreId;
  readonly outcome: AuditOutcome;
  /**
   * The credential that performed the check, for the audit row's nullable attribution column.
   * The staff bearer token that used to fill it is gone, so every account-session check passes
   * `null` until a reviewer identity is decided.
   */
  readonly staffTokenId?: string | null;
}

export interface RecordAuditCheckDependencies {
  readonly checks: AuditCheckRepository;
  readonly receipts: ReceiptRepository;
  readonly clock: Clock;
  readonly ids: IdGenerator;
}

/**
 * Records the outcome of a quick check and returns the store's recent numbers, which is what the
 * staff panel shows and what the policy uses to tune itself. Only a receipt of the staff member's
 * own store can be recorded, so a store cannot feed another store's rate.
 */
export class RecordAuditCheck {
  constructor(private readonly deps: RecordAuditCheckDependencies) {}

  async execute({
    receiptId,
    staffStoreId,
    outcome,
    staffTokenId = null,
  }: RecordAuditCheckInput): Promise<AuditSample | null> {
    const receipt = await this.deps.receipts.findById(receiptId);
    if (!receipt || receipt.storeId !== staffStoreId) return null;

    await this.deps.checks.record({
      id: this.deps.ids.next(),
      storeId: staffStoreId,
      receiptId,
      outcome,
      // The amount comes from the checkout at record time (#85): the evidence list shows it
      // later even if the receipt is purged by retention, and never needs a join to read.
      totalCentavos: receipt.total.centavos,
      checkedAt: this.deps.clock.now(),
      staffTokenId,
    });
    return this.deps.checks.summary(staffStoreId, auditWindowStart(this.deps.clock));
  }
}
