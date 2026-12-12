import {
  Checkout,
  Merchant,
  Money,
  Receipt,
  Store,
  checkoutId,
  merchantId,
  paymentRequestId,
  receiptId,
  storeId,
  type AccountRole,
  type MerchantId,
  type StoreId,
} from '@al-tiro/domain';
import { FixedClock, aPaidCheckout } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import {
  ReadPlatformOverview,
  maskEmail,
  maskName,
  type PlatformOverview,
} from '../../../src/application/use-cases/admin/read-platform-overview.js';

const NOW = '2026-12-10T15:00:00.000Z';
const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW = {
  from: new Date('2026-12-02T06:00:00.000Z'),
  to: new Date('2026-12-03T06:00:00.000Z'),
};
const STORE_A = storeId('store-a');
const STORE_B = storeId('store-b');
const OWNER = merchantId('merchant-owner');
/** A seeded demonstration account (ADR-0021), injected so its contact stays readable. */
const DEMO_OWNER = merchantId('merchant-demo-owner');

const aStore = (
  id: StoreId,
  overrides: {
    name?: string;
    owner?: MerchantId | null;
    createdAt?: Date;
    paymentMode?: 'demo' | 'live';
  } = {},
) =>
  Store.restore({
    id,
    name: overrides.name ?? `Tienda ${id}`,
    branch: null,
    entryCode: `code-${id}`,
    paymentMode: overrides.paymentMode ?? 'demo',
    createdAt: overrides.createdAt ?? new Date(0),
    merchantId: overrides.owner ?? null,
  });

const anAccount = (id: string, role: AccountRole, email = `${id}@example.com`) => {
  const account = Merchant.register({
    id: merchantId(id),
    name: `Cuenta ${id}`,
    email,
    password: null,
    role,
    ...(role === 'reviewer' ? { employerId: merchantId('seller-1') } : {}),
    now: new Date(0),
  });
  if (!account.ok) throw new Error(`fixture: ${account.error}`);
  return account.value;
};

/** A paid checkout with its own receipt, saved through the repositories the metrics adapter reads. */
const seedSale = async (
  repos: Repositories,
  id: string,
  store: StoreId,
  paidAt: Date,
  centavos: number,
  simulated = false,
) => {
  const base = aPaidCheckout(paidAt, { simulated }).toSnapshot();
  const requestId = paymentRequestId(`pr-${id}`);
  const checkout = Checkout.restore({
    ...base,
    id: checkoutId(id),
    storeId: store,
    amount: Money.of(centavos),
    paymentRequest: base.paymentRequest ? { ...base.paymentRequest, id: requestId } : null,
    payment: base.payment
      ? { ...base.payment, paymentRequestId: requestId, amount: Money.of(centavos) }
      : null,
  });
  const issued = Receipt.issue({ id: receiptId(`receipt-${id}`), checkout, now: paidAt });
  if (!issued.ok) throw new Error(`fixture: ${issued.error}`);
  await repos.receipts.save(issued.value.receipt);
};

const seedCheck = async (
  repos: Repositories,
  id: string,
  store: StoreId,
  outcome: 'matched' | 'mismatch',
  checkedAt: Date,
) =>
  repos.auditChecks.upsert({
    id,
    storeId: store,
    receiptId: `receipt-${id}`,
    outcome,
    totalCentavos: 1_000,
    checkedAt,
  });

const sumOf = (
  rows: readonly PlatformOverview['stores'][number][],
  pick: (row: PlatformOverview['stores'][number]) => number,
) => rows.reduce((sum, row) => sum + pick(row), 0);

