import { Merchant, Store, merchantId, storeId } from '@al-tiro/domain';
import { FixedClock } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../adapters/persistence/in-memory/in-memory-repositories.js';
import type { PasswordHasher } from '../../application/ports/password-hasher.js';
import { DEMO_STORE } from '../demo-store.js';
import {
  DEMO_ACCOUNTS,
  DEMO_MERCHANT_EMAIL,
  DEMO_MERCHANT_ID,
  DEMO_MERCHANT_NAME,
  DEMO_SALES_STORE_ID,
  demoLocalInstant,
  demoSaleCheckoutId,
  demoSaleReceiptId,
  plannedDemoSales,
  seedDemoSales,
} from './demo-sales.js';

/** The published demo password is hashed by the real adapter in production; the shape is enough. */
const passwords: PasswordHasher = {
  hash: async () => ({ hash: 'demo-hash', salt: 'demo-salt' }),
  verify: async () => true,
};

const NOW = '2026-12-04T18:00:00.000Z';
const clock = new FixedClock(NOW);
const clockNow = clock.now();
const DAY_MS = 24 * 60 * 60 * 1000;

/** The seeded `store-demo` fixture the boot writes before the sales seed runs. */
const fixtureStore = (overrides: { merchantId?: string; paymentMode?: 'demo' | 'live' } = {}) =>
  Store.restore({
    id: DEMO_STORE.id,
    name: DEMO_STORE.name,
    branch: null,
    entryCode: DEMO_STORE.entryCode,
    paymentMode: overrides.paymentMode ?? 'demo',
    createdAt: new Date(0),
    ...(overrides.merchantId === undefined ? {} : { merchantId: merchantId(overrides.merchantId) }),
  });

const seedDeps = (repos: ReturnType<typeof inMemoryRepositories>) => ({ repos, passwords, clock });

const metricsWindow = () => ({
  from: demoLocalInstant(clockNow, 6, 0, 0),
  to: new Date(demoLocalInstant(clockNow, 0, 0, 0).getTime() + DAY_MS),
});

