import {
  DEMO_STORE,
  OTHER_STORE,
  PAYMENT_REQUEST,
  aLockedCart,
  aPaidCheckout,
  aRequestedCheckout,
} from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { Checkout } from '../checkout/checkout.js';
import { Money } from '../money/money.js';
import { demoDiscount } from '../pricing/discount.js';
import { checkoutId, receiptId } from '../shared/ids.js';
import { DEFAULT_RECEIPT_TTL_MS, Receipt } from './receipt.js';

const issuedAt = new Date('2026-12-01T12:02:00.000Z');
const after = (ms: number) => new Date(issuedAt.getTime() + ms);

/** One id per physical scan: a retry of the same scan reuses it (#298). */
const SCAN = 'scan-1';
const OTHER_SCAN = 'scan-2';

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
    expect(receipt.firstScan).toBeNull();
    expect(event).toMatchObject({ type: 'ReceiptIssued', receiptId: 'r-1' });
  });

  it('is never issued for an unpaid checkout', () => {
    expect(Receipt.issue({ id: receiptId('r-1'), checkout: aRequestedCheckout(), now: issuedAt })).toEqual({
      ok: false,
      error: 'checkout-not-paid',
    });
  });
});

describe('simulated receipt (#397)', () => {
  it('carries the simulated flag from its checkout into the snapshot', () => {
    const paid = aPaidCheckout(undefined, { simulated: true });
    const issued = Receipt.issue({ id: receiptId('r-sim'), checkout: paid, now: issuedAt });
    if (!issued.ok) throw new Error(issued.error);
    expect(issued.value.receipt.simulated).toBe(true);
    expect(issued.value.receipt.toSnapshot().simulated).toBe(true);
    expect(Receipt.restore(issued.value.receipt.toSnapshot()).simulated).toBe(true);
    const scan = issued.value.receipt.verify({ storeId: DEMO_STORE, now: after(1_000), scanId: SCAN });
    expect(scan.receipt.simulated).toBe(true);
  });

  it('keeps a real purchase real', () => {
    expect(issue().receipt.simulated).toBe(false);
  });

  it('restores a receipt written before the flag existed as real', () => {
    const snapshot = issue().receipt.toSnapshot() as unknown as Record<string, unknown>;
    delete snapshot['simulated'];
    expect(Receipt.restore(snapshot as never).simulated).toBe(false);
  });
});
describe('Receipt.verify', () => {
  it('is valid on the first scan by staff of the same store', () => {
    const { receipt } = issue();
    const scan = receipt.verify({ storeId: DEMO_STORE, now: after(60_000), scanId: SCAN });
    expect(scan.verdict).toBe('valid');
    expect(scan.receipt.verificationCount).toBe(1);
    expect(scan.receipt.firstVerifiedAt).toEqual(after(60_000));
    expect(scan.receipt.firstScan).toEqual({ scanId: SCAN, at: after(60_000), decision: null });
    expect(scan.event).toMatchObject({ type: 'ReceiptVerified', verdict: 'valid' });
  });

  it('reports a second scan (e.g. a shared screenshot) as already verified', () => {
    const first = issue().receipt.verify({ storeId: DEMO_STORE, now: after(60_000), scanId: SCAN });
    const second = first.receipt.verify({
      storeId: DEMO_STORE,
      now: after(90_000),
      scanId: OTHER_SCAN,
    });
    expect(second.verdict).toBe('already-verified');
    expect(second.receipt.verificationCount).toBe(2);
    expect(second.receipt.firstVerifiedAt).toEqual(after(60_000));
  });

  it('rejects scans from another store without recording them', () => {
    const { receipt } = issue();
    const scan = receipt.verify({ storeId: OTHER_STORE, now: after(1_000), scanId: SCAN });
    expect(scan.verdict).toBe('other-store');
    expect(scan.receipt).toBe(receipt);
  });

  it('reports an expired receipt', () => {
    const { receipt } = issue();
    const scan = receipt.verify({
      storeId: DEMO_STORE,
      now: after(DEFAULT_RECEIPT_TTL_MS),
      scanId: SCAN,
    });
    expect(scan.verdict).toBe('expired');
    expect(scan.receipt.verificationCount).toBe(0);
  });
});

