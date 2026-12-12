import {
  invoicingTimeZone,
  type MerchantId,
  type MexicanTimeZone,
  type Result,
  type StoreId,
} from '@al-tiro/domain';
import type { MetricsRepository, MetricsSample } from '../../ports/repositories/metrics-repository.js';
import type { StoreRepository } from '../../ports/repositories/store-repository.js';
import { MAX_METRICS_WINDOW_MS } from '../../services/metrics-window.js';
import { findOwnedStore } from '../merchant/store-access.js';

export interface GetMerchantMetricsInput {
  readonly merchantId: MerchantId;
  /** The store whose metrics are read. It must belong to the signed-in merchant. */
  readonly storeId: StoreId;
  /** Inclusive start of the window. */
  readonly from: Date;
  /** Exclusive end of the window. */
  readonly to: Date;
}

/** The merchant-facing dashboard payload. Every number is an integer (AGENTS.md §2.6). */
export interface MerchantMetrics {
  readonly storeId: StoreId;
  readonly storeName: string;
  /** Normalized window, half-open `[from, to)` and always in UTC instants. */
  readonly from: Date;
  readonly to: Date;
  /** The store's zone (#146), mirrored so the screen can validate and label the buckets. */
  readonly timezone: MexicanTimeZone;
  /** Real sales only: simulated receipts never count here (#397). */
  readonly salesCentavos: number;
  /** Real transactions only: the denominator of the average ticket and the check rate. */
  readonly transactions: number;
  /** Simulated payments of the window, reported apart so no number mixes them with a sale. */
  readonly simulatedSalesCentavos: number;
  readonly simulatedTransactions: number;
  readonly averageTicketCentavos: number;
  readonly byHour: MetricsSample['byHour'];
  readonly checks: MetricsSample['checks'];
  /** checks ÷ receipts as an integer percentage (0–100), never a float. */
  readonly checkRate: number;
  /**
   * Whether this store's sales history is demonstration data (#108). The dashboard labels the
   * numbers when it is true; real merchant stores are never affected.
   */
  readonly demoData: boolean;
}

export type GetMerchantMetricsError = 'store-not-found' | 'validation-failed';

export interface GetMerchantMetricsDependencies {
  readonly stores: StoreRepository;
  readonly metrics: MetricsRepository;
}

/** A window the API can answer, or `null` when the request would scan too much or too little. */
export function metricsWindow(from: Date, to: Date): { from: Date; to: Date } | null {
  const start = from.getTime();
  const end = to.getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return null;
  if (end <= start) return null;
  if (end - start > MAX_METRICS_WINDOW_MS) return null;
  return { from, to };
}

/**
 * The merchant's sales, average ticket, peak hours and exit-check results for one of its stores
 * in a window. Sources (issue #35):
 *
 * - sales, transactions, by hour: **real** `receipts` (a receipt only exists for a paid
 *   purchase, and a receipt whose purchase was simulated is reported apart, #397);
 * - revenue is the **charged** amount of each receipt (what the merchant actually received), not
 *   the value of the goods: a demo discount lowers it on purpose (#330, ADR-0024);
 * - exit checks: `audit_checks` of the same window;
 * - consistency: the same window's paid `checkouts` sum to the receipts (tested at the
 *   repository level), which is why there is no read model to reconcile.
 *
 * A store with no sales is not an error: it answers zeros, and the screen shows its empty state.
 */
export class GetMerchantMetrics {
  constructor(private readonly deps: GetMerchantMetricsDependencies) {}

  async execute(input: GetMerchantMetricsInput): Promise<Result<MerchantMetrics, GetMerchantMetricsError>> {
    const window = metricsWindow(input.from, input.to);
    if (!window) return { ok: false, error: 'validation-failed' };

    const store = await findOwnedStore(this.deps.stores, input.merchantId, input.storeId);
    if (!store.ok) return store;

    const timezone = invoicingTimeZone(store.value.invoicing);
    // A store that only simulates payments (demo mode) keeps showing its own flow as before: its
    // dashboard counts simulated receipts, because every sale it makes is simulated. A live
    // store's real numbers exclude them and report the simulated ones apart (#397).
    const sample = await this.deps.metrics.read(store.value.id, window, timezone, {
      includeSimulated: store.value.paymentMode === 'demo',
    });
    return {
      ok: true,
      value: {
        storeId: store.value.id,
        storeName: store.value.name,
        from: window.from,
        to: window.to,
        timezone,
        salesCentavos: sample.salesCentavos,
        transactions: sample.transactions,
        simulatedSalesCentavos: sample.simulatedSalesCentavos,
        simulatedTransactions: sample.simulatedTransactions,
        averageTicketCentavos:
          sample.transactions === 0 ? 0 : Math.round(sample.salesCentavos / sample.transactions),
        byHour: sample.byHour,
        checks: sample.checks,
        // One row per receipt (#307), so `checks.total` counts distinct receipts and cannot
        // exceed the window's transactions for its own store. The clamp is only a guard against a
        // defensive-adapter bug; it should never trigger.
        checkRate:
          sample.transactions === 0
            ? 0
            : Math.min(100, Math.round((sample.checks.total / sample.transactions) * 100)),
        demoData: store.value.hasDemoData,
      },
    };
  }
}
