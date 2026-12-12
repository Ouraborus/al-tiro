import type { DatabaseSync } from 'node:sqlite';
import type { MexicanTimeZone, StoreId } from '@al-tiro/domain';
import type {
  HourlySales,
  MetricsReadOptions,
  MetricsRepository,
  MetricsSample,
  MetricsWindow,
} from '../../../application/ports/repositories/metrics-repository.js';
import { localHourOfDay } from '../../../application/services/metrics-window.js';

/**
 * The receipts of the window, read through the derived columns and the `(store_id, issued_at)`
 * index of migration 8. The local hour is deliberately not computed in SQL: a store on the US
 * border changes its UTC offset inside a 366-day window, so one fixed shift would bucket some
 * sales wrong. The adapter buckets each row with `localHourOfDay` in application code (#153).
 */
export const RECEIPTS_IN_WINDOW_SQL = `SELECT issued_at, total_centavos, simulated
FROM receipts
WHERE store_id = ? AND issued_at >= ? AND issued_at < ?`;

/**
 * Exit checks of the window for a store that only simulates payments (demo mode): its own
 * dashboard keeps every check (#397), the same numbers it had before the split.
 */
export const AUDIT_CHECKS_ALL_SQL = `SELECT COUNT(*) AS total,
       COALESCE(SUM(outcome = 'matched'), 0) AS matched,
       COALESCE(SUM(outcome = 'mismatch'), 0) AS mismatch
FROM audit_checks
WHERE store_id = ? AND checked_at >= ? AND checked_at < ?`;

/**
 * Exit checks of the window, from the table the staff verify flow already writes. A check of a
 * simulated receipt is not real-sale evidence (#397), so it is excluded: the left join keeps a
 * check whose receipt was already swept by retention (a row written before the flag existed)
 * counted as real, exactly like the in-memory adapter.
 */
export const AUDIT_CHECKS_SQL = `SELECT COUNT(*) AS total,
       COALESCE(SUM(ac.outcome = 'matched'), 0) AS matched,
       COALESCE(SUM(ac.outcome = 'mismatch'), 0) AS mismatch
FROM audit_checks ac
LEFT JOIN receipts r ON r.id = ac.receipt_id
WHERE ac.store_id = ? AND ac.checked_at >= ? AND ac.checked_at < ?
  AND COALESCE(r.simulated, 0) = 0`;

interface ReceiptRow {
  readonly issued_at: string;
  readonly total_centavos: number;
  /** 1 for a purchase created against the simulated bank (#397), 0 for a real one. */
  readonly simulated: number;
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
 * error, and the 24 hour buckets are always returned, in the store's zone (#153).
 */
export class SqliteMetricsRepository implements MetricsRepository {
  constructor(private readonly db: DatabaseSync) {}

  async read(
    storeId: StoreId,
    window: MetricsWindow,
    timeZone: MexicanTimeZone,
    options: MetricsReadOptions = {},
  ): Promise<MetricsSample> {
    const includeSimulated = options.includeSimulated === true;
    const from = window.from.toISOString();
    const to = window.to.toISOString();

    const byHour: HourlySales[] = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      transactions: 0,
      salesCentavos: 0,
    }));
    let salesCentavos = 0;
    let transactions = 0;
    let simulatedSalesCentavos = 0;
    let simulatedTransactions = 0;
    for (const row of this.db
      .prepare(RECEIPTS_IN_WINDOW_SQL)
      .all(storeId, from, to) as unknown as ReceiptRow[]) {
      const centavos = Number(row.total_centavos);
      if (Number(row.simulated) === 1) {
        // Simulated money is always reported in its own bucket; a demo store's dashboard also
        // counts it as its sale because everything it does is simulated (#397).
        simulatedSalesCentavos += centavos;
        simulatedTransactions += 1;
        if (!includeSimulated) continue;
      }
      salesCentavos += centavos;
      transactions += 1;
      const hour = localHourOfDay(timeZone, new Date(row.issued_at));
      const bucket = byHour[hour];
      if (!bucket) continue;
      byHour[hour] = {
        hour,
        transactions: bucket.transactions + 1,
        salesCentavos: bucket.salesCentavos + centavos,
      };
    }

    // The same rule as the receipts loop: a demo store's own dashboard counts its checks, a live
    // store's does not count the checks of simulated passes (#397).
    const checks = this.db
      .prepare(includeSimulated ? AUDIT_CHECKS_ALL_SQL : AUDIT_CHECKS_SQL)
      .get(storeId, from, to) as unknown as ChecksRow;
    return {
      salesCentavos,
      transactions,
      simulatedSalesCentavos,
      simulatedTransactions,
      byHour,
      checks: {
        total: Number(checks.total),
        matched: Number(checks.matched),
        mismatch: Number(checks.mismatch),
      },
    };
  }
}
