import * as z from 'zod/mini';
import { Centavos, Id, Instant } from './primitives.js';

/**
 * Merchant metrics are computed from the persisted receipts at request time (issue #35): a
 * receipt exists only for a paid purchase, so its totals are the merchant's sales. Every number
 * is an integer — centavos or counts — and time is bucketed in the merchant's own zone.
 */
export const MERCHANT_METRICS_TIMEZONE = 'America/Mexico_City' as const;

/**
 * One hour of the merchant's local day, `hour` 0 being 00:00–00:59 in America/Mexico_City
 * (UTC−6 all year: Mexico abolished DST in 2022). `byHour` always has 24 buckets, in order.
 */
export const HourlySalesDto = z.object({
  hour: z.int().check(z.minimum(0), z.maximum(23)),
  transactions: z.int().check(z.nonnegative()),
  salesCentavos: Centavos,
});
export type HourlySalesDto = z.infer<typeof HourlySalesDto>;

/** The exit checks performed in the window: total, how many matched the receipt and how many did not. */
export const MetricsChecksDto = z.object({
  total: z.int().check(z.nonnegative()),
  matched: z.int().check(z.nonnegative()),
  mismatch: z.int().check(z.nonnegative()),
});
export type MetricsChecksDto = z.infer<typeof MetricsChecksDto>;

/**
 * `GET /v1/merchant/metrics`: a merchant's own store over a time window.
 *
 * An empty store is not an error: it answers zeros and an empty `byHour`, which is what the
 * screen's empty state needs. The window is half-open, `[from, to)`, so two adjacent windows
 * never count the same receipt twice.
 */
export const MerchantMetricsQuery = z.object({
  storeId: Id,
  /** Start of the window, inclusive, as a UTC instant (e.g. the local previous midnight). */
  from: Instant,
  /** End of the window, exclusive. `to - from` is at most 366 days (the receipt retention). */
  to: Instant,
});
export type MerchantMetricsQuery = z.infer<typeof MerchantMetricsQuery>;

export const StoreMetricsDto = z.object({
  storeId: Id,
  /** The store's name, so the dashboard is readable without another request. */
  storeName: z.string(),
  /** Echo of the normalized window: ISO instants in UTC, half-open `[from, to)`. */
  from: Instant,
  to: Instant,
  /** The zone the hours are bucketed in. Fixed for now: Al Tiro has no per-store timezone yet. */
  timezone: z.literal(MERCHANT_METRICS_TIMEZONE),
  salesCentavos: Centavos,
  transactions: z.int().check(z.nonnegative()),
  /** `salesCentavos ÷ transactions`, rounded to the nearest centavo; 0 without sales. */
  averageTicketCentavos: Centavos,
  /** 24 buckets, index 0 = 00:00–00:59 America/Mexico_City. */
  byHour: z.array(HourlySalesDto).check(z.length(24)),
  checks: MetricsChecksDto,
  /**
   * `checks.total ÷ transactions` as an integer percentage (0–100): a rate, but never a float
   * on the wire (AGENTS.md §2.6). 0 when there were no sales.
   */
  checkRate: z.int().check(z.minimum(0), z.maximum(100)),
  /**
   * True only for the fictional store whose sales history was loaded by the demonstration seed
   * (#108). The screen must then label every number as demonstration data. It says nothing
   * about the payment mode: a real merchant's store can run simulated payments without being
   * demonstration data.
   */
  demoData: z.boolean(),
});
export type StoreMetricsDto = z.infer<typeof StoreMetricsDto>;
