import type { MexicanTimeZone, StoreId } from '@al-tiro/domain';

/**
 * Port: the merchant's sales and exit-check numbers over a window, computed from the persisted
 * receipts, paid checkouts and audit checks at request time.
 *
 * There is deliberately no read model fed by events (issue #35): a derived store would need a
 * double write and a reconciliation of its own, and the acceptance test is that these numbers
 * match the checkouts. Querying them cannot drift. The two adapters (in-memory and SQLite) run
 * the same contract suite; only SQLite is used by the real server.
 */
export interface MetricsWindow {
  /** Inclusive start instant. */
  readonly from: Date;
  /** Exclusive end instant, so two adjacent windows never count the same sale twice. */
  readonly to: Date;
}

/** Sales of one hour of the store's local day. */
export interface HourlySales {
  /** Hour in the store's zone (0 = 00:00–00:59 local), never a fixed Mexico City hour (#153). */
  readonly hour: number;
  readonly transactions: number;
  readonly salesCentavos: number;
}

export interface MetricsSample {
  /** Real sales only (#397): receipts of purchases that charged money. */
  readonly salesCentavos: number;
  /** Real transactions only: the denominator of the average ticket and the check rate. */
  readonly transactions: number;
  /**
   * Simulated receipts of the window, kept apart from every real number (#397). A simulated
   * checkout never charges money, so it is exposed for the dashboard to say "N pagos simulados
   * no cuentan como ventas", never added to `salesCentavos` or `transactions`.
   */
  readonly simulatedSalesCentavos: number;
  readonly simulatedTransactions: number;
  /** Exactly 24 real buckets, in hour order; 0 when the store had no real sales in the window. */
  readonly byHour: readonly HourlySales[];
  /** Exit checks performed in the window. */
  readonly checks: {
    readonly total: number;
    readonly matched: number;
    readonly mismatch: number;
  };
}

/** How a store's own dashboard reads simulated receipts (#397). */
export interface MetricsReadOptions {
  /**
   * Count simulated receipts in the main fields (sales, transactions, byHour, checks) as well as
   * in the simulated split. A store in `demo` payment mode has no other kind of sale: its
   * dashboard keeps showing its flow as before. A live store leaves it `false` so simulated
   * payments never enter a real-sales number; they are only reported apart.
   */
  readonly includeSimulated?: boolean;
}

export interface MetricsRepository {
  /**
   * Aggregates one store's window. `timeZone` is the store's zone (#146): adapters bucket each
   * receipt by its local hour at `issuedAt`, so a border store's daylight-saving change is
   * followed inside the window. `options.includeSimulated` is the demo-store rule of #397.
   */
  read(
    storeId: StoreId,
    window: MetricsWindow,
    timeZone: MexicanTimeZone,
    options?: MetricsReadOptions,
  ): Promise<MetricsSample>;
}
