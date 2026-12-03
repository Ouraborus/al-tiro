/**
 * Periods of the global invoice to the general public (rule 2.7.1.21, #125). Sales that no shopper
 * invoiced are covered by one CFDI per store and period, stamped within 24 hours after the period
 * closes. Periods are computed in America/Mexico_City, which is UTC−6 all year since Mexico abolished
 * daylight saving time in 2022 (the same rule as the merchant metrics).
 *
 * **One time zone for every store.** Stores in Quintana Roo (UTC−5), Sonora (UTC−7) or Baja
 * California (UTC−8, with US daylight saving) would get day boundaries shifted by one or two hours.
 * For Quintana Roo the deadline computed here is one hour later than the local one; for the western
 * zones it is earlier (the safe side). A per-store time zone is #146.
 *
 * **No period crosses a month boundary.** A CFDI's `InformacionGlobal` names one month (`Meses`), so
 * a week that starts in one month and ends in the next is split into two periods, each in its own
 * month. This is our conservative reading of the global invoice guide; it is listed for the tax
 * advisor in #128.
 */

/** `c_Periodicidad`: `01` daily, `02` weekly, `03` biweekly, `04` monthly. `05` (bimonthly) is RIF only. */
export type GlobalPeriodicity = 'daily' | 'weekly' | 'biweekly' | 'monthly';

export const GLOBAL_PERIODICITIES: readonly GlobalPeriodicity[] = ['daily', 'weekly', 'biweekly', 'monthly'];

export const GLOBAL_PERIODICITY_CODES = {
  daily: '01',
  weekly: '02',
  biweekly: '03',
  monthly: '04',
} as const satisfies Record<GlobalPeriodicity, string>;

/** Rule 2.7.1.21: the global CFDI must be stamped within 24 hours after the period closes. */
export const GLOBAL_INVOICE_STAMPING_WINDOW_MS = 24 * 60 * 60 * 1_000;

/** America/Mexico_City is UTC−6 all year. Local time = UTC + this offset. */
const LOCAL_OFFSET_MS = -6 * 60 * 60 * 1_000;
const DAY_MS = 24 * 60 * 60 * 1_000;

export interface GlobalPeriod {
  readonly periodicity: GlobalPeriodicity;
  /** First instant of the period (local midnight), inclusive. */
  readonly start: Date;
  /** First instant after the period (local midnight), exclusive. */
  readonly end: Date;
  /** Local calendar year and month (1–12) the whole period falls in. */
  readonly year: number;
  readonly month: number;
  /** Stable identifier, e.g. `daily:2026-12-03`: the period's kind and its local first day. */
  readonly key: string;
}

export function isGlobalPeriodicity(value: string): value is GlobalPeriodicity {
  return (GLOBAL_PERIODICITIES as readonly string[]).includes(value);
}

/** The period of `periodicity` that contains `instant`. */
export function globalPeriodContaining(instant: Date, periodicity: GlobalPeriodicity): GlobalPeriod {
  const local = new Date(instant.getTime() + LOCAL_OFFSET_MS);
  const year = local.getUTCFullYear();
  const monthIndex = local.getUTCMonth();
  const day = local.getUTCDate();
  const daysInMonth = new Date(Date.UTC(year, monthIndex + 1, 0)).getUTCDate();

  let firstDay: number;
  let lastDayExclusive: number;
  switch (periodicity) {
    case 'daily':
      firstDay = day;
      lastDayExclusive = day + 1;
      break;
    case 'weekly': {
      // Weeks run Monday to Sunday, clipped to the month.
      const daysSinceMonday = (local.getUTCDay() + 6) % 7;
      firstDay = Math.max(1, day - daysSinceMonday);
      lastDayExclusive = Math.min(daysInMonth + 1, day - daysSinceMonday + 7);
      break;
    }
    case 'biweekly':
      firstDay = day <= 15 ? 1 : 16;
      lastDayExclusive = day <= 15 ? 16 : daysInMonth + 1;
      break;
    case 'monthly':
      firstDay = 1;
      lastDayExclusive = daysInMonth + 1;
      break;
    default:
      throw new Error(`Unknown periodicity: ${String(periodicity satisfies never)}`);
  }

  return {
    periodicity,
    start: localMidnight(year, monthIndex, firstDay),
    end: localMidnight(year, monthIndex, lastDayExclusive),
    year,
    month: monthIndex + 1,
    key: `${periodicity}:${year}-${pad(monthIndex + 1)}-${pad(firstDay)}`,
  };
}

/** The period right before `period`, of the same periodicity. */
export function previousGlobalPeriod(period: GlobalPeriod): GlobalPeriod {
  return globalPeriodContaining(new Date(period.start.getTime() - 1), period.periodicity);
}

/** The most recent period that has fully closed at `now`. */
export function lastClosedGlobalPeriod(now: Date, periodicity: GlobalPeriodicity): GlobalPeriod {
  return previousGlobalPeriod(globalPeriodContaining(now, periodicity));
}

/** Latest instant at which the period's global CFDI may be stamped. */
export function globalInvoiceDeadline(period: GlobalPeriod): Date {
  return new Date(period.end.getTime() + GLOBAL_INVOICE_STAMPING_WINDOW_MS);
}

/** Whether `instant` falls inside the period. */
export function isInGlobalPeriod(instant: Date, period: GlobalPeriod): boolean {
  const t = instant.getTime();
  return t >= period.start.getTime() && t < period.end.getTime();
}

/** `c_Meses` key of the period: `01`–`12` (the bimonthly keys `13`–`18` are RIF only). */
export function globalPeriodMonthsKey(period: GlobalPeriod): string {
  return pad(period.month);
}

/** Days in the period: 1 for daily, up to 7 for weekly, up to 16 for biweekly, 28–31 for monthly. */
export function globalPeriodDays(period: GlobalPeriod): number {
  return Math.round((period.end.getTime() - period.start.getTime()) / DAY_MS);
}

function localMidnight(year: number, monthIndex: number, day: number): Date {
  return new Date(Date.UTC(year, monthIndex, day) - LOCAL_OFFSET_MS);
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}
