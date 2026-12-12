import {
  EntryCode,
  buildGlobalInvoice,
  Money,
  Receipt,
  Store,
  checkoutId,
  createProduct,
  globalPeriodContaining,
  merchantId,
  productId,
  receiptId,
  storeId,
  type CartLine,
  type IvaTreatment,
  type MexicanTimeZone,
  type ReceiptId,
  type StoreId,
} from '@al-tiro/domain';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeInvoicingGateway } from '../../../src/adapters/invoicing/fake-invoicing-gateway.js';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { checkCfdiDraft, cfdiTotals } from '../../../src/application/ports/invoicing-gateway.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import {
  IssueGlobalInvoices,
  toCfdiDraft,
} from '../../../src/application/use-cases/invoicing/issue-global-invoices.js';

const OWNER = merchantId('merchant-katia');
const STORE = storeId('store-ejemplo');
const NEIGHBOUR = storeId('store-vecina');
const ISSUER = { rfc: 'EKU9003173C9', name: 'ESCUELA KEMPER URGATE', regime: '601', postalCode: '42501' };
const NEIGHBOUR_ISSUER = { ...ISSUER, rfc: 'GODE561231GR8', name: 'DEMO GOMEZ' };
const YEAR_MS = 365 * 24 * 60 * 60 * 1_000;
const HOUR_MS = 60 * 60 * 1_000;

// 2026-12-02 in Mexico City: 06:00Z to 06:00Z the next day; deadline 2026-12-04T06:00Z.
const DAY = globalPeriodContaining(new Date('2026-12-02T18:00:00.000Z'), 'daily');
const inDay = (minutes: number) => new Date(DAY.start.getTime() + minutes * 60_000);
const FIRST_RUN = new Date('2026-12-03T07:00:00.000Z');

