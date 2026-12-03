import {
  EntryCode,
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
  type StoreId,
} from '@al-tiro/domain';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import { FakeInvoicingGateway } from '../../../src/adapters/invoicing/fake-invoicing-gateway.js';
import { MemoryLogger } from '../../../src/adapters/logging/json-logger.js';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import type { InvoicingGateway } from '../../../src/application/ports/invoicing-gateway.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';
import { IssueGlobalInvoices } from '../../../src/application/use-cases/invoicing/issue-global-invoices.js';
import {
  ReissueGlobalInvoice,
  replacementKeyFor,
} from '../../../src/application/use-cases/invoicing/reissue-global-invoice.js';

const STORE = storeId('store-katia');
const NEIGHBOUR = storeId('store-vecina');
const GENERAL = { rfc: 'EKU9003173C9', name: 'ESCUELA KEMPER URGATE', regime: '601', postalCode: '42501' };
const RESICO = { rfc: 'GODE561231GR8', name: 'DEMO GOMEZ', regime: '626', postalCode: '42501' };
const YEAR_MS = 365 * 24 * 60 * 60 * 1_000;
const HOUR_MS = 3_600_000;

// 2 December 2026, Mexico City; the job stamps it at 01:00 local on the 3rd.
const DAY = globalPeriodContaining(new Date('2026-12-02T18:00:00.000Z'), 'daily');
const inDay = (minutes: number) => new Date(DAY.start.getTime() + minutes * 60_000);
/** The replacement without r-2 (keeps r-1 and r-3), and its own replacement without r-3. */
const R1 = replacementKeyFor(DAY.key, [receiptId('r-1'), receiptId('r-3')]);
const R2 = replacementKeyFor(R1, [receiptId('r-1')]);

