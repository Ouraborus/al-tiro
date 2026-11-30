import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEMO_STORE, aRequestedCheckout, aUnitProduct } from '@al-tiro/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { encode } from '../../src/adapters/persistence/sqlite/json-codec.js';
import { MIGRATIONS } from '../../src/adapters/persistence/sqlite/migrations.js';
import { openSqliteDatabase, schemaVersion } from '../../src/adapters/persistence/sqlite/sqlite-database.js';
import { sqliteRepositories } from '../../src/adapters/persistence/sqlite/sqlite-repositories.js';
import { describeRepositoriesContract } from './repositories.contract.js';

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

  it('rolls back a failing migration and reports which one failed', () => {
    const broken = [...MIGRATIONS, { version: 999, name: 'broken', sql: 'CREATE TABLE products (id TEXT);' }];
    expect(() => openSqliteDatabase(':memory:', broken)).toThrow(/Migration 999 \(broken\) failed/);
  });
});
