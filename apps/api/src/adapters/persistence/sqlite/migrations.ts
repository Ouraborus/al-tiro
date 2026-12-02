/**
 * Schema migrations, applied in order at startup. Never edit a released migration: add a new one.
 * Aggregates are stored as JSON snapshots (`data`) plus the columns needed for lookups and
 * uniqueness. Every table carries `store_id` (multi-tenancy, docs/ARCHITECTURE.md).
 */
export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
      CREATE TABLE products (
        id         TEXT PRIMARY KEY,
        store_id   TEXT NOT NULL,
        name       TEXT NOT NULL,
        barcode    TEXT,
        item_code  TEXT,
        data       TEXT NOT NULL
      ) STRICT;
      CREATE UNIQUE INDEX products_store_barcode ON products (store_id, barcode) WHERE barcode IS NOT NULL;
      CREATE UNIQUE INDEX products_store_item_code ON products (store_id, item_code) WHERE item_code IS NOT NULL;

      CREATE TABLE sessions (
        id        TEXT PRIMARY KEY,
        store_id  TEXT NOT NULL,
        data      TEXT NOT NULL
      ) STRICT;

      CREATE TABLE carts (
        id          TEXT PRIMARY KEY,
        store_id    TEXT NOT NULL,
        session_id  TEXT NOT NULL UNIQUE,
        data        TEXT NOT NULL
      ) STRICT;

      CREATE TABLE checkouts (
        id                  TEXT PRIMARY KEY,
        store_id            TEXT NOT NULL,
        payment_request_id  TEXT UNIQUE,
        status              TEXT NOT NULL,
        data                TEXT NOT NULL
      ) STRICT;
      CREATE INDEX checkouts_store_status ON checkouts (store_id, status);

      CREATE TABLE receipts (
        id           TEXT PRIMARY KEY,
        store_id     TEXT NOT NULL,
        checkout_id  TEXT NOT NULL UNIQUE,
        data         TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    version: 2,
    name: 'checkouts by session and age',
    sql: `
      ALTER TABLE checkouts ADD COLUMN session_id TEXT;
      ALTER TABLE checkouts ADD COLUMN created_at TEXT;
      UPDATE checkouts SET
        session_id = json_extract(data, '$.sessionId'),
        created_at = json_extract(data, '$.createdAt."$date"');
      CREATE INDEX checkouts_session_created ON checkouts (session_id, created_at);
    `,
  },
  {
    version: 3,
    name: 'stores',
    sql: `
      CREATE TABLE stores (
        id          TEXT PRIMARY KEY,
        entry_code  TEXT NOT NULL UNIQUE,
        created_at  TEXT NOT NULL,
        data        TEXT NOT NULL
      ) STRICT;
      CREATE UNIQUE INDEX stores_entry_code ON stores (entry_code);
    `,
  },
  {
    version: 4,
    name: 'audit checks',
    sql: `
      CREATE TABLE audit_checks (
        id          TEXT PRIMARY KEY,
        store_id    TEXT NOT NULL,
        receipt_id  TEXT NOT NULL,
        outcome     TEXT NOT NULL,
        checked_at  TEXT NOT NULL
      ) STRICT;
      CREATE INDEX audit_checks_store_time ON audit_checks (store_id, checked_at);
    `,
  },
];
