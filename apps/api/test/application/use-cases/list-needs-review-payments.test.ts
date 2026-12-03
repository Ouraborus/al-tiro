import { DEMO_STORE, OTHER_STORE, FixedClock, aPaidCheckout, aRequestedCheckout } from '@al-tiro/testing';
import { Checkout, checkoutId, sessionId, storeId, type StoreId } from '@al-tiro/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { ListNeedsReviewPayments } from '../../../src/application/use-cases/payments/list-needs-review-payments.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');

describe('ListNeedsReviewPayments (#180)', () => {
  let repos: Repositories;
  let list: ListNeedsReviewPayments;

  const marked = (
    id: string,
    store: StoreId,
    reason: string,
    recordedAt: Date,
    outcome: 'paid' | 'expired' | 'failed' = 'paid',
  ): Checkout => {
    const base = aRequestedCheckout(new Date('2026-12-01T11:00:00.000Z')).toSnapshot();
    return Checkout.restore({
      ...base,
      id: checkoutId(id),
      sessionId: sessionId(`session-${id}`),
      storeId: store,
      needsReview: { reason, outcome, recordedAt },
    });
  };

  beforeEach(async () => {
    repos = inMemoryRepositories();
    list = new ListNeedsReviewPayments({ checkouts: repos.checkouts, clock: new FixedClock(NOW) });

    await repos.checkouts.save(
      marked('co-new', DEMO_STORE, 'invalid-transition', new Date('2026-12-01T11:30:00.000Z'), 'expired'),
    );
    await repos.checkouts.save(
      marked('co-old', DEMO_STORE, 'amount-mismatch', new Date('2026-12-01T11:00:00.000Z')),
    );
    await repos.checkouts.save(
      marked('co-other', OTHER_STORE, 'amount-mismatch', new Date('2026-12-01T11:10:00.000Z')),
    );
    await repos.checkouts.save(aPaidCheckout());
  });

  it('lists the store’s unresolved payments, oldest first, with their age', async () => {
    const result = await list.execute(DEMO_STORE);

    expect(result.count).toBe(2);
    expect(result.storeId).toBe(DEMO_STORE);
    expect(result.payments.map((p) => p.checkoutId)).toEqual(['co-old', 'co-new']);
    expect(result.payments[0]).toEqual({
      checkoutId: 'co-old',
      sessionId: 'session-co-old',
      totalCentavos: 5_300,
      checkoutStatus: 'requested',
      outcome: 'paid',
      reason: 'amount-mismatch',
      detectedAt: new Date('2026-12-01T11:00:00.000Z'),
      ageMinutes: 60,
    });
    expect(result.payments[1]?.ageMinutes).toBe(30);
    expect(result.payments[1]?.outcome).toBe('expired');
  });

  it('never leaks another store’s payments', async () => {
    const demo = await list.execute(DEMO_STORE);
    const other = await list.execute(OTHER_STORE);

    expect(demo.payments.map((p) => p.checkoutId)).not.toContain('co-other');
    expect(other.payments.map((p) => p.checkoutId)).toEqual(['co-other']);
    // A store with no unresolved payment gets an empty list, not an error.
    expect(await list.execute(storeId('store-none'))).toEqual({
      storeId: 'store-none',
      count: 0,
      payments: [],
    });
  });

  it('exposes no personal data: ids, integer centavos, status, reason and age only', async () => {
    const result = await list.execute(DEMO_STORE);
    const serialized = JSON.stringify(result);

    expect(Object.keys(result.payments[0] ?? {}).sort()).toEqual(
      [
        'ageMinutes',
        'checkoutId',
        'detectedAt',
        'outcome',
        'reason',
        'sessionId',
        'totalCentavos',
        'checkoutStatus',
      ].sort(),
    );
    expect(serialized).not.toContain('@');
    expect(serialized).not.toContain('Katia');
  });
});
