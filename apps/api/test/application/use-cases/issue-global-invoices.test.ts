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
const STORE = storeId('store-katia');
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
    options: { mode?: 'al-tiro' | 'external'; certificate?: boolean } = {},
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
    let store = registered.value.configureInvoicing(issuer, options.mode ?? 'al-tiro', clock.now());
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

  it('issues nothing and records nothing for a period without uninvoiced sales', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    nominative.add(receiptId('r-1'));
    expect(await job.execute()).toEqual({ stamped: 0, pending: 0, blocked: 0, atRisk: 0 });
    expect(pac.stamped).toBe(0);
    expect(await record()).toBeNull();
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

  it('marks a period empty when every owed sale got a nominative CFDI after a failed attempt', async () => {
    await sell('r-1', [line('soda', 2_500)]);
    pac.failNext('issue', 'timeout');
    await job.execute();
    nominative.add(receiptId('r-1'));
    clock.advance(HOUR_MS);
    await job.execute();
    expect(await record()).toMatchObject({ status: 'empty', attempts: 2 });
    expect(pac.stamped).toBe(0);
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
