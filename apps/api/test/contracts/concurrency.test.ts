import { inMemoryRepositories } from '../../src/adapters/persistence/in-memory/in-memory-repositories.js';
import { openSqliteDatabase } from '../../src/adapters/persistence/sqlite/sqlite-database.js';
import { sqliteRepositories } from '../../src/adapters/persistence/sqlite/sqlite-repositories.js';
import { describeConcurrencyContract } from './concurrency.contract.js';

describeConcurrencyContract('in-memory', inMemoryRepositories);
describeConcurrencyContract('SQLite', () => sqliteRepositories(openSqliteDatabase(':memory:')));