describe('ReadPlatformOverview', () => {
  let repos: Repositories;
  let overview: ReadPlatformOverview;
  let clock: FixedClock;
  const read = (input: Partial<{ from: Date; to: Date }> = {}) =>
    overview.execute({ from: input.from ?? WINDOW.from, to: input.to ?? WINDOW.to });

  beforeEach(async () => {
    repos = inMemoryRepositories();
    clock = new FixedClock(NOW);
    overview = new ReadPlatformOverview({
      stores: repos.stores,
      merchants: repos.merchants,
      metrics: repos.metrics,
      clock,
      demoAccountIds: [DEMO_OWNER],
    });
  });

  it('rejects a window whose end is not after its start', async () => {
    expect(await read({ from: WINDOW.to, to: WINDOW.from })).toEqual({
      ok: false,
      error: 'validation-failed',
    });
    // A zero-length window would divide by zero in the panel's "per day" figures.
    expect(await read({ from: WINDOW.from, to: WINDOW.from })).toEqual({
      ok: false,
      error: 'validation-failed',
    });
  });

  it('rejects a window longer than 366 days and accepts exactly 366', async () => {
    const from = new Date('2026-01-01T00:00:00.000Z');
    const tooLong = await read({ from, to: new Date(from.getTime() + 366 * DAY_MS + 1) });
    expect(tooLong).toEqual({ ok: false, error: 'validation-failed' });

    const accepted = await read({ from, to: new Date(from.getTime() + 366 * DAY_MS) });
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.value.from).toEqual(from);
    expect(accepted.value.to).toEqual(new Date(from.getTime() + 366 * DAY_MS));
  });

  it('answers zeros and empty rows for a platform with no stores or accounts', async () => {
    const result = await read();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value).toEqual({
      generatedAt: new Date(NOW),
      from: WINDOW.from,
      to: WINDOW.to,
      stores: [],
      accounts: { buyer: 0, seller: 0, reviewer: 0, admin: 0 },
      totals: {
        real: { salesCentavos: 0, transactions: 0, checks: { total: 0, matched: 0, mismatch: 0 } },
        demonstration: {
          salesCentavos: 0,
          transactions: 0,
          checks: { total: 0, matched: 0, mismatch: 0 },
        },
        simulated: { salesCentavos: 0, transactions: 0, checks: { total: 0, matched: 0, mismatch: 0 } },
      },
    });
  });

  it('keeps simulated money in its own bucket and never in the real totals (#397)', async () => {
    await repos.stores.save(aStore(STORE_A, { name: 'Abarrotes Norte', paymentMode: 'live' }));
    await seedSale(repos, 'real', STORE_A, new Date('2026-12-02T18:00:00.000Z'), 5_300);
    await seedSale(repos, 'simulated', STORE_A, new Date('2026-12-02T18:30:00.000Z'), 1, true);

    const result = await read();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const value = result.value;
    expect(value.stores[0]).toMatchObject({
      salesCentavos: 5_300,
      transactions: 1,
      simulatedSalesCentavos: 1,
      simulatedTransactions: 1,
    });
    // Real money excludes the simulated centavo; the simulated bucket exposes it honestly.
    expect(value.totals.real).toEqual({
      salesCentavos: 5_300,
      transactions: 1,
      checks: { total: 0, matched: 0, mismatch: 0 },
    });
    expect(value.totals.simulated).toEqual({
      salesCentavos: 1,
      transactions: 1,
      checks: { total: 0, matched: 0, mismatch: 0 },
    });
    expect(value.totals.demonstration.salesCentavos).toBe(0);
  });

  it('splits simulated money by store mode: live to its own bucket, demo into demonstration (#397)', async () => {
    await repos.stores.save(aStore(STORE_A, { paymentMode: 'live' }));
    await repos.stores.save(aStore(STORE_B)); // demo mode
    await seedSale(repos, 'live-real', STORE_A, new Date('2026-12-02T18:00:00.000Z'), 5_300);
    await seedSale(repos, 'live-sim', STORE_A, new Date('2026-12-02T18:10:00.000Z'), 1, true);
    await seedSale(repos, 'demo-sim', STORE_B, new Date('2026-12-02T18:20:00.000Z'), 1_000, true);

    const result = await read();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const { totals } = result.value;
    // A live store's real money excludes its simulated centavo; nothing simulated is in `real`.
    expect(totals.real).toEqual({
      salesCentavos: 5_300,
      transactions: 1,
      checks: { total: 0, matched: 0, mismatch: 0 },
    });
    // A demo store's simulated sale stays in the demonstration bucket, as before.
    expect(totals.demonstration.salesCentavos).toBe(1_000);
    expect(totals.demonstration.transactions).toBe(1);
    // The separate simulated bucket only carries a live store's simulated payments.
    expect(totals.simulated).toEqual({
      salesCentavos: 1,
      transactions: 1,
      checks: { total: 0, matched: 0, mismatch: 0 },
    });
  });
  it('adds one row per store with its own metrics and totals that equal the rows', async () => {
    await repos.merchants.save(anAccount(OWNER, 'seller'));
    await repos.stores.save(aStore(STORE_A, { name: 'Abarrotes Norte', owner: OWNER, paymentMode: 'live' }));
    await repos.stores.save(aStore(STORE_B, { name: 'Papelería Centro' }));
    await seedSale(repos, 'sale-a', STORE_A, new Date('2026-12-02T18:00:00.000Z'), 5_300);
    await seedSale(repos, 'sale-b1', STORE_B, new Date('2026-12-02T17:00:00.000Z'), 1_000);
    await seedSale(repos, 'sale-b2', STORE_B, new Date('2026-12-02T17:30:00.000Z'), 2_000);
    await seedCheck(repos, 'check-a', STORE_A, 'matched', new Date('2026-12-02T19:00:00.000Z'));
    await seedCheck(repos, 'check-b', STORE_B, 'mismatch', new Date('2026-12-02T19:00:00.000Z'));

    const result = await read();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const value = result.value;

    expect(value.stores.map((row) => row.store.id)).toEqual([STORE_A, STORE_B]);
    const [rowA, rowB] = value.stores;
    // The owner account is resolved from the account table; STORE_B has none, so it answers null.
    expect(rowA?.owner?.id).toBe(OWNER);
    expect(rowB?.owner).toBeNull();
    expect(rowA).toMatchObject({
      salesCentavos: 5_300,
      transactions: 1,
      checks: { total: 1, matched: 1, mismatch: 0 },
    });
    expect(rowB).toMatchObject({
      salesCentavos: 3_000,
      transactions: 2,
      checks: { total: 1, matched: 0, mismatch: 1 },
    });

    // Real and demonstration money are never added together (#300): STORE_A is live, STORE_B is
    // a simulated store, and the panel shows each figure on its own.
    expect(value.totals.real).toEqual({
      salesCentavos: 5_300,
      transactions: 1,
      checks: { total: 1, matched: 1, mismatch: 0 },
    });
    expect(value.totals.demonstration).toEqual({
      salesCentavos: 3_000,
      transactions: 2,
      checks: { total: 1, matched: 0, mismatch: 1 },
    });
    // No drift between the rows and the split totals the panel shows above them.
    expect(value.totals.real.salesCentavos + value.totals.demonstration.salesCentavos).toBe(
      sumOf(value.stores, (row) => row.salesCentavos),
    );
    expect(value.totals.real.transactions + value.totals.demonstration.transactions).toBe(
      sumOf(value.stores, (row) => row.transactions),
    );
    expect(value.totals.real.checks.total + value.totals.demonstration.checks.total).toBe(
      sumOf(value.stores, (row) => row.checks.total),
    );
  });

  it('masks the contact of a real seller and keeps the seeded demonstration accounts readable', async () => {
    const real = anAccount(OWNER, 'seller', 'real@example.com');
    const demo = anAccount('merchant-demo-owner', 'seller', 'demo@al-tiro.mx');
    await repos.merchants.save(real);
    await repos.merchants.save(demo);
    await repos.stores.save(aStore(STORE_A, { owner: OWNER, paymentMode: 'live' }));
    await repos.stores.save(aStore(STORE_B, { owner: DEMO_OWNER }));

    const result = await read();
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // The published admin credentials can list a real seller without publishing their data.
    expect(result.value.stores[0]?.owner).toEqual({
      id: OWNER,
      name: 'Cuenta M.',
      email: 'r•••@example.com',
    });
    // The fictional demo accounts are the operator's own: no need to hide them.
    expect(result.value.stores[1]?.owner).toEqual({
      id: DEMO_OWNER,
      name: 'Cuenta merchant-demo-owner',
      email: 'demo@al-tiro.mx',
    });
  });

  it('counts the accounts of every role', async () => {
    await repos.merchants.save(anAccount('seller-1', 'seller'));
    await repos.merchants.save(anAccount('buyer-1', 'buyer'));
    await repos.merchants.save(anAccount('buyer-2', 'buyer'));
    await repos.merchants.save(anAccount('reviewer-1', 'reviewer'));
    await repos.merchants.save(anAccount('admin-1', 'admin'));

    const result = await read();
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.accounts).toEqual({ seller: 1, buyer: 2, reviewer: 1, admin: 1 });
  });

  it('stamps generatedAt from the injected clock', async () => {
    const first = await read();
    expect(first.ok && first.value.generatedAt).toEqual(new Date(NOW));

    clock.advance(60_000);
    const second = await read();
    expect(second.ok && second.value.generatedAt).toEqual(new Date(clock.now()));
    expect(second.ok && second.value.generatedAt).not.toEqual(new Date(NOW));
  });
});

describe('contact masking (#300)', () => {
  it('keeps the first character and the domain of an email', () => {
    expect(maskEmail('real@example.com')).toBe('r•••@example.com');
    expect(maskEmail('Katia.Lopez@gmail.com')).toBe('K•••@gmail.com');
    expect(maskEmail('a@b.co')).toBe('a•••@b.co');
    // Not an email: hide it instead of guessing.
    expect(maskEmail('sin-arroba')).toBe('•••');
  });

  it('keeps the first name and the surname initial', () => {
    expect(maskName('Katia Ramírez')).toBe('Katia R.');
    expect(maskName('Katia  Ramírez  Pérez')).toBe('Katia R.');
    expect(maskName('Katia')).toBe('Katia');
    expect(maskName('  ')).toBe('');
  });
});