describe('ReissueGlobalInvoice (motive 04, #126)', () => {
  let repos: Repositories;
  let clock: FixedClock;
  let pac: FakeInvoicingGateway;
  let logger: MemoryLogger;
  /** Shared like the real id generator, so lease owners never repeat across objects. */
  let leaseIds: SequentialIds;

  const reissue = (instanceId = 'api-1') =>
    new ReissueGlobalInvoice({
      stores: repos.stores,
      receipts: repos.receipts,
      catalog: repos.catalog,
      globalInvoices: repos.globalInvoices,
      leases: repos.jobLeases,
      invoicing: pac,
      clock,
      instanceId,
      ids: leaseIds,
      logger,
    });

  const runJob = () =>
    new IssueGlobalInvoices({
      stores: repos.stores,
      receipts: repos.receipts,
      catalog: repos.catalog,
      globalInvoices: repos.globalInvoices,
      leases: repos.jobLeases,
      invoicing: pac,
      clock,
      instanceId: 'job',
      logger,
    }).execute();

  const seedStore = async (id: StoreId, code: string, issuer: typeof GENERAL, certificate = true) => {
    const entry = EntryCode.parse(code);
    if (!entry.ok) throw new Error('fixture');
    const registered = Store.register({
      id,
      name: code,
      branch: null,
      entryCode: entry.value,
      paymentMode: 'demo',
      merchantId: merchantId('m-1'),
      now: new Date('2026-11-01T10:00:00.000Z'),
    });
    if (!registered.ok) throw new Error('fixture');
    let store = registered.value.configureInvoicing(issuer, 'al-tiro', clock.now());
    if (certificate) {
      const now = clock.now().getTime();
      const files = FakeInvoicingGateway.csd(
        issuer.rfc,
        new Date(now - YEAR_MS),
        new Date(now + 2 * YEAR_MS),
      );
      const registration = await pac.registerIssuer({ storeId: id, issuer, ...files });
      if (!registration.ok) throw new Error(registration.error);
      const { certificateNumber, rfc, validFrom, validUntil } = registration.value;
      store = store.withInvoicingCertificate(
        { number: certificateNumber, rfc, validFrom, validUntil },
        clock.now(),
      );
    }
    await repos.stores.save(store);
    const product = createProduct({
      id: productId(`soda-${id}`),
      storeId: id,
      name: 'Refresco',
      barcode: null,
      pricing: { kind: 'weighted', pricePerKg: Money.of(1_000), itemCode: id === STORE ? '10001' : '10002' },
      tax: { productKey: '50202306', unitKey: 'H87', iva: 'rate-16' },
    });
    if (!product.ok) throw new Error(product.error);
    await repos.catalog.save(product.value);
  };

  const sell = async (id: string, centavos: number, issuedAt = inDay(60), store = STORE) => {
    const line: CartLine = {
      kind: 'unit',
      key: id,
      productId: productId(`soda-${store}`),
      name: 'Refresco',
      unitPrice: Money.of(centavos),
      quantity: 1,
      total: Money.of(centavos),
    };
    await repos.receipts.save(
      Receipt.restore({
        id: receiptId(id),
        storeId: store,
        checkoutId: checkoutId(`c-${id}`),
        lines: [line],
        total: Money.of(centavos),
        paymentReference: null,
        issuedAt,
        expiresAt: new Date(issuedAt.getTime() + 30 * 60_000),
        verificationCount: 0,
        firstVerifiedAt: null,
      }),
    );
  };

  const record = (key = DAY.key, store = STORE) => repos.globalInvoices.find(store, key);
  const value = <T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T => {
    if (!result.ok) throw new Error(String(result.error));
    return result.value;
  };

  /** Three sales on 2 December, stamped in one global invoice by the job. */
  const stampedGlobal = async () => {
    await sell('r-1', 1_160, inDay(10));
    await sell('r-2', 2_320, inDay(20));
    await sell('r-3', 5_000, inDay(30));
    clock.advance(new Date('2026-12-03T07:00:00.000Z').getTime() - clock.now().getTime());
    expect(await runJob()).toMatchObject({ stamped: 1 });
    const original = await record();
    if (!original?.uuid) throw new Error('fixture: global not stamped');
    return original;
  };

  beforeEach(async () => {
    repos = inMemoryRepositories();
    clock = new FixedClock('2026-12-01T10:00:00.000Z');
    pac = new FakeInvoicingGateway({ clock, ids: new SequentialIds('cfdi') });
    logger = new MemoryLogger();
    leaseIds = new SequentialIds('lease');
    await seedStore(STORE, 'katia-tienda', GENERAL);
    await seedStore(NEIGHBOUR, 'vecina-tienda', { ...GENERAL, rfc: 'XIA190128J61' });
  });

  it('reissues the global without the receipt, related to the original, then cancels the original', async () => {
    const original = await stampedGlobal();
    clock.advance(HOUR_MS);

    const result = value(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] }));
    expect(result.notInGlobal).toEqual([]);
    expect(result.reissued).toHaveLength(1);
    const [done] = result.reissued;
    expect(done).toMatchObject({ cancelledUuid: original.uuid, replacementKey: R1 });

    const replacement = await record(R1);
    expect(replacement).toMatchObject({
      status: 'stamped',
      receiptIds: ['r-1', 'r-3'],
      replaces: DAY.key,
      uuid: done?.replacementUuid,
    });
    // Totals reconcile: the replacement covers exactly what the original did minus the receipt.
    expect((replacement?.gross.centavos ?? 0) + 2_320).toBe(original.gross.centavos);
    expect(await record()).toMatchObject({
      status: 'cancelled',
      reissue: { excludedReceiptIds: ['r-2'], step: 'done', sent: true, replacementKey: R1 },
    });
    expect(await pac.status(STORE, original.uuid ?? '')).toMatchObject({
      ok: true,
      value: { state: 'cancelled' },
    });
    expect(await pac.status(STORE, done?.replacementUuid ?? '')).toMatchObject({
      ok: true,
      value: { state: 'active' },
    });
    expect(pac.stamped).toBe(2);
  });

  it('is idempotent: repeating the request changes nothing and stamps nothing', async () => {
    await stampedGlobal();
    const first = value(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] }));
    const again = value(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] }));
    expect(first.reissued).toHaveLength(1);
    expect(again).toEqual({ reissued: [], notInGlobal: [] });
    expect(pac.stamped).toBe(2);
    // The maintenance job leaves the cancelled original alone.
    clock.advance(HOUR_MS);
    await runJob();
    expect(pac.stamped).toBe(2);
  });

  it('resumes after a failure stamping the replacement, without a second stamp', async () => {
    await stampedGlobal();
    pac.failNext('issue', 'timeout');
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] })).toEqual({
      ok: false,
      error: 'provider-unavailable',
    });
    expect(await record()).toMatchObject({ status: 'stamped', reissue: { step: 'replacement' } });

    value(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] }));
    expect(await record()).toMatchObject({ status: 'cancelled', reissue: { step: 'done' } });
    expect(pac.stamped).toBe(2);
  });

  it('resumes after a failure cancelling the original', async () => {
    await stampedGlobal();
    pac.failNext('cancel', 'provider-unavailable');
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] })).toEqual({
      ok: false,
      error: 'provider-unavailable',
    });
    expect(await record()).toMatchObject({ status: 'stamped', reissue: { step: 'cancel' } });

    value(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] }));
    expect(await record()).toMatchObject({ status: 'cancelled', reissue: { step: 'done' } });
    expect(pac.stamped).toBe(2);
  });

  it('recovers when the PAC cancelled but the process died before saving it', async () => {
    await stampedGlobal();
    const save = repos.globalInvoices.save.bind(repos.globalInvoices);
    let crashed = false;
    repos.globalInvoices.save = async (r) => {
      if (!crashed && r.status === 'cancelled') {
        crashed = true;
        throw new Error('process killed');
      }
      return save(r);
    };
    await expect(reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] })).rejects.toThrow(
      'process killed',
    );
    // The lease was released by `finally`; the next attempt sees `already-cancelled` and confirms it.
    value(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] }));
    expect(await record()).toMatchObject({ status: 'cancelled', reissue: { step: 'done' } });
    expect(pac.stamped).toBe(2);
  });

  it('recovers when the PAC stamped the replacement but the process died before saving it', async () => {
    await stampedGlobal();
    const save = repos.globalInvoices.save.bind(repos.globalInvoices);
    let crashed = false;
    repos.globalInvoices.save = async (r) => {
      if (!crashed && r.periodKey === R1) {
        crashed = true;
        throw new Error('process killed');
      }
      return save(r);
    };
    await expect(reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] })).rejects.toThrow(
      'process killed',
    );
    expect(await record()).toMatchObject({ reissue: { step: 'replacement', sent: true } });
    // The PAC answers the same CFDI for the same key: no second stamp.
    value(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] }));
    expect(await record(R1)).toMatchObject({ status: 'stamped', receiptIds: ['r-1', 'r-3'] });
    expect(await record()).toMatchObject({ status: 'cancelled', reissue: { step: 'done' } });
    expect(pac.stamped).toBe(2);
  });

  it('lets only one of two concurrent requests on the same instance work the period', async () => {
    await stampedGlobal();
    const api = reissue('api-1');
    const results = await Promise.all([
      api.execute({ storeId: STORE, receiptIds: [receiptId('r-2')] }),
      api.execute({ storeId: STORE, receiptIds: [receiptId('r-2')] }),
    ]);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: 'busy' }]);
    expect(pac.stamped).toBe(2);
    expect(await record(R1)).toMatchObject({ receiptIds: ['r-1', 'r-3'] });
  });

  it('lets only one of two request objects of the same instance work the period', async () => {
    await stampedGlobal();
    const results = await Promise.all([
      reissue('api-1').execute({ storeId: STORE, receiptIds: [receiptId('r-2')] }),
      reissue('api-1').execute({ storeId: STORE, receiptIds: [receiptId('r-3')] }),
    ]);
    expect(results.filter((r) => !r.ok)).toEqual([{ ok: false, error: 'busy' }]);
    expect(pac.stamped).toBe(2);
  });

  it('keys each replacement by its revision and the receipts it keeps, so drafts never share a key', () => {
    const [a, b, c] = [receiptId('r-1'), receiptId('r-2'), receiptId('r-3')];
    const withoutB = replacementKeyFor(DAY.key, [a, c]);
    expect(withoutB).toMatch(/^daily:2026-12-02-r1-[0-9a-f]{8}$/);
    expect(replacementKeyFor(DAY.key, [c, a])).toBe(withoutB);
    expect(replacementKeyFor(DAY.key, [a, b])).not.toBe(withoutB);
    expect(replacementKeyFor(withoutB, [a])).toMatch(/^daily:2026-12-02-r2-[0-9a-f]{8}$/);
  });

  it('records nothing when a receipt of the global cannot be read back', async () => {
    await stampedGlobal();
    const list = repos.receipts.listIssuedBetween.bind(repos.receipts);
    repos.receipts.listIssuedBetween = async (...args) =>
      (await list(...args)).filter((receipt) => receipt.id !== receiptId('r-3'));
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] })).toEqual({
      ok: false,
      error: 'receipts-unavailable',
    });
    expect((await record())?.reissue ?? null).toBeNull();
    expect(pac.stamped).toBe(1);
  });

  it('records nothing when a product lost its tax data', async () => {
    await stampedGlobal();
    const products = await repos.catalog.listByStore(STORE);
    for (const product of products) {
      const untaxed = { ...product };
      delete untaxed.tax;
      await repos.catalog.save(untaxed);
    }
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] })).toEqual({
      ok: false,
      error: 'missing-tax-data',
    });
    expect((await record())?.reissue ?? null).toBeNull();
  });

  it('refuses within an hour of the deadline, so the cancellation still lands in time', async () => {
    await stampedGlobal();
    // Persona moral (12-character RFC): deadline 31 March 2027, 23:59:59.999 Mexico City.
    clock.advance(new Date('2027-04-01T05:30:00.000Z').getTime() - clock.now().getTime());
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] })).toEqual({
      ok: false,
      error: 'deadline-passed',
    });
    expect((await record())?.reissue ?? null).toBeNull();
  });

  it('keeps the intent and asks for an operator when the deadline passes after the replacement was sent', async () => {
    await stampedGlobal();
    clock.advance(new Date('2027-03-31T12:00:00.000Z').getTime() - clock.now().getTime());
    pac.failNext('issue', 'timeout');
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] })).toEqual({
      ok: false,
      error: 'provider-unavailable',
    });
    clock.advance(24 * HOUR_MS);
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] })).toEqual({
      ok: false,
      error: 'deadline-passed',
    });
    expect(await record()).toMatchObject({ status: 'stamped', reissue: { step: 'replacement', sent: true } });
    expect(logger.entries.some((e) => e.level === 'error' && /needs an operator/.test(e.message))).toBe(true);
  });

  it('reissues a replacement again as revision 2', async () => {
    await stampedGlobal();
    value(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] }));
    const second = value(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-3')] }));
    expect(second.reissued[0]?.replacementKey).toBe(R2);
    expect(await record(R2)).toMatchObject({ receiptIds: ['r-1'], replaces: R1 });
    expect(await record(R1)).toMatchObject({ status: 'cancelled' });
  });

  it('reports receipts no global covers yet, and refuses another store receipts', async () => {
    await stampedGlobal();
    await sell('r-today', 1_000, new Date('2026-12-03T18:00:00.000Z'));
    await sell('r-vecina', 1_000, inDay(5), NEIGHBOUR);
    expect(value(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-today')] }))).toEqual({
      reissued: [],
      notInGlobal: ['r-today'],
    });
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-vecina')] })).toEqual({
      ok: false,
      error: 'receipt-not-found',
    });
    expect(pac.stamped).toBe(1);
  });

  it('waits while the receipt is in a global the PAC may already hold', async () => {
    await sell('r-1', 1_160, inDay(10));
    clock.advance(new Date('2026-12-03T07:00:00.000Z').getTime() - clock.now().getTime());
    pac.failNext('issue', 'timeout');
    await runJob();
    expect(await record()).toMatchObject({ status: 'pending', frozenReceiptIds: ['r-1'] });
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-1')] })).toEqual({
      ok: false,
      error: 'global-pending',
    });
  });

  it('refuses to leave a global without receipts (open question for the advisor, #128)', async () => {
    await sell('r-1', 1_160, inDay(10));
    clock.advance(new Date('2026-12-03T07:00:00.000Z').getTime() - clock.now().getTime());
    await runJob();
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-1')] })).toEqual({
      ok: false,
      error: 'global-would-be-empty',
    });
    expect(await record()).toMatchObject({ status: 'stamped' });
    expect((await record())?.reissue ?? null).toBeNull();
  });

  it('finishes the reissue in progress before taking another set of receipts', async () => {
    await stampedGlobal();
    pac.failNext('issue', 'timeout');
    await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] });
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-3')] })).toEqual({
      ok: false,
      error: 'reissue-in-progress',
    });
  });

  it('answers busy while another instance holds the period', async () => {
    await stampedGlobal();
    await repos.jobLeases.acquire(`global-invoice:${STORE}:${DAY.key}`, 'api-2', clock.now(), 60_000);
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] })).toEqual({
      ok: false,
      error: 'busy',
    });
  });

  it('refuses after the art. 29-A deadline', async () => {
    await stampedGlobal();
    clock.advance(new Date('2027-04-02T12:00:00.000Z').getTime() - clock.now().getTime());
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] })).toEqual({
      ok: false,
      error: 'deadline-passed',
    });
    expect(pac.stamped).toBe(1);
  });

  it('lets a RESICO merchant reissue only within the month the global was issued', async () => {
    const resico = storeId('store-resico');
    await seedStore(resico, 'resico-tienda', RESICO);
    await sell('x-1', 1_000, inDay(10), resico);
    await sell('x-2', 2_000, inDay(20), resico);
    clock.advance(new Date('2026-12-03T07:00:00.000Z').getTime() - clock.now().getTime());
    await runJob();

    clock.advance(new Date('2027-01-01T07:00:00.000Z').getTime() - clock.now().getTime());
    expect(await reissue().execute({ storeId: resico, receiptIds: [receiptId('x-1')] })).toEqual({
      ok: false,
      error: 'resico-month-closed',
    });
  });

  describe('PAC answers', () => {
    /** The fake PAC, with one operation's answer replaced for the next call. */
    const scripted = (overrides: Partial<InvoicingGateway>): InvoicingGateway => ({
      registerIssuer: (input) => pac.registerIssuer(input),
      issue: (draft) => pac.issue(draft),
      cancel: (input) => pac.cancel(input),
      status: (store, uuid) => pac.status(store, uuid),
      ...overrides,
    });
    const reissueWith = (invoicing: InvoicingGateway) =>
      new ReissueGlobalInvoice({
        stores: repos.stores,
        receipts: repos.receipts,
        catalog: repos.catalog,
        globalInvoices: repos.globalInvoices,
        leases: repos.jobLeases,
        invoicing,
        clock,
        instanceId: 'api-1',
        ids: leaseIds,
        logger,
      });
    const request = { storeId: STORE, receiptIds: [receiptId('r-2')] };

    it('maps a rejected replacement to provider-rejected, keeps the original and drops the intent', async () => {
      await stampedGlobal();
      const gateway = scripted({ issue: async () => ({ ok: false, error: 'provider-rejected' }) });
      expect(await reissueWith(gateway).execute(request)).toEqual({ ok: false, error: 'provider-rejected' });
      expect(await record()).toMatchObject({ status: 'stamped', reissue: null });
      // Nothing is left in progress: another set of receipts can be reissued.
      value(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-3')] }));
      expect(await record(replacementKeyFor(DAY.key, [receiptId('r-1'), receiptId('r-2')]))).toMatchObject({
        receiptIds: ['r-1', 'r-2'],
      });
    });

    it('keeps the intent when the PAC rejects a retry after an earlier call may have stamped', async () => {
      await stampedGlobal();
      pac.failNext('issue', 'timeout');
      expect(await reissue().execute(request)).toEqual({ ok: false, error: 'provider-unavailable' });
      const rejected = scripted({ issue: async () => ({ ok: false, error: 'provider-rejected' }) });
      expect(await reissueWith(rejected).execute(request)).toEqual({ ok: false, error: 'provider-rejected' });
      expect(await record()).toMatchObject({
        status: 'stamped',
        reissue: { step: 'replacement', sent: true, replacementKey: R1 },
      });
      expect(logger.entries.some((e) => e.level === 'error' && /needs an operator/.test(e.message))).toBe(
        true,
      );
      // Another set of receipts cannot take over the key the PAC may hold.
      expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-3')] })).toEqual({
        ok: false,
        error: 'reissue-in-progress',
      });
    });

    it('stops with replacement-mismatch when the PAC answers a CFDI for another draft', async () => {
      await stampedGlobal();
      const other = scripted({
        issue: async (draft) => {
          const stamped = await pac.issue(draft);
          return stamped.ok ? { ok: true, value: { ...stamped.value, total: Money.of(1) } } : stamped;
        },
      });
      expect(await reissueWith(other).execute(request)).toEqual({ ok: false, error: 'replacement-mismatch' });
      expect(await record()).toMatchObject({
        status: 'stamped',
        reissue: { step: 'replacement', sent: true },
      });
      expect(await record(R1)).toBeNull();
    });

    it('waits when the cancellation needs acceptance, then finishes once the PAC confirms it', async () => {
      await stampedGlobal();
      const pending = scripted({ cancel: async () => ({ ok: true, value: 'pending-acceptance' }) });
      expect(await reissueWith(pending).execute(request)).toEqual({
        ok: false,
        error: 'cancellation-pending',
      });
      expect(await record()).toMatchObject({ status: 'stamped', reissue: { step: 'cancel' } });
      value(await reissue().execute(request));
      expect(await record()).toMatchObject({ status: 'cancelled' });
    });

    it('confirms an already-cancelled original through status, and does not assume it', async () => {
      await stampedGlobal();
      const stillActive = scripted({
        cancel: async () => ({ ok: false, error: 'already-cancelled' }),
        status: async (_store, uuid) => ({
          ok: true,
          value: { uuid, state: 'cancellation-rejected', total: Money.ZERO },
        }),
      });
      expect(await reissueWith(stillActive).execute(request)).toEqual({
        ok: false,
        error: 'provider-rejected',
      });
      const pendingAtPac = scripted({
        cancel: async () => ({ ok: false, error: 'already-cancelled' }),
        status: async (_store, uuid) => ({
          ok: true,
          value: { uuid, state: 'cancellation-pending', total: Money.ZERO },
        }),
      });
      expect(await reissueWith(pendingAtPac).execute(request)).toEqual({
        ok: false,
        error: 'cancellation-pending',
      });
      const statusDown = scripted({
        cancel: async () => ({ ok: false, error: 'already-cancelled' }),
        status: async () => ({ ok: false, error: 'timeout' }),
      });
      expect(await reissueWith(statusDown).execute(request)).toEqual({
        ok: false,
        error: 'provider-unavailable',
      });
      expect(await record()).toMatchObject({ status: 'stamped', reissue: { step: 'cancel' } });
    });

    it('passes on the PAC deadline answer and other cancel rejections', async () => {
      await stampedGlobal();
      const late = scripted({ cancel: async () => ({ ok: false, error: 'deadline-passed' }) });
      expect(await reissueWith(late).execute(request)).toEqual({ ok: false, error: 'deadline-passed' });
      // The replacement is stamped and the original could not be cancelled: two active CFDI.
      expect(logger.entries.some((e) => e.level === 'error' && /needs an operator/.test(e.message))).toBe(
        true,
      );
      const refused = scripted({ cancel: async () => ({ ok: false, error: 'replacement-required' }) });
      expect(await reissueWith(refused).execute(request)).toEqual({ ok: false, error: 'provider-rejected' });
    });
  });

  it('needs an active CSD to stamp the replacement', async () => {
    const store = await repos.stores.findById(STORE);
    const setup = store?.invoicing;
    if (!store || !setup) throw new Error('fixture');
    await stampedGlobal();
    // A new RFC drops the CSD.
    await repos.stores.save(
      store.configureInvoicing({ ...setup.issuer, rfc: 'NEW010101AB1' }, 'al-tiro', clock.now()),
    );
    expect(await reissue().execute({ storeId: STORE, receiptIds: [receiptId('r-2')] })).toEqual({
      ok: false,
      error: 'invoicing-not-active',
    });
  });
});
