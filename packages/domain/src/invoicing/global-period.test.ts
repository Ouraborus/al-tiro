import { describe, expect, it } from 'vitest';
import {
  GLOBAL_PERIODICITIES,
  GLOBAL_PERIODICITY_CODES,
  globalInvoiceDeadline,
  globalPeriodContaining,
  globalPeriodDays,
  globalPeriodMonthsKey,
  isGlobalPeriodicity,
  isInGlobalPeriod,
  lastClosedGlobalPeriod,
  previousGlobalPeriod,
} from './global-period.js';
import { MEXICAN_TIME_ZONES } from '../shared/mexican-time-zone.js';

// Mexico City is UTC−6: local midnight is 06:00Z.
const at = (iso: string) => new Date(iso);

describe('globalPeriodContaining', () => {
  it('daily periods run from local midnight to local midnight', () => {
    const period = globalPeriodContaining(at('2026-12-03T05:59:59.999Z'), 'daily');
    expect(period.start).toEqual(at('2026-12-02T06:00:00.000Z'));
    expect(period.end).toEqual(at('2026-12-03T06:00:00.000Z'));
    expect(period.key).toBe('daily:2026-12-02');
    expect([period.year, period.month]).toEqual([2026, 12]);

    const next = globalPeriodContaining(at('2026-12-03T06:00:00.000Z'), 'daily');
    expect(next.key).toBe('daily:2026-12-03');
  });

  it('weekly periods run Monday to Sunday', () => {
    // Wednesday 2026-12-09, local.
    const period = globalPeriodContaining(at('2026-12-09T18:00:00.000Z'), 'weekly');
    expect(period.key).toBe('weekly:2026-12-07');
    expect(period.end).toEqual(at('2026-12-14T06:00:00.000Z'));
    expect(globalPeriodDays(period)).toBe(7);
  });

  it('splits a week that crosses months, so each period names one month', () => {
    // Week of Monday 2026-11-30 to Sunday 2026-12-06.
    const november = globalPeriodContaining(at('2026-11-30T12:00:00.000Z'), 'weekly');
    expect(november.key).toBe('weekly:2026-11-30');
    expect(november.end).toEqual(at('2026-12-01T06:00:00.000Z'));
    expect(globalPeriodDays(november)).toBe(1);
    expect(november.month).toBe(11);

    const december = globalPeriodContaining(at('2026-12-03T12:00:00.000Z'), 'weekly');
    expect(december.key).toBe('weekly:2026-12-01');
    expect(december.end).toEqual(at('2026-12-07T06:00:00.000Z'));
    expect(globalPeriodDays(december)).toBe(6);
    expect(previousGlobalPeriod(december).key).toBe(november.key);
  });

  it('biweekly periods are the 1st–15th and the 16th–end of month', () => {
    const first = globalPeriodContaining(at('2027-02-15T23:00:00.000Z'), 'biweekly');
    expect(first.key).toBe('biweekly:2027-02-01');
    expect(globalPeriodDays(first)).toBe(15);

    const second = globalPeriodContaining(at('2027-02-16T07:00:00.000Z'), 'biweekly');
    expect(second.key).toBe('biweekly:2027-02-16');
    expect(second.end).toEqual(at('2027-03-01T06:00:00.000Z'));
    expect(globalPeriodDays(second)).toBe(13);
  });

  it('monthly periods follow the local calendar, including the year change', () => {
    // 2027-01-01T03:00Z is still 31 December 2026 in Mexico City.
    const december = globalPeriodContaining(at('2027-01-01T03:00:00.000Z'), 'monthly');
    expect(december.key).toBe('monthly:2026-12-01');
    expect(december.end).toEqual(at('2027-01-01T06:00:00.000Z'));
    expect(globalPeriodMonthsKey(december)).toBe('12');

    const january = globalPeriodContaining(at('2027-01-01T06:00:00.000Z'), 'monthly');
    expect(january.key).toBe('monthly:2027-01-01');
    expect([january.year, globalPeriodMonthsKey(january)]).toEqual([2027, '01']);
  });

  it('handles leap years', () => {
    expect(globalPeriodDays(globalPeriodContaining(at('2028-02-20T12:00:00.000Z'), 'monthly'))).toBe(29);
  });

  it('periods of every kind tile time without gaps or overlaps across a year', () => {
    for (const periodicity of GLOBAL_PERIODICITIES) {
      let period = globalPeriodContaining(at('2027-12-31T12:00:00.000Z'), periodicity);
      const startOf2027 = at('2027-01-01T06:00:00.000Z').getTime();
      while (period.start.getTime() > startOf2027) {
        const previous = previousGlobalPeriod(period);
        expect(previous.end).toEqual(period.start);
        expect(previous.start.getTime()).toBeLessThan(previous.end.getTime());
        // Never crosses a month: the last instant is in the same local month as the first.
        expect(globalPeriodContaining(new Date(previous.end.getTime() - 1), 'monthly').key).toBe(
          globalPeriodContaining(previous.start, 'monthly').key,
        );
        period = previous;
      }
      expect(period.start.getTime()).toBe(startOf2027);
    }
  });
});

