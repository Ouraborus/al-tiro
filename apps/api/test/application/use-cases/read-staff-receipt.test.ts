import { Receipt, receiptId } from '@al-tiro/domain';
import { DEMO_STORE, OTHER_STORE, aPaidCheckout } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryReceiptRepository } from '../../../src/adapters/persistence/in-memory/in-memory-receipt-repository.js';
import { ReadStaffReceipt } from '../../../src/application/use-cases/audit/read-staff-receipt.js';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const receipt = receiptId('r-evidence');

describe('ReadStaffReceipt', () => {
  let receipts: InMemoryReceiptRepository;
  let read: ReadStaffReceipt;

  beforeEach(async () => {
    receipts = new InMemoryReceiptRepository();
    const issued = Receipt.issue({ id: receipt, checkout: aPaidCheckout(), now: NOW });
    if (!issued.ok) throw new Error(issued.error);
    await receipts.save(issued.value.receipt);
    read = new ReadStaffReceipt({ receipts });
  });

  it('returns the receipt lines and total for the staff member’s own store', async () => {
    const found = await read.execute({ receiptId: receipt, staffStoreId: DEMO_STORE });

    expect(found?.id).toBe(receipt);
    expect(found?.total.centavos).toBe(5_300);
    expect(found?.lines.length).toBeGreaterThan(0);
  });

  it('never discloses another store’s receipt, nor a missing one', async () => {
    expect(await read.execute({ receiptId: receipt, staffStoreId: OTHER_STORE })).toBeNull();
    expect(await read.execute({ receiptId: receiptId('r-missing'), staffStoreId: DEMO_STORE })).toBeNull();
  });
});
