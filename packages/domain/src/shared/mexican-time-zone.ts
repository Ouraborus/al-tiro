/**
 * Mexico's time zones, as a pure table: no timezone database, so the domain stays deterministic
 * and runs the same in the API and the PWA (#146).
 *
 * Since Mexico abolished daylight saving time (in force 2022-10-30), most of the country keeps one
 * offset all year. Only the municipalities on the US border follow the US rule, so that both sides
 * keep the same clock: daylight time from the second Sunday of March at 02:00 local standard time
 * to the first Sunday of November at 02:00 local daylight time.
 *
 * Valid from 2023-01-01. Earlier instants are outside the product's history and are not modelled.
 * The tests check every zone against the IANA database, hour by hour, from 2023 to 2030.
 */

export const MEXICAN_TIME_ZONES = [
  /** Most of the country: Mexico City, Jalisco, Nuevo León (outside the border strip), Yucatán… */
  'America/Mexico_City',
  /** Quintana Roo. */
  'America/Cancun',
  /** Baja California Sur, Sinaloa, Nayarit (except Bahía de Banderas). */
  'America/Mazatlan',
  /** Sonora. */
  'America/Hermosillo',
  /** Baja California, with US daylight saving time. */
  'America/Tijuana',
  /** Ciudad Juárez (Chihuahua), with US daylight saving time. */
  'America/Ciudad_Juarez',
  /** Ojinaga and nearby Chihuahua border municipalities, with US daylight saving time. */
  'America/Ojinaga',
  /** Border strip of Coahuila, Nuevo León and Tamaulipas, with US daylight saving time. */
  'America/Matamoros',
] as const;

export type MexicanTimeZone = (typeof MEXICAN_TIME_ZONES)[number];

/** The zone of a store that never chose one: what every store used before #146. */
export const DEFAULT_TIME_ZONE: MexicanTimeZone = 'America/Mexico_City';

const MINUTE_MS = 60_000;

/** Offset from UTC in standard time, in minutes (local = UTC + offset), and whether US DST applies. */
const RULES: Record<MexicanTimeZone, { readonly standard: number; readonly usDaylightSaving: boolean }> = {
  'America/Mexico_City': { standard: -360, usDaylightSaving: false },
  'America/Cancun': { standard: -300, usDaylightSaving: false },
  'America/Mazatlan': { standard: -420, usDaylightSaving: false },
  'America/Hermosillo': { standard: -420, usDaylightSaving: false },
  'America/Tijuana': { standard: -480, usDaylightSaving: true },
  'America/Ciudad_Juarez': { standard: -420, usDaylightSaving: true },
  'America/Ojinaga': { standard: -360, usDaylightSaving: true },
  'America/Matamoros': { standard: -360, usDaylightSaving: true },
};

export function isMexicanTimeZone(value: string): value is MexicanTimeZone {
  return (MEXICAN_TIME_ZONES as readonly string[]).includes(value);
}

/** Minutes to add to UTC to get local time in `zone` at `instant`. */
export function utcOffsetMinutes(zone: MexicanTimeZone, instant: Date): number {
  const { standard, usDaylightSaving } = RULES[zone];
  if (!usDaylightSaving) return standard;
  const year = new Date(instant.getTime() + standard * MINUTE_MS).getUTCFullYear();
  // Starts at 02:00 local standard time; ends at 02:00 local daylight time (= 01:00 standard).
  const start = Date.UTC(year, 2, nthSunday(year, 2, 2), 2) - standard * MINUTE_MS;
  const end = Date.UTC(year, 10, nthSunday(year, 10, 1), 2) - (standard + 60) * MINUTE_MS;
  const t = instant.getTime();
  return t >= start && t < end ? standard + 60 : standard;
}

/** The instant of 00:00 local time on a calendar day in `zone` (`day` may overflow the month). */
export function localMidnight(zone: MexicanTimeZone, year: number, monthIndex: number, day: number): Date {
  const wallClock = Date.UTC(year, monthIndex, day);
  // Daylight saving changes at 02:00, never at midnight, so one correction is exact.
  const guess = wallClock - RULES[zone].standard * MINUTE_MS;
  return new Date(wallClock - utcOffsetMinutes(zone, new Date(guess)) * MINUTE_MS);
}

/**
 * The local calendar fields of `instant` in `zone`, read through a shifted `Date` with UTC
 * getters (the shift is the zone's offset at that instant).
 */
export function localDate(
  zone: MexicanTimeZone,
  instant: Date,
): { readonly year: number; readonly monthIndex: number; readonly day: number; readonly weekday: number } {
  const local = new Date(instant.getTime() + utcOffsetMinutes(zone, instant) * MINUTE_MS);
  return {
    year: local.getUTCFullYear(),
    monthIndex: local.getUTCMonth(),
    day: local.getUTCDate(),
    weekday: local.getUTCDay(),
  };
}

/** Day of the month of the `n`th Sunday of a month (1-based). */
function nthSunday(year: number, monthIndex: number, n: number): number {
  const firstWeekday = new Date(Date.UTC(year, monthIndex, 1)).getUTCDay();
  return 1 + ((7 - firstWeekday) % 7) + (n - 1) * 7;
}
