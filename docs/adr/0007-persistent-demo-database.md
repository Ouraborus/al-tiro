# ADR-0007 — Persistent SQLite on a Render disk

Status: **accepted** (2026-12-02). Enables #100, part of #33. Retention is tracked in #105 and
implemented: see the data-retention runbook in
[`docs/OPERATIONS.md`](../OPERATIONS.md#data-retention-105).

## Context

The API writes stores, payment accounts (with encrypted secrets), carts, checkouts, receipts and
audit checks to SQLite. In production `DATABASE_PATH` was `:memory:`, so every deploy and every
restart threw all of it away:

- A merchant onboards at `/alta`, hands over a pey API key and a webhook secret (#100), and the
  next deploy asks them again. The `SecretStore` is durable only if the database is.
- A shopper's purchase disappears from the merchant's metrics on any restart.
- The public demo sleeps after ~15 idle minutes (free plan), which shows up in the video.

SQLite is a single-writer database and a disk attaches to one instance; both are acceptable for a
hackathon demo with one merchant, and the persistence port keeps Postgres a swap away (ADR-0003).

## Decision

1. **The `0.5c-512mb` instance type** (legacy name *Starter*; $7/month) for the `al-tiro`
   service: no sleep, and persistent disks are allowed (the free plan cannot attach one).
2. **A 1 GB disk** mounted at `/var/data`, with `DATABASE_PATH=/var/data/al-tiro.db`. Same SQLite
   adapters, same migrations applied at boot; nothing in the code changes because of the disk.
3. **`/health` reports `database: "file" | "memory"`**, so a deploy that forgot the variable is
   visible from outside instead of silently losing data.
4. **Render's automatic disk snapshots** (daily, kept 7 days, encrypted at rest) are the first
   line of defence, restored from the service's Disk page. On top of them, `npm run db:backup`
   runs `VACUUM INTO` to `/var/data/backups/` while the API serves traffic and keeps the last
   `BACKUP_KEEP` snapshots: that copy can leave Render (SCP/Wormhole) and survive losing the
   disk, which Render's own snapshots do not.
5. **The secrets master key lives outside the deployment** with a copy, per ADR-0006. A database
   backup without the key cannot decrypt merchant credentials.
6. **One instance, stated openly.** No horizontal scaling and no zero-downtime deploy while the
   disk is attached. A second instance needs the shared event bus (#95) and Postgres (ADR-0003).

## Alternatives rejected

- **Render Postgres now**: the right end state for many stores, but it adds a service, a migration
  and a network hop to the checkout path for a demo that needs one merchant. The ports already
  isolate the choice.
- **Managed Postgres (Neon/Supabase/…)** for the same reason, plus a new vendor and data region.
- **Keeping `:memory:`**: merchant credentials and metrics cannot survive a deploy, and #100 would
  be a demo that forgets the merchant.
- **A file on the service filesystem without a disk**: Render's filesystem is ephemeral; it would
  look persistent in a shell and lose everything on the next deploy.

## Consequences

- Stores, encrypted secrets, checkouts and receipts survive deploys and restarts.
- Losing the disk loses the data unless it is restored from a Render snapshot (up to 24 h of
  writes lost) or a portable one; losing `SECRETS_MASTER_KEY` makes stored secrets unreadable
  even with the data. Both are documented in `docs/OPERATIONS.md`.
- Shopper purchase data is now retained between visits, so #105 defines the retention windows and
  the purge. Implemented: sessions and carts 24 h after the session expires, checkouts that never
  produced a receipt after 7 days, and receipts together with their paid checkouts after 12 months
  (`RETENTION_*`, runbook in
  [`docs/OPERATIONS.md`](../OPERATIONS.md#data-retention-105)). The privacy notice describes them.
- Deploys restart the single instance. A checkout in flight settles by its webhook or by
  reconciliation, never by process memory.
- The blueprint change (plan and disk) is applied to the existing service once, from the Render
  dashboard or a blueprint sync; pushing `render.yaml` alone does not resize a live service.
