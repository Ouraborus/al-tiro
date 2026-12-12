import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StoreMetricsDto, StoreProfileDto } from '@al-tiro/contracts';
import {
  Checkout,
  Money,
  Receipt,
  checkoutId,
  paymentRequestId,
  receiptId,
  storeId as toStoreId,
} from '@al-tiro/domain';
import { FixedClock, SequentialIds, aPaidCheckout } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { openSqliteDatabase } from '../../src/adapters/persistence/sqlite/sqlite-database.js';
import { composeApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import { authorization, client, errorCode, listen, signUpMerchant } from './support.js';

type HttpClient = ReturnType<typeof client>;

/**
 * The metrics endpoint on a real file database (the production shape, ADAPTERS=fake): sales come
 * from receipts written by the shopping flow, so this proves the derived columns are saved, not
 * only backfilled by the migration. The two demonstration stores are seeded like in production.
 */
async function startMetricsServer() {
  const dir = mkdtempSync(join(tmpdir(), 'al-tiro-metrics-http-'));
  const databasePath = join(dir, 'test.db');
  const clock = new FixedClock('2026-12-01T12:00:00.000Z');
  const logger = new MemoryLogger();
  const composed = composeApp(loadConfig({ DATABASE_PATH: databasePath, DEMO_DISCOUNT: 'false' }), {
    clock,
    ids: new SequentialIds('m'),
    logger,
    sseHeartbeatMs: 50,
  });
  await composed.ready;
  const { baseUrl, stop } = await listen(composed.app);
  return {
    composed,
    baseUrl,
    clock,
    databasePath,
    stop: async () => {
      await stop();
      composed.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** The two midnights of the America/Mexico_City day of 2026-12-02, as UTC instants. */
const LOCAL_DAY_2 = {
  from: new Date('2026-12-02T06:00:00.000Z'),
  to: new Date('2026-12-03T06:00:00.000Z'),
};

const ISSUER = { rfc: 'EKU9003173C9', name: 'ESCUELA KEMPER URGATE', regime: '601', postalCode: '42501' };

const metricsPath = (storeId: string, from: Date, to: Date): string =>
  `/v1/merchant/metrics?storeId=${encodeURIComponent(storeId)}` +
  `&from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`;

const createStore = async (http: HttpClient, token: string, name: string) => {
  const response = await http.post('/v1/stores', { name, copyCatalogFrom: 'demo' }, authorization(token));
  expect(response.status).toBe(200);
  return StoreProfileDto.parse(response.body);
};

/** Creates the merchant, its store and one quantity of milk (MXN 26.50). */
const setupMerchantWithStore = async (http: HttpClient, name = 'Abarrotes Métricas') => {
  const merchant = await signUpMerchant(http);
  const store = await createStore(http, merchant.token, name);
  return { merchant, store };
};

/**
 * Saves one real paid purchase through the repositories: the store created at `/alta` under
 * `ADAPTERS=fake` runs simulated (#397), so a real CoDi receipt cannot be produced over HTTP
 * here; the endpoint under test is the metrics read, not how the sale happened.
 */
const seedRealSale = async (
  server: Awaited<ReturnType<typeof startMetricsServer>>,
  store: StoreProfileDto,
  centavos: number,
  paidAt: Date,
) => {
  const base = aPaidCheckout(paidAt).toSnapshot();
  const requestId = paymentRequestId('pr-metrics-http');
  const checkout = Checkout.restore({
    ...base,
    id: checkoutId('co-metrics-http'),
    storeId: toStoreId(store.id),
    amount: Money.of(centavos),
    paymentRequest: base.paymentRequest ? { ...base.paymentRequest, id: requestId } : null,
    payment: base.payment
      ? { ...base.payment, paymentRequestId: requestId, amount: Money.of(centavos) }
      : null,
  });
  await server.composed.repositories.checkouts.save(checkout);
  const issued = Receipt.issue({ id: receiptId('r-metrics-http'), checkout, now: paidAt });
  if (!issued.ok) throw new Error(`fixture: ${issued.error}`);
  await server.composed.repositories.receipts.save(issued.value.receipt);
};

describe('merchant metrics over HTTP', () => {
  it('reports a real paid purchase of the merchant store in the local day', async () => {
    const server = await startMetricsServer();
    try {
      const http = client(server.baseUrl);
      const { merchant, store } = await setupMerchantWithStore(http);
      // The copied catalog is the demo one: buy its first unit product and keep its price.
      const copied = await server.composed.repositories.catalog.listByStore(toStoreId(store.id));
      const product = copied.find((item) => item.pricing.kind === 'unit' && item.barcode !== null);
      expect(product?.pricing.kind).toBe('unit');
      if (!product || product.pricing.kind !== 'unit') throw new Error('no unit product');
      const priceCentavos = product.pricing.price.centavos;
      await seedRealSale(server, store, priceCentavos, new Date('2026-12-01T12:00:00.000Z'));

      // 12:00Z is 06:00 in Mexico City, inside the local day of 2026-12-01.
      const response = await http.get(
        metricsPath(store.id, new Date('2026-12-01T06:00:00.000Z'), new Date('2026-12-02T06:00:00.000Z')),
        authorization(merchant.token),
      );
      expect(response.status).toBe(200);
      const metrics = StoreMetricsDto.parse(response.body);
      expect(metrics).toMatchObject({
        storeId: store.id,
        storeName: 'Abarrotes Métricas',
        timezone: 'America/Mexico_City',
        salesCentavos: priceCentavos,
        transactions: 1,
        averageTicketCentavos: priceCentavos,
        checks: { total: 0, matched: 0, mismatch: 0 },
        checkRate: 0,
      });
      expect(metrics.byHour).toHaveLength(24);
      expect(metrics.byHour[6]).toEqual({ hour: 6, transactions: 1, salesCentavos: priceCentavos });
      expect(metrics.byHour.reduce((sum, bucket) => sum + bucket.transactions, 0)).toBe(1);

      // The receipt was written with its derived columns, so the query never decodes snapshots.
      const db = openSqliteDatabase(server.databasePath);
      expect(
        db.prepare('SELECT issued_at, total_centavos FROM receipts WHERE store_id = ?').get(store.id),
      ).toEqual({ issued_at: '2026-12-01T12:00:00.000Z', total_centavos: priceCentavos });
      expect(db.prepare('SELECT paid_at FROM checkouts WHERE store_id = ?').get(store.id)).toEqual({
        paid_at: '2026-12-01T12:00:00.000Z',
      });
      db.close();
    } finally {
      await server.stop();
    }
  });

  it('keeps a sale made before local midnight in its local day and counts exit checks', async () => {
    const server = await startMetricsServer();
    try {
      const http = client(server.baseUrl);
      const { merchant, store } = await setupMerchantWithStore(http);
      const storeIdValue = toStoreId(store.id);

      // 2026-12-03T05:30Z is 23:30 on 2026-12-02 in Mexico City.
      const late = new Date('2026-12-03T05:30:00.000Z');
      const base = aPaidCheckout(late).toSnapshot();
      const requestId = paymentRequestId('pr-late');
      const checkout = Checkout.restore({
        ...base,
        id: checkoutId('co-late'),
        storeId: storeIdValue,
        paymentRequest: base.paymentRequest ? { ...base.paymentRequest, id: requestId } : null,
        payment: base.payment ? { ...base.payment, paymentRequestId: requestId } : null,
      });
      const issued = Receipt.issue({ id: receiptId('re-late'), checkout, now: late });
      if (!issued.ok) throw new Error(issued.error);
      await server.composed.repositories.receipts.save(issued.value.receipt);
      await server.composed.repositories.auditChecks.upsert({
        id: 'check-late',
        storeId: storeIdValue,
        receiptId: 're-late',
        outcome: 'mismatch',
        totalCentavos: 5_300,
        checkedAt: late,
      });

      const day2 = await http.get(
        metricsPath(store.id, LOCAL_DAY_2.from, LOCAL_DAY_2.to),
        authorization(merchant.token),
      );
      const metrics = StoreMetricsDto.parse(day2.body);
      expect(metrics.transactions).toBe(1);
      expect(metrics.salesCentavos).toBe(5_300);
      expect(metrics.byHour[23]).toEqual({ hour: 23, transactions: 1, salesCentavos: 5_300 });
      expect(metrics.checks).toEqual({ total: 1, matched: 0, mismatch: 1 });
      expect(metrics.checkRate).toBe(100);

      // The same sale is outside the next local day, which starts at 06:00Z.
      const day3 = StoreMetricsDto.parse(
        (
          await http.get(
            metricsPath(store.id, new Date('2026-12-03T06:00:00.000Z'), new Date('2026-12-04T06:00:00.000Z')),
            authorization(merchant.token),
          )
        ).body,
      );
      expect(day3.transactions).toBe(0);
      expect(day3.salesCentavos).toBe(0);
      expect(day3.checks).toEqual({ total: 0, matched: 0, mismatch: 0 });
    } finally {
      await server.stop();
    }
  });

  it('echoes the zone configured on the store and buckets its hours there (#146, #153)', async () => {
    const server = await startMetricsServer();
    try {
      const http = client(server.baseUrl);
      const { merchant, store } = await setupMerchantWithStore(http);
      const configured = await http.patch(
        `/v1/merchant/stores/${store.id}/invoicing`,
        { ...ISSUER, mode: 'al-tiro', timeZone: 'America/Cancun' },
        authorization(merchant.token),
      );
      expect(configured.status).toBe(200);

      // 2026-12-03T05:30Z is 00:30 on Dec 3 in Cancún (UTC−5), not 23:30 on Dec 2 in Mexico City.
      const at = new Date('2026-12-03T05:30:00.000Z');
      const base = aPaidCheckout(at).toSnapshot();
      const requestId = paymentRequestId('pr-zone');
      const checkout = Checkout.restore({
        ...base,
        id: checkoutId('co-zone'),
        storeId: toStoreId(store.id),
        paymentRequest: base.paymentRequest ? { ...base.paymentRequest, id: requestId } : null,
        payment: base.payment ? { ...base.payment, paymentRequestId: requestId } : null,
      });
      const issued = Receipt.issue({ id: receiptId('re-zone'), checkout, now: at });
      if (!issued.ok) throw new Error(issued.error);
      await server.composed.repositories.receipts.save(issued.value.receipt);

      const response = await http.get(
        metricsPath(store.id, new Date('2026-12-02T00:00:00.000Z'), new Date('2026-12-04T00:00:00.000Z')),
        authorization(merchant.token),
      );
      expect(response.status).toBe(200);
      const metrics = StoreMetricsDto.parse(response.body);
      expect(metrics.timezone).toBe('America/Cancun');
      expect(metrics.byHour[0]).toEqual({ hour: 0, transactions: 1, salesCentavos: 5_300 });
      expect(metrics.byHour[23]?.transactions).toBe(0);
    } finally {
      await server.stop();
    }
  });

  it('answers zeros for a store without sales, not an error', async () => {
    const server = await startMetricsServer();
    try {
      const http = client(server.baseUrl);
      const { merchant, store } = await setupMerchantWithStore(http);

      const response = await http.get(
        metricsPath(store.id, LOCAL_DAY_2.from, LOCAL_DAY_2.to),
        authorization(merchant.token),
      );
      expect(response.status).toBe(200);
      const metrics = StoreMetricsDto.parse(response.body);
      expect(metrics).toMatchObject({
        salesCentavos: 0,
        transactions: 0,
        averageTicketCentavos: 0,
        checks: { total: 0, matched: 0, mismatch: 0 },
        checkRate: 0,
      });
      expect(metrics.byHour.every((bucket) => bucket.transactions === 0)).toBe(true);
    } finally {
      await server.stop();
    }
  });

  it("answers store-not-found for another merchant's store, never its numbers", async () => {
    const server = await startMetricsServer();
    try {
      const http = client(server.baseUrl);
      const owner = await setupMerchantWithStore(http, 'Abarrotes de Katia');
      const intruder = await signUpMerchant(http, { name: 'Tienda Ajena' });

      const response = await http.get(
        metricsPath(owner.store.id, LOCAL_DAY_2.from, LOCAL_DAY_2.to),
        authorization(intruder.token),
      );
      expect([response.status, errorCode(response.body)]).toEqual([404, 'store-not-found']);
    } finally {
      await server.stop();
    }
  });

  it('requires a merchant session', async () => {
    const server = await startMetricsServer();
    try {
      const http = client(server.baseUrl);
      const { store } = await setupMerchantWithStore(http);
      const response = await http.get(metricsPath(store.id, LOCAL_DAY_2.from, LOCAL_DAY_2.to));
      expect([response.status, errorCode(response.body)]).toEqual([401, 'unauthorized']);
    } finally {
      await server.stop();
    }
  });

  it('validates the query string and the window bounds', async () => {
    const server = await startMetricsServer();
    try {
      const http = client(server.baseUrl);
      const { merchant, store } = await setupMerchantWithStore(http);
      const headers = authorization(merchant.token);
      const from = LOCAL_DAY_2.from;
      const to = LOCAL_DAY_2.to;
      const base = `/v1/merchant/metrics?storeId=${store.id}`;
      const cases: { readonly path: string; readonly label: string }[] = [
        { path: base, label: 'missing from and to' },
        { path: `${base}&from=${from.toISOString()}`, label: 'missing to' },
        { path: `${base}&from=nope&to=${to.toISOString()}`, label: 'malformed instant' },
        { path: `${base}&from=${to.toISOString()}&to=${from.toISOString()}`, label: 'inverted' },
        {
          path: `${base}&from=2024-01-01T00:00:00.000Z&to=${to.toISOString()}`,
          label: 'window longer than the retention',
        },
      ];
      for (const testCase of cases) {
        const response = await http.get(testCase.path, headers);
        expect([response.status, errorCode(response.body)], testCase.label).toEqual([
          400,
          'validation-failed',
        ]);
      }

      const unknownStore = await http.get(metricsPath('store-missing', from, to), headers);
      expect([unknownStore.status, errorCode(unknownStore.body)]).toEqual([404, 'store-not-found']);
    } finally {
      await server.stop();
    }
  });
});
