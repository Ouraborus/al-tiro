import type { DatabaseSync } from 'node:sqlite';
import { inMemoryRepositories } from '../../adapters/persistence/in-memory/in-memory-repositories.js';
import { openSqliteDatabase } from '../../adapters/persistence/sqlite/sqlite-database.js';
import { RepositoryStoreDirectory } from '../../adapters/stores/repository-store-directory.js';
import { sqliteRepositories } from '../../adapters/persistence/sqlite/sqlite-repositories.js';
import type { Repositories } from '../../application/ports/repositories/index.js';
import type { AppConfig } from '../config.js';
import type { CompositionOverrides } from './types.js';

/**
 * Where the aggregates live: one SQLite database on disk (or `:memory:`), behind repository
 * adapters. Tests may pass repositories directly, in which case no database is opened.
 */
export interface Persistence {
  /** The open database handle, `null` for in-memory repositories or a test override. */
  readonly database: DatabaseSync | null;
  readonly repositories: Repositories;
  /** Entry code / id → store profile, read through the store repository. */
  readonly directory: RepositoryStoreDirectory;
  /** Closes the database once; safe to call more than once (repeated shutdown signals, #178). */
  close(): void;
}

export function wirePersistence(config: AppConfig, overrides: CompositionOverrides): Persistence {
  const database = overrides.repositories ? null : openDatabase(config.databasePath);
  const repositories =
    overrides.repositories ?? (database ? sqliteRepositories(database) : inMemoryRepositories());
  let databaseClosed = false;
  return {
    database,
    repositories,
    directory: new RepositoryStoreDirectory(repositories.stores),
    close: () => {
      if (databaseClosed) return;
      databaseClosed = true;
      database?.close();
    },
  };
}

function openDatabase(path: string): DatabaseSync | null {
  return path === ':memory:' ? null : openSqliteDatabase(path);
}
