import type { DatabaseSync } from 'node:sqlite';
import type { StoreId } from '@al-tiro/domain';
import type {
  HourlySales,
  MetricsRepository,
  MetricsSample,
  MetricsWindow,
} from '../../../application/ports/repositories/metrics-repository.js';

/**
 * The sales totals of the window, from `receipts` (a receipt only exists for a paid purchase).
 * The derived columns written by migration 8 let the `(store_id, issued_at)` index answer it
 * without decoding a single snapshot.
 */
export const RECEIPTS_SALES_SQL = `SELECT COALESCE(SUM(total_centavos), 0) AS sales_centavos, COUNT(*) AS transactions
FROM receipts
WHERE store_id = ? AND issued_at >= ? AND issued_at < ?`;

/**
 * Sales per hour of the merchant's local day. America/Mexico_City is UTC−6 all year (Mexico
 * abolished DST in 2022), so shifting the UTC instant by −6 hours yields the local clock time;
 * `23:30` local is still bucket 23 and still the same calendar day. See
 * `application/services/metrics-window.ts` for the same assumption on the in-memory adapter.
 */
export const RECEIPTS_BY_HOUR_SQL = `SELECT CAST(strftime('%H', issued_at, '-6 hours') AS INTEGER) AS hour,
       COUNT(*) AS transactions,
       COALESCE(SUM(total_centavos), 0) AS sales_centavos
FROM receipts
WHERE store_id = ? AND issued_at >= ? AND issued_at < ?
GROUP BY hour
ORDER BY hour`;

/** Exit checks of the window, from the table the staff verify flow already writes. */
export const AUDIT_CHECKS_SQL = `SELECT COUNT(*) AS total,
       COALESCE(SUM(outcome = 'matched'), 0) AS matched,
       COALESCE(SUM(outcome = 'mismatch'), 0) AS mismatch
FROM audit_checks
WHERE store_id = ? AND checked_at >= ? AND checked_at < ?`;

interface SalesRow {
  readonly sales_centavos: number;
  readonly transactions: number;
}

interface HourRow extends SalesRow {
  readonly hour: number;
}

interface ChecksRow {
  readonly total: number;
  readonly matched: number;
  readonly mismatch: number;
}

/**
 * Adapter: the metrics query over SQLite, the production implementation (issue #35). The window
 * is half-open `[from, to)` and the boundaries are normalized to ISO instants before comparing,
 * so the TEXT comparison is chronological. A store with no rows answers zeros instead of an
 * error, and the 24 hour buckets are always returned.
 */
export class SqliteMetricsRepository implements MetricsRepository {
  constructor(private readonly db: DatabaseSync) {}

  async read(storeId: StoreId, window: MetricsWindow): Promise<MetricsSample> {
    const from = window.from.toISOString();
    const to = window.to.toISOString();

    const totals = this.db.prepare(RECEIPTS_SALES_SQL).get(storeId, from, to) as unknown as SalesRow;
    const byHour: HourlySales[] = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      transactions: 0,
      salesCentavos: 0,
    }));
    for (const row of this.db.prepare(RECEIPTS_BY_HOUR_SQL).all(storeId, from, to) as unknown as HourRow[]) {
      const hour = Number(row.hour);
      if (hour < 0 || hour > 23) continue;
      byHour[hour] = {
        hour,
        transactions: Number(row.transactions),
        salesCentavos: Number(row.sales_centavos),
      };
    }

    const checks = this.db.prepare(AUDIT_CHECKS_SQL).get(storeId, from, to) as unknown as ChecksRow;
    return {
      salesCentavos: Number(totals.sales_centavos),
      transactions: Number(totals.transactions),
      byHour,
      checks: {
        total: Number(checks.total),
        matched: Number(checks.matched),
        mismatch: Number(checks.mismatch),
      },
    };
  }
}
