import type { MexicanTimeZone, StoreId } from '@al-tiro/domain';
import type {
  MetricsReadOptions,
  MetricsRepository,
  MetricsSample,
  MetricsWindow,
} from '../../../application/ports/repositories/metrics-repository.js';
import { localHourOfDay } from '../../../application/services/metrics-window.js';
import type { InMemoryAuditCheckRepository } from './in-memory-audit-check-repository.js';
import type { InMemoryReceiptRepository } from './in-memory-receipt-repository.js';

/**
 * Adapter: the metrics query over the in-memory repositories, for `ADAPTERS=fake` and tests.
 * It reads the same receipt and audit-check objects those repositories hold, so a sale recorded
 * through any use case shows up here exactly as it does in SQLite; only the aggregation differs
 * (a scan instead of SQL). The buckets follow the store's zone per receipt (#153), the same rule
 * as the SQL adapter. The SQL implementation is the production one and is what the
 * `EXPLAIN QUERY PLAN` test covers.
 */
export class InMemoryMetricsRepository implements MetricsRepository {
  constructor(
    private readonly deps: {
      readonly receipts: InMemoryReceiptRepository;
      readonly auditChecks: InMemoryAuditCheckRepository;
    },
  ) {}

  async read(
    storeId: StoreId,
    window: MetricsWindow,
    timeZone: MexicanTimeZone,
    options: MetricsReadOptions = {},
  ): Promise<MetricsSample> {
    const includeSimulated = options.includeSimulated === true;
    const inWindow = (instant: Date): boolean =>
      instant.getTime() >= window.from.getTime() && instant.getTime() < window.to.getTime();

    const byHour = Array.from({ length: 24 }, (_, hour) => ({
      hour,
      transactions: 0,
      salesCentavos: 0,
    }));
    let salesCentavos = 0;
    let transactions = 0;
    let simulatedSalesCentavos = 0;
    let simulatedTransactions = 0;
    // Every stored receipt, so a check can be tied to whether its receipt was simulated (#397).
    const simulatedReceipts = new Set<string>();
    for (const receipt of this.deps.receipts.all()) {
      if (receipt.simulated) simulatedReceipts.add(receipt.id);
      if (receipt.storeId !== storeId || !inWindow(receipt.issuedAt)) continue;
      const centavos = receipt.total.centavos;
      if (receipt.simulated) {
        // Simulated money is always reported in its own bucket; a demo store's dashboard also
        // counts it as its sale because everything it does is simulated (#397).
        simulatedSalesCentavos += centavos;
        simulatedTransactions += 1;
        if (!includeSimulated) continue;
      }
      salesCentavos += centavos;
      transactions += 1;
      const bucket = byHour[localHourOfDay(timeZone, receipt.issuedAt)];
      if (!bucket) continue;
      bucket.transactions += 1;
      bucket.salesCentavos += centavos;
    }

    let total = 0;
    let matched = 0;
    let mismatch = 0;
    for (const check of this.deps.auditChecks.all()) {
      if (check.storeId !== storeId || !inWindow(check.checkedAt)) continue;
      // Same rule as the SQL adapter: exit checks of simulated receipts are not real-sale
      // evidence, except inside a demo store's own dashboard. A check whose receipt is gone
      // predates the flag and stays real.
      if (!includeSimulated && simulatedReceipts.has(check.receiptId)) continue;
      total += 1;
      if (check.outcome === 'matched') matched += 1;
      else mismatch += 1;
    }

    return {
      salesCentavos,
      transactions,
      simulatedSalesCentavos,
      simulatedTransactions,
      byHour,
      checks: { total, matched, mismatch },
    };
  }
}
