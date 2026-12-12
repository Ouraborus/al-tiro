import {
  Checkout,
  Receipt,
  checkoutId,
  merchantId,
  paymentRequestId,
  receiptId,
  sessionId,
} from '@al-tiro/domain';
import type { ReceiptSnapshot } from '@al-tiro/domain';
import { DEMO_STORE, FixedClock, aPaidCheckout, aRequestedCheckout } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { StoreDirectory } from '../../../src/application/ports/store-directory.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import {
  BUYER_PURCHASES_PAGE_SIZE,
  ListBuyerPurchases,
} from '../../../src/application/use-cases/shopping/list-buyer-purchases.js';
import { ReadBuyerPurchase } from '../../../src/application/use-cases/shopping/read-buyer-purchase.js';

const NOW = new Date('2026-12-02T12:00:00.000Z');
const BUYER = merchantId('buyer-1');
const OTHER_BUYER = merchantId('buyer-2');

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(`expected ok, got ${result.error}`);
  return result.value;
};

const at = (minutes: number): Date => new Date(NOW.getTime() + minutes * 60_000);

describe('buyer purchase history use cases (#342)', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let list: ListBuyerPurchases;
  let read: ReadBuyerPurchase;

  /** The store directory the shopping flow consumes; `demo` is the only store in these tests. */
  const stores: StoreDirectory = {
    findByEntryCode: async () => null,
    findById: async (id) =>
      id === DEMO_STORE
        ? {
            id,
            name: 'Súper Al Tiro Demo',
            entryCode: 'demo',
            scaleLabels: 'weight',
            paymentMode: 'demo',
            suspended: false,
          }
        : null,
  };

  beforeEach(() => {
    repos = inMemoryRepositories();
    clock = new FixedClock(NOW);
    list = new ListBuyerPurchases({
      checkouts: repos.checkouts,
      stores,
      receipts: repos.receipts,
      clock,
    });
    read = new ReadBuyerPurchase({
      checkouts: repos.checkouts,
      stores,
      receipts: repos.receipts,
      clock,
    });
  });

  /** A paid checkout of `buyer`, dated `minutes` after NOW, saved under its own session. */
  const paidCheckoutOf = async (
    id: string,
    options: { buyer?: typeof BUYER | null; minutes?: number } = {},
  ): Promise<Checkout> => {
    const base = aPaidCheckout(at(options.minutes ?? 0)).toSnapshot();
    const checkout = Checkout.restore({
      ...base,
      id: checkoutId(id),
      sessionId: sessionId(`session-${id}`),
      // Every builder reuses PAYMENT_REQUEST: the column is unique, so each row needs its own.
      paymentRequest: base.paymentRequest && {
        ...base.paymentRequest,
        id: paymentRequestId(`pr-${id}`),
      },
      buyerAccountId: options.buyer === undefined ? BUYER : options.buyer,
    });
    const saved = await repos.checkouts.save(checkout);
    if (!saved.saved) throw new Error(`fixture: ${saved.refusal}`);
    return checkout;
  };

  const receiptOf = async (checkout: Checkout, overrides: Partial<ReceiptSnapshot> = {}): Promise<void> => {
    const issued = Receipt.issue({ id: receiptId(`r-${checkout.id}`), checkout, now: NOW });
    if (!issued.ok) throw new Error(`fixture: ${issued.error}`);
    await repos.receipts.save(Receipt.restore({ ...issued.value.receipt.toSnapshot(), ...overrides }));
  };

  it('pages a buyer purchases 20 at a time, newest first, with the last paidAt as cursor', async () => {
    for (let index = 0; index < BUYER_PURCHASES_PAGE_SIZE + 1; index += 1) {
      await paidCheckoutOf(`co-${index}`, { minutes: index });
    }

    const page = unwrap(await list.execute(BUYER));
    expect(page.purchases).toHaveLength(BUYER_PURCHASES_PAGE_SIZE);
    expect(page.purchases[0]?.paidAt).toEqual(at(BUYER_PURCHASES_PAGE_SIZE));
    expect(page.purchases.at(-1)?.paidAt).toEqual(at(1));
    expect(page.nextCursor).toBe(at(1).toISOString());

    const next = unwrap(await list.execute(BUYER, new Date(page.nextCursor ?? '')));
    expect(next.purchases.map((purchase) => purchase.checkoutId)).toEqual(['co-0']);
    expect(next.nextCursor).toBeNull();
  });

  it('summarises each purchase with the store name, total, item count and receipt status', async () => {
    const checkout = await paidCheckoutOf('co-summary');
    await receiptOf(checkout);

    const { purchases } = unwrap(await list.execute(BUYER));
    expect(purchases).toEqual([
      {
        checkoutId: 'co-summary',
        storeName: 'Súper Al Tiro Demo',
        paidAt: at(0),
        totalCentavos: checkout.amount.centavos,
        itemCount: checkout.itemCount,
        receiptStatus: 'valid',
        simulated: false,
      },
    ]);
    expect(checkout.itemCount).toBe(2);
  });

  it('classifies the receipt status from the exit-window state', async () => {
    const valid = await paidCheckoutOf('co-valid');
    await receiptOf(valid);
    const used = await paidCheckoutOf('co-used', { minutes: 1 });
    await receiptOf(used, { verificationCount: 1, firstVerifiedAt: NOW });
    const expired = await paidCheckoutOf('co-expired', { minutes: 2 });
    await receiptOf(expired, { expiresAt: new Date(NOW.getTime() - 1_000) });
    // A paid checkout whose receipt is already gone has no usable exit pass either.
    await paidCheckoutOf('co-missing-receipt', { minutes: 3 });

    const statuses = unwrap(await list.execute(BUYER)).purchases.map((purchase) => [
      purchase.checkoutId,
      purchase.receiptStatus,
    ]);
    expect(statuses).toEqual([
      ['co-missing-receipt', 'expired'],
      ['co-expired', 'expired'],
      ['co-used', 'used'],
      ['co-valid', 'valid'],
    ]);
  });

  it('reads the detail with the basket lines of the purchase', async () => {
    const checkout = await paidCheckoutOf('co-detail');
    await receiptOf(checkout);

    const detail = unwrap(await read.execute(BUYER, checkoutId('co-detail')));
    expect(detail).toMatchObject({
      checkoutId: 'co-detail',
      storeName: 'Súper Al Tiro Demo',
      paidAt: at(0),
      totalCentavos: checkout.amount.centavos,
      itemCount: 2,
      receiptStatus: 'valid',
    });
    expect(detail.lines).toEqual(checkout.lines);
    expect(detail.lines.map((line) => line.name)).toEqual(['Leche entera 1 L']);
  });

  it("hides another buyer's checkout and every checkout that is not a paid purchase", async () => {
    const checkout = await paidCheckoutOf('co-owned');
    await receiptOf(checkout);
    await paidCheckoutOf('co-abandoned', { buyer: null, minutes: 1 });
    const requestedBase = aRequestedCheckout(at(2)).toSnapshot();
    await repos.checkouts.save(
      Checkout.restore({
        ...requestedBase,
        id: checkoutId('co-requested'),
        sessionId: sessionId('session-co-requested'),
        buyerAccountId: BUYER,
      }),
    );

    // Someone else's checkout answers exactly like an unknown one: no existence leak.
    expect(await read.execute(OTHER_BUYER, checkoutId('co-owned'))).toEqual({
      ok: false,
      error: 'not-found',
    });
    for (const id of ['co-abandoned', 'co-requested', 'co-unknown']) {
      expect(await read.execute(BUYER, checkoutId(id))).toEqual({ ok: false, error: 'not-found' });
    }
    // Anonymous purchases never appear in anyone's list.
    expect((unwrap(await list.execute(OTHER_BUYER)).purchases ?? []).length).toBe(0);
  });
});