describe('demo sales seed (#108)', () => {
  it('creates the published demo merchant and links it to the fictional store', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());

    const result = await seedDemoSales(seedDeps(repos));

    expect(result.skipped).toBeNull();
    expect(result.merchantId).toBe(DEMO_MERCHANT_ID);
    const merchant = await repos.merchants.findById(DEMO_MERCHANT_ID);
    expect(merchant?.email).toBe(DEMO_MERCHANT_EMAIL);
    expect(merchant?.name).toBe(DEMO_MERCHANT_NAME);
    const store = await repos.stores.findById(DEMO_SALES_STORE_ID);
    expect(store?.merchantId).toBe(DEMO_MERCHANT_ID);
    expect(store?.paymentMode).toBe('demo');
    expect(store?.paymentAccount).toBeNull();
    expect(store?.hasDemoData).toBe(true);
  });

  it('writes a deterministic week whose receipts equal the paid checkouts', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());
    const sales = plannedDemoSales(clockNow);

    const result = await seedDemoSales(seedDeps(repos));

    expect(result.receipts).toBe(sales.length);
    expect(result.checks).toBe(7);
    const { from, to } = metricsWindow();
    let receiptsCentavos = 0;
    let checkoutsCentavos = 0;
    for (const sale of sales) {
      const checkout = await repos.checkouts.findById(demoSaleCheckoutId(sale.index));
      const receipt = await repos.receipts.findById(demoSaleReceiptId(sale.index));
      expect(checkout?.status, `checkout ${sale.index}`).toBe('paid');
      expect(checkout?.payment?.paidAt).toEqual(sale.paidAt);
      expect(checkout?.amount.centavos).toBe(sale.totalCentavos);
      expect(receipt?.checkoutId).toBe(checkout?.id);
      expect(receipt?.total.centavos).toBe(sale.totalCentavos);
      // The whole week sits inside the local 7-day window `/panel` opens by default.
      expect(sale.paidAt.getTime()).toBeGreaterThanOrEqual(from.getTime());
      expect(sale.paidAt.getTime()).toBeLessThan(to.getTime());
      receiptsCentavos += receipt?.total.centavos ?? 0;
      checkoutsCentavos += checkout?.amount.centavos ?? 0;
    }
    // The #35 consistency invariant, now for seeded data too.
    expect(receiptsCentavos).toBe(checkoutsCentavos);

    const sample = await repos.metrics.read(DEMO_SALES_STORE_ID, { from, to }, 'America/Mexico_City');
    expect(sample.transactions).toBe(sales.length);
    expect(sample.salesCentavos).toBe(receiptsCentavos);
    expect(sample.checks).toEqual({ total: 7, matched: 5, mismatch: 2 });
    expect(sample.byHour.reduce((sum, bucket) => sum + bucket.transactions, 0)).toBe(sales.length);
  });

  it('is deterministic: the same clock produces the same week', () => {
    expect(plannedDemoSales(new Date(NOW))).toEqual(plannedDemoSales(new Date(NOW)));
    const local = plannedDemoSales(new Date(NOW))[0];
    // 6 local days before 2026-12-04 12:00 is 2026-11-28 09:10 in America/Mexico_City.
    expect(local?.paidAt.toISOString()).toBe('2026-11-28T15:10:00.000Z');
  });

  it('creates the buyer, reviewer and admin demonstrations with their stored roles', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());

    await seedDemoSales(seedDeps(repos));

    // One account per role, each with the store scope its role requires (only the reviewer has one).
    for (const account of DEMO_ACCOUNTS) {
      const stored = await repos.merchants.findById(account.id);
      expect(stored?.role, account.email).toBe(account.role);
      expect(stored?.email, account.email).toBe(account.email);
      expect(stored?.storeId, account.email).toBe(account.storeId ?? null);
    }
    expect((await repos.merchants.findById(DEMO_MERCHANT_ID))?.role).toBe('seller');
    expect(await repos.merchants.findByEmail(DEMO_MERCHANT_EMAIL)).not.toBeNull();
  });

  it('writes the demo accounts once: a second run leaves every account untouched', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());
    await seedDemoSales(seedDeps(repos));
    const before = (await repos.merchants.list()).map((merchant) => merchant.toSnapshot());

    const second = await seedDemoSales(seedDeps(repos));

    expect(second.skipped).toBe('already-seeded');
    expect(second.receipts).toBe(0);
    // Idempotent by id: the same rows, not a second copy per account.
    expect((await repos.merchants.list()).map((merchant) => merchant.toSnapshot())).toEqual(before);
    expect(await repos.merchants.list()).toHaveLength(DEMO_ACCOUNTS.length);
  });

  it('never overwrites an existing account that already uses a demo email', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());
    const buyerDemo = DEMO_ACCOUNTS.find((account) => account.role === 'buyer');
    if (!buyerDemo) throw new Error('fixture: the seed has no buyer account');
    // A real person signed up first with the address the seed would publish: leave it alone.
    const realAccount = Merchant.register({
      id: merchantId('merchant-real'),
      name: 'Cuenta real',
      email: buyerDemo.email,
      password: { hash: 'real-hash', salt: 'real-salt' },
      role: 'seller',
      now: clockNow,
    });
    if (!realAccount.ok) throw new Error('fixture');
    await repos.merchants.save(realAccount.value);
    const before = realAccount.value.toSnapshot();

    const result = await seedDemoSales(seedDeps(repos));

    // The sales seed itself still runs: only the colliding account is skipped.
    expect(result.skipped).toBeNull();
    expect(await repos.merchants.findById(buyerDemo.id)).toBeNull();
    const stored = await repos.merchants.findByEmail(buyerDemo.email);
    expect(stored?.id).toBe('merchant-real');
    expect(stored?.toSnapshot()).toEqual(before);
  });

  it('is idempotent: a second boot writes nothing twice', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());
    await seedDemoSales(seedDeps(repos));
    const first = await repos.metrics.read(DEMO_SALES_STORE_ID, metricsWindow(), 'America/Mexico_City');

    const second = await seedDemoSales(seedDeps(repos));
    expect(second.skipped).toBe('already-seeded');
    expect(second.receipts).toBe(0);
    expect(second.checks).toBe(0);
    expect(await repos.metrics.read(DEMO_SALES_STORE_ID, metricsWindow(), 'America/Mexico_City')).toEqual(
      first,
    );
  });

  it('never touches a store created by a real merchant', async () => {
    const repos = inMemoryRepositories();
    const realStore = Store.restore({
      id: storeId('store-real'),
      name: 'Abarrotes de una persona real',
      branch: null,
      entryCode: 'real',
      paymentMode: 'live',
      createdAt: new Date(0),
      merchantId: merchantId('merchant-real'),
    });
    await repos.stores.save(fixtureStore());
    await repos.stores.save(realStore);
    const before = (await repos.stores.findById(realStore.id))?.toSnapshot();

    await seedDemoSales(seedDeps(repos));

    expect((await repos.stores.findById(realStore.id))?.toSnapshot()).toEqual(before);
    expect((await repos.stores.findById(realStore.id))?.hasDemoData).toBe(false);
    const sample = await repos.metrics.read(realStore.id, metricsWindow(), 'America/Mexico_City');
    expect(sample.transactions).toBe(0);
    expect(sample.checks.total).toBe(0);
  });

  it('refuses to take over a demo store that belongs to another merchant', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore({ merchantId: 'merchant-real' }));

    const result = await seedDemoSales(seedDeps(repos));

    expect(result.skipped).toBe('store-owned');
    expect(await repos.merchants.findById(DEMO_MERCHANT_ID)).toBeNull();
    expect((await repos.stores.findById(DEMO_SALES_STORE_ID))?.hasDemoData).toBe(false);
  });

  it('refuses to overwrite a real account that already uses the published email', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());
    // A real merchant signed up with the published address first: never overwrite it.
    const realAccount = Merchant.register({
      id: merchantId('merchant-real'),
      name: 'Cuenta real',
      email: DEMO_MERCHANT_EMAIL,
      password: { hash: 'real-hash', salt: 'real-salt' },
      now: clockNow,
    });
    if (!realAccount.ok) throw new Error('fixture');
    await repos.merchants.save(realAccount.value);

    const result = await seedDemoSales(seedDeps(repos));

    expect(result.skipped).toBe('email-taken');
    expect((await repos.stores.findById(DEMO_SALES_STORE_ID))?.merchantId).toBeNull();
    expect(
      (await repos.metrics.read(DEMO_SALES_STORE_ID, metricsWindow(), 'America/Mexico_City')).transactions,
    ).toBe(0);
  });
});
