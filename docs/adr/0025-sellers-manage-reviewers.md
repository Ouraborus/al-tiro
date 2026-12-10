# ADR-0025 — Sellers manage their reviewers; a reviewer may serve several stores

- **Status:** Accepted
- **Date:** 2026-12-09
- **Supersedes:** the single `storeId` field of a reviewer account (ADR-0020) and the
  `OPERATOR_REVIEWERS` / `OPERATOR_REVIEWER_PASSWORD` provisioning paragraph of ADR-0022
- **Related:** [ADR-0020](0020-roles-and-unified-login.md) (one login, four roles),
  [ADR-0022](0022-retire-staff-pin-and-tokens.md) (the account session is the staff credential),
  [ADR-0021](0021-debug-environment-for-demo-data.md) (demo accounts only in debug)

## Context

ADR-0020 made a reviewer a normal account with `role: 'reviewer'` and **one** `storeId`. That
single field decided which store the reviewer could verify, and the only way to create a reviewer
outside the demo seed was operator configuration: `OPERATOR_REVIEWERS` listed `storeId=email`
pairs and `OPERATOR_REVIEWER_PASSWORD` a shared password, and `ProvisionReviewers` turned them
into accounts on every boot (#291).

The role model the team agreed on is different:

- **Admin** = the Al Tiro team: reads every store and supports sellers.
- **Seller** owns one or more stores (`Store.merchantId`).
- **Seller registers one or more reviewers**, assigning each reviewer one or more of the
  seller's **own** stores.

Two properties of the old design do not fit that model. Operator provisioning is configuration
for what is a store owner's job, and it cannot express "one reviewer, several stores" because the
account points at exactly one store. A deployment also had no way to disable a reviewer: removing
the environment pair stopped provisioning but left the account and its sessions alive.

## Decision

**A reviewer is the seller's staff, and the stores it may verify in are assignments.**

### Domain

- `Merchant` (the account aggregate) gains, for `role: 'reviewer'` only:
  - `employerId`: the seller who created the reviewer. `register` requires it for a new reviewer;
    `null` is allowed only when restoring a legacy row (the seeded demo reviewer and the accounts
    the retired `OPERATOR_REVIEWERS` created).
  - `disabledAt`: set when the seller removes the reviewer. A disabled account cannot sign in and
    no authenticator returns it.
- `storeId` on the account is **retired**. `Merchant.restore` still reads the stored value so the
  migration can copy it, but `register` no longer accepts it and nothing authorizes on it.
  `roleRequiresStore` disappears: a reviewer with zero assigned stores is valid and simply cannot
  verify anything.
- A new value object, `ReviewerAssignment { reviewerId, storeId, assignedBy | null, assignedAt }`,
  is the row identity: `(reviewerId, storeId)`.

### Persistence

- Migration 22 creates `reviewer_store_assignments` (`reviewer_account_id`, `store_id`,
  `assigned_by` nullable only for legacy rows, `assigned_at`; primary key on the pair; index on
  `store_id`). The same migration copies every reviewer's legacy `$.storeId` from `merchants.data`
  into one assignment row, with `assigned_by` `NULL`.
- A `ReviewerAssignmentRepository` port with `storesOf`, `reviewersOf`, `replace` (atomic) and
  `removeAll`; SQLite and in-memory adapters pass one shared contract test.
- `MerchantRepository.listByEmployer` lists a seller's reviewers; `MerchantSessionRepository`
  gains `deleteByMerchantId` so removing a reviewer ends its sessions.
- `employerId` and `disabledAt` live in `merchants.data` like `role`: no extra columns, no second
  source of truth.

### Application and HTTP

- Four seller-only use cases in `application/use-cases/merchant/staff/`: `ListStaff`,
  `CreateReviewer`, `AssignReviewerStores`, `RemoveReviewer`. All re-check ownership with
  `findOwnedStore`; a reviewer that is not employed by this seller answers `not-found`, so another
  seller's staff is never revealed.
- `CreateReviewer` hashes the temporary password with `PasswordHasher`, holds it to
  `MIN_MERCHANT_PASSWORD_LENGTH`, and never logs or returns it.
- `AssignReviewerStores` replaces **the seller's own** assignments and leaves an assignment to a
  store the seller does not own untouched.
- `RemoveReviewer` disables the account (history stays readable), removes every assignment and
  deletes every session: the reviewer's next staff request is `401`.
- `POST`/`PUT`/`DELETE /v1/merchant/staff…` are on the existing seller session middleware (buyers,
  reviewers and admins get `403`; cookie mutations keep the CSRF header). `POST` shares the
  sign-up throttle bucket because it spends scrypt CPU and creates a credential.

### Staff authentication becomes multi-store

- `StaffIdentity` becomes `{ accountId, storeIds[] }` (the audit still writes the account id into
  `reviewer_account_id`).
- `VerifyReceipt` takes the store of the scan from the **receipt's signed claims** and answers
  `other-store` unless it is in `identity.storeIds`.
- `GET /v1/staff/session` returns `{ stores: [{ id, name }] }`, sorted by name. Store-scoped reads
  accept `?storeId=`: omitted with exactly one store, required with several (`400
  store-required`), `403` for a store the reviewer is not assigned.

A seller may also verify at the exit (#337). `AccountStaffAuthenticator` resolves
`role: 'seller'` to every store whose `merchantId` is that seller
(`StoreRepository.findByMerchantId`), suspended stores included, so a store suspended after the
payment can still check its shopper out; a seller with no stores resolves with `[]`. Buyers and
admins still do not resolve. The audit's `reviewer_account_id` therefore records **who verified**,
reviewer or seller.

### Retire the environment provisioning

`ProvisionReviewers` and its variables are deleted from the code, `.env.example`, `render.yaml` and
the environment docs. If a running deployment still sets either variable, the API logs one warning
(`OPERATOR_REVIEWERS is no longer read; sellers manage reviewers at /alta`) and boots. Accounts the
old provisioning created keep working through the migration's assignment.

## Consequences

- **A seller owns its counter staff.** Creating, reassigning and removing a reviewer is a product
  action on the seller's stores, not an operator deploy. A reviewer may be one person at a chain's
  two counters or one per store; the API expresses both.
- **No escalation between sellers.** Ownership is re-read from the account on every request, and a
  foreign reviewer is indistinguishable from an unknown id.
- **Removal is real.** Disabling the account and deleting its sessions ends access on the next
  request, while the audit trail keeps the reviewer's id.
- **One migration copies history.** A database upgraded from the single-store model keeps every
  reviewer it had; a legacy row has no employer, so it cannot be managed by a seller until a seller
  claims it (out of scope here).
- **The seller screen is a separate issue.** This issue ships the API and the domain; the `/alta`
  reviewers screen is its own issue, so the PWA keeps using the existing reviewer staff screen.
- **The old ADRs stay as history.** The `storeId` decision of ADR-0020 and the provisioning
  paragraph of ADR-0022 are superseded here, not rewritten.
