import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TIME_ZONE,
  MEXICAN_TIME_ZONES,
  isMexicanTimeZone,
  localDate,
  localMidnight,
  utcOffsetMinutes,
  type MexicanTimeZone,
} from './mexican-time-zone.js';

const HOUR_MS = 3_600_000;

const formatters = new Map<MexicanTimeZone, Intl.DateTimeFormat>();

/** The offset the IANA database (through the runtime's Intl) gives for a zone at an instant. */
function ianaOffsetMinutes(zone: MexicanTimeZone, instant: Date): number {
  let format = formatters.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
    });
    formatters.set(zone, format);
  }
  const parts = format.formatToParts(instant);
  const field = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const local = Date.UTC(field('year'), field('month') - 1, field('day'), field('hour'), field('minute'));
  return Math.round((local - instant.getTime()) / 60_000);
}

describe('Mexican time zones (#146)', () => {
  it('match the IANA database hour by hour from 2023 to 2030, in every zone', { timeout: 60_000 }, () => {
    const start = Date.UTC(2023, 0, 1);
    const end = Date.UTC(2031, 0, 1);
    for (const zone of MEXICAN_TIME_ZONES) {
      const mismatches: string[] = [];
      for (let t = start; t < end; t += HOUR_MS) {
        const instant = new Date(t);
        if (utcOffsetMinutes(zone, instant) !== ianaOffsetMinutes(zone, instant))
          mismatches.push(instant.toISOString());
      }
      expect({ zone, mismatches: mismatches.slice(0, 3) }).toEqual({ zone, mismatches: [] });
    }
  });

  it('local midnight is 00:00 local time every day of 2023–2030, in every zone', () => {
    for (const zone of MEXICAN_TIME_ZONES) {
      for (let day = Date.UTC(2023, 0, 1); day < Date.UTC(2031, 0, 1); day += 24 * HOUR_MS) {
        const date = new Date(day);
        const midnight = localMidnight(zone, date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
        const local = localDate(zone, midnight);
        expect([local.year, local.monthIndex, local.day]).toEqual([
          date.getUTCFullYear(),
          date.getUTCMonth(),
          date.getUTCDate(),
        ]);
        // One millisecond earlier is still the previous day.
        expect(localDate(zone, new Date(midnight.getTime() - 1)).day).not.toBe(date.getUTCDate());
      }
    }
  });

  it('gives Baja California 23-hour and 25-hour days at the daylight saving changes', () => {
    const length = (y: number, m: number, d: number) =>
      (localMidnight('America/Tijuana', y, m, d + 1).getTime() -
        localMidnight('America/Tijuana', y, m, d).getTime()) /
      HOUR_MS;
    // 2026: second Sunday of March is the 8th; first Sunday of November is the 1st.
    expect(length(2026, 2, 8)).toBe(23);
    expect(length(2026, 10, 1)).toBe(25);
    expect(length(2026, 2, 9)).toBe(24);
    expect(localMidnight('America/Tijuana', 2026, 6, 1).toISOString()).toBe('2026-07-01T07:00:00.000Z');
    expect(localMidnight('America/Tijuana', 2026, 0, 1).toISOString()).toBe('2026-01-01T08:00:00.000Z');
  });

  it('keeps fixed zones at one offset all year', () => {
    expect(localMidnight('America/Cancun', 2026, 11, 3).toISOString()).toBe('2026-12-03T05:00:00.000Z');
    expect(localMidnight('America/Hermosillo', 2026, 6, 3).toISOString()).toBe('2026-07-03T07:00:00.000Z');
    expect(localMidnight(DEFAULT_TIME_ZONE, 2026, 6, 3).toISOString()).toBe('2026-07-03T06:00:00.000Z');
  });

  it('validates zone names', () => {
    expect(isMexicanTimeZone('America/Cancun')).toBe(true);
    expect(isMexicanTimeZone('America/Monterrey')).toBe(false);
    expect(isMexicanTimeZone('Europe/Madrid')).toBe(false);
  });
});
