import type { HourlySalesDto, MerchantStoreDto, StoreMetricsDto } from '@al-tiro/contracts';
import type { ApiErrorCode } from '../../services/api/shopper-api';

/** The windows the dashboard offers, in local calendar days including today. */
export type MetricsPeriod = 'today' | 'week' | 'month';

export const PERIOD_DAYS: Readonly<Record<MetricsPeriod, number>> = {
  today: 1,
  week: 7,
  month: 30,
};

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * America/Mexico_City is UTC−6 all year (Mexico abolished DST in 2022), so the merchant's local
 * midnight is a fixed offset from UTC. Written down in the PWA too: the screen sends the window
 * as UTC instants while the merchant thinks in local days.
 */
export const MEXICO_CITY_UTC_OFFSET_MS = -6 * 60 * 60 * 1000;

/**
 * UTC instant of the merchant's local midnight for the day `now` falls on.
 * `2026-12-03T05:30:00Z` (23:30 on Dec 2 locally) → `2026-12-02T06:00:00Z`.
 */
export function localMidnight(now: Date): Date {
  const local = new Date(now.getTime() + MEXICO_CITY_UTC_OFFSET_MS);
  const midnightUtc = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  return new Date(midnightUtc - MEXICO_CITY_UTC_OFFSET_MS);
}

/** Half-open `[from, to)` window for a period, in UTC instants. */
export function metricsWindow(now: Date, period: MetricsPeriod): { from: Date; to: Date } {
  const startOfToday = localMidnight(now);
  return {
    from: new Date(startOfToday.getTime() - (PERIOD_DAYS[period] - 1) * DAY_MS),
    to: new Date(startOfToday.getTime() + DAY_MS),
  };
}

/** `6` → `06:00`, in the merchant's local clock. */
export function formatHour(hour: number): string {
  return `${String(hour).padStart(2, '0')}:00`;
}

/** The busiest hour by sales, or `null` when the period had none. Ties keep the earliest hour. */
export function peakHour(byHour: readonly HourlySalesDto[]): HourlySalesDto | null {
  let peak: HourlySalesDto | null = null;
  for (const bucket of byHour) {
    if (bucket.salesCentavos <= 0) continue;
    if (peak === null || bucket.salesCentavos > peak.salesCentavos) peak = bucket;
  }
  return peak;
}

export type MetricsError = 'offline' | 'unavailable' | 'storeNotFound';

/** A failed store-list read. `storeNotFound` belongs to a metrics window, not to the list. */
export type StoresError = 'offline' | 'unavailable';

/**
 * The store `/panel` opens: the one asked for in the URL (`?tienda=`) or remembered on this
 * device when it is still in the API list, otherwise the first the API returns. A remembered or
 * URL id that is not in the list is ignored: the list is the only truth about ownership.
 */
export const chooseStore = (
  stores: readonly MerchantStoreDto[],
  preferredId: string | null,
): MerchantStoreDto | null => stores.find((store) => store.id === preferredId) ?? stores[0] ?? null;

export type MetricsState =
  /** The window is being read from the API. */
  | { readonly kind: 'loading' }
  /** The numbers arrived: a store with sales shows the dashboard, without sales its empty state. */
  | {
      readonly kind: 'ready';
      readonly period: MetricsPeriod;
      readonly metrics: StoreMetricsDto;
    }
  /** The dashboard itself could not be loaded. */
  | { readonly kind: 'error'; readonly error: MetricsError }
  /** The account has no stores yet: nothing to measure. */
  | { readonly kind: 'noStore' };

/** Maps a failed metrics read to what the screen tells the merchant. */
export const metricsError = (code: ApiErrorCode): MetricsError =>
  code === 'network-unavailable' ? 'offline' : code === 'store-not-found' ? 'storeNotFound' : 'unavailable';
