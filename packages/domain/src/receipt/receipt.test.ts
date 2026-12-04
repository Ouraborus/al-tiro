import { DEMO_STORE, OTHER_STORE, aPaidCheckout, aRequestedCheckout } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { receiptId } from '../shared/ids.js';
import { DEFAULT_RECEIPT_TTL_MS, Receipt } from './receipt.js';

const issuedAt = new Date('2026-12-01T12:02:00.000Z');
const after = (ms: number) => new Date(issuedAt.getTime() + ms);

const issue = () => {
  const result = Receipt.issue({ id: receiptId('r-1'), checkout: aPaidCheckout(), now: issuedAt });
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describe('Receipt.issue', () => {
  it('is issued from a paid checkout with its items, total and payment reference', () => {
    const { receipt, event } = issue();
    const checkout = aPaidCheckout();
    expect(receipt.storeId).toBe(DEMO_STORE);
    expect(receipt.checkoutId).toBe(checkout.id);
    expect(receipt.lines).toEqual(checkout.lines);
    expect(receipt.total.centavos).toBe(5_300);
    expect(receipt.paymentReference).toBe('SPEI-TRACK-1');
    expect(receipt.expiresAt.getTime() - issuedAt.getTime()).toBe(DEFAULT_RECEIPT_TTL_MS);
    expect(event).toMatchObject({ type: 'ReceiptIssued', receiptId: 'r-1' });
  });

  it('is never issued for an unpaid checkout', () => {
    expect(Receipt.issue({ id: receiptId('r-1'), checkout: aRequestedCheckout(), now: issuedAt })).toEqual({
      ok: false,
      error: 'checkout-not-paid',
    });
  });
});

describe('Receipt.verify', () => {
  it('is valid on the first scan by staff of the same store', () => {
    const { receipt } = issue();
    const scan = receipt.verify({ storeId: DEMO_STORE, now: after(60_000) });
    expect(scan.verdict).toBe('valid');
    expect(scan.receipt.verificationCount).toBe(1);
    expect(scan.receipt.firstVerifiedAt).toEqual(after(60_000));
    expect(scan.event).toMatchObject({ type: 'ReceiptVerified', verdict: 'valid' });
  });

  it('reports a second scan (e.g. a shared screenshot) as already verified', () => {
    const first = issue().receipt.verify({ storeId: DEMO_STORE, now: after(60_000) });
    const second = first.receipt.verify({ storeId: DEMO_STORE, now: after(90_000) });
    expect(second.verdict).toBe('already-verified');
    expect(second.receipt.verificationCount).toBe(2);
    expect(second.receipt.firstVerifiedAt).toEqual(after(60_000));
  });

  it('rejects scans from another store without recording them', () => {
    const { receipt } = issue();
    const scan = receipt.verify({ storeId: OTHER_STORE, now: after(1_000) });
    expect(scan.verdict).toBe('other-store');
    expect(scan.receipt).toBe(receipt);
  });

  it('reports an expired receipt', () => {
    const { receipt } = issue();
    const scan = receipt.verify({ storeId: DEMO_STORE, now: after(DEFAULT_RECEIPT_TTL_MS) });
    expect(scan.verdict).toBe('expired');
    expect(scan.receipt.verificationCount).toBe(0);
  });
});

describe('write versions (#175)', () => {
  it('stamps a receipt at version zero and bumps on a verification', () => {
    const issued = Receipt.issue({ id: receiptId('r-version'), checkout: aPaidCheckout(), now: new Date() });
    if (!issued.ok) throw new Error('setup');
    expect(issued.value.receipt.version).toBe(0);
    const verified = issued.value.receipt.verify({ storeId: DEMO_STORE, now: new Date() });
    expect(verified.receipt.version).toBe(1);
    expect(Receipt.restore(verified.receipt.toSnapshot()).version).toBe(1);
  });
});
