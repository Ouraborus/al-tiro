# ADR-0003: Persistence with SQLite (`node:sqlite`) and JSON snapshots

- Status: accepted
- Date: 2026-11-30
- Issue: #9

## Context

The API needs durable storage for catalogs, sessions, carts, checkouts and receipts. The demo
runs as a single small deployment for ten days, but the design must scale to many stores
(multi-tenant). Native database drivers that compile on install (e.g. `better-sqlite3`) add
deploy risk; a managed Postgres adds cost and setup time we do not need yet.

## Decision

1. **Repository ports** in `apps/api/src/application/ports/repositories/` are the only
   persistence boundary. Each has an in-memory and a SQLite adapter, and both pass the same
   contract suite (`apps/api/test/contracts/repositories.contract.ts`).
2. **SQLite through Node's built-in `node:sqlite`**: no native dependency, one file, WAL mode.
3. **Aggregates are stored as JSON snapshots** (`toSnapshot()` / `restore()` in the domain) in a
   `data` column, plus the columns needed for lookups and constraints (`store_id`, `barcode`,
   `item_code`, `session_id`, `payment_request_id`, `status`, `checkout_id`). Value objects are
   tagged in JSON (`$money`, `$date`, `$barcode`) so they come back as real instances.
4. **Versioned migrations** in code, applied in a transaction at startup; released migrations
   are never edited.
5. **Uniqueness is enforced by the database** (barcode and scale item code per store, one cart
   per session, one receipt per checkout, one checkout per payment request).

## Consequences

- Zero-dependency persistence that runs anywhere Node 22 runs.
- `node:sqlite` is still flagged experimental in Node 22 and prints a warning. Accepted for
  the hackathon; if its API changes, only `adapters/persistence/sqlite` is affected.
- Moving to Postgres for multi-instance scale is a new adapter that must pass the same
  contract suite; snapshots map directly to `jsonb`.
- Querying inside snapshots is limited; anything we need to filter on becomes a column.

## Alternatives considered

- **`better-sqlite3`**: mature, but a native build step on deploy. Kept as a fallback adapter.
- **Postgres from day one**: right for multi-instance production, unnecessary for the demo.
- **Fully normalized tables**: more mapping code for no benefit at this stage.
