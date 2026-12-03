import { PAYMENT_REQUEST, FixedClock, SequentialIds, aRequestedCheckout } from '@al-tiro/testing';
import { Money } from '@al-tiro/domain';
import { beforeEach, describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { InMemoryOperationCounters } from '../../../src/adapters/observability/in-memory-operation-counters.js';
import { InMemoryEventBus } from '../../../src/adapters/realtime/in-memory-event-bus.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import {
  PaymentSettlement,
  type PaymentOutcome,
} from '../../../src/application/services/payment-settlement.js';

const NOW = '2026-12-01T12:00:30.000Z';

describe('PaymentSettlement needs-review (#180)', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let logger: MemoryLogger;
  let settlement: PaymentSettlement;

  const saveRequested = async () => {
    const checkout = aRequestedCheckout(new Date('2026-12-01T12:00:00.000Z'));
    await repos.checkouts.save(checkout);
    return checkout;
  };

  const paidOutcome = (centavos: number): PaymentOutcome => ({
    type: 'paid',
    paymentRequestId: PAYMENT_REQUEST,
    amount: Money.of(centavos),
    reference: 'SPEI-TRACK-1',
    paidAt: clock.now(),
  });

  beforeEach(() => {
    repos = inMemoryRepositories();
    clock = new FixedClock(NOW);
    logger = new MemoryLogger();
    settlement = new PaymentSettlement({
      repos,
      clock,
      ids: new SequentialIds('receipt'),
      events: new InMemoryEventBus(),
      logger,
      counters: new InMemoryOperationCounters(),
    });
  });

  it('persists the mark, logs one error with the stable code and leaves the checkout unpaid', async () => {
    const checkout = await saveRequested();

    // The provider reports a different amount: the checkout cannot accept it.
    expect(await settlement.apply(checkout, paidOutcome(1))).toBe('needs-review');

    const stored = await repos.checkouts.findById(checkout.id);
    expect(stored?.status).toBe('requested');
    expect(stored?.needsReview).toEqual({
      reason: 'amount-mismatch',
      outcome: 'paid',
      recordedAt: clock.now(),
    });
    // A human has to settle it: no receipt is issued and the payment is listed for the store.
    expect(await repos.receipts.findByCheckoutId(checkout.id)).toBeNull();
    expect((await repos.checkouts.findNeedsReview(checkout.storeId)).map((c) => c.id)).toEqual([checkout.id]);

    const line = logger.entries.find((entry) => entry.level === 'error');
    expect(line?.context).toMatchObject({
      code: 'payment-needs-review',
      storeId: checkout.storeId,
      checkoutId: checkout.id,
      paymentRequestId: PAYMENT_REQUEST,
      outcome: 'paid',
      reason: 'amount-mismatch',
    });
    // Non-sensitive fields only: no provider payload, no receipt, no shopper identity.
    expect(JSON.stringify(line)).not.toContain('SPEI-TRACK-1');
  });

  it('clears the mark when a later accepted webhook settles the checkout', async () => {
    const checkout = await saveRequested();
    await settlement.apply(checkout, paidOutcome(1));
    const marked = await repos.checkouts.findById(checkout.id);
    if (!marked) throw new Error('setup');

    expect(await settlement.apply(marked, paidOutcome(marked.amount.centavos))).toBe('applied');

    const settled = await repos.checkouts.findById(checkout.id);
    expect(settled?.status).toBe('paid');
    expect(settled?.needsReview).toBeNull();
    expect(await repos.receipts.findByCheckoutId(checkout.id)).not.toBeNull();
    expect(await repos.checkouts.findNeedsReview(checkout.storeId)).toEqual([]);
  });

  it('does not mark a duplicate delivery that matches the checkout', async () => {
    const checkout = await saveRequested();
    const outcome = paidOutcome(checkout.amount.centavos);
    expect(await settlement.apply(checkout, outcome)).toBe('applied');
    const paid = await repos.checkouts.findById(checkout.id);
    if (!paid) throw new Error('setup');

    expect(await settlement.apply(paid, paidOutcome(paid.amount.centavos))).toBe('duplicate');
    expect((await repos.checkouts.findById(checkout.id))?.needsReview).toBeNull();
    expect(logger.entries.filter((entry) => entry.level === 'error')).toEqual([]);
  });

  it('marks an impossible outcome too, keeping the provider outcome in the mark', async () => {
    const checkout = await saveRequested();
    const paid = await repos.checkouts.findById(checkout.id);
    if (!paid) throw new Error('setup');
    await settlement.apply(paid, paidOutcome(paid.amount.centavos));
    const settled = await repos.checkouts.findById(checkout.id);
    if (!settled) throw new Error('setup');

    const expired: PaymentOutcome = { type: 'expired', paymentRequestId: PAYMENT_REQUEST };
    expect(await settlement.apply(settled, expired)).toBe('needs-review');

    const stored = await repos.checkouts.findById(checkout.id);
    expect(stored?.needsReview).toMatchObject({ reason: 'invalid-transition', outcome: 'expired' });
    expect(stored?.status).toBe('paid');
  });
});
