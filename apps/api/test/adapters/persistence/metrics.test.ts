import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Checkout,
  DEFAULT_TIME_ZONE,
  Receipt,
  checkoutId,
  paymentRequestId,
  receiptId,
  sessionId,
  storeId,
  type MexicanTimeZone,
} from '@al-tiro/domain';
import { FixedClock, aPaidCheckout, aRequestedCheckout } from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { encode } from '../../../src/adapters/persistence/sqlite/json-codec.js';
import { MIGRATIONS } from '../../../src/adapters/persistence/sqlite/migrations.js';
import { openSqliteDatabase } from '../../../src/adapters/persistence/sqlite/sqlite-database.js';
import {
  AUDIT_CHECKS_SQL,
  RECEIPTS_IN_WINDOW_SQL,
} from '../../../src/adapters/persistence/sqlite/sqlite-metrics-repository.js';
import { sqliteRepositories } from '../../../src/adapters/persistence/sqlite/sqlite-repositories.js';
import type { Repositories } from '../../../src/application/ports/repositories/index.js';

const STORE = storeId('store-metrics');

const paidCheckoutWith = (id: string, paidAt: Date) => {
  const base = aPaidCheckout(paidAt).toSnapshot();
  // The test builders share one payment request id; each checkout needs its own. A paid checkout
  // occupies its session's single active slot (migration 13), so each sale also needs a session.
  const requestId = paymentRequestId(`pr-${id}`);
  return Checkout.restore({
    ...base,
    id: checkoutId(id),
    sessionId: sessionId(`session-${id}`),
    storeId: STORE,
    paymentRequest: base.paymentRequest ? { ...base.paymentRequest, id: requestId } : null,
    payment: base.payment ? { ...base.payment, paymentRequestId: requestId } : null,
  });
};

const receiptFor = (checkout: Checkout, id: string, issuedAt: Date): Receipt => {
  const issued = Receipt.issue({ id: receiptId(id), checkout, now: issuedAt });
  if (!issued.ok) throw new Error(issued.error);
  return issued.value.receipt;
};

/** Saves one paid sale and its receipt in any adapter. */
const seedSale = async (repos: Repositories, id: string, issuedAt: Date): Promise<void> => {
  const checkout = paidCheckoutWith(id, issuedAt);
  await repos.checkouts.save(checkout);
  await repos.receipts.save(receiptFor(checkout, `re-${id}`, issuedAt));
};

/** The America/Mexico_City day of 2026-12-02, as a half-open UTC window. */
const WINDOW = {
  from: new Date('2026-12-02T06:00:00.000Z'),
  to: new Date('2026-12-03T06:00:00.000Z'),
};

const planFor = (
  db: ReturnType<typeof openSqliteDatabase>,
  sql: string,
  params: readonly (string | number)[],
) =>
  db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...params)
    .map((row) => String((row as { detail: string }).detail))
    .join('\n');