describe('IssueGlobalInvoices', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let pac: FakeInvoicingGateway;
  let logger: MemoryLogger;
  let nominative: Set<ReceiptId>;
  let job: IssueGlobalInvoices;

  const deps = (instanceId = 'api-1') => ({
    stores: repos.stores,
    receipts: repos.receipts,
    catalog: repos.catalog,
    globalInvoices: repos.globalInvoices,
    leases: repos.jobLeases,
    invoicing: pac,
    clock,
    instanceId,
    nominativelyInvoiced: async (_store: StoreId, ids: readonly ReceiptId[]) =>
      new Set(ids.filter((id) => nominative.has(id))),
    logger,
  });

  const newJob = (instanceId = 'api-1') =>
    new IssueGlobalInvoices({
      stores: repos.stores,
      receipts: repos.receipts,
      catalog: repos.catalog,
      globalInvoices: repos.globalInvoices,
      leases: repos.jobLeases,
      invoicing: pac,
      clock,
      instanceId,
      nominativelyInvoiced: async (_store, ids) => new Set(ids.filter((id) => nominative.has(id))),
      logger,
    });

  const seedStore = async (
    id: StoreId,
    code: string,
    issuer: typeof ISSUER,
    options: { mode?: 'al-tiro' | 'external'; certificate?: boolean; timeZone?: MexicanTimeZone } = {},
  ) => {
    const entryCode = EntryCode.parse(code);
    if (!entryCode.ok) throw new Error('fixture');
    const registered = Store.register({
      id,
      name: code,
      branch: null,
      entryCode: entryCode.value,
      paymentMode: 'demo',
      merchantId: OWNER,
      now: new Date('2026-11-01T10:00:00.000Z'),
    });
    if (!registered.ok) throw new Error('fixture');
    let store = registered.value.configureInvoicing(
      issuer,
      options.mode ?? 'al-tiro',
      clock.now(),
      options.timeZone,
    );
    if (options.certificate !== false) {
      const now = clock.now().getTime();
      const files = FakeInvoicingGateway.csd(issuer.rfc, new Date(now - YEAR_MS), new Date(now + YEAR_MS));
      const registration = await pac.registerIssuer({ storeId: id, issuer, ...files });
      if (!registration.ok) throw new Error(registration.error);
      const { certificateNumber, rfc, validFrom, validUntil } = registration.value;
      store = store.withInvoicingCertificate(
        { number: certificateNumber, rfc, validFrom, validUntil },
        clock.now(),
      );
    }
    await repos.stores.save(store);
  };

  const itemCodes = new Map<string, string>();
  const itemCodeFor = (id: string) => {
    if (!itemCodes.has(id)) itemCodes.set(id, String(10_000 + itemCodes.size));
    return itemCodes.get(id) ?? '';
  };

  const seedProduct = async (store: StoreId, id: string, iva: IvaTreatment | null) => {
    const created = createProduct({
      id: productId(id),
      storeId: store,
      name: id,
      barcode: null,
      pricing: { kind: 'weighted', pricePerKg: Money.of(1_000), itemCode: itemCodeFor(id) },
      ...(iva ? { tax: { productKey: '50202306', unitKey: 'H87', iva } } : {}),
    });
    if (!created.ok) throw new Error(created.error);
    await repos.catalog.save(created.value);
  };

  const line = (product: string, centavos: number): CartLine => ({
    kind: 'unit',
    key: `${product}-${centavos}`,
    productId: productId(product),
    name: product,
    unitPrice: Money.of(centavos),
    quantity: 1,
    total: Money.of(centavos),
  });

  const sell = async (id: string, lines: CartLine[], issuedAt = inDay(60), store = STORE) => {
    await repos.receipts.save(
      Receipt.restore({
        id: receiptId(id),
        storeId: store,
        checkoutId: checkoutId(`c-${id}`),
        lines,
        total: Money.sum(lines.map((l) => l.total)),
        paymentReference: `SPEI-${id}`,
        issuedAt,
        expiresAt: new Date(issuedAt.getTime() + 30 * 60_000),
        verificationCount: 0,
        firstVerifiedAt: null,
      }),
    );
  };

  const record = (store = STORE) => repos.globalInvoices.find(store, DAY.key);

  beforeEach(async () => {
    repos = inMemoryRepositories();
    clock = new FixedClock(FIRST_RUN);
    pac = new FakeInvoicingGateway({ clock, ids: new SequentialIds('cfdi') });
    logger = new MemoryLogger();
    nominative = new Set();
    await seedStore(STORE, 'katia-tienda', ISSUER);
    await seedStore(NEIGHBOUR, 'vecina-tienda', NEIGHBOUR_ISSUER);
    // Product ids are global in the catalog; each store has its own products.
    await seedProduct(STORE, 'soda', 'rate-16');
    await seedProduct(STORE, 'tortilla', 'rate-0');
    await seedProduct(NEIGHBOUR, 'soda-vecina', 'rate-16');
    job = newJob();
  });

  it('covers the N − M receipts without a nominative CFDI, with totals matching what was paid', async () => {
    await sell('r-1', [line('soda', 2_500), line('tortilla', 1_800)], inDay(10));
    await sell('r-2', [line('soda', 1_160)], inDay(20));
    await sell('r-3', [line('soda', 999)], inDay(30));
    await sell('r-4', [line('tortilla', 4_000)], inDay(40));
    nominative.add(receiptId('r-2'));

    const counts = await job.execute();

    expect(counts).toMatchObject({ stamped: 1, pending: 0, blocked: 0, atRisk: 0 });
    const stored = await record();
    expect(stored).toMatchObject({ status: 'stamped', attempts: 1, reason: null });
    expect(stored?.receiptIds).toEqual(['r-1', 'r-3', 'r-4']);
    expect(stored?.gross.centavos).toBe(2_500 + 1_800 + 999 + 4_000);
    // What the PAC stamped plus the reported rounding equals what shoppers paid (#134 absorbs it).
    expect((stored?.total?.centavos ?? 0) + (stored?.roundingDifference ?? 0)).toBe(stored?.gross.centavos);
    const status = await pac.status(STORE, stored?.uuid ?? '');
    expect(status.ok && status.value.state).toBe('active');
  });

  it('leaves a simulated purchase out of the global invoice (#397)', async () => {
    await sell('r-real', [line('soda', 2_500)], inDay(10));
    // Same store and period, but the purchase was simulated: no money reached the merchant, so a
    // global CFDI must not include it (it would not match what pey collected).
    const simulatedAt = inDay(20);
    await repos.receipts.save(
      Receipt.restore({
        id: receiptId('r-simulated'),
        storeId: STORE,
        checkoutId: checkoutId('c-r-simulated'),
        lines: [line('soda', 999)],
        total: Money.of(999),
        paymentReference: null,
        issuedAt: simulatedAt,
        expiresAt: new Date(simulatedAt.getTime() + 30 * 60_000),
        verificationCount: 0,
        firstVerifiedAt: null,
        simulated: true,
      }),
    );

    await job.execute();

    const stored = await record();
    expect(stored?.receiptIds).toEqual(['r-real']);
    expect(stored?.gross.centavos).toBe(2_500);
  });
  it('stamps once when run twice, and once across two instances', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    await job.execute();
    await job.execute();
    await newJob('api-2').execute();
    expect(pac.stamped).toBe(1);
    expect((await record())?.attempts).toBe(1);
  });

  it('skips a period another instance is working on', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    expect(
      await repos.jobLeases.acquire(`global-invoice:${STORE}:${DAY.key}`, 'api-2', clock.now(), 60_000),
    ).toBe(true);
    expect(await job.execute()).toMatchObject({ stamped: 0 });
    expect(pac.stamped).toBe(0);
    expect(await record()).toBeNull();
  });

  it('issues nothing for a period without uninvoiced sales, and records it as empty', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    nominative.add(receiptId('r-1'));
    expect(await job.execute()).toEqual({ stamped: 0, pending: 0, blocked: 0, atRisk: 0 });
    expect(pac.stamped).toBe(0);
    expect(await record()).toMatchObject({ status: 'empty', receiptIds: [] });
  });

  it('retries a PAC outage and alerts before the 24 h window closes', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    pac.failNext('issue', 'provider-unavailable');
    expect(await job.execute()).toMatchObject({ stamped: 0, pending: 1, atRisk: 0 });
    expect(await record()).toMatchObject({
      status: 'pending',
      lastError: 'provider-unavailable',
      attempts: 1,
    });
    expect(logger.entries.filter((e) => e.level === 'error')).toHaveLength(0);

    // 6 hours before the deadline (2026-12-04T06:00Z) the outage turns into an alert.
    clock.advance(DAY.end.getTime() + 18 * HOUR_MS - clock.now().getTime());
    pac.failNext('issue', 'timeout');
    expect(await job.execute()).toMatchObject({ pending: 1, atRisk: 1 });
    const alert = logger.entries.find((e) => e.level === 'error');
    expect(alert?.message).toBe('global invoice at risk of missing its deadline');
    expect(alert?.context).toEqual({
      storeId: STORE,
      periodKey: DAY.key,
      deadline: '2026-12-04T06:00:00.000Z',
      deadlinePassed: false,
      reason: 'timeout',
      receipts: 1,
    });

    // The next run (now handling a newer period too) stamps the late one.
    clock.advance(HOUR_MS);
    expect(await job.execute()).toMatchObject({ stamped: 1 });
    expect(await record()).toMatchObject({ status: 'stamped', attempts: 3, lastError: null });
  });

  it('never includes another store receipts, and skips stores invoiced elsewhere', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    await sell('r-vecina', [line('soda-vecina', 3_000)], inDay(5), NEIGHBOUR);
    await seedStore(
      storeId('store-erp'),
      'erp-tienda',
      { ...ISSUER, rfc: 'XIA190128J61' },
      { mode: 'external' },
    );
    await sell('r-erp', [line('soda', 100)], inDay(5), storeId('store-erp'));

    expect(await job.execute()).toMatchObject({ stamped: 2 });
    expect((await record())?.receiptIds).toEqual(['r-1']);
    expect((await record(NEIGHBOUR))?.receiptIds).toEqual(['r-vecina']);
    expect(await record(storeId('store-erp'))).toBeNull();
  });

  it('does not borrow tax data from another store product with the same id', async () => {
    await sell('r-1', [line('soda-vecina', 1_000)]);
    expect(await job.execute()).toMatchObject({ blocked: 1 });
    expect(await record()).toMatchObject({ status: 'blocked', reason: 'missing-tax-data' });
  });

  it('blocks on missing tax data, tells the logs how many products, and clears once fixed', async () => {
    await seedProduct(STORE, 'mystery', null);
    await sell('r-1', [line('soda', 2_500), line('mystery', 700)]);

    expect(await job.execute()).toMatchObject({ blocked: 1, stamped: 0 });
    expect(await record()).toMatchObject({ status: 'blocked', reason: 'missing-tax-data' });
    expect(logger.entries.find((e) => e.level === 'warn')?.context).toEqual({
      storeId: STORE,
      periodKey: DAY.key,
      reason: 'missing-tax-data',
      productsMissingTaxData: 1,
    });

    await seedProduct(STORE, 'mystery', 'rate-16');
    clock.advance(HOUR_MS);
    expect(await job.execute()).toMatchObject({ stamped: 1 });
    expect(await record()).toMatchObject({ status: 'stamped', attempts: 2 });
  });

  it('blocks a store without a valid CSD instead of calling the PAC', async () => {
    const store = storeId('store-sin-csd');
    await seedStore(store, 'sin-csd', { ...ISSUER, rfc: 'XIA190128J61' }, { certificate: false });
    await seedProduct(store, 'soda-sin-csd', 'rate-16');
    await sell('r-1', [line('soda-sin-csd', 2_500)], inDay(5), store);

    expect(await job.execute()).toMatchObject({ blocked: 1 });
    expect(await record(store)).toMatchObject({ status: 'blocked', reason: 'certificate-missing' });
    expect(pac.stamped).toBe(0);
  });

  it('blocks a store whose CSD is not valid yet', async () => {
    const store = storeId('store-futuro');
    const issuer = { ...ISSUER, rfc: 'FUT010101AB1' };
    const now = clock.now().getTime();
    const files = FakeInvoicingGateway.csd(issuer.rfc, new Date(now + HOUR_MS * 48), new Date(now + YEAR_MS));
    const registration = await pac.registerIssuer({ storeId: store, issuer, ...files });
    if (!registration.ok) throw new Error(registration.error);
    await seedStore(store, 'futuro', issuer, { certificate: false });
    const saved = await repos.stores.findById(store);
    if (!saved) throw new Error('fixture');
    const { certificateNumber, rfc, validFrom, validUntil } = registration.value;
    await repos.stores.save(
      saved.withInvoicingCertificate({ number: certificateNumber, rfc, validFrom, validUntil }, clock.now()),
    );
    await seedProduct(store, 'soda-futuro', 'rate-16');
    await sell('r-1', [line('soda-futuro', 1_000)], inDay(5), store);

    expect(await job.execute()).toMatchObject({ blocked: 1 });
    expect(await record(store)).toMatchObject({ status: 'blocked', reason: 'certificate-not-yet-valid' });
  });

  it('cuts a Cancun store days at Cancun midnight and records the zone (#146)', async () => {
    const store = storeId('store-cancun');
    await seedStore(store, 'cancun', { ...ISSUER, rfc: 'CUN010101AB1' }, { timeZone: 'America/Cancun' });
    await seedProduct(store, 'soda-cancun', 'rate-16');
    // 23:30 on 2 December in Cancun; 00:30 on the 3rd in Cancun.
    await sell('r-late', [line('soda-cancun', 1_000)], new Date('2026-12-03T04:30:00.000Z'), store);
    await sell('r-next', [line('soda-cancun', 2_000)], new Date('2026-12-03T05:30:00.000Z'), store);

    clock.advance(new Date('2026-12-04T05:30:00.000Z').getTime() - clock.now().getTime());
    await job.execute();
    const second = await repos.globalInvoices.find(store, 'daily:2026-12-02');
    const third = await repos.globalInvoices.find(store, 'daily:2026-12-03');
    expect(second).toMatchObject({
      status: 'stamped',
      receiptIds: ['r-late'],
      timeZone: 'America/Cancun',
      periodEnd: new Date('2026-12-03T05:00:00.000Z'),
      deadline: new Date('2026-12-04T05:00:00.000Z'),
    });
    expect(third).toMatchObject({ status: 'stamped', receiptIds: ['r-next'] });
  });

  it('skips a new period when the store zone changed after the run listed the stores', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    const find = repos.stores.findById.bind(repos.stores);
    let moved = false;
    // The zone changes between the run's listing and the period's lease.
    repos.stores.findById = async (id) => {
      const store = await find(id);
      const setup = store?.invoicing;
      if (!store || !setup || moved || id !== STORE) return store;
      moved = true;
      const changed = store.configureInvoicing(setup.issuer, 'al-tiro', clock.now(), 'America/Tijuana');
      await repos.stores.save(changed);
      return changed;
    };
    await job.execute();
    expect(await record()).toBeNull();
    expect(pac.stamped).toBe(0);
  });

  it('finishes an unfinished period in the zone it started in after the store changes zone', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    pac.failNext('issue', 'timeout');
    await job.execute();
    expect(await record()).toMatchObject({ status: 'pending', timeZone: 'America/Mexico_City' });

    const current = await repos.stores.findById(STORE);
    const setup = current?.invoicing;
    if (!current || !setup) throw new Error('fixture');
    await repos.stores.save(
      current.configureInvoicing(setup.issuer, 'al-tiro', clock.now(), 'America/Tijuana'),
    );
    clock.advance(HOUR_MS);
    await job.execute();
    // Same record, same period: stamped, not duplicated under a Tijuana key.
    expect(await record()).toMatchObject({ status: 'stamped', timeZone: 'America/Mexico_City', attempts: 2 });
    expect(pac.stamped).toBe(1);
  });

  it('catches up on a period no run looked at, and alerts that its deadline passed', async () => {
    await seedProduct(STORE, 'mystery', null);
    await sell('r-1', [line('mystery', 700)]);
    // The API was down from before the period closed until after its deadline.
    clock.advance(DAY.end.getTime() + 30 * HOUR_MS - clock.now().getTime());
    expect(await job.execute()).toMatchObject({ blocked: 1, atRisk: 1 });
    const alert = logger.entries.find((e) => e.level === 'error');
    expect(alert?.context).toMatchObject({
      reason: 'missing-tax-data',
      deadlinePassed: true,
      receipts: null,
    });
  });

  it('retries an ambiguous failure with exactly the receipts it sent, never turning it empty', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    await sell('r-2', [line('soda', 1_000)], inDay(70));
    pac.failNext('issue', 'timeout');
    await job.execute();
    expect(await record()).toMatchObject({
      status: 'pending',
      receiptIds: ['r-1', 'r-2'],
      frozenReceiptIds: ['r-1', 'r-2'],
    });

    // A nominative CFDI for r-1 shows up meanwhile (#124 must prevent this); the retry still
    // sends both receipts, because the PAC may have stamped them already, and raises the alarm.
    nominative.add(receiptId('r-1'));
    clock.advance(HOUR_MS);
    expect(await job.execute()).toMatchObject({ stamped: 1 });
    expect(await record()).toMatchObject({ status: 'stamped', receiptIds: ['r-1', 'r-2'], attempts: 2 });
    expect(logger.entries.find((e) => e.level === 'error')).toMatchObject({
      message: 'receipts in a pending global invoice also have a nominative CFDI',
      context: { storeId: STORE, periodKey: DAY.key, receipts: 1 },
    });
  });

  it('keeps the receipts frozen through a blocked step, so the period never turns empty', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    pac.failNext('issue', 'timeout');
    await job.execute();

    // The product loses its tax data: the period goes blocked, still frozen.
    const soda = await repos.catalog.findById(productId('soda'));
    if (!soda) throw new Error('fixture');
    const untaxed = { ...soda };
    delete (untaxed as { tax?: unknown }).tax;
    await repos.catalog.save(untaxed);
    clock.advance(HOUR_MS);
    await job.execute();
    expect(await record()).toMatchObject({ status: 'blocked', frozenReceiptIds: ['r-1'] });

    // Data fixed, and r-1 got a nominative CFDI meanwhile: the retry still sends r-1.
    await repos.catalog.save(soda);
    nominative.add(receiptId('r-1'));
    clock.advance(HOUR_MS);
    expect(await job.execute()).toMatchObject({ stamped: 1 });
    expect(await record()).toMatchObject({ status: 'stamped', receiptIds: ['r-1'] });
  });

  it('does not freeze a period whose draft never reached the PAC', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    const store = await repos.stores.findById(STORE);
    if (!store) throw new Error('fixture');
    // A new RFC drops the CSD: the period is blocked before any PAC call.
    await repos.stores.save(
      store.configureInvoicing({ ...ISSUER, rfc: 'NEW010101AB1' }, 'al-tiro', clock.now()),
    );
    await job.execute();
    const blocked = await record();
    expect(blocked).toMatchObject({ status: 'blocked', reason: 'certificate-missing' });
    expect(blocked?.frozenReceiptIds ?? null).toBeNull();
    expect(pac.stamped).toBe(0);
  });

  it('turns a period empty when it never reached the PAC and every sale got a nominative CFDI', async () => {
    await seedProduct(STORE, 'mystery', null);
    await sell('r-1', [line('mystery', 700)]);
    await job.execute();
    expect(await record()).toMatchObject({ status: 'blocked' });
    nominative.add(receiptId('r-1'));
    clock.advance(HOUR_MS);
    await job.execute();
    expect(await record()).toMatchObject({ status: 'empty', attempts: 2 });
    expect(pac.stamped).toBe(0);
  });

  it('records a crash as pending and alerts, so the period is never lost', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    const listIssuedBetween = repos.receipts.listIssuedBetween.bind(repos.receipts);
    let failures = 1;
    repos.receipts.listIssuedBetween = async (store, from, to) => {
      if (store === STORE && from.getTime() === DAY.start.getTime() && failures-- > 0) {
        throw new Error('database is locked');
      }
      return listIssuedBetween(store, from, to);
    };
    // Late enough that the alert fires.
    clock.advance(DAY.end.getTime() + 20 * HOUR_MS - clock.now().getTime());
    const counts = await job.execute();
    expect(counts).toMatchObject({ pending: 1, atRisk: 1 });
    expect(await record()).toMatchObject({ status: 'pending', lastError: 'internal', receiptIds: [] });
    expect(logger.entries.filter((e) => e.level === 'error').map((e) => e.message)).toEqual([
      'global invoice attempt failed; will retry',
      'global invoice at risk of missing its deadline',
    ]);
    expect((await repos.globalInvoices.listUnfinished()).map((r) => r.periodKey)).toEqual([DAY.key]);

    clock.advance(HOUR_MS);
    expect(await job.execute()).toMatchObject({ stamped: 1 });
  });

  it('stops calling the PAC after repeated outages, and still alerts for owed periods', async () => {
    const stores = ['a', 'b', 'c', 'd', 'e'].map((suffix) => storeId(`store-${suffix}`));
    const rfcs = ['AAA010101AA1', 'BBB010101BB2', 'CCC010101CC3', 'DDD010101DD4', 'EEE010101EE5'];
    for (const [i, store] of stores.entries()) {
      await seedStore(store, `tienda-${i}`, { ...ISSUER, rfc: rfcs[i] ?? '' });
      await seedProduct(store, `soda-${i}`, 'rate-16');
      await sell(`r-${i}`, [line(`soda-${i}`, 1_000)], inDay(5), store);
    }
    const calls: string[] = [];
    const down = new IssueGlobalInvoices({
      ...deps(),
      invoicing: {
        registerIssuer: (input) => pac.registerIssuer(input),
        issue: async (draft) => {
          calls.push(draft.storeId);
          return { ok: false, error: 'provider-unavailable' };
        },
        cancel: (input) => pac.cancel(input),
        status: (store, uuid) => pac.status(store, uuid),
      },
    });
    const counts = await down.execute();
    expect(calls).toHaveLength(3);
    expect(counts.pending).toBe(5);
    // The two periods the breaker kept from the PAC are recorded as owed, not frozen.
    const skipped = await Promise.all(stores.slice(3).map((s) => repos.globalInvoices.find(s, DAY.key)));
    expect(skipped.map((r) => [r?.status, r?.lastError, r?.receiptIds])).toEqual([
      ['pending', 'circuit-open', []],
      ['pending', 'circuit-open', []],
    ]);

    // Next run, close to the deadline: the breaker opens again after three calls, and every owed
    // period is still reported at risk.
    clock.advance(DAY.end.getTime() + 19 * HOUR_MS - clock.now().getTime());
    calls.length = 0;
    const late = await down.execute();
    expect(calls).toHaveLength(3);
    expect(late.atRisk).toBe(5);
    expect(logger.entries.filter((e) => e.context['reason'] === 'circuit-open')).toHaveLength(2);
  });

  it('re-reads the record under the lease and leaves a period another instance just stamped', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    await job.execute();
    const stamped = await record();
    const find = repos.globalInvoices.find.bind(repos.globalInvoices);
    let reads = 0;
    // The first read (before the lease) sees nothing yet; the read under the lease sees the stamp.
    repos.globalInvoices.find = async (store, key) => (reads++ === 0 ? null : find(store, key));
    clock.advance(HOUR_MS);
    await newJob('api-2').execute();
    expect(pac.stamped).toBe(1);
    expect(await record()).toEqual(stamped);
  });
});

