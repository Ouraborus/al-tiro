import type { HourlySalesDto, MerchantStoreDto, StoreMetricsDto } from '@al-tiro/contracts';
import { localMidnight as localMidnightIn, utcOffsetMinutes, type MexicanTimeZone } from '@al-tiro/domain';
import type { AppError } from '../../app/errors';

/** The windows the dashboard offers, in local calendar days including today. */
export type MetricsPeriod = 'today' | 'week' | 'month';

export const PERIOD_DAYS: Readonly<Record<MetricsPeriod, number>> = {
  today: 1,
  week: 7,
  month: 30,
};

/** The local calendar day `now` falls on in `zone`. */
function localDayOf(
  zone: MexicanTimeZone,
  now: Date,
): { readonly year: number; readonly monthIndex: number; readonly day: number } {
  const local = new Date(now.getTime() + utcOffsetMinutes(zone, now) * 60_000);
  return {
    year: local.getUTCFullYear(),
    monthIndex: local.getUTCMonth(),
    day: local.getUTCDate(),
  };
}

/**
 * UTC instant of the store's local midnight for the day `now` falls on (#153). The zone is the
 * store's (`MerchantStoreDto.timeZone`, #146), never a fixed Mexico City offset: a Tijuana store
 * changes offset with US daylight saving time.
 * `2026-12-03T05:30:00Z` (23:30 on Dec 2 in Mexico City) → `2026-12-02T06:00:00Z`.
 */
export function localMidnight(now: Date, zone: MexicanTimeZone): Date {
  const { year, monthIndex, day } = localDayOf(zone, now);
  return localMidnightIn(zone, year, monthIndex, day);
}

/**
 * Half-open `[from, to)` window for a period, in UTC instants, made of the store's local
 * midnights: a border store's local day can be 23 or 25 hours long around a DST change, so the
 * boundaries are computed per calendar day instead of subtracting a fixed number of milliseconds.
 */
export function metricsWindow(
  now: Date,
  period: MetricsPeriod,
  zone: MexicanTimeZone,
): { from: Date; to: Date } {
  const { year, monthIndex, day } = localDayOf(zone, now);
  return {
    from: localMidnightIn(zone, year, monthIndex, day - (PERIOD_DAYS[period] - 1)),
    to: localMidnightIn(zone, year, monthIndex, day + 1),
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

/** A failed store-list read is classified by the shared error system (ADR-0015). */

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
  | { readonly kind: 'error'; readonly error: AppError }
  /** The account has no stores yet: nothing to measure. */
  | { readonly kind: 'noStore' };