describe('period helpers', () => {
  it('the last closed period is the one before the current', () => {
    expect(lastClosedGlobalPeriod(at('2026-12-03T11:23:00.000Z'), 'daily').key).toBe('daily:2026-12-02');
  });

  it('the stamping deadline is 24 hours after the period closes', () => {
    const period = globalPeriodContaining(at('2026-12-02T12:00:00.000Z'), 'daily');
    expect(globalInvoiceDeadline(period)).toEqual(at('2026-12-04T06:00:00.000Z'));
  });

  it('periods include their start and exclude their end', () => {
    const period = globalPeriodContaining(at('2026-12-02T12:00:00.000Z'), 'daily');
    expect(isInGlobalPeriod(period.start, period)).toBe(true);
    expect(isInGlobalPeriod(period.end, period)).toBe(false);
  });

  it('maps periodicities to SAT keys and validates input', () => {
    expect(GLOBAL_PERIODICITY_CODES).toEqual({ daily: '01', weekly: '02', biweekly: '03', monthly: '04' });
    expect(isGlobalPeriodicity('weekly')).toBe(true);
    expect(isGlobalPeriodicity('bimonthly')).toBe(false);
  });
});

describe('periods in the store time zone (#146)', () => {
  it('a Cancun store gets days from 00:00 to 00:00 Cancun time, and its deadline 24 h later', () => {
    // 23:30 on 2 December in Cancun (UTC−5) is 04:30Z on the 3rd (22:30 on the 2nd in Mexico City).
    const instant = new Date('2026-12-03T04:30:00.000Z');
    const cancun = globalPeriodContaining(instant, 'daily', 'America/Cancun');
    expect(cancun.key).toBe('daily:2026-12-02');
    expect(cancun.start.toISOString()).toBe('2026-12-02T05:00:00.000Z');
    expect(cancun.end.toISOString()).toBe('2026-12-03T05:00:00.000Z');
    expect(globalInvoiceDeadline(cancun).toISOString()).toBe('2026-12-04T05:00:00.000Z');
    expect(cancun.timeZone).toBe('America/Cancun');

    // 00:30 on the 3rd in Cancun is still the 2nd (23:30) in Mexico City.
    const justAfter = new Date('2026-12-03T05:30:00.000Z');
    expect(globalPeriodContaining(justAfter, 'daily', 'America/Cancun').key).toBe('daily:2026-12-03');
    expect(globalPeriodContaining(justAfter, 'daily').key).toBe('daily:2026-12-02');
  });

  it('Baja California periods follow daylight saving: 23- and 25-hour days', () => {
    const springForward = globalPeriodContaining(
      new Date('2026-03-08T20:00:00.000Z'),
      'daily',
      'America/Tijuana',
    );
    expect(springForward.key).toBe('daily:2026-03-08');
    expect((springForward.end.getTime() - springForward.start.getTime()) / 3_600_000).toBe(23);
    expect(globalPeriodDays(springForward)).toBe(1);

    const fallBack = globalPeriodContaining(new Date('2026-11-01T20:00:00.000Z'), 'daily', 'America/Tijuana');
    expect((fallBack.end.getTime() - fallBack.start.getTime()) / 3_600_000).toBe(25);
    // Still 24 elapsed hours to stamp it.
    expect(globalInvoiceDeadline(fallBack).getTime() - fallBack.end.getTime()).toBe(24 * 3_600_000);

    // A month across the change keeps its calendar days.
    const march = globalPeriodContaining(new Date('2026-03-20T20:00:00.000Z'), 'monthly', 'America/Tijuana');
    expect(globalPeriodDays(march)).toBe(31);
    expect(march.start.toISOString()).toBe('2026-03-01T08:00:00.000Z');
    expect(march.end.toISOString()).toBe('2026-04-01T07:00:00.000Z');
  });

  it('previous and last-closed periods stay in the same zone', () => {
    const now = new Date('2026-12-03T05:30:00.000Z');
    const closed = lastClosedGlobalPeriod(now, 'daily', 'America/Cancun');
    expect(closed.key).toBe('daily:2026-12-02');
    expect(previousGlobalPeriod(closed)).toMatchObject({
      key: 'daily:2026-12-01',
      timeZone: 'America/Cancun',
    });
  });

  it('periods of every kind tile time without gaps in every zone across a DST year', () => {
    for (const zone of MEXICAN_TIME_ZONES) {
      for (const periodicity of GLOBAL_PERIODICITIES) {
        let period = globalPeriodContaining(new Date('2026-12-31T20:00:00.000Z'), periodicity, zone);
        while (period.start.getTime() > Date.UTC(2026, 0, 2)) {
          const previous = previousGlobalPeriod(period);
          expect(previous.end).toEqual(period.start);
          period = previous;
        }
      }
    }
  });

  it('defaults to Mexico City, as before #146', () => {
    const instant = new Date('2026-12-02T18:00:00.000Z');
    expect(globalPeriodContaining(instant, 'daily')).toEqual(
      globalPeriodContaining(instant, 'daily', 'America/Mexico_City'),
    );
  });
});
