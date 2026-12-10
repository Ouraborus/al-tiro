import { Merchant, Store, merchantId, storeId } from '@al-tiro/domain';
import { FixedClock } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import type { InMemoryAuditCheckRepository } from '../../adapters/persistence/in-memory/in-memory-audit-check-repository.js';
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
  plannedDemoSales,
  seedDemoSales,
} from './demo-sales.js';

/** The published demo password is hashed by the real adapter in production; the shape is enough. */
const passwords: PasswordHasher = {
  hash: async () => ({ hash: 'demo-hash', salt: 'demo-salt' }),
  verify: async () => true,
};

/** Friday 2026-12-04, 18:00 UTC = 12:00 in America/Mexico_City. */
const NOW = '2026-12-04T18:00:00.000Z';
const DAY_MS = 24 * 60 * 60 * 1000;
/** 2026-12-04, 08:00 local. */
const MORNING = '2026-12-04T14:00:00.000Z';
/** 2026-12-04, 20:00 local (the last demonstration sale of the day is 19:15). */
const EVENING = '2026-12-05T02:00:00.000Z';
/** Eight local days after `NOW`: the demo database outlived its first seeded week. */
const EIGHT_DAYS_LATER = new Date(new Date(NOW).getTime() + 8 * DAY_MS).toISOString();

const clock = new FixedClock(NOW);
const clockNow = clock.now();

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

// Local development and E2E (`ADAPTERS=fake`) seed the demo admin too; a deployment never does
// (#359, covered below).
const seedDeps = (repos: ReturnType<typeof inMemoryRepositories>, fixedClock: FixedClock = clock) => ({
  repos,
  passwords,
  clock: fixedClock,
  includeAdmin: true,
});

/** The seven local days `/panel` opens by default, counted exactly as the metrics query does. */
const metricsWindow = (now: Date) => ({
  from: demoLocalInstant(now, 6, 0, 0),
  to: new Date(demoLocalInstant(now, 0, 0, 0).getTime() + DAY_MS),
});

/** Every seeded row, independent of the window, to prove nothing is dated in the future. */
const seededReceipts = (repos: ReturnType<typeof inMemoryRepositories>) =>
  repos.receipts.listIssuedBetween(DEMO_SALES_STORE_ID, new Date(0), new Date('2100-01-01T00:00:00.000Z'));

