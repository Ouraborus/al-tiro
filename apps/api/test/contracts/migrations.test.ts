import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  Receipt,
  ShoppingSession,
  Store,
  checkoutId,
  merchantId,
  paymentAccount,
  receiptId,
  sessionId,
  storeId,
} from '@al-tiro/domain';
import { DEMO_STORE, aLockedCart, aPaidCheckout, aUnitProduct } from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { encode } from '../../src/adapters/persistence/sqlite/json-codec.js';
import { MIGRATIONS } from '../../src/adapters/persistence/sqlite/migrations.js';
import { openSqliteDatabase, schemaVersion } from '../../src/adapters/persistence/sqlite/sqlite-database.js';
import { sqliteRepositories } from '../../src/adapters/persistence/sqlite/sqlite-repositories.js';
import { present } from '../support/concurrency.js';

const SESSION = sessionId('session-1');
const CHECKOUT = checkoutId('co-1');
const RECEIPT = 'r-legacy';
const ISSUED_AT = new Date('2026-12-01T12:02:00.000Z');
/** A window that contains the legacy sale, far from any time-zone boundary. */
const WINDOW = { from: new Date('2026-11-01T00:00:00Z'), to: new Date('2026-12-31T00:00:00Z') };

/**
 * Upgrading a persisted database (#186).
 *
 * The old schema is built from the real `MIGRATIONS` array (its first entry, version 1), never
 * from copied DDL; the rows are the same JSON snapshots the adapters write. The test does not
 * hard-code the current version: it reads `MIGRATIONS.at(-1)`, so adding migrations keeps it
 * valid. Running the migrator a second time must be a no-op.
 */
