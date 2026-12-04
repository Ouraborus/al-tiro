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
  readonly salesCentavos: number;
  readonly transactions: number;
  /** Exactly 24 buckets, in hour order; 0 when the store had no sales in the window. */
  readonly byHour: readonly HourlySales[];
  /** Exit checks performed in the window. */
  readonly checks: {
    readonly total: number;
    readonly matched: number;
    readonly mismatch: number;
  };
}

export interface MetricsRepository {
  /**
   * Aggregates one store's window. `timeZone` is the store's zone (#146): adapters bucket each
   * receipt by its local hour at `issuedAt`, so a border store's daylight-saving change is
   * followed inside the window.
   */
  read(storeId: StoreId, window: MetricsWindow, timeZone: MexicanTimeZone): Promise<MetricsSample>;
}
