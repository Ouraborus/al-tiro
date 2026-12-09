import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MerchantSessionDto, MerchantStoresResponse, StoreMetricsDto } from '@al-tiro/contracts';
import { FixedClock, SequentialIds } from '@al-tiro/testing';
import { describe, expect, it } from 'vitest';
import { MemoryLogger } from '../../src/adapters/logging/json-logger.js';
import { openSqliteDatabase } from '../../src/adapters/persistence/sqlite/sqlite-database.js';
import { composeApp, type ComposedApp } from '../../src/main/composition-root.js';
import { loadConfig } from '../../src/main/config.js';
import {
  DEMO_MERCHANT_EMAIL,
  DEMO_MERCHANT_ID,
  DEMO_MERCHANT_PASSWORD,
  DEMO_SALES_STORE_ID,
  demoLocalInstant,
} from '../../src/main/seed/demo-sales.js';
import { authorization, client, errorCode, listen, signUpMerchant } from './support.js';

/** Friday 2026-12-04, 18:00 UTC = 12:00 in America/Mexico_City. */
const NOW = '2026-12-04T18:00:00.000Z';
/** 2026-12-04, 08:00 local: before the first demonstration sale of the day. */
const MORNING = '2026-12-04T14:00:00.000Z';
/** 2026-12-04, 20:00 local: every demonstration slot of the day is in the past. */
const EVENING = '2026-12-05T02:00:00.000Z';
const DAY_MS = 24 * 60 * 60 * 1000;
/** The demo database outlived its first seeded week (#293). */
const EIGHT_DAYS_LATER = new Date(new Date(NOW).getTime() + 8 * DAY_MS).toISOString();

const metricsWindow = (now: Date = new Date(NOW)) => ({
  from: demoLocalInstant(now, 6, 0, 0),
  to: new Date(demoLocalInstant(now, 0, 0, 0).getTime() + DAY_MS),
});

const metricsPath = (storeId: string, now: Date = new Date(NOW)) => {
  const { from, to } = metricsWindow(now);
  return (
    `/v1/merchant/metrics?storeId=${encodeURIComponent(storeId)}` +
    `&from=${encodeURIComponent(from.toISOString())}&to=${encodeURIComponent(to.toISOString())}`
  );
};

/** Signs in with the published demonstration credential (docs/OPERATIONS.md). */
const signInDemoMerchant = async (http: ReturnType<typeof client>) => {
  const response = await http.post('/v1/merchant/sessions', {
    email: DEMO_MERCHANT_EMAIL,
    password: DEMO_MERCHANT_PASSWORD,
  });
  expect(response.status).toBe(200);
  return MerchantSessionDto.parse(response.body);
};

interface TestServer {
  readonly composed: ComposedApp;
  readonly baseUrl: string;
  readonly databasePath: string;
  readonly logger: MemoryLogger;
  readonly clock: FixedClock;
  stop(): Promise<void>;
}

const startServer = async (options: {
  readonly seedDemoSales: boolean;
  readonly dir?: string;
  readonly now?: string;
}): Promise<TestServer> => {
  const dir = options.dir ?? mkdtempSync(join(tmpdir(), 'al-tiro-demo-sales-'));
  const databasePath = join(dir, 'test.db');
  const logger = new MemoryLogger();
  const clock = new FixedClock(options.now ?? NOW);
  const composed = composeApp(
    loadConfig({
      DATABASE_PATH: databasePath,
      ...(options.seedDemoSales ? { SEED_DEMO_SALES: 'true' } : {}),
    }),
    { clock, ids: new SequentialIds('d'), logger, sseHeartbeatMs: 50 },
  );
  await composed.ready;
  const { baseUrl, stop } = await listen(composed.app);
  return {
    composed,
    baseUrl,
    databasePath,
    logger,
    clock,
    stop: async () => {
      await stop();
      composed.close();
    },
  };
};

const removeDir = (server: TestServer): void =>
  rmSync(join(server.databasePath, '..'), { recursive: true, force: true });

