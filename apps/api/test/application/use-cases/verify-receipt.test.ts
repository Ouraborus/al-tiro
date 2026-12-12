import {
  Cart,
  Checkout,
  Money,
  Receipt,
  RiskBasedAuditPolicy,
  cartId,
  checkoutId,
  demoDiscount,
  paymentRequestId,
  receiptId,
  sessionId,
  type AuditDecision,
  type AuditPolicy,
  type StoreId,
} from '@al-tiro/domain';
import { ScriptedRandom } from '@al-tiro/testing';
import {
  DEMO_STORE,
  FixedClock,
  OTHER_STORE,
  RecordingEventPublisher,
  aPaidCheckout,
  aRequestedCheckout,
  aUnitProduct,
} from '@al-tiro/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HmacReceiptSigner } from '../../../src/adapters/crypto/hmac-receipt-signer.js';
import { InMemoryCatalogRepository } from '../../../src/adapters/persistence/in-memory/in-memory-catalog-repository.js';
import { InMemoryAuditCheckRepository } from '../../../src/adapters/persistence/in-memory/in-memory-audit-check-repository.js';
import { InMemoryCheckoutRepository } from '../../../src/adapters/persistence/in-memory/in-memory-checkout-repository.js';
import { InMemoryReceiptRepository } from '../../../src/adapters/persistence/in-memory/in-memory-receipt-repository.js';
import { ReceiptQrService } from '../../../src/application/services/receipt-qr-service.js';
import { VerifyReceipt } from '../../../src/application/use-cases/verify-receipt/verify-receipt.js';

const issuedAt = new Date('2026-12-01T12:02:00.000Z');