describe('idempotent retry (#298)', () => {
  it('answers the same scan again as valid without counting it twice', () => {
    const first = issue().receipt.verify({ storeId: DEMO_STORE, now: after(60_000), scanId: SCAN });
    const replay = first.receipt.verify({ storeId: DEMO_STORE, now: after(75_000), scanId: SCAN });

    expect(replay.verdict).toBe('valid');
    // The receipt is unchanged: no new count and no new write version for a replayed scan.
    expect(replay.receipt).toBe(first.receipt);
    expect(replay.receipt.verificationCount).toBe(1);
    expect(replay.receipt.version).toBe(first.receipt.version);
  });

  it('replays a scan retried exactly at the end of the 120 s window', () => {
    const first = issue().receipt.verify({ storeId: DEMO_STORE, now: after(60_000), scanId: SCAN });
    const replay = first.receipt.verify({
      storeId: DEMO_STORE,
      now: after(60_000 + 120_000),
      scanId: SCAN,
    });
    expect(replay.verdict).toBe('valid');
    expect(replay.receipt.verificationCount).toBe(1);
  });

  it('stops replaying a scan once the retry window has passed', () => {
    const first = issue().receipt.verify({ storeId: DEMO_STORE, now: after(60_000), scanId: SCAN });
    const late = first.receipt.verify({
      storeId: DEMO_STORE,
      now: after(60_000 + 121_000),
      scanId: SCAN,
    });
    expect(late.verdict).toBe('already-verified');
    expect(late.receipt.verificationCount).toBe(2);
  });

  it('records the first audit decision so a replay answers with the same one', () => {
    const decision = { check: true, reason: 'spot-check' } as const;
    const first = issue().receipt.verify({ storeId: DEMO_STORE, now: after(60_000), scanId: SCAN });
    const decided = first.receipt.recordFirstDecision(decision);

    expect(decided.firstScan).toEqual({ scanId: SCAN, at: after(60_000), decision });
    expect(decided.version).toBe(first.receipt.version + 1);

    const replay = decided.verify({ storeId: DEMO_STORE, now: after(70_000), scanId: SCAN });
    expect(replay.verdict).toBe('valid');
    expect(replay.receipt.firstScan?.decision).toEqual(decision);
  });

  it('does not record a decision before a receipt was ever scanned', () => {
    const decision = { check: false, reason: 'spot-check' } as const;
    const { receipt } = issue();
    const decided = receipt.recordFirstDecision(decision);
    expect(decided).toBe(receipt);
    expect(decided.firstScan).toBeNull();
  });
});

describe('persistence compatibility (#298)', () => {
  it('loads a snapshot written before firstScan as a never-replayed receipt', () => {
    const snapshot = issue().receipt.toSnapshot();
    const { firstScan, ...legacy } = snapshot;
    expect(firstScan).toBeNull(); // straight out of `issue`, never scanned
    const restored = Receipt.restore(legacy);
    expect(restored.firstScan).toBeNull();
    // And writing it back stores the field again, defaulted to null.
    expect(restored.toSnapshot().firstScan).toBeNull();
  });

  it('round-trips the first scan through the snapshot', () => {
    const first = issue().receipt.verify({ storeId: DEMO_STORE, now: after(60_000), scanId: SCAN });
    const decided = first.receipt.recordFirstDecision({ check: false, reason: 'high-value' });
    const restored = Receipt.restore(decided.toSnapshot());

    expect(restored.firstScan).toEqual({
      scanId: SCAN,
      at: after(60_000),
      decision: { check: false, reason: 'high-value' },
    });
    expect(restored.verify({ storeId: DEMO_STORE, now: after(70_000), scanId: SCAN }).verdict).toBe('valid');
  });
});

describe('write versions (#175)', () => {
  it('stamps a receipt at version zero and bumps on a verification', () => {
    const issued = Receipt.issue({ id: receiptId('r-version'), checkout: aPaidCheckout(), now: new Date() });
    if (!issued.ok) throw new Error('setup');
    expect(issued.value.receipt.version).toBe(0);
    const verified = issued.value.receipt.verify({
      storeId: DEMO_STORE,
      now: new Date(),
      scanId: SCAN,
    });
    expect(verified.receipt.version).toBe(1);
    expect(Receipt.restore(verified.receipt.toSnapshot()).version).toBe(1);
  });
});

