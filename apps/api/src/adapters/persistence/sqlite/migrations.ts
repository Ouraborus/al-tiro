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
  {
    version: 5,
    name: 'secret records',
    // Encrypted secrets (ADR-0006): ciphertext, nonce, tag and master key id only, never plaintext.
    // The ref is opaque and namespaced by tenant (`store/<storeId>/…`), so it carries the store.
    sql: `
      CREATE TABLE secret_records (
        ref         TEXT PRIMARY KEY,
        key_id      TEXT NOT NULL,
        iv          TEXT NOT NULL,
        ciphertext  TEXT NOT NULL,
        auth_tag    TEXT NOT NULL
      ) STRICT;
      CREATE INDEX secret_records_key_id ON secret_records (key_id);
    `,
  },
  {
    version: 6,
    name: 'stores by payment account key',
    sql: `
      ALTER TABLE stores ADD COLUMN api_key_id TEXT;
      UPDATE stores SET api_key_id = json_extract(data, '$.paymentAccount.apiKeyId');
      CREATE UNIQUE INDEX stores_api_key_id ON stores (api_key_id) WHERE api_key_id IS NOT NULL;
    `,
  },
  {
    version: 7,
    name: 'merchant accounts and sessions',
    // Stores gain an owner. Seeded demonstration stores keep `merchant_id` NULL: they are not
    // merchant tenants. Sessions keep only the SHA-256 digest of the bearer token.
    sql: `
      CREATE TABLE merchants (
        id          TEXT PRIMARY KEY,
        email       TEXT NOT NULL UNIQUE,
        created_at  TEXT NOT NULL,
        data        TEXT NOT NULL
      ) STRICT;

      CREATE TABLE merchant_sessions (
        token_hash  TEXT PRIMARY KEY,
        merchant_id TEXT NOT NULL,
        expires_at  TEXT NOT NULL,
        created_at  TEXT NOT NULL,
        data        TEXT NOT NULL
      ) STRICT;
      CREATE INDEX merchant_sessions_merchant ON merchant_sessions (merchant_id);
      CREATE INDEX merchant_sessions_expires ON merchant_sessions (expires_at);

      ALTER TABLE stores ADD COLUMN merchant_id TEXT;
      CREATE INDEX stores_merchant ON stores (merchant_id) WHERE merchant_id IS NOT NULL;
    `,
  },
  {
    version: 8,
    name: 'derived metric columns',
    // Metrics are queries over the snapshots at request time (issue #35, no read model). The
    // columns are copies of values already inside `data`, kept next to the row so the sales and
    // check queries can use an index instead of decoding every snapshot. Value objects are
    // tagged by `json-codec` (`{"$date": …}`, `{"$money": …}`), hence the paths below.
    // Forward-only: keep both copies in sync on save (`sqlite-repositories.ts`).
    sql: `
      ALTER TABLE receipts ADD COLUMN issued_at TEXT;
      ALTER TABLE receipts ADD COLUMN total_centavos INTEGER;
      UPDATE receipts SET
        issued_at = json_extract(data, '$.issuedAt."$date"'),
        total_centavos = json_extract(data, '$.total."$money"');
      CREATE INDEX receipts_store_issued ON receipts (store_id, issued_at);

      ALTER TABLE checkouts ADD COLUMN paid_at TEXT;
      UPDATE checkouts SET paid_at = json_extract(data, '$.payment.paidAt."$date"')
      WHERE status = 'paid';
      CREATE INDEX checkouts_store_status_paid ON checkouts (store_id, status, paid_at);
    `,
  },
  {
    version: 9,
    name: 'stores by payment bank account',
    // A `bank.account.updated` delivery carries the merchant's bank account id, and the event may
    // arrive for a key whose webhook URL has no store in it (or before the key id is known). The
    // column is a copy of `paymentAccount.bankAccountId` inside `data`, kept in sync on save, so
    // the delivery can find its store without decoding every snapshot. A bank account belongs to
    // one pey key; the unique provider key id keeps stores apart, so this index is not unique.
    sql: `
      ALTER TABLE stores ADD COLUMN bank_account_id TEXT;
      UPDATE stores SET bank_account_id = json_extract(data, '$.paymentAccount.bankAccountId');
      CREATE INDEX stores_bank_account_id ON stores (bank_account_id) WHERE bank_account_id IS NOT NULL;
    `,
  },
  {
    version: 10,
    name: 'authentication attempts',
    // Fixed-window authentication rate limiting (#110, AuthAttemptStore). `key` is built by the
    // application service and never contains plaintext: identity keys carry a SHA-256 digest of
    // the lowercased/trimmed email or store code, IP keys the client address. `expires_at` is an
    // ISO instant like the rest of the schema; the window starts at the first failure and is not
    // extended by later ones. The index serves the expiry cleanup job (#113).
    sql: `
      CREATE TABLE auth_throttle (
        key         TEXT PRIMARY KEY,
        failures    INTEGER NOT NULL,
        expires_at  TEXT NOT NULL
      ) STRICT;
      CREATE INDEX auth_throttle_expires ON auth_throttle (expires_at);
    `,
  },
  {
    version: 11,
    name: 'merchant external identities',
    // External identity sign-in (#117, ADR-0012). `(provider, subject)` is the primary key, so a
    // Google account signs in exactly one merchant; `merchant_id` is indexed because a merchant
    // may hold several identities later. `email` is the asserted, normalised email (audit of the
    // link, never used to move the account); `data` is the JSON snapshot like the other tables.
    sql: `
      CREATE TABLE merchant_identities (
        provider     TEXT NOT NULL,
        subject      TEXT NOT NULL,
        merchant_id  TEXT NOT NULL,
        email        TEXT NOT NULL,
        created_at   TEXT NOT NULL,
        data         TEXT NOT NULL,
        PRIMARY KEY (provider, subject)
      ) STRICT;
      CREATE INDEX merchant_identities_merchant ON merchant_identities (merchant_id);
    `,
  },
  {
    version: 12,
    name: 'global invoices and job leases',
    // Global invoice records (#125): one row per store and period, the JSON snapshot plus the
    // columns the job (unfinished, oldest first) and the console (by store, newest first) query.
    // `job_leases` lets one API instance at a time work on a period; expiry is an ISO instant.
    sql: `
      CREATE TABLE global_invoices (
        store_id      TEXT NOT NULL,
        period_key    TEXT NOT NULL,
        period_start  TEXT NOT NULL,
        status        TEXT NOT NULL,
        data          TEXT NOT NULL,
        PRIMARY KEY (store_id, period_key)
      ) STRICT;
      CREATE INDEX global_invoices_status ON global_invoices (status, period_start);

      CREATE TABLE job_leases (
        name        TEXT PRIMARY KEY,
        owner       TEXT NOT NULL,
        expires_at  TEXT NOT NULL
      ) STRICT;
    `,
  },
  {
    version: 13,
    name: 'one active checkout per session',
    // #174: CreateCheckout checks "no active checkout for this session" and then inserts; under
    // concurrency two requests could both pass and the shopper could be charged twice. The
    // partial unique index makes exactly one insert win (the adapter maps the constraint to the
    // existing `checkout-in-progress` answer).
    //
    // A database written before the index may already contain two active checkouts for one
    // session. Close the surplus rows as `failed` (never delete: a receipt and the audit trail
    // must stay readable) before creating the index, or the migration would fail. A paid
    // checkout always outranks a non-paid one because a settled payment is never rewritten;
    // among equals the newest active checkout is kept. The JSON snapshot is updated too, so the
    // aggregate reads the same status as the indexed column.
    sql: `
      UPDATE checkouts
      SET status = 'failed',
          data = json_set(
            data,
            '$.status', 'failed',
            '$.failureReason', 'superseded by a newer checkout (migration 13)'
          )
      WHERE id IN (
        SELECT id FROM (
          SELECT id,
                 ROW_NUMBER() OVER (
                   PARTITION BY session_id
                   ORDER BY (status = 'paid') DESC, created_at DESC, id DESC
                 ) AS position
          FROM checkouts
          WHERE session_id IS NOT NULL AND status IN ('created', 'requested', 'paid')
        )
        WHERE position > 1
      );

      CREATE UNIQUE INDEX checkouts_one_active_per_session
        ON checkouts (session_id)
        WHERE status IN ('created', 'requested', 'paid');
    `,
  },
  {
    version: 14,
    name: 'checkouts needing review',
    // Provider outcomes the checkout could not apply (#180): the reason and outcome stay in the
    // JSON snapshot; the column only enables the store-scoped operator query and the health
    // counter, so `/health` never decodes every checkout. Old rows get NULL and need no review.
    // Numbered after #174's migration 13: the two branches merged in that order.
    sql: `
      ALTER TABLE checkouts ADD COLUMN needs_review_at TEXT;
      CREATE INDEX checkouts_store_needs_review ON checkouts (store_id, needs_review_at)
        WHERE needs_review_at IS NOT NULL;
    `,
  },
  {
    version: 15,
    name: 'aggregate write versions',
    // #175: optimistic concurrency for the write-heavy snapshots. `version` is the write version
    // the caller loaded; a save states it back and is rejected as `stale` when another writer
    // already moved the row. Existing rows start at 0 (the version their snapshots restore to),
    // so the upgrade needs no data rewrite and old code keeps working during a rollback.
    sql: `
      ALTER TABLE carts ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE checkouts ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE sessions ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE receipts ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE merchant_sessions ADD COLUMN version INTEGER NOT NULL DEFAULT 0;
    `,
  },
  {
    version: 16,
    name: 'staff tokens and check attribution',
    // Runtime staff bearer tokens (#191): only the SHA-256 hex digest is stored, unique so the
    // authentication lookup is one indexed query. The JSON snapshot keeps the label and instants.
    // `audit_checks.staff_token_id` records which credential performed the exit check; NULL for
    // the deprecated environment bootstrap token and for checks recorded before this migration.
    sql: `
      CREATE TABLE staff_tokens (
        id           TEXT PRIMARY KEY,
        store_id     TEXT NOT NULL,
        token_hash   TEXT NOT NULL UNIQUE,
        label        TEXT NOT NULL,
        created_at   TEXT NOT NULL,
        last_used_at TEXT,
        revoked_at   TEXT,
        data         TEXT NOT NULL
      ) STRICT;
      CREATE INDEX staff_tokens_store_created ON staff_tokens (store_id, created_at);

      ALTER TABLE audit_checks ADD COLUMN staff_token_id TEXT;
    `,
  },
  {
    version: 17,
    name: 'audit evidence amounts',
    // #85: the staff panel shows the amount behind each difference. The checkout total at record
    // time is copied onto the check (integer centavos, never a float), so the evidence list needs
    // no join and survives a receipt purge. Existing rows are backfilled from their receipt's
    // JSON snapshot; a check whose receipt is already gone keeps NULL and is not listed as
    // evidence (it would have no amount to show). The composite index serves the store-scoped,
    // outcome-filtered, newest-first query; retention deletes use the (store_id, checked_at) index.
    sql: `
      ALTER TABLE audit_checks ADD COLUMN total_centavos INTEGER;
      UPDATE audit_checks SET total_centavos = (
        SELECT json_extract(r.data, '$.total."$money"')
        FROM receipts r
        WHERE r.id = audit_checks.receipt_id
      );
      CREATE INDEX audit_checks_store_outcome_time
        ON audit_checks (store_id, outcome, checked_at);
    `,
  },
  {
    version: 18,
    name: 'retention lookups',
    // #105: the persistent database keeps shopper purchase data until the hourly retention sweep
    // deletes it. The sweep is store-scoped and batched, so it needs indexed columns: a session's
    // own expiry (a copy of its snapshot instant, like `receipts.issued_at`) lets the session and
    // cart sweeps find old rows without decoding every JSON snapshot, and `(store_id, created_at)`
    // serves the 7-day unpaid-checkout sweep. Existing rows are backfilled from their snapshots;
    // the adapters write both on every save, so no data rewrite is needed beyond this backfill.
    sql: `
      ALTER TABLE sessions ADD COLUMN expires_at TEXT;
      UPDATE sessions SET expires_at = json_extract(data, '$.expiresAt."$date"');
      CREATE INDEX sessions_store_expires ON sessions (store_id, expires_at);

      CREATE INDEX checkouts_store_created ON checkouts (store_id, created_at);
    `,
  },
  {
    version: 19,
    name: 'provider webhook deliveries',
    // #222: the provider event identity, persisted so a duplicate delivery handled by another API
    // instance is a no-op in the database instead of a side effect of the receipt/checkout state.
    // The primary key scopes the id to its store and provider; `status` is `processing` while a
    // delivery is being settled and `completed` once it was (never claimable again). A processing
    // row carries the claim expiry, so a delivery whose process died becomes claimable again after
    // the TTL (at-least-once delivery, at-most-once effects). ISO instants compare as text.
    sql: `
      CREATE TABLE provider_events (
        store_id    TEXT NOT NULL,
        provider    TEXT NOT NULL,
        event_id    TEXT NOT NULL,
        status      TEXT NOT NULL,
        claimed_at  TEXT NOT NULL,
        expires_at  TEXT NOT NULL,
        PRIMARY KEY (store_id, provider, event_id)
      ) STRICT;
      CREATE INDEX provider_events_expiry ON provider_events (status, expires_at);
    `,
  },
  {
    version: 20,
    name: 'reviewer identity on audit checks',
    // ADR-0022 retired the staff bearer tokens, so `staff_token_id` can no longer identify who
    // performed a check. The account session is the credential now: this column records the
    // reviewer account that recorded the check. Existing rows keep NULL (they predate the account
    // session, and their token ids have no account mapping); the column is nullable and indexed
    // with the store so a future per-reviewer query does not scan the whole table.
    sql: `
      ALTER TABLE audit_checks ADD COLUMN reviewer_account_id TEXT;
      CREATE INDEX audit_checks_store_reviewer
         ON audit_checks (store_id, reviewer_account_id, checked_at);
    `,
  },
  {
    version: 21,
    name: 'one audit check per receipt',
    // #307: exit checks were inserted once per tap, so a double tap, a retry or a reused pass
    // inflated `checks` (and could show the same receipt as both matched and mismatch). Dedupe
    // first — a mismatch is the evidence worth keeping, so it wins; otherwise the earliest check.
    // Then the unique index makes the rule structural, and `upsert` can escalate atomically.
    sql: `
      DELETE FROM audit_checks
      WHERE rowid NOT IN (
        SELECT rowid FROM (
          SELECT rowid,
                 ROW_NUMBER() OVER (
                   PARTITION BY store_id, receipt_id
                   ORDER BY CASE outcome WHEN 'mismatch' THEN 0 ELSE 1 END, checked_at ASC, id ASC
                 ) AS position
          FROM audit_checks
        )
        WHERE position = 1
      );
      CREATE UNIQUE INDEX audit_checks_store_receipt
        ON audit_checks (store_id, receipt_id);
    `,
  },
  {
    version: 22,
    name: 'reviewer store assignments',
    // #336: a reviewer is the seller's staff and may verify receipts in several stores, so the
    // single `storeId` on the account is retired. Assignments live in their own table (the pair
    // is the identity); `assigned_by` is NULL only for rows copied from the legacy field, where
    // the seller is unknown. The copy turns every existing reviewer's store into one assignment,
    // so the accounts the retired OPERATOR_REVIEWERS provisioning created keep working.
    sql: `
      CREATE TABLE reviewer_store_assignments (
        reviewer_account_id TEXT NOT NULL,
        store_id            TEXT NOT NULL,
        assigned_by         TEXT,
        assigned_at         TEXT NOT NULL,
        PRIMARY KEY (reviewer_account_id, store_id)
      ) STRICT;
      CREATE INDEX reviewer_store_assignments_store ON reviewer_store_assignments (store_id);

      INSERT INTO reviewer_store_assignments (reviewer_account_id, store_id, assigned_by, assigned_at)
      SELECT id,
             json_extract(data, '$.storeId'),
             NULL,
             COALESCE(json_extract(data, '$.createdAt."$date"'), '1970-01-01T00:00:00.000Z')
      FROM merchants
      WHERE json_extract(data, '$.role') = 'reviewer'
        AND json_extract(data, '$.storeId') IS NOT NULL
      ON CONFLICT (reviewer_account_id, store_id) DO NOTHING;
    `,
  },
  {
    version: 23,
    name: 'retire the store-katia fixture',
    // #340: the team's store is registered at `/alta` like any merchant's, so the seeded
    // `store-katia` row is retired without deleting it: production charges, receipts and audit
    // rows are evidence (`docs/evidence/production-test.md`) and stay byte-identical. Only an
    // ownerless row is archived (suspended, entry code `katia-archivo`, simulated payments and its
    // pey identifiers dropped so the team can connect the same key to the new store); a row #332
    // already gave an owner is left untouched. The team then registers `katia` at `/alta` and the
    // old QR stops starting visits. Idempotent: a second run sets the same values again.
    sql: `
      UPDATE stores
      SET entry_code = 'katia-archivo',
          api_key_id = NULL,
          bank_account_id = NULL,
          data = CASE
            WHEN json_type(data, '$.paymentAccount') = 'object' THEN
              json_set(
                data,
                '$.entryCode', 'katia-archivo',
                '$.paymentMode', 'demo',
                '$.paymentAccount.suspendedAt', json('{"$date":"2026-12-09T00:00:00.000Z"}'),
                '$.paymentAccount.suspensionReason', 'merchant',
                '$.paymentAccount.apiKeyId', NULL,
                '$.paymentAccount.bankAccountId', NULL
              )
            ELSE
              json_set(data, '$.entryCode', 'katia-archivo', '$.paymentMode', 'demo')
          END
      WHERE id = 'store-katia' AND merchant_id IS NULL;
    `,
  },
  {
    version: 24,
    name: 'buyer purchase history',
    // #342: the buyer can read their paid purchases after the shopping session (and its cart) are
    // swept by retention (#105). The account id is copied from the visit when the checkout is
    // opened, so the purchases table is the durable source; the partial index serves the
    // account-scoped, newest-first list. Existing paid rows are backfilled, best effort, from the
    // session snapshot while the session row still exists (`buyerAccountId` is a plain string in
    // the encoded session JSON, so no value-object path is needed). Rows whose session is already
    // gone keep NULL and simply do not appear in a history: they never had a recorded owner.
    sql: `
      ALTER TABLE checkouts ADD COLUMN buyer_account_id TEXT;
      UPDATE checkouts SET buyer_account_id = (
        SELECT json_extract(s.data, '$.buyerAccountId')
        FROM sessions s
        WHERE s.id = checkouts.session_id
      )
      WHERE buyer_account_id IS NULL AND session_id IS NOT NULL;
      CREATE INDEX checkouts_buyer_paid
        ON checkouts (buyer_account_id, paid_at)
        WHERE buyer_account_id IS NOT NULL;
    `,
  },
  {
    version: 25,
    name: 'product soft delete',
    // #386: removing a product keeps the row so past carts, receipts and metrics still resolve it
    // by id. The column is the indexed filter for scanning and listing; existing rows are live.
    sql: `
      ALTER TABLE products ADD COLUMN removed_at TEXT;
    `,
  },
  {
    version: 26,
    name: 'simulated checkout flag',
    // #397: a checkout created against the simulated bank is marked simulated end to end and its
    // receipts never count as real sales. The column is a copy of the snapshot's immutable flag,
    // kept next to the row so the metrics query can split real from simulated money without
    // decoding every snapshot. Existing rows are real (0): no data migration, and the snapshot
    // restores a missing flag as `false` too.
    sql: `
      ALTER TABLE checkouts ADD COLUMN simulated INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE receipts ADD COLUMN simulated INTEGER NOT NULL DEFAULT 0;
    `,
  },
];
