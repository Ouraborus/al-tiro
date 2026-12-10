# ADR-0026 — One platform admin, created by an operator command

- **Status:** Accepted
- **Date:** 2026-12-10
- **Supersedes:** the seeded `admin@al-tiro.mx` demo account of ADR-0020 on deployed environments
- **Related:** [ADR-0020](0020-roles-and-unified-login.md) (four roles, admin is never self-chosen),
  [ADR-0021](0021-debug-environment-for-demo-data.md) (demo data only in debug),
  [ADR-0025](0025-sellers-manage-reviewers.md) (sellers manage their reviewers)

## Context

ADR-0020 seeded one account per role on the public demo, all with the published password
`al-tiro-demo`, including the admin `admin@al-tiro.mx`. Since #344 `/admin` also lists every seller
and reviewer with their full name and email, and real merchants register stores on the public
demo, so the README password opened real people's contact data to anyone.

The admin is the Al Tiro team: it monitors every store and supports sellers. The team decided that
`admin@al-tiro.mx` is that account and the only admin for now, that it is created with its role by
an operator rather than by the deployment's configuration or the demo seed, and that the judges
get a prefabricated login for it, with the same published password as the other demo accounts.

## Decision

- **One admin.** `ProvisionPlatformAdmin` creates the admin or resets its password, and refuses a
  second admin and any role conversion (a buyer, seller or reviewer never becomes admin).
- **An operator command, not HTTP or configuration.** `node apps/api/dist/main/admin-cli.js
  <email>` runs in the Render shell against `DATABASE_PATH` and asks for the password twice without
  echo (≥ 12 characters). It is a second, minimal composition root. No route can grant the role and
  no environment variable names the admin.
- **The demo seed never creates an admin on a deployment.** It seeds `admin@al-tiro.mx` only with
  `ADAPTERS=fake` (local development and E2E).
- **A public password opens no personal data.** The account directory masks every real account the
  way the store overview already did (#300): first name and surname initial, `v•••@domain`. Only the
  fictional demo accounts appear in full.

## Consequences

- The judges sign in as `admin@al-tiro.mx` / `al-tiro-demo` and see the whole platform structure
  without real contacts.
- The team cannot read a real seller's full email in `/admin` either; support reaches sellers by
  the store and the masked contact until admin support actions get their own decision.
- After the evaluation the operator runs the command again with a private password.
- A second admin, or admin actions that change data, needs a new decision (an invite flow and an
  audit trail), not a flag.
