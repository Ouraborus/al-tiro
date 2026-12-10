# ADR-0026 — One platform admin, created by an operator command

- **Status:** Accepted
- **Date:** 2026-12-10
- **Supersedes:** the seeded `admin@al-tiro.mx` demo account of ADR-0020 on deployed environments
- **Related:** [ADR-0020](0020-roles-and-unified-login.md) (four roles, admin is never self-chosen),
  [ADR-0021](0021-debug-environment-for-demo-data.md) (demo data only in debug),
  [ADR-0012](0012-google-sign-in.md) (Google links a passwordless account by email),
  [ADR-0025](0025-sellers-manage-reviewers.md) (sellers manage their reviewers)

## Context

ADR-0020 seeded one account per role on the public demo, all with the published password
`al-tiro-demo`, including the admin `admin@al-tiro.mx`. When the admin only read aggregate numbers
that was a harmless demonstration. Since #344 `/admin` also lists every seller and reviewer with
their **full email**, and real merchants register stores on the public demo, so a password printed
in the README opened real people's contact data to anyone.

The admin is the Al Tiro team: it monitors every store and supports sellers. The team decided that
`admin@al-tiro.mx` is that account, that it is created with its role by an operator, not by the
deployment's configuration, and that for now it is the only admin.

## Decision

- **One admin.** `ProvisionPlatformAdmin` creates the admin or resets its password, and refuses a
  second enabled admin and any role conversion (a buyer, seller or reviewer never becomes admin).
- **An operator command, not HTTP or configuration.** `node apps/api/dist/main/admin-cli.js
  <email>` runs in the Render shell against `DATABASE_PATH`, asks for the password twice without
  echo (≥ 12 characters, never the published one) and is a second, minimal composition root. No
  route can grant the role and no environment variable names the admin.
- **The demo seed never creates an admin on a deployment.** It seeds `admin@al-tiro.mx` only with
  `ADAPTERS=fake` (local development and E2E).
- **Close the existing hole on deploy.** Outside fake mode, every boot disables an enabled admin
  whose password still verifies the published one and closes its sessions, until the command sets
  a new password. It is disabled, not made passwordless: ADR-0012 links a Google identity to a
  passwordless account with the same email, which would hand the admin to whoever controls that
  address at Google.
- `disabledAt` is kept for `admin` as well as `reviewer` accounts, so the lock survives a restore.

## Consequences

- The published credentials stop working on the first deploy; the team runs the command once.
- Judges no longer see `/admin` on the public demo; the submission instructions say so and point
  to the code.
- Adding a second admin, or admin actions that change data, needs a new decision (an invite flow
  and an audit trail), not a flag.