describe('discounts (#329)', () => {
  /** The 5 300-centavo cart paid with a demo discount down to one centavo. */
  const discountedCheckout = () => {
    const created = Checkout.open({
      id: checkoutId('co-demo'),
      cart: aLockedCart(),
      now: issuedAt,
      discounts: demoDiscount(Money.of(1)),
    });
    if (!created.ok) throw new Error(created.error);
    const requested = created.value.markRequested(
      {
        id: PAYMENT_REQUEST,
        expiresAt: new Date(issuedAt.getTime() + 300_000),
        channel: 'push',
        link: null,
        qrPayload: null,
      },
      issuedAt,
    );
    if (!requested.ok) throw new Error(requested.error);
    const paid = requested.value.checkout.confirmPayment(
      {
        paymentRequestId: PAYMENT_REQUEST,
        amount: Money.of(1),
        reference: 'SPEI-DEMO-1',
        paidAt: issuedAt,
      },
      issuedAt,
    );
    if (!paid.ok) throw new Error(paid.error);
    return paid.value.checkout;
  };

  it('copies subtotal, discounts and the charged total from the checkout', () => {
    const issued = Receipt.issue({ id: receiptId('r-demo'), checkout: discountedCheckout(), now: issuedAt });
    if (!issued.ok) throw new Error(issued.error);
    const { receipt } = issued.value;
    expect(receipt.subtotal.centavos).toBe(5_300);
    expect(receipt.discounts).toEqual([{ code: 'demo', amount: Money.of(5_299) }]);
    expect(receipt.total.centavos).toBe(1);
    expect(receipt.netLineTotals).toEqual([Money.of(1)]);
    expect(Money.sum(receipt.netLineTotals)).toEqual(receipt.total);
  });

  it('spreads the discount over several lines without losing a centavo', () => {
    const twoLines = Receipt.restore({
      id: receiptId('r-two'),
      storeId: DEMO_STORE,
      checkoutId: checkoutId('co-two'),
      lines: [
        {
          kind: 'unit',
          key: 'p-a',
          productId: 'p-a' as never,
          name: 'A',
          unitPrice: Money.of(5_000),
          quantity: 1,
          total: Money.of(5_000),
        },
        {
          kind: 'unit',
          key: 'p-b',
          productId: 'p-b' as never,
          name: 'B',
          unitPrice: Money.of(3_650),
          quantity: 1,
          total: Money.of(3_650),
        },
      ],
      subtotal: Money.of(8_650),
      discounts: [{ code: 'demo', amount: Money.of(8_649) }],
      total: Money.of(1),
      paymentReference: 'SPEI-DEMO-2',
      issuedAt,
      expiresAt: new Date(issuedAt.getTime() + DEFAULT_RECEIPT_TTL_MS),
      verificationCount: 0,
      firstVerifiedAt: null,
    });
    expect(Money.sum(twoLines.netLineTotals)).toEqual(twoLines.total);
    expect(twoLines.netLineTotals.every((amount) => amount.centavos >= 0)).toBe(true);
  });

  it('returns the line totals unchanged when there is no discount', () => {
    const { receipt } = issue();
    expect(receipt.netLineTotals).toEqual(receipt.lines.map((line) => line.total));
  });

  it('restores a snapshot written before subtotal and discounts existed', () => {
    const legacy = issue().receipt.toSnapshot() as unknown as Record<string, unknown>;
    delete legacy['subtotal'];
    delete legacy['discounts'];
    const restored = Receipt.restore(legacy as never);
    expect(restored.subtotal).toEqual(restored.total);
    expect(restored.discounts).toEqual([]);
    expect(restored.netLineTotals).toEqual(restored.lines.map((line) => line.total));
    expect(restored.toSnapshot().subtotal).toEqual(restored.total);
    expect(restored.toSnapshot().discounts).toEqual([]);
  });
});