describe('demonstration sales seed (#108)', () => {
  it('boots a labelled week the demo merchant reads from /panel, reconciled with the database', async () => {
    const server = await startServer({ seedDemoSales: true });
    try {
      const http = client(server.baseUrl);
      const session = await signInDemoMerchant(http);
      expect(session.merchant.id).toBe(DEMO_MERCHANT_ID);
      expect(server.logger.entries).toContainEqual(
        expect.objectContaining({ message: 'demo sales loaded (test data)' }),
      );

      // `/panel` resolves the store from the merchant's own list: the seeded fictional store.
      const stores = MerchantStoresResponse.parse(
        (await http.get('/v1/merchant/stores', authorization(session.token))).body,
      );
      expect(stores.stores.map((store) => store.id)).toEqual([DEMO_SALES_STORE_ID]);
      const seededStore = stores.stores[0];
      expect(seededStore?.paymentMode).toBe('demo');
      expect(seededStore?.connected).toBe(false);

      const response = await http.get(metricsPath(DEMO_SALES_STORE_ID), authorization(session.token));
      expect(response.status).toBe(200);
      const metrics = StoreMetricsDto.parse(response.body);
      expect(metrics.demoData).toBe(true);
      expect(metrics.timezone).toBe('America/Mexico_City');
      // Noon local: six past days plus the one slot of "today" already due, never the future.
      expect(metrics.transactions).toBe(25);
      expect(metrics.salesCentavos).toBeGreaterThan(0);
      // Six past days have their check each; today's exit check is later in the day.
      expect(metrics.checks).toEqual({ total: 6, matched: 4, mismatch: 2 });
      expect(metrics.byHour.reduce((sum, bucket) => sum + bucket.transactions, 0)).toBe(metrics.transactions);

      // The consistency test of #35, for the seeded rows: receipts == paid checkouts in the window.
      const db = openSqliteDatabase(server.databasePath);
      const { from, to } = metricsWindow();
      const windowSql = [DEMO_SALES_STORE_ID, from.toISOString(), to.toISOString()] as const;
      const receipts = db
        .prepare(
          `SELECT COUNT(*) AS count, COALESCE(SUM(total_centavos), 0) AS centavos
           FROM receipts WHERE store_id = ? AND issued_at >= ? AND issued_at < ?`,
        )
        .get(...windowSql) as { count: number; centavos: number };
      const checkouts = db
        .prepare(
          `SELECT COUNT(*) AS count, COALESCE(SUM(json_extract(data, '$.amount."$money"')), 0) AS centavos
           FROM checkouts WHERE store_id = ? AND status = 'paid' AND paid_at >= ? AND paid_at < ?`,
        )
        .get(...windowSql) as { count: number; centavos: number };
      expect(Number(receipts.count)).toBe(metrics.transactions);
      expect(Number(receipts.centavos)).toBe(metrics.salesCentavos);
      expect(Number(checkouts.count)).toBe(metrics.transactions);
      expect(Number(checkouts.centavos)).toBe(metrics.salesCentavos);

      // The seeded store is never live: simulated payments, no pey credentials, no account.
      const storeRow = db.prepare('SELECT data FROM stores WHERE id = ?').get(DEMO_SALES_STORE_ID) as {
        data: string;
      };
      const stored = JSON.parse(storeRow.data) as {
        merchantId: string;
        paymentMode: string;
        demoData: boolean;
        paymentAccount?: unknown;
      };
      expect(stored.merchantId).toBe(DEMO_MERCHANT_ID);
      expect(stored.paymentMode).toBe('demo');
      expect(stored.demoData).toBe(true);
      expect(stored.paymentAccount ?? null).toBeNull();
      db.close();
    } finally {
      await server.stop();
      removeDir(server);
    }
  });

  it("never labels or seeds a merchant's own store", async () => {
    const server = await startServer({ seedDemoSales: true });
    try {
      const http = client(server.baseUrl);
      const merchant = await signUpMerchant(http);
      const created = await http.post(
        '/v1/stores',
        { name: 'Abarrotes de una persona real' },
        authorization(merchant.token),
      );
      expect(created.status).toBe(200);
      const store = created.body as { id: string };

      const response = await http.get(metricsPath(store.id), authorization(merchant.token));
      expect(response.status).toBe(200);
      const metrics = StoreMetricsDto.parse(response.body);
      expect(metrics).toMatchObject({
        transactions: 0,
        salesCentavos: 0,
        demoData: false,
        checks: { total: 0, matched: 0, mismatch: 0 },
      });
    } finally {
      await server.stop();
      removeDir(server);
    }
  });

  it('seeds nothing when the flag is off (the default)', async () => {
    const server = await startServer({ seedDemoSales: false });
    try {
      const http = client(server.baseUrl);
      const signIn = await http.post('/v1/merchant/sessions', {
        email: DEMO_MERCHANT_EMAIL,
        password: DEMO_MERCHANT_PASSWORD,
      });
      expect([signIn.status, errorCode(signIn.body)]).toEqual([401, 'invalid-credentials']);

      const db = openSqliteDatabase(server.databasePath);
      const receipts = db.prepare('SELECT COUNT(*) AS count FROM receipts').get() as { count: number };
      const checks = db.prepare('SELECT COUNT(*) AS count FROM audit_checks').get() as {
        count: number;
      };
      const storeRow = db.prepare('SELECT data FROM stores WHERE id = ?').get(DEMO_SALES_STORE_ID) as {
        data: string;
      };
      const stored = JSON.parse(storeRow.data) as { merchantId?: string | null; demoData?: boolean };
      expect(Number(receipts.count)).toBe(0);
      expect(Number(checks.count)).toBe(0);
      expect(stored.merchantId ?? null).toBeNull();
      expect(stored.demoData ?? false).toBe(false);
      db.close();
    } finally {
      await server.stop();
      removeDir(server);
    }
  });

  it('is idempotent across restarts on the same database', async () => {
    const first = await startServer({ seedDemoSales: true });
    const dir = join(first.databasePath, '..');
    let counts: { receipts: number; checks: number };
    try {
      const db = openSqliteDatabase(first.databasePath);
      counts = {
        receipts: (db.prepare('SELECT COUNT(*) AS count FROM receipts').get() as { count: number }).count,
        checks: (db.prepare('SELECT COUNT(*) AS count FROM audit_checks').get() as { count: number }).count,
      };
      db.close();
    } finally {
      await first.stop();
    }

    // A second boot over the same disk: the seed finds its own rows and writes nothing twice.
    const second = await startServer({ seedDemoSales: true, dir });
    try {
      expect(second.logger.entries).not.toContainEqual(
        expect.objectContaining({ message: 'demo sales loaded (test data)' }),
      );
      const db = openSqliteDatabase(second.databasePath);
      const after = {
        receipts: (db.prepare('SELECT COUNT(*) AS count FROM receipts').get() as { count: number }).count,
        checks: (db.prepare('SELECT COUNT(*) AS count FROM audit_checks').get() as { count: number }).count,
      };
      db.close();
      expect(after).toEqual(counts);
      expect(after.receipts).toBeGreaterThan(0);
      expect(after.checks).toBe(6);
    } finally {
      await second.stop();
      removeDir(second);
    }
  });

  it('keeps /panel populated when the demo database outlives its first seeded week (#293)', async () => {
    const first = await startServer({ seedDemoSales: true });
    const dir = join(first.databasePath, '..');
    let firstWeek: number;
    try {
      const http = client(first.baseUrl);
      const session = await signInDemoMerchant(http);
      firstWeek = StoreMetricsDto.parse(
        (await http.get(metricsPath(DEMO_SALES_STORE_ID), authorization(session.token))).body,
      ).transactions;
      expect(firstWeek).toBe(25);
    } finally {
      await first.stop();
    }

    // Eight days later the same Render disk boots again: the week must roll, not stay frozen.
    const second = await startServer({ seedDemoSales: true, dir, now: EIGHT_DAYS_LATER });
    try {
      expect(second.logger.entries).toContainEqual(
        expect.objectContaining({ message: 'demo sales loaded (test data)' }),
      );
      const http = client(second.baseUrl);
      const session = await signInDemoMerchant(http);
      const now = second.clock.now();
      const metrics = StoreMetricsDto.parse(
        (await http.get(metricsPath(DEMO_SALES_STORE_ID, now), authorization(session.token))).body,
      );
      // Same populated week a judge saw on the first day, now ending eight days later.
      expect(metrics.transactions).toBe(firstWeek);
      expect(metrics.checks).toEqual({ total: 6, matched: 4, mismatch: 2 });
      expect(metrics.demoData).toBe(true);

      const db = openSqliteDatabase(second.databasePath);
      const future = db
        .prepare('SELECT COUNT(*) AS count FROM receipts WHERE issued_at > ?')
        .get(now.toISOString()) as { count: number };
      const total = db.prepare('SELECT COUNT(*) AS count FROM receipts').get() as { count: number };
      db.close();
      // Nothing dated in the future, and the old rows stay (retention owns them, not the seed).
      expect(Number(future.count)).toBe(0);
      expect(Number(total.count)).toBe(50);
    } finally {
      await second.stop();
      removeDir(second);
    }
  });

  it('fills the rest of "today" from the hourly maintenance job (#293)', async () => {
    const server = await startServer({ seedDemoSales: true, now: MORNING });
    try {
      const http = client(server.baseUrl);
      const session = await signInDemoMerchant(http);
      const auth = authorization(session.token);
      const morning = server.clock.now();
      const before = StoreMetricsDto.parse(
        (await http.get(metricsPath(DEMO_SALES_STORE_ID, morning), auth)).body,
      );
      expect(before.transactions).toBe(24);

      // The store stays open: at 20:00 local every demonstration slot of the day has passed.
      server.clock.advance(new Date(EVENING).getTime() - morning.getTime());
      await server.composed.maintenance.execute();

      // Twelve hours later the demonstration session expired too, so sign in again.
      const eveningSession = await signInDemoMerchant(http);
      const evening = server.clock.now();
      const after = StoreMetricsDto.parse(
        (await http.get(metricsPath(DEMO_SALES_STORE_ID, evening), authorization(eveningSession.token))).body,
      );
      expect(after.transactions).toBe(28);
      expect(after.checks).toEqual({ total: 7, matched: 5, mismatch: 2 });
      expect(server.logger.entries).toContainEqual(
        expect.objectContaining({ message: 'demo sales refreshed (test data)' }),
      );

      const db = openSqliteDatabase(server.databasePath);
      const future = db
        .prepare('SELECT COUNT(*) AS count FROM receipts WHERE issued_at > ?')
        .get(evening.toISOString()) as { count: number };
      db.close();
      expect(Number(future.count)).toBe(0);
    } finally {
      await server.stop();
      removeDir(server);
    }
  });
});
