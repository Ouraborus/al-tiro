import {
  Checkout,
  Money,
  Receipt,
  Store,
  checkoutId,
  merchantId,
  paymentRequestId,
  receiptId,
  storeId,
  type InvoicingSetup,
  type MexicanTimeZone,
  type StoreId,
} from '@al-tiro/domain';
import { aPaidCheckout } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { GetMerchantMetrics } from '../../../src/application/use-cases/metrics/get-merchant-metrics.js';

const OWNER = merchantId('merchant-owner');
const OWNED_STORE = storeId('store-owned');
const OTHER_MERCHANT = merchantId('merchant-other');
const LOCAL_DAY = {
  from: new Date('2026-12-02T06:00:00.000Z'),
  to: new Date('2026-12-03T06:00:00.000Z'),
};

/** The store's invoicing profile, which carries the zone global periods and metrics follow. */
const invoicingIn = (timeZone: MexicanTimeZone): InvoicingSetup => ({
  issuer: {
    rfc: 'EKU9003173C9',
    name: 'ESCUELA KEMPER URGATE',
    regime: '601',
    postalCode: '42501',
  },
  mode: 'al-tiro',
  certificate: null,
  timeZone,
  updatedAt: new Date(0),
});

/** A store owned by a merchant, with the starting snapshot the domain expects. */
const anOwnedStore = (id: StoreId, owner = OWNER) => ({
  id,
  name: 'Abarrotes de Katia',
  branch: null,
  entryCode: 'katia',
  paymentMode: 'demo' as const,
  createdAt: new Date(0),
  merchantId: owner,
  invoicing: null,
});

const checkoutWith = (id: string, paidAt: Date, amount: number, store = OWNED_STORE, simulated = false) => {
  const base = aPaidCheckout(paidAt, { simulated }).toSnapshot();
  const requestId = paymentRequestId(`pr-${id}`);
  return Checkout.restore({
    ...base,
    id: checkoutId(id),
    storeId: store,
    amount: Money.of(amount),
    paymentRequest: base.paymentRequest ? { ...base.paymentRequest, id: requestId } : null,
    payment: base.payment ? { ...base.payment, paymentRequestId: requestId } : null,
  });
};

const receiptWith = (checkout: Checkout, id: string, issuedAt: Date): Receipt => {
  const issued = Receipt.issue({ id: receiptId(id), checkout, now: issuedAt });
  if (!issued.ok) throw new Error(issued.error);
  return issued.value.receipt;
};

