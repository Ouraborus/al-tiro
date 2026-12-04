import { Receipt, receiptId, staffTokenId } from '@al-tiro/domain';
import { DEMO_STORE, FixedClock, OTHER_STORE, SequentialIds, aPaidCheckout } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryAuditCheckRepository } from '../../../src/adapters/persistence/in-memory/in-memory-audit-check-repository.js';
import { InMemoryReceiptRepository } from '../../../src/adapters/persistence/in-memory/in-memory-receipt-repository.js';
import { ReadAuditSummary } from '../../../src/application/use-cases/audit/read-audit-summary.js';
import { RecordAuditCheck } from '../../../src/application/use-cases/audit/record-audit-check.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');

describe('RecordAuditCheck', () => {
  let checks: InMemoryAuditCheckRepository;
  let receipts: InMemoryReceiptRepository;
  let record: RecordAuditCheck;
  const receipt = receiptId('r-1');

  beforeEach(async () => {
    checks = new InMemoryAuditCheckRepository();
    receipts = new InMemoryReceiptRepository();
    const issued = Receipt.issue({ id: receipt, checkout: aPaidCheckout(), now: NOW });
    if (!issued.ok) throw new Error(issued.error);
    await receipts.save(issued.value.receipt);
    record = new RecordAuditCheck({
      checks,
      receipts,
      clock: new FixedClock(NOW),
      ids: new SequentialIds('check'),
    });
  });

  it('records the outcome and returns the store window', async () => {
    expect(
      await record.execute({ receiptId: receipt, staffStoreId: DEMO_STORE, outcome: 'mismatch' }),
    ).toEqual({
      checks: 1,
      mismatches: 1,
    });
    expect(
      await record.execute({ receiptId: receipt, staffStoreId: DEMO_STORE, outcome: 'matched' }),
    ).toEqual({
      checks: 2,
      mismatches: 1,
    });
  });

  it('refuses a receipt from another store, so a store cannot feed its own rate with it', async () => {
    expect(
      await record.execute({ receiptId: receipt, staffStoreId: OTHER_STORE, outcome: 'matched' }),
    ).toBeNull();
    expect(
      await record.execute({ receiptId: receiptId('nope'), staffStoreId: DEMO_STORE, outcome: 'matched' }),
    ).toBeNull();
  });

  it('records which staff token performed the check (#191)', async () => {
    await record.execute({
      receiptId: receipt,
      staffStoreId: DEMO_STORE,
      outcome: 'matched',
      staffTokenId: staffTokenId('staff-token-katia'),
    });
    expect(checks.all()).toMatchObject([
      {
        storeId: DEMO_STORE,
        receiptId: receipt,
        outcome: 'matched',
        totalCentavos: 5_300,
        staffTokenId: 'staff-token-katia',
      },
    ]);
    // The bootstrap path records no token identity, not a made-up one.
    await record.execute({ receiptId: receipt, staffStoreId: DEMO_STORE, outcome: 'matched' });
    expect(checks.all()[1]?.staffTokenId).toBeNull();
  });

  it('reads an empty window before any check', async () => {
    const summary = new ReadAuditSummary({ checks, clock: new FixedClock(NOW) });
    expect(await summary.execute(DEMO_STORE)).toEqual({ checks: 0, mismatches: 0 });
  });
});
