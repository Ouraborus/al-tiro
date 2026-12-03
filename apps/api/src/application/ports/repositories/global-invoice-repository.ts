import type { GlobalPeriodicity, MexicanTimeZone, Money, ReceiptId, StoreId } from '@al-tiro/domain';

/**
 * Where a store's global invoice for one period stands (#125).
 *
 * - `pending`: owed and not stamped yet; the next maintenance run retries.
 * - `blocked`: owed, but cannot be stamped until the merchant acts (`reason` says what: missing tax
 *   data, no valid CSD). Retried every run, so it clears on its own once fixed.
 * - `stamped`: the PAC stamped it (`uuid`).
 * - `empty`: there turned out to be nothing to invoice (for example, every sale got a nominative
 *   CFDI after an earlier attempt failed).
 * - `cancelled`: cancelled with motive 04 after a reissue without some receipts (#126). Its
 *   replacement is another record, keyed `<periodKey>-r<n>-<digest>`, with `replaces` pointing back here.
 */
export type GlobalInvoiceStatus = 'pending' | 'blocked' | 'stamped' | 'empty' | 'cancelled';

/**
 * A motive-04 reissue of this (stamped) global invoice (#126): receipts leave it because a shopper
 * asked for a nominative CFDI. Steps run in order and are resumed, never repeated:
 * `replacement` (stamp the global without them) → `cancel` (cancel this one, motive 04) → `done`.
 */
export interface GlobalInvoiceReissue {
  readonly excludedReceiptIds: readonly ReceiptId[];
  /** `periodKey` of the replacement record, e.g. `daily:2026-12-02-r1`. */
  readonly replacementKey: string;
  readonly step: 'replacement' | 'cancel' | 'done';
  /**
   * Written before the replacement is sent to the PAC. Once true, the intent is never dropped: the PAC
   * may hold the replacement even if we never saw its answer. While false, a refusal drops the intent.
   */
  readonly sent: boolean;
  readonly requestedAt: Date;
}

export type GlobalInvoiceBlockReason =
  | 'missing-tax-data'
  | 'certificate-missing'
  | 'certificate-not-yet-valid'
  | 'certificate-expired'
  | 'issuer-not-registered'
  /** Our own draft failed the port's checks: a bug on our side. */
  | 'invalid-draft'
  | 'provider-rejected';

/**
 * One row per `(storeId, periodKey)`. Holds ids, counts and amounts only: no receiver data (the
 * receiver is the general public) and no receipt contents.
 */
export interface GlobalInvoiceRecord {
  readonly storeId: StoreId;
  /** `GlobalPeriod.key`, e.g. `daily:2026-12-02`. */
  readonly periodKey: string;
  readonly periodicity: GlobalPeriodicity;
  /** Zone the period was computed in (#146). Absent on records written before it: Mexico City. */
  readonly timeZone?: MexicanTimeZone;
  readonly periodStart: Date;
  readonly periodEnd: Date;
  /** Latest instant to stamp it (period end + 24 h, rule 2.7.1.21). */
  readonly deadline: Date;
  readonly status: GlobalInvoiceStatus;
  readonly reason: GlobalInvoiceBlockReason | null;
  /** Receipts the last attempt covered. */
  readonly receiptIds: readonly ReceiptId[];
  /**
   * Set the first time a draft reached the PAC without a stamped answer (outage, timeout, a crash
   * after sending, or a rejection): the PAC may hold a CFDI for exactly these receipts, so every
   * later attempt sends them and nothing else, whatever the status in between. `null` (or absent in
   * records written before it existed) when no draft reached the PAC.
   */
  readonly frozenReceiptIds?: readonly ReceiptId[] | null;
  /** What shoppers paid for those receipts. */
  readonly gross: Money;
  /** Stamped total; differs from `gross` by `roundingDifference` until #134. */
  readonly total: Money | null;
  readonly roundingDifference: number;
  readonly uuid: string | null;
  readonly stampedAt: Date | null;
  readonly attempts: number;
  /** Last error code from the PAC or the builder, never free text from the provider. */
  readonly lastError: string | null;
  readonly lastAttemptAt: Date | null;
  /** Set on an original that is being, or was, reissued without some receipts (#126). */
  readonly reissue?: GlobalInvoiceReissue | null;
  /** On a replacement: the `periodKey` of the global invoice it replaces (#126). */
  readonly replaces?: string | null;
  /** When the PAC confirmed the motive-04 cancellation (#126). */
  readonly cancelledAt?: Date | null;
}

/** Port: global invoice records. Every query is scoped by store, except the job's own listing. */
export interface GlobalInvoiceRepository {
  find(storeId: StoreId, periodKey: string): Promise<GlobalInvoiceRecord | null>;
  /** A store's records, newest period first (merchant console). */
  listByStore(storeId: StoreId): Promise<readonly GlobalInvoiceRecord[]>;
  /** Whether the store has any record at all, of any status (#146: the zone lock). */
  hasAnyForStore(storeId: StoreId): Promise<boolean>;
  /** Every `pending` or `blocked` record, oldest period first: what the job must retry. */
  listUnfinished(): Promise<readonly GlobalInvoiceRecord[]>;
  /** Inserts or replaces by `(storeId, periodKey)`. */
  save(record: GlobalInvoiceRecord): Promise<void>;
}
