# ADR-0021 — Demonstration data lives only in the debug environment

- **Status:** Accepted
- **Date:** 2026-12-08
- **Related:** [ADR-0020](0020-roles-and-unified-login.md) (the demo accounts and their roles),
  [ADR-0007](0007-persistent-demo-database.md) (the public demo database)

## Update (2026-12-09, #340; updated 2026-12-15, #417)

The team's real store is no longer a fixture. The only seeded store is the fictional `demo` one;
the team registers Kati (entry code `kati`) at `/alta` like any merchant and names its store id in
`LIVE_PAYMENT_STORES` (unset by default; set on the public demo), so that store may charge real
CoDi (`docs/OPERATIONS.md` → *Registering the team's real store*). Kati's charges settle into the
CoDi account provided by the Hackatón; the team's own account is the payer in the recorded charge
(`docs/evidence/production-test.md`). The legacy `store-katia` row (`katia-archivo`, archived by
migration 23, never deleted) and the test store `tienda-kati-cdmx` are archived; their records
stay as evidence. Everything else in this decision is unchanged: demonstration data still exists
only under `APP_ENV=debug`.

## Context

This repository is both a real product and the Hackatón México 2026 submission. The public demo
needs fictional stores, a catalog, a labelled week of sales and one account per role so a judge
can walk every screen without creating anything. Those pieces are demonstration data:

- two fixture stores (`demo`, simulated, and `katia`, the team's store with real CoDi);
- the fictional catalog loaded into them (`SEED_DEMO_CATALOG`);
- the deterministic sales week, receipts, exit checks and the four published accounts
  (`SEED_DEMO_SALES`, ADR-0020).

Before this decision the only switch was per feature (`SEED_DEMO_*`), and the published admin
account could be created on any deployment that turned the sales flag on. A real tenant
deployment could therefore publish an `admin@al-tiro.mx` credential that reads every store's
owner email and revenue, while the deployment itself looked healthy. The problem is not one
flag: it is that "demo" had no single, explicit meaning for a deployment.

## Decision

**A deployment declares what it is with `APP_ENV`, and only `debug` owns demonstration data.**

- `APP_ENV=debug` is the demonstration/development environment. It may seed the fixture stores,
  the demo catalog, the demonstration sales, the four published accounts and the published staff
  PINs. The public demo deployment (Render blueprint) sets it explicitly, even though it uses the
  real payment adapters for `katia`.
- `APP_ENV=production` is a real tenant deployment. It seeds nothing: no fixture stores, no demo
  catalog, no sales, no demo accounts and no published PINs. It starts empty and the first store
  is registered by its owner.
- The default follows the adapter family: `ADAPTERS=fake` is `debug` (local development and
  tests); every other adapter family is `production`, so a real deployment is safe unless it
  opts in. An explicit `APP_ENV` always wins.
- Turning a demonstration flag on in production is a **boot error**, not a warning and not a
  silent no-op: `SEED_DEMO_CATALOG=true` or `SEED_DEMO_SALES=true` without `APP_ENV=debug` stops
  the server with a message naming both variables. A misconfigured deployment fails loudly.
- The published staff tokens and counter PINs are gone entirely (ADR-0022): demo data never
  implies a second credential, in any environment.
- `APP_ENV` is not a license to run unsafe code in production: it only gates demonstration data
  and credentials. Adapter choice (`ADAPTERS`), secret requirements and the live-payments policy
  keep their own rules.
- **The demonstration sales roll with the calendar (#293).** The labelled week is not written once
  relative to the first boot: boot and the hourly maintenance job plan the last seven local days
  ending today, drop every sale and exit check dated after the injected clock, and insert only the
  rows the database does not hold. Ids are keyed by the sale's local calendar date plus its slot
  (`demo-sales-<YYYY-MM-DD>-<slot>`), so a long-lived demo database gains each new day and the
  remaining slots of today without a redeploy. Old rows are left to retrieval retention; the seed
  never deletes.

## Consequences

- **One switch to audit.** "Does this deployment hold demo data?" is answered by `APP_ENV`, not
  by reading four unrelated flags; the deployment checklist says which value the public demo and
  a tenant deployment use.
- **A production deployment cannot leak the demo admin.** The top risk of the role work (a
  published admin credential on a deployment with real tenants) becomes impossible by
  configuration, and the failure mode is a refused boot instead of a silent exposure.
- **The public demo is honest about being debug.** The blueprint marks it, the README says it,
  and the health/operations docs describe it; a judge or an operator can tell the two kinds of
  deployment apart without reading the seed code.
- **Demo accounts are not provisionable in production by this path.** An operator who needs a
  reviewer account on a real deployment provisions it from configuration (`OPERATOR_REVIEWERS`,
  #291); the seed is not a substitute for it. An admin account still has no provisioning path
  (ADR-0020 defers that surface on purpose).
- **The public demo cannot go empty after week one.** Because the window is refreshed in place
  (#293), there is no "already seeded" state to freeze the dashboard: a judge opening `/panel` on
  any day sees a labelled week, and no seeded sale is ever dated in the future.
- **The admin overview masks what it shows.** Even on a debug deployment that publishes the
  admin login, the overview lists a real account's first name, surname initial and masked email,
  and keeps real money apart from demonstration money instead of adding them (#300). The
  published demo accounts stay readable because they are fictional.
- **Tests keep their fixtures.** The fake adapters are debug by default, so the existing suite
  and the E2E `webServer` keep the demo stores and the demonstration week; the environment test
  pins both sides, including the empty production start.