const seededChecks = (repos: ReturnType<typeof inMemoryRepositories>) =>
  (repos.auditChecks as InMemoryAuditCheckRepository).all();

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

    // Six past days plus the last slot of "today" that was due before noon: never the future.
    expect(sales).toHaveLength(25);
    expect(result.receipts).toBe(sales.length);
    expect(result.checks).toBe(6);
    const { from, to } = metricsWindow(clockNow);
    const receipts = await repos.receipts.listIssuedBetween(DEMO_SALES_STORE_ID, from, to);
    expect(receipts).toHaveLength(sales.length);
    let receiptsCentavos = 0;
    let checkoutsCentavos = 0;
    for (const receipt of receipts) {
      // The id is keyed by the sale's local calendar date plus its slot (#293), so a rerun can
      // find it and a week can roll without colliding with the previous one.
      expect(receipt.id).toMatch(/^demo-sales-\d{4}-\d{2}-\d{2}-\d-receipt$/);
      expect(receipt.issuedAt.getTime()).toBeLessThanOrEqual(clockNow.getTime());
      const checkout = await repos.checkouts.findById(receipt.checkoutId);
      expect(checkout?.status).toBe('paid');
      expect(checkout?.payment?.paidAt).toEqual(receipt.issuedAt);
      expect(checkout?.amount.centavos).toBe(receipt.total.centavos);
      receiptsCentavos += receipt.total.centavos;
      checkoutsCentavos += checkout?.amount.centavos ?? 0;
    }
    expect(new Set(receipts.map((receipt) => String(receipt.id))).size).toBe(receipts.length);
    // The #35 consistency invariant, now for seeded data too.
    expect(receiptsCentavos).toBe(checkoutsCentavos);

    const sample = await repos.metrics.read(DEMO_SALES_STORE_ID, { from, to }, 'America/Mexico_City');
    expect(sample.transactions).toBe(sales.length);
    expect(sample.salesCentavos).toBe(receiptsCentavos);
    expect(sample.checks).toEqual({ total: 6, matched: 4, mismatch: 2 });
    expect(sample.byHour.reduce((sum, bucket) => sum + bucket.transactions, 0)).toBe(sales.length);
  });

  it('never seeds a receipt or an exit check dated after the injected clock', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());
    const morning = new FixedClock(MORNING);

    const result = await seedDemoSales(seedDeps(repos, morning));

    expect(result.receipts).toBe(24);
    expect(await seededReceipts(repos)).toHaveLength(24);
    for (const receipt of await seededReceipts(repos)) {
      expect(receipt.issuedAt.getTime()).toBeLessThanOrEqual(morning.now().getTime());
    }
    for (const check of seededChecks(repos)) {
      expect(check.checkedAt.getTime()).toBeLessThanOrEqual(morning.now().getTime());
    }
  });

  it('adds the remaining sales of "today" once their time has passed', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());
    const day = new FixedClock(MORNING);
    await seedDemoSales(seedDeps(repos, day));
    expect(plannedDemoSales(day.now())).toHaveLength(24);

    // The store stays open: the same day, after all four demonstration hours.
    day.advance(new Date(EVENING).getTime() - day.now().getTime());
    const later = await seedDemoSales(seedDeps(repos, day));

    expect(later.receipts).toBe(4);
    expect(later.checks).toBe(1);
    const { from, to } = metricsWindow(day.now());
    const sample = await repos.metrics.read(DEMO_SALES_STORE_ID, { from, to }, 'America/Mexico_City');
    expect(sample.transactions).toBe(28);
    expect(sample.checks).toEqual({ total: 7, matched: 5, mismatch: 2 });
    for (const receipt of await seededReceipts(repos)) {
      expect(receipt.issuedAt.getTime()).toBeLessThanOrEqual(day.now().getTime());
    }
  });

  it('keeps a full labelled week eight days later, without a redeploy', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());
    const first = await seedDemoSales(seedDeps(repos));
    const firstWeek = await repos.metrics.read(
      DEMO_SALES_STORE_ID,
      metricsWindow(clockNow),
      'America/Mexico_City',
    );
    expect(first.receipts).toBe(25);
    expect(firstWeek.transactions).toBe(25);

    // The public demo database survives more than the first week (Render disk, ADR-0007).
    const later = new FixedClock(EIGHT_DAYS_LATER);
    const second = await seedDemoSales(seedDeps(repos, later));

    expect(second.receipts).toBe(25);
    const { from, to } = metricsWindow(later.now());
    const week = await repos.metrics.read(DEMO_SALES_STORE_ID, { from, to }, 'America/Mexico_City');
    expect(week.transactions).toBe(firstWeek.transactions);
    expect(week.checks.total).toBe(firstWeek.checks.total);
    expect(week.salesCentavos).toBeGreaterThan(0);
    // The old rows stay; only the current window is what a judge sees.
    expect(await seededReceipts(repos)).toHaveLength(50);
    const nextWeek = await repos.receipts.listIssuedBetween(DEMO_SALES_STORE_ID, from, to);
    expect(nextWeek).toHaveLength(25);
    // New ids are the new dates, so a rerun never mistakes them for the frozen week of #108.
    expect(nextWeek.every((receipt) => String(receipt.id).includes('2026-12-'))).toBe(true);
    for (const receipt of nextWeek) {
      expect(receipt.issuedAt.getTime()).toBeLessThanOrEqual(later.now().getTime());
    }
  });

  it('is idempotent: a second run at the same instant inserts nothing', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());
    await seedDemoSales(seedDeps(repos));
    const first = await repos.metrics.read(
      DEMO_SALES_STORE_ID,
      metricsWindow(clockNow),
      'America/Mexico_City',
    );
    const receiptsBefore = await seededReceipts(repos);
    const checksBefore = seededChecks(repos).length;

    const second = await seedDemoSales(seedDeps(repos));

    expect(second.skipped).toBeNull();
    expect(second.receipts).toBe(0);
    expect(second.checks).toBe(0);
    expect(await seededReceipts(repos)).toHaveLength(receiptsBefore.length);
    expect(seededChecks(repos)).toHaveLength(checksBefore);
    expect(
      await repos.metrics.read(DEMO_SALES_STORE_ID, metricsWindow(clockNow), 'America/Mexico_City'),
    ).toEqual(first);
  });

  it('is deterministic: the same clock produces the same week', () => {
    expect(plannedDemoSales(new Date(NOW))).toEqual(plannedDemoSales(new Date(NOW)));
    const local = plannedDemoSales(new Date(NOW))[0];
    // 6 local days before 2026-12-04 12:00 is 2026-11-28 09:10 in America/Mexico_City.
    expect(local?.paidAt.toISOString()).toBe('2026-11-28T15:10:00.000Z');
  });

  it('never seeds an admin with the published password outside local development (#359)', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());

    await seedDemoSales({ ...seedDeps(repos), includeAdmin: false });

    expect(await repos.merchants.findByEmail('admin@al-tiro.mx')).toBeNull();
    expect((await repos.merchants.list()).some((account) => account.role === 'admin')).toBe(false);
    expect((await repos.merchants.findByEmail('revisor@al-tiro.mx'))?.role).toBe('reviewer');
  });

  it('creates the buyer, reviewer and admin demonstrations with their stored roles', async () => {
    const repos = inMemoryRepositories();
    await repos.stores.save(fixtureStore());

    await seedDemoSales(seedDeps(repos));

    // One account per role. The reviewer is staff of the demo seller and its store is an
    // assignment, not a field on the account (#336).
    for (const account of DEMO_ACCOUNTS) {
      const stored = await repos.merchants.findById(account.id);
      expect(stored?.role, account.email).toBe(account.role);
      expect(stored?.email, account.email).toBe(account.email);
      expect(stored?.storeId, account.email).toBeNull();
      if (account.role === 'reviewer') {
        expect(stored?.employerId, account.email).toBe(DEMO_MERCHANT_ID);
        expect(await repos.reviewerAssignments.storesOf(account.id)).toEqual(account.storeIds);
      }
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
    const sample = await repos.metrics.read(realStore.id, metricsWindow(clockNow), 'America/Mexico_City');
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
      (await repos.metrics.read(DEMO_SALES_STORE_ID, metricsWindow(clockNow), 'America/Mexico_City'))
        .transactions,
    ).toBe(0);
  });
});
