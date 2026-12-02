import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EntryCode, Store, paymentAccount, storeId } from '@al-tiro/domain';
import { DEMO_STORE, aRequestedCheckout, aUnitProduct } from '@al-tiro/testing';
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