describe('GetMerchantMetrics', () => {
  let repos: Repositories;
  let metrics: GetMerchantMetrics;
  const read = (input: Partial<{ storeId: StoreId; from: Date; to: Date }> = {}) =>
    metrics.execute({
      merchantId: OWNER,
      storeId: input.storeId ?? OWNED_STORE,
      from: input.from ?? LOCAL_DAY.from,
      to: input.to ?? LOCAL_DAY.to,
    });

  beforeEach(async () => {
    repos = inMemoryRepositories();
    await repos.stores.save(Store.restore(anOwnedStore(OWNED_STORE)));
    metrics = new GetMerchantMetrics({ stores: repos.stores, metrics: repos.metrics });
  });

  const seedSale = async (id: string, at: Date, amount: number) => {
    const checkout = checkoutWith(id, at, amount);
    await repos.receipts.save(receiptWith(checkout, `re-${id}`, at));
  };

  it('answers zeros and an empty hour series for a store without sales', async () => {
    const result = await read();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toMatchObject({
      storeId: OWNED_STORE,
      storeName: 'Abarrotes de Katia',
      timezone: 'America/Mexico_City',
      salesCentavos: 0,
      transactions: 0,
      averageTicketCentavos: 0,
      checkRate: 0,
      checks: { total: 0, matched: 0, mismatch: 0 },
    });
    expect(result.value.byHour).toHaveLength(24);
    expect(result.value.byHour.every((bucket) => bucket.transactions === 0)).toBe(true);
  });

  it("buckets the hours and echoes the zone of the store's invoicing profile (#153)", async () => {
    await repos.stores.save(
      Store.restore({ ...anOwnedStore(OWNED_STORE), invoicing: invoicingIn('America/Cancun') }),
    );
    // 2026-12-03T05:30Z is 00:30 on Dec 3 in Cancún (UTC−5), not 23:30 on Dec 2 in Mexico City.
    await seedSale('cancun', new Date('2026-12-03T05:30:00.000Z'), 5_300);
    const result = await read({
      from: new Date('2026-12-02T00:00:00.000Z'),
      to: new Date('2026-12-04T00:00:00.000Z'),
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.timezone).toBe('America/Cancun');
    expect(result.value.byHour[0]).toEqual({ hour: 0, transactions: 1, salesCentavos: 5_300 });
    expect(result.value.byHour[23]?.transactions).toBe(0);
  });

  it('rounds the average ticket and turns the check ratio into an integer percentage', async () => {
    await seedSale('a', new Date('2026-12-02T18:00:00.000Z'), 1_001);
    await seedSale('b', new Date('2026-12-02T18:05:00.000Z'), 1_000);
    await seedSale('c', new Date('2026-12-02T18:10:00.000Z'), 1_000);
    await repos.auditChecks.upsert({
      id: 'check-1',
      storeId: OWNED_STORE,
      receiptId: 're-a',
      outcome: 'matched',
      totalCentavos: 5_300,
      checkedAt: new Date('2026-12-02T19:00:00.000Z'),
    });

    const result = await read();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.salesCentavos).toBe(3_001);
    expect(result.value.transactions).toBe(3);
    expect(result.value.averageTicketCentavos).toBe(1_000); // 1000.33 → nearest centavo
    expect(result.value.checks).toEqual({ total: 1, matched: 1, mismatch: 0 });
    expect(result.value.checkRate).toBe(33); // 1 ÷ 3, integer percent
  });

  it('a demo store keeps counting its simulated payments as its sales (#397)', async () => {
    // The store's payment mode is demo: everything it sells is simulated, and its dashboard must
    // keep today's numbers (the seller-lifecycle demo path depends on it).
    const simulatedCheckout = checkoutWith(
      'demo-sim',
      new Date('2026-12-02T18:00:00.000Z'),
      1,
      OWNED_STORE,
      true,
    );
    await repos.receipts.save(
      receiptWith(simulatedCheckout, 're-demo-sim', new Date('2026-12-02T18:00:00.000Z')),
    );

    const result = await read();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.salesCentavos).toBe(1);
    expect(result.value.transactions).toBe(1);
    expect(result.value.byHour[12]).toEqual({ hour: 12, transactions: 1, salesCentavos: 1 });
    // Still exposed separately, so the screen can say the payment was simulated.
    expect(result.value.simulatedSalesCentavos).toBe(1);
    expect(result.value.simulatedTransactions).toBe(1);
  });
  it('counts one check per receipt, so repeated taps cannot push the rate past 100 (#307)', async () => {
    await seedSale('a', new Date('2026-12-02T18:00:00.000Z'), 5_300);
    await seedSale('b', new Date('2026-12-02T18:05:00.000Z'), 5_300);
    // Five taps on the same receipt: one row, so the rate is 1 ÷ 2 and never needs the clamp.
    for (let tap = 0; tap < 5; tap += 1) {
      await repos.auditChecks.upsert({
        id: `check-${tap}`,
        storeId: OWNED_STORE,
        receiptId: 're-a',
        outcome: 'matched',
        totalCentavos: 5_300,
        checkedAt: new Date('2026-12-02T19:00:00.000Z'),
      });
    }
    const result = await read();
    expect(result.ok && result.value.checks).toEqual({ total: 1, matched: 1, mismatch: 0 });
    expect(result.ok && result.value.checkRate).toBe(50);
  });

  it('keeps simulated payments out of every real number of a live store (#397)', async () => {
    await repos.stores.save(Store.restore({ ...anOwnedStore(OWNED_STORE), paymentMode: 'live' }));
    await seedSale('real', new Date('2026-12-02T18:00:00.000Z'), 5_300);
    const simulatedCheckout = checkoutWith('sim', new Date('2026-12-02T18:05:00.000Z'), 1, OWNED_STORE, true);
    await repos.receipts.save(receiptWith(simulatedCheckout, 're-sim', new Date('2026-12-02T18:05:00.000Z')));
    // An exit check of the simulated pass is not real-sale evidence either.
    await repos.auditChecks.upsert({
      id: 'check-sim',
      storeId: OWNED_STORE,
      receiptId: 're-sim',
      outcome: 'matched',
      totalCentavos: 1,
      checkedAt: new Date('2026-12-02T18:10:00.000Z'),
    });

    const result = await read();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    // Real money and counts only: the simulated 1 centavo never enters sales or transactions.
    expect(result.value.salesCentavos).toBe(5_300);
    expect(result.value.transactions).toBe(1);
    expect(result.value.averageTicketCentavos).toBe(5_300);
    expect(result.value.simulatedSalesCentavos).toBe(1);
    expect(result.value.simulatedTransactions).toBe(1);
    expect(result.value.byHour[12]).toEqual({ hour: 12, transactions: 1, salesCentavos: 5_300 });
    expect(result.value.checks).toEqual({ total: 0, matched: 0, mismatch: 0 });
  });
  it("answers store-not-found for another merchant's store and for an unknown one", async () => {
    const otherStore = storeId('store-other');
    await repos.stores.save(Store.restore(anOwnedStore(otherStore, OTHER_MERCHANT)));
    expect(await read({ storeId: otherStore })).toEqual({ ok: false, error: 'store-not-found' });
    expect(await read({ storeId: storeId('store-missing') })).toEqual({
      ok: false,
      error: 'store-not-found',
    });
  });

  it('rejects an inverted window and a window longer than the receipt retention', async () => {
    expect(await read({ from: LOCAL_DAY.to, to: LOCAL_DAY.from })).toEqual({
      ok: false,
      error: 'validation-failed',
    });
    expect(await read({ from: new Date('2024-01-01T00:00:00.000Z') })).toEqual({
      ok: false,
      error: 'validation-failed',
    });
  });
});
