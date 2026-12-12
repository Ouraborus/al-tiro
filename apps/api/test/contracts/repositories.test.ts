import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Checkout,
  EntryCode,
  Receipt,
  ShoppingSession,
  Store,
  checkoutId,
  receiptId,
  paymentAccount,
  paymentRequestId,
  sessionId,
  storeId,
} from '@al-tiro/domain';
import { DEMO_STORE, aPaidCheckout, aRequestedCheckout, aUnitProduct } from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { encode } from '../../src/adapters/persistence/sqlite/json-codec.js';
import { MIGRATIONS } from '../../src/adapters/persistence/sqlite/migrations.js';
import { openSqliteDatabase, schemaVersion } from '../../src/adapters/persistence/sqlite/sqlite-database.js';
import { sqliteRepositories } from '../../src/adapters/persistence/sqlite/sqlite-repositories.js';
import { describeRepositoriesContract } from './repositories.contract.js';

const unwrap = <T>(result: { ok: true; value: T } | { ok: false; error: string }): T => {
  if (!result.ok) throw new Error(result.error);
  return result.value;
};

describeRepositoriesContract('in-memory', inMemoryRepositories);
describeRepositoriesContract('SQLite', () => sqliteRepositories(openSqliteDatabase(':memory:')));

describe('SQLite database', () => {
  const dirs: string[] = [];
  const tempFile = () => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-'));
    dirs.push(dir);
    return join(dir, 'test.db');
  };

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('applies migrations once and survives reopening the same file', async () => {
    const file = tempFile();
    const first = openSqliteDatabase(file);
    expect(schemaVersion(first)).toBe(MIGRATIONS.at(-1)?.version);
    await sqliteRepositories(first).catalog.save(aUnitProduct());
    first.close();

    const reopened = openSqliteDatabase(file);
    expect(schemaVersion(reopened)).toBe(MIGRATIONS.at(-1)?.version);
    expect(await sqliteRepositories(reopened).catalog.listByStore(DEMO_STORE)).toHaveLength(1);
    reopened.close();
  });

  it('gives one winner when two connections to the same file claim one delivery (#222)', async () => {
    const file = tempFile();
    const firstDb = openSqliteDatabase(file);
    const secondDb = openSqliteDatabase(file);
    const first = sqliteRepositories(firstDb);
    const second = sqliteRepositories(secondDb);
    const identity = { storeId: DEMO_STORE, provider: 'pey', eventId: 'evt-shared' };
    const now = new Date('2026-12-03T07:00:00.000Z');

    const [a, b] = await Promise.all([
      first.providerEvents.claim(identity, now, 60_000),
      second.providerEvents.claim(identity, now, 60_000),
    ]);
    expect([a.outcome, b.outcome].sort()).toEqual(['duplicate', 'new']);

    // A completion written through one connection is visible to the other, so it can never replay.
    await first.providerEvents.complete(identity);
    expect(await second.providerEvents.claim(identity, new Date(now.getTime() + 3_600_000), 60_000)).toEqual({
      outcome: 'duplicate',
      reason: 'completed',
    });
    firstDb.close();
    secondDb.close();
  });

  it('migration 2 backfills session and creation time for existing checkouts', async () => {
    const file = tempFile();
    const v1 = openSqliteDatabase(file, MIGRATIONS.slice(0, 1));
    const checkout = aRequestedCheckout();
    v1.prepare(
      'INSERT INTO checkouts (id, store_id, payment_request_id, status, data) VALUES (?, ?, ?, ?, ?)',
    ).run(
      checkout.id,
      checkout.storeId,
      checkout.paymentRequest?.id ?? null,
      checkout.status,
      encode(checkout.toSnapshot()),
    );
    v1.close();

    const upgraded = openSqliteDatabase(file);
    const repos = sqliteRepositories(upgraded);
    expect((await repos.checkouts.findLatestBySessionId(checkout.sessionId))?.id).toBe(checkout.id);
    expect((await repos.checkouts.listRequested()).map((c) => c.id)).toEqual([checkout.id]);
    upgraded.close();
  });

  it('migration 9 backfills the bank account of stores connected before it existed', async () => {
    const file = tempFile();
    const before = openSqliteDatabase(file, MIGRATIONS.slice(0, 8));
    const account = unwrap(
      paymentAccount({
        provider: 'pey',
        secretRef: 'store/store-old/pey',
        apiKeyId: 'key_old',
        bankAccountId: 'bank_old',
        connectedAt: new Date(0),
      }),
    );
    const store = unwrap(
      Store.register({
        id: storeId('store-old'),
        name: 'Tienda vieja',
        branch: null,
        entryCode: unwrap(EntryCode.parse('tienda-vieja')),
        paymentMode: 'demo',
        now: new Date('2026-12-01T10:00:00.000Z'),
      }),
    ).connectPaymentAccount(account);
    before
      .prepare(
        'INSERT INTO stores (id, entry_code, api_key_id, merchant_id, created_at, data) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(
        store.id,
        store.entryCode,
        account.apiKeyId,
        null,
        store.createdAt.toISOString(),
        encode(store.toSnapshot()),
      );
    before.close();

    const upgraded = openSqliteDatabase(file);
    expect(upgraded.prepare('SELECT bank_account_id FROM stores WHERE id = ?').get('store-old')).toEqual({
      bank_account_id: 'bank_old',
    });
    // The new lookup can route a delivery written before the column existed.
    expect((await sqliteRepositories(upgraded).stores.findByBankAccountId('bank_old'))?.id).toBe('store-old');
    upgraded.close();
  });

  it('migration 13 closes duplicate active checkouts before adding the one-active index (#174)', () => {
    const file = tempFile();
    const before = openSqliteDatabase(file, MIGRATIONS.slice(0, 12));

    const labels = (checkout: Checkout, id: string, session: string, request: string): Checkout => {
      const snapshot = checkout.toSnapshot();
      return Checkout.restore({
        ...snapshot,
        id: checkoutId(id),
        sessionId: sessionId(session),
        paymentRequest: snapshot.paymentRequest && {
          ...snapshot.paymentRequest,
          id: paymentRequestId(request),
        },
      });
    };
    const requestedOf = (id: string, session: string, request: string, at: string): Checkout =>
      labels(aRequestedCheckout(new Date(at)), id, session, request);
    const paidOf = (id: string, session: string, request: string, at: string): Checkout =>
      labels(aPaidCheckout(new Date(at)), id, session, request);

    const insert = (checkout: Checkout): void => {
      before
        .prepare(
          `INSERT INTO checkouts (id, store_id, session_id, created_at, payment_request_id, status, data)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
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
    };

    // A settled payment outranks a newer request: cleanup must never rewrite `paid` as failed.
    insert(paidOf('co-paid', 'session-a', 'pr-paid', '2026-12-01T10:00:00.000Z'));
    insert(requestedOf('co-newer', 'session-a', 'pr-newer', '2026-12-01T12:00:00.000Z'));
    // Two requests for one session (the double-charge race): keep the newest, close the rest.
    insert(requestedOf('co-old', 'session-b', 'pr-old', '2026-12-01T11:00:00.000Z'));
    insert(requestedOf('co-new', 'session-b', 'pr-new', '2026-12-01T12:00:00.000Z'));
    // A single active checkout is left alone.
    insert(paidOf('co-lone', 'session-c', 'pr-lone', '2026-12-01T09:00:00.000Z'));
    before.close();

    const upgraded = openSqliteDatabase(file);
    const row = (id: string) =>
      upgraded.prepare('SELECT status, data FROM checkouts WHERE id = ?').get(id) as {
        status: string;
        data: string;
      };
    expect(row('co-paid').status).toBe('paid');
    expect(row('co-lone').status).toBe('paid');
    expect(row('co-new').status).toBe('requested');
    expect(row('co-newer').status).toBe('failed');
    expect(row('co-old').status).toBe('failed');
    // The JSON snapshot (what the aggregate restores) agrees with the indexed column.
    expect(JSON.parse(row('co-newer').data)).toMatchObject({
      status: 'failed',
      failureReason: expect.stringContaining('superseded'),
    });
    expect(JSON.parse(row('co-old').data)).toMatchObject({ status: 'failed' });

    // The index exists and a second active checkout for a session can no longer be written.
    expect(
      upgraded
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'checkouts_one_active_per_session'",
        )
        .get(),
    ).toEqual({ name: 'checkouts_one_active_per_session' });
    const extra = requestedOf('co-extra', 'session-c', 'pr-extra', '2026-12-01T13:00:00.000Z');
    expect(() =>
      upgraded
        .prepare(
          `INSERT INTO checkouts (id, store_id, session_id, created_at, payment_request_id, status, data)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          extra.id,
          extra.storeId,
          extra.sessionId,
          extra.createdAt.toISOString(),
          'pr-extra',
          extra.status,
          encode(extra.toSnapshot()),
        ),
    ).toThrow(/UNIQUE constraint failed: checkouts\.session_id/);
    upgraded.close();

    // Reopening does not run the cleanup again: the migration is recorded, not repeated.
    const reopened = openSqliteDatabase(file);
    expect(
      (reopened.prepare('SELECT status FROM checkouts WHERE id = ?').get('co-new') as { status: string })
        .status,
    ).toBe('requested');
    reopened.close();
  });

  it('applies a missing migration even when a later one is already recorded', () => {
    const file = tempFile();
    // A database that received migration 6 before migration 5 existed on its branch.
    const skipped = MIGRATIONS.filter((m) => m.version !== 5);
    const early = openSqliteDatabase(file, skipped);
    expect(
      early.prepare("SELECT name FROM sqlite_master WHERE name = 'secret_records'").get(),
    ).toBeUndefined();
    early.close();

    const upgraded = openSqliteDatabase(file);
    expect(upgraded.prepare("SELECT name FROM sqlite_master WHERE name = 'secret_records'").get()).toEqual({
      name: 'secret_records',
    });
    const versions = (
      upgraded.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as {
        version: number;
      }[]
    ).map((r) => r.version);
    expect(versions).toEqual(MIGRATIONS.map((m) => m.version));
    upgraded.close();
  });

  it('rolls back a failing migration and reports which one failed', () => {
    const broken = [...MIGRATIONS, { version: 999, name: 'broken', sql: 'CREATE TABLE products (id TEXT);' }];
    expect(() => openSqliteDatabase(':memory:', broken)).toThrow(/Migration 999 \(broken\) failed/);
  });
});