describe('metrics queries over SQLite', () => {
  const dirs: string[] = [];
  const tempFile = () => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-metrics-'));
    dirs.push(dir);
    return join(dir, 'metrics.db');
  };
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('migration 8 backfills the derived columns of existing receipts and paid checkouts', () => {
    const file = tempFile();
    const before = openSqliteDatabase(file, MIGRATIONS.slice(0, 7));
    const paidAt = new Date('2026-12-02T18:10:00.000Z');
    const checkout = paidCheckoutWith('co-old', paidAt);
    before
      .prepare(
        'INSERT INTO checkouts (id, store_id, session_id, created_at, payment_request_id, status, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        checkout.id,
        checkout.storeId,
        checkout.sessionId,
        checkout.createdAt.toISOString(),
        checkout.paymentRequest?.id ?? null,
        checkout.status,
        encode(checkout.toSnapshot()),
      );
    const receipt = receiptFor(checkout, 're-old', paidAt);
    before
      .prepare('INSERT INTO receipts (id, store_id, checkout_id, data) VALUES (?, ?, ?, ?)')
      .run(receipt.id, receipt.storeId, receipt.checkoutId, encode(receipt.toSnapshot()));
    before.close();

    // Reopening applies migration 8 only: the rows written before it gain the derived values.
    const upgraded = openSqliteDatabase(file);
    expect(
      upgraded.prepare('SELECT issued_at, total_centavos FROM receipts WHERE id = ?').get('re-old'),
    ).toEqual({ issued_at: paidAt.toISOString(), total_centavos: 5_300 });
    expect(upgraded.prepare('SELECT paid_at FROM checkouts WHERE id = ?').get('co-old')).toEqual({
      paid_at: paidAt.toISOString(),
    });
    upgraded.close();
  });

  it('the receipts and check queries use the indexes created by migration 8', () => {
    const db = openSqliteDatabase(':memory:');
    const params = [STORE, WINDOW.from.toISOString(), WINDOW.to.toISOString()];

    // The window is an indexed range scan; bucketing the hour happens after it, in application
    // code, because a per-row DST offset cannot be a fixed SQL shift (#153).
    const receiptsPlan = planFor(db, RECEIPTS_IN_WINDOW_SQL, params);
    expect(receiptsPlan).toContain('USING INDEX receipts_store_issued');
    expect(receiptsPlan).not.toContain('SCAN receipts');

    const checksPlan = planFor(db, AUDIT_CHECKS_SQL, params);
    expect(checksPlan).toContain('USING INDEX audit_checks_store_time');
    db.close();
  });

  it('reconciles receipts with paid checkouts for the same window and counts', async () => {
    const db = openSqliteDatabase(':memory:');
    const repos = sqliteRepositories(db);
    const sales = [
      { id: 'co-a', at: new Date('2026-12-02T07:00:00.000Z') },
      { id: 'co-b', at: new Date('2026-12-02T18:15:00.000Z') },
      { id: 'co-c', at: new Date('2026-12-03T05:30:00.000Z') },
    ];
    for (const sale of sales) {
      const checkout = paidCheckoutWith(sale.id, sale.at);
      await repos.checkouts.save(checkout);
      await repos.receipts.save(receiptFor(checkout, `re-${sale.id}`, sale.at));
    }
    // Never paid: no receipt, and it must not count as a transaction either.
    await repos.checkouts.save(aRequestedCheckout(new Date('2026-12-02T09:00:00.000Z')));

    const sample = await repos.metrics.read(STORE, WINDOW, DEFAULT_TIME_ZONE);
    const from = WINDOW.from.toISOString();
    const to = WINDOW.to.toISOString();
    const receipts = db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(total_centavos), 0) AS centavos
         FROM receipts WHERE store_id = ? AND issued_at >= ? AND issued_at < ?`,
      )
      .get(STORE, from, to) as { count: number; centavos: number };
    const checkouts = db
      .prepare(
        `SELECT COUNT(*) AS count, COALESCE(SUM(json_extract(data, '$.amount."$money"')), 0) AS centavos
         FROM checkouts WHERE store_id = ? AND status = 'paid' AND paid_at >= ? AND paid_at < ?`,
      )
      .get(STORE, from, to) as { count: number; centavos: number };

    expect(sample.transactions).toBe(3);
    expect(Number(receipts.count)).toBe(3);
    expect(Number(checkouts.count)).toBe(3);
    expect(sample.salesCentavos).toBe(5_300 * 3);
    expect(Number(receipts.centavos)).toBe(sample.salesCentavos);
    expect(Number(checkouts.centavos)).toBe(sample.salesCentavos);

    // The derived `paid_at` column is written on save, not only backfilled by the migration.
    expect(db.prepare('SELECT paid_at FROM checkouts WHERE id = ?').get('co-b')).toEqual({
      paid_at: sales[1]?.at.toISOString(),
    });
    db.close();
  });

  it('keeps the same numbers after reopening the file database (a deploy restarts the process)', async () => {
    const file = tempFile();
    const at = new Date('2026-12-02T18:15:00.000Z');
    const first = openSqliteDatabase(file);
    const repos = sqliteRepositories(first);
    const checkout = paidCheckoutWith('co-deploy', at);
    await repos.checkouts.save(checkout);
    await repos.receipts.save(receiptFor(checkout, 're-deploy', at));
    await repos.auditChecks.record({
      id: 'check-deploy',
      storeId: STORE,
      receiptId: 're-deploy',
      outcome: 'matched',
      totalCentavos: 5_300,
      checkedAt: at,
    });
    const before = await repos.metrics.read(STORE, WINDOW, DEFAULT_TIME_ZONE);
    first.close();

    const reopenedDb = openSqliteDatabase(file);
    const reopened = sqliteRepositories(reopenedDb);
    expect(await reopened.metrics.read(STORE, WINDOW, DEFAULT_TIME_ZONE)).toEqual(before);
    expect(before).toMatchObject({
      salesCentavos: 5_300,
      transactions: 1,
      checks: { total: 1, matched: 1, mismatch: 0 },
    });
    reopenedDb.close();
  });

  it('keeps the minute before midnight of one local day in that day', async () => {
    const db = openSqliteDatabase(':memory:');
    const repos = sqliteRepositories(db);
    const clock = new FixedClock('2026-12-03T05:30:00.000Z');
    const checkout = paidCheckoutWith('co-late', clock.now());
    await repos.checkouts.save(checkout);
    await repos.receipts.save(receiptFor(checkout, 're-late', clock.now()));

    const localDay = await repos.metrics.read(STORE, WINDOW, DEFAULT_TIME_ZONE);
    expect(localDay.byHour[23]).toEqual({ hour: 23, transactions: 1, salesCentavos: 5_300 });

    // The next local day starts at 06:00Z: the same sale is outside it.
    const nextDay = await repos.metrics.read(
      STORE,
      {
        from: new Date('2026-12-03T06:00:00.000Z'),
        to: new Date('2026-12-04T06:00:00.000Z'),
      },
      DEFAULT_TIME_ZONE,
    );
    expect(nextDay.transactions).toBe(0);
    db.close();
  });

  it("buckets 23:30 local in the store's zone, not in a fixed Mexico City hour (#153)", async () => {
    const db = openSqliteDatabase(':memory:');
    const repos = sqliteRepositories(db);
    // 2026-12-03T05:30Z is 23:30 on Dec 2 in Mexico City (UTC−6) and 00:30 on Dec 3 in Cancún
    // (UTC−5), so the same receipt belongs to a different local hour in each store's zone.
    await seedSale(repos, 'co-zone', new Date('2026-12-03T05:30:00.000Z'));
    const window = {
      from: new Date('2026-12-02T00:00:00.000Z'),
      to: new Date('2026-12-04T00:00:00.000Z'),
    };

    const mexicoCity = await repos.metrics.read(STORE, window, 'America/Mexico_City');
    expect(mexicoCity.byHour[23]).toEqual({ hour: 23, transactions: 1, salesCentavos: 5_300 });
    expect(mexicoCity.byHour[0]?.transactions).toBe(0);

    const cancun = await repos.metrics.read(STORE, window, 'America/Cancun');
    expect(cancun.byHour[0]).toEqual({ hour: 0, transactions: 1, salesCentavos: 5_300 });
    expect(cancun.byHour[23]?.transactions).toBe(0);
    db.close();
  });

  it('follows the US daylight-saving switch inside one Tijuana window (#153)', async () => {
    const db = openSqliteDatabase(':memory:');
    const repos = sqliteRepositories(db);
    // US daylight saving ends on 2026-11-01 at 02:00 local (09:00Z). 08:30Z is 01:30 PDT (UTC−7)
    // and 10:30Z is 02:30 PST (UTC−8): with one fixed offset either receipt would land in the
    // wrong bucket (03:30 or 00:30), so both buckets prove the per-receipt offset.
    await seedSale(repos, 'co-before-dst', new Date('2026-11-01T08:30:00.000Z'));
    await seedSale(repos, 'co-after-dst', new Date('2026-11-01T10:30:00.000Z'));
    const window = {
      from: new Date('2026-11-01T00:00:00.000Z'),
      to: new Date('2026-11-02T00:00:00.000Z'),
    };

    const sample = await repos.metrics.read(STORE, window, 'America/Tijuana');
    expect(sample.transactions).toBe(2);
    expect(sample.byHour[1]).toEqual({ hour: 1, transactions: 1, salesCentavos: 5_300 });
    expect(sample.byHour[2]).toEqual({ hour: 2, transactions: 1, salesCentavos: 5_300 });
    expect(sample.byHour[0]?.transactions).toBe(0);
    expect(sample.byHour[3]?.transactions).toBe(0);
    db.close();
  });

  it('matches the in-memory adapter for every zone and DST side (repository parity)', async () => {
    const sales = [
      { id: 'co-parity-1', at: new Date('2026-11-01T08:30:00.000Z') },
      { id: 'co-parity-2', at: new Date('2026-11-01T10:30:00.000Z') },
      { id: 'co-parity-3', at: new Date('2026-12-02T18:15:00.000Z') },
      { id: 'co-parity-4', at: new Date('2026-12-03T05:30:00.000Z') },
    ];
    const window = {
      from: new Date('2026-11-01T00:00:00.000Z'),
      to: new Date('2026-12-04T00:00:00.000Z'),
    };
    const inMemory = inMemoryRepositories();
    const db = openSqliteDatabase(':memory:');
    const sqlite = sqliteRepositories(db);
    for (const repos of [inMemory, sqlite]) {
      for (const sale of sales) await seedSale(repos, sale.id, sale.at);
      await repos.auditChecks.record({
        id: 'check-parity',
        storeId: STORE,
        receiptId: 're-co-parity-3',
        outcome: 'mismatch',
        totalCentavos: 5_300,
        checkedAt: new Date('2026-12-02T20:00:00.000Z'),
      });
    }

    const zones: readonly MexicanTimeZone[] = [
      'America/Mexico_City',
      'America/Cancun',
      'America/Tijuana',
      'America/Ciudad_Juarez',
      'America/Hermosillo',
    ];
    for (const zone of zones) {
      const fromSqlite = await sqlite.metrics.read(STORE, window, zone);
      expect(await inMemory.metrics.read(STORE, window, zone)).toEqual(fromSqlite);
    }
    // The same data does bucket differently per zone: the two adapters are not agreeing on zeros.
    const tijuana = await sqlite.metrics.read(STORE, window, 'America/Tijuana');
    const cancun = await sqlite.metrics.read(STORE, window, 'America/Cancun');
    expect(tijuana.byHour).not.toEqual(cancun.byHour);
    db.close();
  });
});