describe('schema upgrades from the oldest migration (#186)', () => {
  const dirs: string[] = [];

  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it('keeps the data readable when a version-1 database is migrated to the current schema', async () => {
    expect(MIGRATIONS.length).toBeGreaterThan(1);
    const latest = present(MIGRATIONS.at(-1), 'last migration');
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-upgrade-'));
    dirs.push(dir);
    const file = join(dir, 'al-tiro.db');

    const product = aUnitProduct();
    const barcode = present(product.barcode, 'product barcode');
    const session = ShoppingSession.start({
      id: SESSION,
      storeId: DEMO_STORE,
      now: new Date('2026-12-01T11:59:00.000Z'),
    });
    // The builders are one coherent visit: cart and checkout share session-1/co-1.
    const cart = aLockedCart();
    const checkout = aPaidCheckout();
    const visitCart = cart.toSnapshot();
    const visitCheckout = checkout.toSnapshot();
    const issued = Receipt.issue({ id: receiptId(RECEIPT), checkout, now: ISSUED_AT });
    if (!issued.ok) throw new Error(`fixture: ${issued.error}`);
    const receipt = issued.value.receipt;

    // Build the database at version 1 using the real migration list, then write rows that only
    // use columns version 1 has (the same encoded snapshots the current adapters produce).
    const before = openSqliteDatabase(file, MIGRATIONS.slice(0, 1));
    expect(schemaVersion(before)).toBe(MIGRATIONS[0]?.version);
    before
      .prepare(
        'INSERT INTO products (id, store_id, name, barcode, item_code, data) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(product.id, product.storeId, product.name, barcode.value, null, encode(product));
    before
      .prepare('INSERT INTO sessions (id, store_id, data) VALUES (?, ?, ?)')
      .run(session.id, session.storeId, encode(session.toSnapshot()));
    before
      .prepare('INSERT INTO carts (id, store_id, session_id, data) VALUES (?, ?, ?, ?)')
      .run(visitCart.id, visitCart.storeId, visitCart.sessionId, encode(visitCart));
    before
      .prepare(
        'INSERT INTO checkouts (id, store_id, payment_request_id, status, data) VALUES (?, ?, ?, ?, ?)',
      )
      .run(
        CHECKOUT,
        visitCheckout.storeId,
        visitCheckout.paymentRequest?.id ?? null,
        visitCheckout.status,
        encode(visitCheckout),
      );
    before
      .prepare('INSERT INTO receipts (id, store_id, checkout_id, data) VALUES (?, ?, ?, ?)')
      .run(RECEIPT, receipt.storeId, checkout.id, encode(receipt.toSnapshot()));
    before.close();

    // First boot after the upgrade: every pending migration runs.
    const upgraded = openSqliteDatabase(file);
    expect(schemaVersion(upgraded)).toBe(latest.version);
    // ADR-0022: the reviewer account is the audit identity; the old token column stays nullable.
    const auditColumns = (
      upgraded.prepare('PRAGMA table_info(audit_checks)').all() as unknown as readonly {
        name: string;
      }[]
    ).map((column) => column.name);
    expect(auditColumns).toEqual(expect.arrayContaining(['reviewer_account_id', 'staff_token_id']));
    const repos = sqliteRepositories(upgraded);

    expect((await repos.catalog.findByBarcode(DEMO_STORE, barcode))?.name).toBe(product.name);
    expect((await repos.sessions.findById(SESSION))?.toSnapshot()).toEqual(session.toSnapshot());
    expect((await repos.carts.findBySessionId(SESSION))?.toSnapshot()).toEqual(visitCart);
    const storedCheckout = present(await repos.checkouts.findById(CHECKOUT), 'checkout');
    expect(storedCheckout.status).toBe('paid');
    // Migration 26: rows written before the simulated flag existed are real, never simulated.
    expect(storedCheckout.simulated).toBe(false);
    // Migration 2 derives the indexed columns from the snapshot the old code wrote.
    expect(storedCheckout.sessionId).toBe(SESSION);
    expect(storedCheckout.payment?.reference).toBe('SPEI-TRACK-1');
    expect((await repos.receipts.findById(receiptId(RECEIPT)))?.toSnapshot()).toEqual(receipt.toSnapshot());
    // Migration 26: the legacy receipt is real, never simulated.
    expect((await repos.receipts.findById(receiptId(RECEIPT)))?.simulated).toBe(false);

    // Migration 8 backfills the derived columns, so the read model (the app's metrics query)
    // sees the legacy sale without decoding every snapshot.
    const metrics = await repos.metrics.read(DEMO_STORE, WINDOW, 'America/Mexico_City');
    expect(metrics.transactions).toBe(1);
    expect(metrics.salesCentavos).toBe(5_300);
    // The legacy sale is real: it never lands in the simulated bucket (#397).
    expect(metrics.simulatedTransactions).toBe(0);
    expect(metrics.simulatedSalesCentavos).toBe(0);

    const ledger = (db: typeof upgraded) =>
      (
        db.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as {
          version: number;
        }[]
      ).map((row) => row.version);
    expect(ledger(upgraded)).toEqual(MIGRATIONS.map((migration) => migration.version));
    upgraded.close();

    // Second boot: the migrator is idempotent, and the data is still there.
    const reopened = openSqliteDatabase(file);
    expect(schemaVersion(reopened)).toBe(latest.version);
    expect(ledger(reopened)).toEqual(MIGRATIONS.map((migration) => migration.version));
    expect((await sqliteRepositories(reopened).catalog.findByBarcode(DEMO_STORE, barcode))?.name).toBe(
      product.name,
    );
    expect((await sqliteRepositories(reopened).receipts.findById(receiptId(RECEIPT)))?.id).toBe(RECEIPT);
    reopened.close();
  });

  it('migrates from scratch and reopening applies nothing twice', () => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-scratch-'));
    dirs.push(dir);
    const file = join(dir, 'scratch.db');
    const latest = present(MIGRATIONS.at(-1), 'last migration');

    const first = openSqliteDatabase(file);
    expect(schemaVersion(first)).toBe(latest.version);
    first.close();

    const second = openSqliteDatabase(file);
    expect(schemaVersion(second)).toBe(latest.version);
    const applied = second.prepare('SELECT COUNT(*) AS count FROM schema_migrations').get() as {
      count: number;
    };
    expect(Number(applied.count)).toBe(MIGRATIONS.length);
    second.close();
  });
});

