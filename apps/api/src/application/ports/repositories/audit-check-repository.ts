import type { AuditSample, MerchantId, StoreId } from '@al-tiro/domain';

/** What a quick check found. `matched`: the bag matched the receipt, which is the common case. */
export type AuditOutcome = 'matched' | 'mismatch';

export interface AuditCheckRecord {
  readonly id: string;
  readonly storeId: StoreId;
  readonly receiptId: string;
  readonly outcome: AuditOutcome;
  /** The checkout total when the check was recorded, as integer centavos (#85). */
  readonly totalCentavos: number;
  readonly checkedAt: Date;
  /**
   * The reviewer account that performed the check (ADR-0022). It is the identity the account
   * session gives the audit trail; `null` for the seeded demonstration checks and for rows
   * written before the role work.
   */
  readonly reviewerAccountId?: MerchantId | null;
  /** Historical column: retired staff-token ids. `null` for every check recorded now. */
  readonly staffTokenId?: string | null;
}

/**
 * One check as the staff panel's evidence list shows it (#85): the receipt, the amount and the
 * time. No shopper identifier exists in this model, on purpose.
 */
export interface AuditCheckEvidence {
  readonly receiptId: string;
  readonly totalCentavos: number;
  readonly outcome: AuditOutcome;
  readonly checkedAt: Date;
}

/** What `recent` filters on. `outcome` is optional so the query stays useful for other callers. */
export interface RecentChecksQuery {
  /** Oldest instant included; rows checked before it are outside the retention window. */
  readonly since: Date;
  /** Maximum rows returned, newest first. */
  readonly limit: number;
  readonly outcome?: AuditOutcome;
}

/**
 * What an `upsert` did (#307):
 * - `created`: the receipt had no check yet;
 * - `unchanged`: the row already said this outcome (a repeated tap/retry is a no-op);
 * - `escalated`: a `matched` row became `mismatch` (a difference found later is never lost).
 */
export type AuditCheckUpsertResult = 'created' | 'unchanged' | 'escalated';

/**
 * Port: the checks the exit actually performed. It exists so the audit policy can learn from the
 * store's own evidence (how often a count finds a difference) instead of a rate someone guessed,
 * and so the staff panel can show the differences with the amount behind them (#85).
 *
 * There is **one row per `(storeId, receiptId)`** (#307): a double tap, a retry or a reused pass
 * cannot inflate the merchant metrics, and a `mismatch` is sticky — a later `matched` never
 * erases it (the escalation rule lives here so every adapter behaves the same).
 */
export interface AuditCheckRepository {
  upsert(check: AuditCheckRecord): Promise<AuditCheckUpsertResult>;
  /** Checks and mismatches at this store since `since`. */
  summary(storeId: StoreId, since: Date): Promise<AuditSample>;
  /** The store's checks in the window, newest first, optionally filtered to one outcome (#85). */
  recent(storeId: StoreId, query: RecentChecksQuery): Promise<readonly AuditCheckEvidence[]>;
  /**
   * How many checks each of these reviewer accounts performed since `since` (#336), for the
   * seller's staff list. Every requested id is present in the answer, `0` when it has no checks.
   */
  countByReviewer(
    reviewerAccountIds: readonly MerchantId[],
    since: Date,
  ): Promise<ReadonlyMap<MerchantId, number>>;
  /**
   * Deletes every store's checks recorded before `cutoff` and returns how many rows went. The
   * retention window is the operator's (#85); rows without an amount (pre-migration) are bounded
   * by the same instant.
   */
  deleteOlderThan(cutoff: Date): Promise<number>;
}