describe('VerifyReceipt', () => {
  let clock: FixedClock;
  let qr: ReceiptQrService;
  let receipts: InMemoryReceiptRepository;
  let catalog: InMemoryCatalogRepository;
  let checkouts: InMemoryCheckoutRepository;
  let events: RecordingEventPublisher;
  let verify: VerifyReceipt;
  let receipt: Receipt;
  let scanCounter: number;

  /** Builds the use case with the given policy, so a test can count its decisions. */
  const build = (audit: AuditPolicy = new RiskBasedAuditPolicy(new ScriptedRandom([0.99]))): VerifyReceipt =>
    new VerifyReceipt({
      qr,
      receipts,
      checkouts,
      catalog,
      auditChecks: new InMemoryAuditCheckRepository(),
      // 0.99: never a spot check, so these tests assert the verdict, not the draw.
      audit,
      clock,
      events,
    });

  const issueFor = async (checkout: Checkout, store = DEMO_STORE): Promise<Receipt> => {
    await checkouts.save(checkout);
    const paid = checkout.status === 'paid' ? checkout : aPaidCheckout();
    const r = Receipt.issue({ id: receiptId(`r-${store}`), checkout: paid, now: issuedAt });
    if (!r.ok) throw new Error(r.error);
    await receipts.save(r.value.receipt);
    return r.value.receipt;
  };

  beforeEach(async () => {
    clock = new FixedClock(issuedAt);
    qr = new ReceiptQrService(new HmacReceiptSigner(new Map([['k1', 'secret']]), 'k1'));
    receipts = new InMemoryReceiptRepository();
    checkouts = new InMemoryCheckoutRepository();
    catalog = new InMemoryCatalogRepository();
    events = new RecordingEventPublisher();
    verify = build();
    // Every call to the helper is a different physical scan; a retry passes its own id.
    scanCounter = 0;
    receipt = await issueFor(aPaidCheckout());
  });

  const scan = (
    token = qr.issue(receipt, clock.now()).token,
    staffStoreIds: readonly StoreId[] = [DEMO_STORE],
    scanId = `scan-${(scanCounter += 1)}`,
  ) => verify.execute({ qrToken: token, staffStoreIds, scanId });

  it('valid: genuine, paid, same store, first scan → shows the purchase', async () => {
    clock.advance(5_000);
    const result = await scan();
    expect(result.verdict).toBe('valid');
    expect(result.receipt).toMatchObject({
      receiptId: 'r-store-demo',
      paymentReference: 'SPEI-TRACK-1',
      verificationCount: 1,
    });
    expect(result.receipt?.total.centavos).toBe(5_300);
    expect(result.receipt?.lines).toHaveLength(1);
    expect(events.events.map((e) => e.type)).toEqual(['ReceiptVerified']);
    expect((await receipts.findById(receipt.id))?.verificationCount).toBe(1);
  });

  it('marks a simulated purchase end to end for the staff screen (#397)', async () => {
    receipt = await issueFor(aPaidCheckout(undefined, { simulated: true }));
    clock.advance(5_000);
    const result = await scan();
    expect(result.verdict).toBe('valid');
    // The pass is valid; its details say no money moved so staff never read it as a real charge.
    expect(result.receipt?.simulated).toBe(true);
    expect((await receipts.findById(receipt.id))?.simulated).toBe(true);
  });
  it('draws the audit with the value of the goods, not the discounted charge (#330)', async () => {
    clock.advance(5_000);
    // A MXN 0.01 charge for MXN 53.00 of goods is still a high-value basket (#330, ADR-0024).
    // A session holds one active checkout, so this pass uses its own cart/session.
    const cart = Cart.open({
      id: cartId('cart-discounted'),
      storeId: DEMO_STORE,
      sessionId: sessionId('session-discounted'),
    });
    const withMilk = cart.addUnits(aUnitProduct(), 2);
    if (!withMilk.ok) throw new Error('setup');
    const locked = withMilk.value.lock();
    if (!locked.ok) throw new Error('setup');
    const opened = Checkout.open({
      id: checkoutId('co-discounted'),
      cart: locked.value,
      now: issuedAt,
      discounts: demoDiscount(Money.of(1)),
    });
    if (!opened.ok) throw new Error('setup');
    const requestId = paymentRequestId('pr-discounted');
    const requested = opened.value.markRequested(
      {
        id: requestId,
        expiresAt: new Date(issuedAt.getTime() + 60_000),
        channel: 'push',
        link: null,
        qrPayload: null,
      },
      issuedAt,
    );
    if (!requested.ok) throw new Error('setup');
    const paid = requested.value.checkout.confirmPayment(
      {
        paymentRequestId: requestId,
        amount: requested.value.checkout.amount,
        reference: null,
        paidAt: issuedAt,
      },
      issuedAt,
    );
    if (!paid.ok) throw new Error('setup');
    const issued = Receipt.issue({
      id: receiptId('r-discounted'),
      checkout: paid.value.checkout,
      now: issuedAt,
    });
    if (!issued.ok) throw new Error('setup');
    const discounted = issued.value.receipt;
    await checkouts.save(paid.value.checkout);
    await receipts.save(discounted);

    const auditTotals: Money[] = [];
    const policy: AuditPolicy = {
      decide: (input) => {
        auditTotals.push(input.total);
        return { check: true, reason: 'high-value' };
      },
    };
    const verifying = build(policy);
    const result = await verifying.execute({
      qrToken: qr.issue(discounted, clock.now()).token,
      staffStoreIds: [DEMO_STORE],
      scanId: 'scan-subtotal',
    });

    expect(result.verdict).toBe('valid');
    expect(result.receipt?.subtotal.centavos).toBe(5_300);
    expect(result.receipt?.total.centavos).toBe(1);
    expect(auditTotals.map((total) => total.centavos)).toEqual([5_300]);
  });

  it('already-verified: a second scan (shared screenshot) still shows details to compare', async () => {
    await scan();
    const second = await scan();
    expect(second.verdict).toBe('already-verified');
    expect(second.receipt?.verificationCount).toBe(2);
  });

  it('answers a retried scan with the same verdict and check without deciding again (#298)', async () => {
    clock.advance(5_000);
    const decide = vi.fn((): AuditDecision => ({ check: true, reason: 'high-value' }));
    const retrying = build({ decide });
    const token = qr.issue(receipt, clock.now()).token;
    const input = { qrToken: token, staffStoreIds: [DEMO_STORE], scanId: 'scan-retried' };

    const first = await retrying.execute(input);
    // The response was lost and staff tapped "Reintentar": same scanId, same body.
    const replay = await retrying.execute(input);

    expect(first.verdict).toBe('valid');
    expect(replay.verdict).toBe('valid');
    expect(replay.check).toEqual(first.check);
    expect(first.check).toEqual({ check: true, reason: 'high-value' });
    expect(decide).toHaveBeenCalledTimes(1);
    expect((await receipts.findById(receipt.id))?.verificationCount).toBe(1);
    expect((await receipts.findById(receipt.id))?.firstScan?.decision).toEqual(first.check);
  });

  it('returns exactly one valid when two scans of one pass race (#298)', async () => {
    clock.advance(5_000);
    const token = qr.issue(receipt, clock.now()).token;

    const [left, right] = await Promise.all([
      verify.execute({ qrToken: token, staffStoreIds: [DEMO_STORE], scanId: 'scan-left' }),
      verify.execute({ qrToken: token, staffStoreIds: [DEMO_STORE], scanId: 'scan-right' }),
    ]);

    expect([left.verdict, right.verdict].sort()).toEqual(['already-verified', 'valid']);
    const stored = await receipts.findById(receipt.id);
    expect(stored?.verificationCount).toBe(2);
    // The loser never overwrites the first scan the winner recorded.
    expect(['scan-left', 'scan-right']).toContain(stored?.firstScan?.scanId);
  });

  it('forged: token not signed by Al Tiro', async () => {
    const outsider = new ReceiptQrService(new HmacReceiptSigner(new Map([['k1', 'attacker']]), 'k1'));
    expect(await scan(outsider.issue(receipt, clock.now()).token)).toEqual({
      verdict: 'forged',
      receipt: null,
      check: null,
    });
    expect(await scan('AT1.random.junk')).toEqual({ verdict: 'forged', receipt: null, check: null });
  });

  it('stale-qr: an old rotating QR on a valid receipt is refused', async () => {
    const token = qr.issue(receipt, clock.now()).token;
    clock.advance(31_000);
    expect(await scan(token)).toEqual({ verdict: 'stale-qr', receipt: null, check: null });
  });

  it('other-store: no purchase details are disclosed', async () => {
    expect(await scan(undefined, [OTHER_STORE])).toEqual({
      verdict: 'other-store',
      receipt: null,
      check: null,
    });
    expect(events.events).toHaveLength(0);
  });

  it('not-found: genuine token for a receipt we do not have', async () => {
    const ghost = Receipt.issue({ id: receiptId('r-ghost'), checkout: aPaidCheckout(), now: issuedAt });
    if (!ghost.ok) throw new Error('setup');
    expect(await scan(qr.issue(ghost.value.receipt, clock.now()).token)).toEqual({
      verdict: 'not-found',
      receipt: null,
      check: null,
    });
  });

  it('not-paid: the checkout behind the receipt has no confirmed payment', async () => {
    // A paid checkout is terminal at the storage layer (#174), so the receipt points at a
    // different, unpaid checkout instead of downgrading the stored one.
    const awaiting = Checkout.restore({
      ...aRequestedCheckout().toSnapshot(),
      id: checkoutId('co-awaiting'),
      sessionId: sessionId('session-awaiting'),
    });
    await checkouts.save(awaiting);
    const unpaidReceipt = Receipt.restore({
      ...receipt.toSnapshot(),
      id: receiptId('r-awaiting'),
      checkoutId: awaiting.id,
    });
    await receipts.save(unpaidReceipt);

    expect(await scan(qr.issue(unpaidReceipt, clock.now()).token)).toEqual({
      verdict: 'not-paid',
      receipt: null,
      check: null,
    });
  });

  it('expired: genuine receipt scanned right at the end of its exit window', async () => {
    clock.advance(30 * 60 * 1000 - 5_000);
    const token = qr.issue(receipt, clock.now()).token;
    clock.advance(5_000);
    const result = await scan(token);
    expect(result.verdict).toBe('expired');
    expect(result.receipt?.verificationCount).toBe(0);
  });

  it('expired: a fresh QR on an expired receipt is not reported as a screenshot (#299)', async () => {
    clock.advance(31 * 60 * 1000);
    const result = await scan();
    expect(result.verdict).toBe('expired');
    expect(result.receipt?.verificationCount).toBe(0);
    expect(events.events.map((e) => e.type)).toEqual(['ReceiptVerified']);
  });
});