describe('reviewer store assignments (#336)', () => {
  it('migration 22 copies every legacy reviewer storeId into one assignment row', () => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-reviewers-'));
    const file = join(dir, 'reviewers.db');
    const before = openSqliteDatabase(
      file,
      MIGRATIONS.filter((migration) => migration.version < 22),
    );
    const createdAt = new Date('2026-12-01T12:00:00.000Z');
    const insert = before.prepare('INSERT INTO merchants (id, email, created_at, data) VALUES (?, ?, ?, ?)');
    // Two accounts written before the assignment table existed. Only the reviewer carries a
    // store in its snapshot; the seller never did.
    insert.run(
      'merchant-legacy-reviewer',
      'revisor@example.com',
      createdAt.toISOString(),
      encode({
        id: 'merchant-legacy-reviewer',
        name: 'Revisor',
        email: 'revisor@example.com',
        password: { hash: 'h', salt: 's' },
        role: 'reviewer',
        storeId: DEMO_STORE,
        createdAt,
      }),
    );
    insert.run(
      'merchant-seller',
      'duena@example.com',
      createdAt.toISOString(),
      encode({
        id: 'merchant-seller',
        name: 'Dueña',
        email: 'duena@example.com',
        password: { hash: 'h', salt: 's' },
        role: 'seller',
        storeId: null,
        createdAt,
      }),
    );
    before.close();

    const upgraded = openSqliteDatabase(file);
    expect(
      upgraded
        .prepare(
          'SELECT reviewer_account_id, store_id, assigned_by, assigned_at FROM reviewer_store_assignments',
        )
        .all(),
    ).toEqual([
      {
        reviewer_account_id: 'merchant-legacy-reviewer',
        store_id: DEMO_STORE,
        assigned_by: null,
        assigned_at: createdAt.toISOString(),
      },
    ]);
    // The index serves "who verifies this store".
    expect(
      upgraded
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'reviewer_store_assignments_store'",
        )
        .get(),
    ).toEqual({ name: 'reviewer_store_assignments_store' });

    upgraded.close();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('retired store-katia fixture (#340)', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  const legacyAccount = () => {
    const account = paymentAccount({
      provider: 'pey',
      apiKeyId: '01JKEYKATIA2',
      bankAccountId: '01JBANKATIA2',
      secretRef: 'store/store-katia/pey',
      webhookUrl: 'https://al-tiro.onrender.com/v1/webhooks/payments/store-katia',
      codiStatus: 'ACTIVE',
      connectedAt: new Date('2026-12-02T12:00:00.000Z'),
    });
    if (!account.ok) throw new Error(`fixture: ${account.error}`);
    return account.value;
  };

  /** The production row: the team's real store seeded before #340, with real sales history. */
  const legacyStore = (owner: string | null) =>
    Store.restore({
      id: storeId('store-katia'),
      name: 'Tienda de Katia',
      branch: null,
      entryCode: 'katia',
      paymentMode: 'live',
      createdAt: new Date('2026-12-02T12:00:00.000Z'),
      merchantId: owner === null ? null : merchantId(owner),
      paymentAccount: legacyAccount(),
    });

  /** Opens the file with every migration before #340's, then inserts the production rows. */
  const seedLegacyDisk = (owner: string | null) => {
    const dir = mkdtempSync(join(tmpdir(), 'al-tiro-katia-'));
    dirs.push(dir);
    const file = join(dir, 'al-tiro.db');
    const before = openSqliteDatabase(
      file,
      MIGRATIONS.filter((migration) => migration.version < 23),
    );
    const store = legacyStore(owner);
    before
      .prepare('INSERT INTO stores (id, entry_code, created_at, data, merchant_id) VALUES (?, ?, ?, ?, ?)')
      .run(store.id, store.entryCode, store.createdAt.toISOString(), encode(store.toSnapshot()), owner);
    // Real charges, receipts and audit rows that are the production evidence: never deleted.
    before
      .prepare('INSERT INTO checkouts (id, store_id, status, data) VALUES (?, ?, ?, ?)')
      .run('co-katia', store.id, 'paid', '{"id":"co-katia","storeId":"store-katia","status":"paid"}');
    before
      .prepare('INSERT INTO receipts (id, store_id, checkout_id, data) VALUES (?, ?, ?, ?)')
      .run('r-katia', store.id, 'co-katia', '{"id":"r-katia","storeId":"store-katia"}');
    before
      .prepare(
        'INSERT INTO audit_checks (id, store_id, receipt_id, outcome, checked_at) VALUES (?, ?, ?, ?, ?)',
      )
      .run('check-katia', store.id, 'r-katia', 'matched', '2026-12-03T12:00:00.000Z');
    before.close();
    return file;
  };

  // Later migrations may add columns (#342 adds `checkouts.buyer_account_id`, NULL for these
  // rows): compare only the columns that existed before #340, which must stay byte-identical.
  const history = (db: ReturnType<typeof openSqliteDatabase>) =>
    ['checkouts', 'receipts', 'audit_checks'].map((table) =>
      (
        db.prepare(`SELECT * FROM ${table} WHERE store_id = 'store-katia' ORDER BY id`).all() as Record<
          string,
          unknown
        >[]
      ).map((row) => {
        const copy = { ...row };
        // Columns added after #340 (its own PR left this list to the migrations that follow).
        delete copy['buyer_account_id'];
        delete copy['simulated'];
        return copy;
      }),
    );

  it('archives an ownerless row: suspended, katia-archivo, demo, with its history untouched', async () => {
    const file = seedLegacyDisk(null);
    const before = openSqliteDatabase(
      file,
      MIGRATIONS.filter((migration) => migration.version < 23),
    );
    const originalHistory = history(before);
    expect(originalHistory.flat()).toHaveLength(3);
    before.close();

    const upgraded = openSqliteDatabase(file);
    const repos = sqliteRepositories(upgraded);
    const store = await repos.stores.findById(storeId('store-katia'));
    expect(store?.entryCode).toBe('katia-archivo');
    expect(store?.paymentMode).toBe('demo');
    expect(store?.isSuspended).toBe(true);
    expect(store?.suspensionReason).toBe('merchant');
    expect(store?.merchantId).toBeNull();
    // The old QR stops starting visits, and `/s/katia` is free for the team's registered store.
    expect(await repos.stores.findByEntryCode('katia')).toBeNull();
    expect((await repos.stores.findByEntryCode('katia-archivo'))?.id).toBe('store-katia');
    // The pey key id is freed too, so the team can connect the same key to the new store.
    expect(await repos.stores.findByApiKeyId('01JKEYKATIA2')).toBeNull();
    expect(store?.paymentAccount?.apiKeyId).toBeNull();
    // Evidence: every charge, receipt and audit row is still there and byte-identical.
    expect(history(upgraded)).toEqual(originalHistory);
    upgraded.close();

    // Running the migrator again (a redeploy) applies nothing twice.
    const reopened = openSqliteDatabase(file);
    expect(history(reopened)).toEqual(originalHistory);
    expect((await sqliteRepositories(reopened).stores.findById(storeId('store-katia')))?.entryCode).toBe(
      'katia-archivo',
    );
    reopened.close();
  });

  it('leaves an owned row untouched: #332 adopters keep their store and its entry code', async () => {
    const file = seedLegacyDisk('merchant-katia');
    const upgraded = openSqliteDatabase(file);
    const store = await sqliteRepositories(upgraded).stores.findById(storeId('store-katia'));
    expect(store?.toSnapshot()).toEqual(legacyStore('merchant-katia').toSnapshot());
    expect(store?.entryCode).toBe('katia');
    expect(store?.paymentMode).toBe('live');
    expect(store?.isSuspended).toBe(false);
    // It is still the store behind /s/katia: only the ownerless fixture is archived.
    expect((await sqliteRepositories(upgraded).stores.findByEntryCode('katia'))?.id).toBe('store-katia');
    expect(history(upgraded).flat()).toHaveLength(3);
    upgraded.close();
  });
});
