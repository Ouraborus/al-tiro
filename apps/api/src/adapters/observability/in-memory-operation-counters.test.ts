import { describe, expect, it } from 'vitest';
import { OPERATION_COUNTERS, zeroOperationCounts } from '../../application/ports/operation-counters.js';
import { InMemoryOperationCounters } from './in-memory-operation-counters.js';

describe('InMemoryOperationCounters', () => {
  it('starts every money-path counter at zero', () => {
    expect(new InMemoryOperationCounters().snapshot()).toEqual(zeroOperationCounts());
    expect(zeroOperationCounts()).toMatchObject({
      checkoutsCreated: 0,
      chargesRequested: 0,
      webhooksAccepted: 0,
      webhooksDuplicate: 0,
      webhooksRejected: 0,
      webhooksIgnored: 0,
      settlementsNeedsReview: 0,
      reconciliationsRun: 0,
      reconciliationsFailed: 0,
    });
  });

  it('increments only the named counter and returns a snapshot copy', () => {
    const counters = new InMemoryOperationCounters();
    counters.increment('webhooksDuplicate');
    counters.increment('webhooksDuplicate');
    counters.increment('checkoutsCreated');

    expect(counters.snapshot()).toMatchObject({
      webhooksDuplicate: 2,
      checkoutsCreated: 1,
      webhooksRejected: 0,
    });

    // A reader of the snapshot cannot mutate the counters by accident.
    const snapshot = counters.snapshot() as Record<string, number>;
    snapshot['webhooksDuplicate'] = 99;
    expect(counters.snapshot()['webhooksDuplicate']).toBe(2);
  });

  it('defines every counter the code increments', () => {
    expect(OPERATION_COUNTERS).toEqual([
      'checkoutsCreated',
      'chargesRequested',
      'webhooksAccepted',
      'webhooksDuplicate',
      'webhooksRejected',
      'webhooksIgnored',
      'settlementsNeedsReview',
      'reconciliationsRun',
      'reconciliationsFailed',
    ]);
  });
});
