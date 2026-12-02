/**
 * Merchant metrics are bucketed in America/Mexico_City. Mexico abolished daylight saving time
 * in 2022, so the zone is UTC−6 all year: a fixed offset is correct and the API does not need a
 * timezone database. The assumption is written down here (issue #35) because both the hourly
 * buckets and the PWA's local day boundaries depend on it; a merchant outside Mexico City would
 * need a per-store timezone column, which is out of scope today.
 */
export const MEXICO_CITY_TIMEZONE = 'America/Mexico_City' as const;
export const MEXICO_CITY_UTC_OFFSET_HOURS = -6;

/** The longest window the API answers: 366 days, the receipt retention from #105 (12 months). */
export const MAX_METRICS_WINDOW_MS = 366 * 24 * 60 * 60 * 1000;

/** The local hour of day (0–23) of an instant, in America/Mexico_City. */
export function mexicoCityHourOfDay(instant: Date): number {
  const utcHour = instant.getUTCHours();
  return (utcHour + 24 + MEXICO_CITY_UTC_OFFSET_HOURS) % 24;
}