describe('toCfdiDraft', () => {
  it('follows the global invoice guide and passes the port checks', () => {
    const lines: CartLine[] = [
      {
        kind: 'unit',
        key: 'k',
        productId: productId('soda'),
        name: 'soda',
        unitPrice: Money.of(1_001),
        quantity: 1,
        total: Money.of(1_001),
      },
    ];
    const receipt = Receipt.restore({
      id: receiptId('r-1'),
      storeId: STORE,
      checkoutId: checkoutId('c-1'),
      lines,
      total: Money.of(1_001),
      paymentReference: null,
      issuedAt: inDay(1),
      expiresAt: inDay(31),
      verificationCount: 0,
      firstVerifiedAt: null,
    });
    const built = buildGlobalInvoice({
      storeId: STORE,
      period: DAY,
      receipts: [receipt],
      isNominativelyInvoiced: () => false,
      taxFor: () => ({ productKey: '50202306', unitKey: 'H87', iva: 'rate-16' }),
    });
    if (!built.ok) throw new Error(built.error);

    const draft = toCfdiDraft(built.value, ISSUER, FIRST_RUN);
    expect(checkCfdiDraft(draft)).toBeNull();
    // The draft carries the period's zone so a PAC can send Fecha in local time (#153).
    expect(draft.timeZone).toBe(DAY.timeZone);

    const cancunPeriod = globalPeriodContaining(
      new Date('2026-12-02T18:00:00.000Z'),
      'daily',
      'America/Cancun',
    );
    const cancunBuilt = buildGlobalInvoice({
      storeId: STORE,
      period: cancunPeriod,
      receipts: [receipt],
      isNominativelyInvoiced: () => false,
      taxFor: () => ({ productKey: '50202306', unitKey: 'H87', iva: 'rate-16' }),
    });
    if (!cancunBuilt.ok) throw new Error(cancunBuilt.error);
    expect(toCfdiDraft(cancunBuilt.value, ISSUER, FIRST_RUN).timeZone).toBe('America/Cancun');
    expect(draft).toMatchObject({
      invoiceId: `global:${DAY.key}`,
      receiver: { kind: 'public-general', periodicity: '01', months: '12', year: 2026 },
      series: 'G',
      folio: '01-20261202',
      paymentForm: '03',
      paymentMethod: 'PUE',
    });
    expect(draft.lines[0]).toMatchObject({
      productKey: '01010101',
      unitKey: 'ACT',
      description: 'Venta',
      identifier: 'r-1',
      quantityMilli: 1_000,
    });
    expect(cfdiTotals(draft).total.centavos + built.value.roundingDifference).toBe(1_001);
  });
});