describe('audit check attribution column', () => {
  it('keeps the nullable legacy attribution column, null for every account-session check', async () => {
    const db = openSqliteDatabase(':memory:');
    const repos = sqliteRepositories(db);
    const checkedAt = new Date('2026-12-01T12:00:00.000Z');

    // The column stayed in the append-only schema; with the account session as the only staff
    // credential there is no token id to write, so every check records null.
    await repos.auditChecks.upsert({
      id: 'check-1',
      storeId: DEMO_STORE,
      receiptId: 'r-1',
      outcome: 'matched',
      totalCentavos: 5_300,
      checkedAt,
    });

    expect(db.prepare('SELECT staff_token_id FROM audit_checks ORDER BY id').all()).toEqual([
      { staff_token_id: null },
    ]);
    db.close();
  });
});

describe('audit evidence amounts (#85)', () => {
  it('migration 17 backfills the amount from the receipt snapshot and keeps it indexed', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-audit-'));
    const file = join(dir, 'audit.db');
    const before = openSqliteDatabase(
      file,
      MIGRATIONS.filter((migration) => migration.version < 17),
    );
    const issued = Receipt.issue({
      id: receiptId('r-evidence'),
      checkout: aPaidCheckout(),
      now: new Date('2026-12-01T12:00:00.000Z'),
    });
    if (!issued.ok) throw new Error(issued.error);
    // Written by the pre-#85 code, so via SQL against the schema of that version (today's
    // repository writes columns later migrations added).
    before
      .prepare('INSERT INTO receipts (id, store_id, checkout_id, data) VALUES (?, ?, ?, ?)')
      .run(
        'r-evidence',
        DEMO_STORE,
        issued.value.receipt.checkoutId,
        encode(issued.value.receipt.toSnapshot()),
      );
    // A check written by the pre-#85 code: no amount column existed yet.
    const insertLegacy = before.prepare(
      `INSERT INTO audit_checks (id, store_id, receipt_id, outcome, checked_at)
       VALUES (?, ?, ?, 'mismatch', ?)`,
    );
    insertLegacy.run('check-with-receipt', DEMO_STORE, 'r-evidence', '2026-12-01T12:05:00.000Z');
    insertLegacy.run('check-without-receipt', DEMO_STORE, 'r-gone', '2026-12-01T12:06:00.000Z');
    before.close();

    const upgraded = openSqliteDatabase(file);
    expect(upgraded.prepare('SELECT id, total_centavos FROM audit_checks ORDER BY id').all()).toEqual([
      { id: 'check-with-receipt', total_centavos: 5_300 },
      // Its receipt is gone: no amount to show, so it is not evidence the panel can list.
      { id: 'check-without-receipt', total_centavos: null },
    ]);
    expect(
      upgraded
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'audit_checks_store_outcome_time'",
        )
        .get(),
    ).toEqual({ name: 'audit_checks_store_outcome_time' });

    const evidence = await sqliteRepositories(upgraded).auditChecks.recent(DEMO_STORE, {
      since: new Date('2026-01-01T00:00:00.000Z'),
      limit: 10,
      outcome: 'mismatch',
    });
    expect(evidence).toEqual([
      {
        receiptId: 'r-evidence',
        totalCentavos: 5_300,
        outcome: 'mismatch',
        checkedAt: new Date('2026-12-01T12:05:00.000Z'),
      },
    ]);
    upgraded.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('one audit check per receipt (#307)', () => {
  it('migration 21 deduplicates keeping a mismatch, then the unique index enforces the rule', () => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-audit-upsert-'));
    const file = join(dir, 'audit.db');
    const before = openSqliteDatabase(
      file,
      MIGRATIONS.filter((migration) => migration.version < 21),
    );
    const insert = before.prepare(
      `INSERT INTO audit_checks (id, store_id, receipt_id, outcome, total_centavos, checked_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    );
    // A double tap plus a mismatch on the same receipt: the mismatch is the evidence to keep.
    insert.run('check-1', DEMO_STORE, 'r-dup', 'matched', 2_650, '2026-12-01T10:00:00.000Z');
    insert.run('check-2', DEMO_STORE, 'r-dup', 'matched', 2_650, '2026-12-01T10:01:00.000Z');
    insert.run('check-3', DEMO_STORE, 'r-dup', 'mismatch', 2_650, '2026-12-01T10:02:00.000Z');
    // Duplicates without a mismatch keep the earliest check.
    insert.run('check-4', DEMO_STORE, 'r-matched', 'matched', 1_000, '2026-12-01T11:00:00.000Z');
    insert.run('check-5', DEMO_STORE, 'r-matched', 'matched', 1_000, '2026-12-01T11:05:00.000Z');
    before.close();

    const upgraded = openSqliteDatabase(file);
    expect(
      upgraded.prepare('SELECT id, receipt_id, outcome FROM audit_checks ORDER BY receipt_id').all(),
    ).toEqual([
      { id: 'check-3', receipt_id: 'r-dup', outcome: 'mismatch' },
      { id: 'check-4', receipt_id: 'r-matched', outcome: 'matched' },
    ]);
    expect(
      upgraded
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'audit_checks_store_receipt'",
        )
        .get(),
    ).toEqual({ name: 'audit_checks_store_receipt' });
    // A raw insert of a second check for the same receipt is now impossible.
    expect(() =>
      upgraded
        .prepare(
          `INSERT INTO audit_checks (id, store_id, receipt_id, outcome, total_centavos, checked_at)
           VALUES ('check-6', ?, 'r-dup', 'matched', 2_650, '2026-12-01T12:00:00.000Z')`,
        )
        .run(DEMO_STORE),
    ).toThrow(/UNIQUE/);

    upgraded.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('session retention lookups (#105)', () => {
  it('migration 18 backfills the session expiry and adds the store/expiry index', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-retention-'));
    const file = join(dir, 'retention.db');
    const before = openSqliteDatabase(
      file,
      MIGRATIONS.filter((migration) => migration.version < 18),
    );
    const legacy = ShoppingSession.start({
      id: sessionId('s-legacy'),
      storeId: DEMO_STORE,
      now: new Date('2026-11-01T00:00:00.000Z'),
      ttlMs: 60 * 60 * 1_000,
    });
    before
      .prepare('INSERT INTO sessions (id, store_id, data) VALUES (?, ?, ?)')
      .run(legacy.id, legacy.storeId, encode(legacy.toSnapshot()));
    before.close();

    const upgraded = openSqliteDatabase(file);
    // Existing rows are dated from their own snapshot, so the sweep can find them.
    expect(upgraded.prepare('SELECT expires_at FROM sessions WHERE id = ?').get('s-legacy')).toEqual({
      expires_at: legacy.expiresAt.toISOString(),
    });
    expect(
      upgraded
        .prepare("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'sessions_store_expires'")
        .get(),
    ).toEqual({ name: 'sessions_store_expires' });
    expect(
      await sqliteRepositories(upgraded).sessions.deleteExpiredBefore(
        DEMO_STORE,
        new Date('2026-11-01T02:00:00.000Z'),
        10,
      ),
    ).toBe(1);
    upgraded.close();
    rmSync(dir, { recursive: true, force: true });
  });
});
