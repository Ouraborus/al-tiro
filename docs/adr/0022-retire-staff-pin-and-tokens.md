# ADR-0022 — One account session, no staff PIN or bearer tokens

- **Status:** Accepted
- **Date:** 2026-12-08
- **Supersedes:** the store code + counter PIN sign-in and the staff bearer tokens of ADR-0008
  and ADR-0020's "deprecated fallback"
- **Related:** [ADR-0020](0020-roles-and-unified-login.md) (one login and four roles),
  [ADR-0021](0021-debug-environment-for-demo-data.md) (demo credentials only in debug)

## Context

ADR-0020 moved reviewers onto the unified login: a reviewer is an account with `role:
'reviewer'` and a `storeId`, and `/v1/staff/*` accepts that account session. It kept the older
way in as a "deprecated fallback": the counter typed a store code and a PIN, the API exchanged it
for a store-scoped bearer token, and every staff route accepted either credential.

That fallback stopped being a path a person could take. `/staff` is reviewer-only, so the router
sends a device with no account to `/entrar` before the PIN form can mount; the form is dead code.
The API still issues and accepts staff tokens, the environment still carries `STAFF_TOKENS` and
`STAFF_PINS`, the demo PINs are published, and several documents told a judge to type them. The
product therefore had two credentials for the same counter: a documented one that does not work
and a working one that duplicates the role model. It also kept an audit dimension
(`staffTokenId`) tied to the token rather than to the person, so the account session needed its own
reviewer identity in the audit trail.

## Decision

**The account session is the only staff credential.**

- A reviewer signs in at `/entrar` like every other role. `/v1/staff/*` resolves the account,
  checks `role: 'reviewer'` and takes the store from the account's `storeId`; a cookie
  mutation keeps the CSRF header, and API clients use the account bearer token from the normal
  sign-in response.
- `POST /v1/staff/sessions` and everything that existed only to mint a staff token are removed:
  the PIN sign-in use case, the static and repository authenticators, the staff-token domain
  object and repository, `STAFF_TOKENS`, `STAFF_PINS`, the `staff:tokens` script and the PWA's
  PIN form and local staff token.
- The database tables of the retired tokens are left in the migration history (append-only);
  nothing reads or writes them any more. Existing rows are historical audit data, not credentials.
- The published demo PINs disappear from the product and from the submission instructions: a
  judge enters `/staff` with the reviewer demo account, the same way as every other role.
- Audit checks record the **reviewer account id** in a new nullable `reviewer_account_id` column
  (migration 20), because the account session, not a token, is what identifies the reviewer. The
  historical `staff_token_id` stays in the schema for the retired rows and is `null` for every
  check recorded now.

## Consequences

- **One credential per counter.** There is no second secret to rotate, publish or forge, and the
  staff surface is exactly the role model ADR-0020 describes: the role, not a token, decides who
  can verify a receipt.
- **The documents and the product agree.** The README, the operations guide, the submission
  instructions and the hackathon checklist stop promising a PIN path that the app does not show.
- **A counter device needs a reviewer account.** That already was the intended path; since #291 a
  deployment provisions those accounts from configuration (`OPERATOR_REVIEWERS` +
  `OPERATOR_REVIEWER_PASSWORD`, handled by `ProvisionReviewers`; see `docs/OPERATIONS.md`), so the
  reviewer of the real-money store `katia` exists without shell access. The demo seed keeps
  publishing only the `demo` reviewer, and verification stays store-scoped: a `katia` receipt is
  `other-store` for it on purpose.
- **Reviewer credentials are operator configuration, not product data.** The provisioning password
  is a secret (never logged, stored or returned) and the provisioned accounts are ordinary
  reviewer accounts: rotating the secret re-hashes them on the next boot, and an email that
  already belongs to another account is never converted.
- **Less code and a smaller attack surface.** The PIN exchange, token hashing, token storage,
  throttling buckets and the composite authenticator are gone; the staff routes keep one
  authentication path with the same CSRF and store-scoping tests.
- **The reviewer is identifiable without a second credential.** `audit_checks.reviewer_account_id`
  records the account that performed the check; a support query can still tell who verified a
  receipt, using the account the person already signs in with.
- **The audit rows written before the role work have no account identity.** Their token ids are
  historical and cannot be mapped to an account; new rows carry `reviewer_account_id`. Retention
  eventually removes the old rows with the rest of the evidence window.

> **Update (2026-12-15, #417).** The real-money store is Kati (entry code `kati`), registered at
> `/alta`; the demo reviewer still gets `other-store` for a Kati receipt. Operator reviewer
> provisioning (`OPERATOR_REVIEWERS`) was retired by #336: sellers create and assign their
> reviewers at `/alta/equipo`. The `katia` references in this record describe the store as it was
> when the decision was written.
