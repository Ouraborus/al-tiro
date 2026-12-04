import { utcOffsetMinutes, type MexicanTimeZone } from '@al-tiro/domain';

/** The longest window the API answers: 366 days, the receipt retention from #105 (12 months). */
export const MAX_METRICS_WINDOW_MS = 366 * 24 * 60 * 60 * 1000;

/**
 * The local hour of day (0–23) of an instant in the store's zone (#153). The zone comes from the
 * store's invoicing profile (#146); the caller computes this per receipt, never with one fixed
 * shift for the whole window: a store on the US border changes its UTC offset inside a 366-day
 * window, and Mexico City's UTC−6 would put a Cancún or Tijuana sale in the wrong bucket.
 */
export function localHourOfDay(zone: MexicanTimeZone, instant: Date): number {
  const local = new Date(instant.getTime() + utcOffsetMinutes(zone, instant) * 60_000);
  return local.getUTCHours();
}
