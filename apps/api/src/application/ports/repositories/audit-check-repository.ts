import type { AuditSample, StoreId } from '@al-tiro/domain';

/** What a quick check found. `matched`: the bag matched the receipt, which is the common case. */
export type AuditOutcome = 'matched' | 'mismatch';

export interface AuditCheckRecord {
  readonly id: string;
  readonly storeId: StoreId;
  readonly receiptId: string;
  readonly outcome: AuditOutcome;
  readonly checkedAt: Date;
}

/**
 * Port: the checks the exit actually performed. It exists so the audit policy can learn from the
 * store's own evidence (how often a count finds a difference) instead of a rate someone guessed.
 */
export interface AuditCheckRepository {
  record(check: AuditCheckRecord): Promise<void>;
  /** Checks and mismatches at this store since `since`. */
  summary(storeId: StoreId, since: Date): Promise<AuditSample>;
}
