import { storeId } from '@al-tiro/domain';
import { DEMO_STORE, FixedClock, OTHER_STORE } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAuditCheckRepository } from '../../../src/adapters/persistence/in-memory/in-memory-audit-check-repository.js';
import { ReadRecentDifferences } from '../../../src/application/use-cases/audit/read-recent-differences.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const HOUR = 60 * 60 * 1_000;
const DAY = 24 * HOUR;

describe('ReadRecentDifferences', () => {
  let checks: InMemoryAuditCheckRepository;
  let read: ReadRecentDifferences;

  const record = (
    id: string,
    options: {
      readonly store?: typeof DEMO_STORE;
      readonly outcome?: 'matched' | 'mismatch';
      readonly cents?: number;
      readonly agoMs?: number;
    } = {},
  ) =>
    checks.record({
      id,
      storeId: options.store ?? DEMO_STORE,
      receiptId: `r-${id}`,
      outcome: options.outcome ?? 'mismatch',
      totalCentavos: options.cents ?? 2_650,
      checkedAt: new Date(NOW.getTime() - (options.agoMs ?? 0)),
    });

  beforeEach(async () => {
    checks = new InMemoryAuditCheckRepository();
    read = new ReadRecentDifferences({ checks, clock: new FixedClock(NOW), retentionDays: 90 });
  });

  it('lists only mismatches of the store inside the window, newest first', async () => {
    await record('newest', { cents: 5_300, agoMs: HOUR });
    await record('older', { cents: 4_200, agoMs: 2 * HOUR });
    await record('matched', { outcome: 'matched', agoMs: 3 * HOUR });
    await record('other-store', { store: OTHER_STORE, agoMs: HOUR });
    await record('outside-window', { agoMs: 91 * DAY });

    const recent = await read.execute(DEMO_STORE, 10);

    expect(recent.storeId).toBe(DEMO_STORE);
    expect(recent.differences).toEqual([
      {
        receiptId: 'r-newest',
        totalCentavos: 5_300,
        outcome: 'mismatch',
        checkedAt: new Date(NOW.getTime() - HOUR),
      },
      {
        receiptId: 'r-older',
        totalCentavos: 4_200,
        outcome: 'mismatch',
        checkedAt: new Date(NOW.getTime() - 2 * HOUR),
      },
    ]);
  });

  it('bounds the list to the requested limit, applied after ordering', async () => {
    await record('a', { cents: 100, agoMs: 3 * HOUR });
    await record('b', { cents: 200, agoMs: 2 * HOUR });
    await record('c', { cents: 300, agoMs: HOUR });

    expect((await read.execute(DEMO_STORE, 2)).differences.map((entry) => entry.totalCentavos)).toEqual([
      300, 200,
    ]);
    expect(await read.execute(DEMO_STORE, 0)).toEqual({ storeId: DEMO_STORE, differences: [] });
  });

  it('never reads past the configured retention window', async () => {
    await record('inside', { agoMs: 29 * DAY });
    await record('outside', { agoMs: 31 * DAY });
    const shortWindow = new ReadRecentDifferences({
      checks,
      clock: new FixedClock(NOW),
      retentionDays: 30,
    });

    expect((await shortWindow.execute(DEMO_STORE, 10)).differences.map((entry) => entry.receiptId)).toEqual([
      'r-inside',
    ]);
  });

  it('answers an empty list for a store without differences', async () => {
    await record('elsewhere', { store: storeId('store-other') });

    expect(await read.execute(DEMO_STORE, 10)).toEqual({ storeId: DEMO_STORE, differences: [] });
  });
});
