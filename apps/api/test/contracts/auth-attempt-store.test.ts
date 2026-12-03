import { describe } from 'vitest';
import { InMemoryAuthAttemptStore } from '../../src/adapters/persistence/in-memory/in-memory-auth-attempt-store.js';
import { openSqliteDatabase } from '../../src/adapters/persistence/sqlite/sqlite-database.js';
import { SqliteAuthAttemptStore } from '../../src/adapters/persistence/sqlite/sqlite-repositories.js';
import { describeAuthAttemptStoreContract } from './auth-attempt-store.contract.js';

describe('AuthAttemptStore adapters', () => {
  describeAuthAttemptStoreContract('in-memory', () => new InMemoryAuthAttemptStore());
  describeAuthAttemptStoreContract(
    'SQLite',
    () => new SqliteAuthAttemptStore(openSqliteDatabase(':memory:')),
  );
});
