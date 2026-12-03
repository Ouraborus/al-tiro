import { describe, expect, it } from 'vitest';
import { RESICO_REGIME, cfdiCancellationDeadline, globalCancellationBlock } from './cancellation.js';

const MORAL = 'EKU9003173C9'; // 12 characters
const FISICA = 'GODE561231GR8'; // 13 characters

describe('cfdiCancellationDeadline (art. 29-A CFF)', () => {
  it('ends with March of the next year for personas morales and April for personas físicas', () => {
    const issued = new Date('2026-12-02T18:00:00.000Z');
    // Mexico City: the deadline is 23:59:59.999 local on the last day of the month.
    expect(cfdiCancellationDeadline(issued, MORAL).toISOString()).toBe('2027-04-01T05:59:59.999Z');
    expect(cfdiCancellationDeadline(issued, FISICA).toISOString()).toBe('2027-05-01T05:59:59.999Z');
    expect(cfdiCancellationDeadline(issued, ` ${MORAL.toLowerCase()} `).toISOString()).toBe(
      '2027-04-01T05:59:59.999Z',
    );
  });

  it('reads the fiscal year and the month end in the issuer time zone', () => {
    // 23:30 on 31 December 2026 in Mexico City is already 2027 in Cancun.
    const newYearsEve = new Date('2027-01-01T05:30:00.000Z');
    expect(cfdiCancellationDeadline(newYearsEve, MORAL).toISOString()).toBe('2027-04-01T05:59:59.999Z');
    expect(cfdiCancellationDeadline(newYearsEve, MORAL, 'America/Cancun').toISOString()).toBe(
      '2028-04-01T04:59:59.999Z',
    );
    // Tijuana is on daylight time at the end of March: UTC−7.
    expect(
      cfdiCancellationDeadline(new Date('2026-06-01T12:00:00.000Z'), MORAL, 'America/Tijuana').toISOString(),
    ).toBe('2027-04-01T06:59:59.999Z');
  });
});

describe('globalCancellationBlock (#126)', () => {
  const stampedAt = new Date('2026-12-03T07:00:00.000Z'); // 01:00 on 3 December, Mexico City
  const general = { rfc: MORAL, regime: '601' };
  const resico = { rfc: FISICA, regime: RESICO_REGIME };

  it('allows a cancellation before the deadline, and refuses it after', () => {
    const base = { stampedAt, issuer: general, timeZone: 'America/Mexico_City' as const };
    expect(globalCancellationBlock({ ...base, now: new Date('2027-03-31T12:00:00.000Z') })).toBeNull();
    expect(globalCancellationBlock({ ...base, now: new Date('2027-04-01T06:00:00.000Z') })).toBe(
      'deadline-passed',
    );
  });

  it('lets a RESICO issuer cancel a global only within the month it was issued', () => {
    const base = { stampedAt, issuer: resico, timeZone: 'America/Mexico_City' as const };
    // 23:59 on 31 December, local: same month.
    expect(globalCancellationBlock({ ...base, now: new Date('2027-01-01T05:59:00.000Z') })).toBeNull();
    // 00:01 on 1 January, local: month closed.
    expect(globalCancellationBlock({ ...base, now: new Date('2027-01-01T06:01:00.000Z') })).toBe(
      'resico-month-closed',
    );
    // Same calendar month one year later is still closed.
    expect(globalCancellationBlock({ ...base, now: new Date('2027-12-10T12:00:00.000Z') })).toBe(
      'deadline-passed',
    );
  });
});
