import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { openSqliteDatabase } from '../../src/adapters/persistence/sqlite/sqlite-database.js';
import { EncryptedSecretStore } from '../../src/adapters/secrets/encrypted-secret-store.js';
import { InMemorySecretStore } from '../../src/adapters/secrets/in-memory-secret-store.js';
import { InMemorySecretRecords } from '../../src/adapters/secrets/secret-records.js';
import { SqliteSecretRecords } from '../../src/adapters/secrets/sqlite-secret-records.js';
import { describeSecretStoreContract } from './secret-store.contract.js';

const masterKey = () => ({ id: 'k1', key: randomBytes(32) });

describeSecretStoreContract('InMemorySecretStore', () => new InMemorySecretStore());

describeSecretStoreContract(
  'EncryptedSecretStore + in-memory records',
  () => new EncryptedSecretStore({ records: new InMemorySecretRecords(), activeKey: masterKey() }),
);

describeSecretStoreContract(
  'EncryptedSecretStore + SQLite records',
  () =>
    new EncryptedSecretStore({
      records: new SqliteSecretRecords(openSqliteDatabase(':memory:')),
      activeKey: masterKey(),
    }),
);

describe('secret store durability (#177)', () => {
  const masterKey = { id: 'k1', key: randomBytes(32) };

  it('marks the in-memory fake as not durable', () => {
    expect(new InMemorySecretStore().durable).toBe(false);
  });

  it('marks every encrypted store as durable at rest', () => {
    expect(
      new EncryptedSecretStore({ records: new InMemorySecretRecords(), activeKey: masterKey }).durable,
    ).toBe(true);
    expect(
      new EncryptedSecretStore({
        records: new SqliteSecretRecords(openSqliteDatabase(':memory:')),
        activeKey: masterKey,
      }).durable,
    ).toBe(true);
  });
});
