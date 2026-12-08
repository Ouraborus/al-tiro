/**
 * Data-retention policy for the persistent demo database (#105, ADR-0007). The database now
 * survives deploys, so shopper purchase data would otherwise be kept forever. These are the
 * defaults; the `RETENTION_*` environment variables override them and the operator runbook is
 * `docs/OPERATIONS.md` (Scheduled maintenance).
 *
 * Nothing here is a money-path window: receipts and the paid checkouts that belong to them leave
 * together only after the receipt window, and that window is at least as long as the metrics
 * window (`GetMerchantMetrics` answers at most 366 days).
 */

/**
 * How long a session and its cart are kept after the visit expires. A day is enough to finish a
 * support question about a visit that just ended and short enough that an abandoned basket is
 * not stored for weeks. Since the session TTL is two hours, the row actually lives ~26 hours.
 */
export const RETENTION_SESSION_CART_HOURS = 24;

/**
 * How long a checkout that never produced a receipt is kept. Seven days leaves room to reconcile
 * a late webhook and to discuss an abandoned payment; after that the row has no evidence value.
 */
export const RETENTION_UNPAID_CHECKOUT_DAYS = 7;

/**
 * How long a receipt is kept. It must be at least the dashboard's largest window (366 days,
 * `MAX_METRICS_WINDOW_MS`): a shorter window would delete receipts the dashboard can still ask
 * for and silently truncate the numbers. The paid checkout travels with its receipt: neither is
 * deleted without the other.
 */
export const RETENTION_RECEIPT_DAYS = 366;

/**
 * How long a **completed** provider webhook delivery identity is kept (#283). The row exists only
 * so a replay is a no-op; once the provider's retry horizon (hours, at most) and any deploy that
 * could replay an old delivery (days) have passed, the identity has no value. A week is
 * comfortably above both and keeps the table bounded by roughly a week of sales, not by all sales
 * ever. `processing` claims are never deleted by the sweep, whatever their age: an expired claim is
 * reusable and a live one may still be settling a payment.
 */
export const RETENTION_PROVIDER_EVENT_DAYS = 7;

/**
 * Rows per delete call. SQLite is a single writer shared by the payment path and reads, so a
 * catch-up purge deletes in small batches and releases the writer between them instead of one
 * long write lock. The maintenance job calls the scoped `delete…Before` until a batch is not full.
 */
export const RETENTION_BATCH_SIZE = 500;

/**
 * Upper bound on batches per sweep, so a misbehaving adapter that always returns a full batch can
 * never spin forever inside the hourly job. 1,000 × 500 rows is far beyond a demo database's
 * daily turnover; anything left is picked up next hour.
 */
export const RETENTION_MAX_BATCHES_PER_SWEEP = 1_000;

/** The operator-configurable windows, validated by `apps/api/src/main/config.ts`. */
export interface RetentionWindows {
  readonly sessionCartHours: number;
  readonly unpaidCheckoutDays: number;
  readonly receiptDays: number;
}
