import type { AuditSample, Clock, IdGenerator, MerchantId, ReceiptId, StoreId } from '@al-tiro/domain';
import type { AuditCheckRepository, AuditOutcome } from '../../ports/repositories/audit-check-repository.js';
import type { ReceiptRepository } from '../../ports/repositories/receipt-repository.js';
import { auditWindowStart } from '../../services/audit-window.js';

export interface RecordAuditCheckInput {
  readonly receiptId: ReceiptId;
  readonly staffStoreId: StoreId;
  readonly outcome: AuditOutcome;
  /**
   * The reviewer account that performed the check (ADR-0022): the account session is the staff
   * credential, so this is the identity the audit row keeps.
   */
  readonly reviewerAccountId?: MerchantId | null;
  /** Historical staff-token attribution; `null` for every check recorded now. */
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
    reviewerAccountId = null,
    staffTokenId = null,
  }: RecordAuditCheckInput): Promise<AuditSample | null> {
    const receipt = await this.deps.receipts.findById(receiptId);
    if (!receipt || receipt.storeId !== staffStoreId) return null;

    // One row per receipt (#307): a retry or a second tap never inflates the store's numbers.
    await this.deps.checks.upsert({
      id: this.deps.ids.next(),
      storeId: staffStoreId,
      receiptId,
      outcome,
      // The amount comes from the checkout at record time (#85): the evidence list shows it
      // later even if the receipt is purged by retention, and never needs a join to read.
      totalCentavos: receipt.total.centavos,
      checkedAt: this.deps.clock.now(),
      reviewerAccountId,
      staffTokenId,
    });
    return this.deps.checks.summary(staffStoreId, auditWindowStart(this.deps.clock));
  }
}
