# ADR-0020 — One account, one login, four roles

- **Status:** Accepted
- **Date:** 2026-12-08
- **Supersedes:** the three separate entry paths of ADR-0008 and the staff PIN as the only
  reviewer access (the PIN remains a deprecated fallback)

## Context

The PWA had three unrelated ways in:

1. **Shoppers** were anonymous: the store's entry QR opened a visit, and the visit id was the
   only credential.
2. **Merchants** created an email + password (or Google) account at `/alta/acceso` and owned
   stores through it.
3. **Staff** typed a store code and a counter PIN at `/staff`, which exchanged for a store-scoped
   bearer token.

Nothing in the product knew who was using it beyond "shopper", "merchant" or "staff". A judge
could not see the platform as a whole, a seller could not be a buyer with the same account, and
every new surface invented its own credential. The product now needs four roles — **Comprador**,
**Vendedor**, **Revisor** and **Admin** — with one login and a different UI inside the same app.

## Decision

**One account principal, one role, one login.**

- The stored account (the aggregate historically called `Merchant`, because stores, sessions and
  Google identities are already keyed by it) gains `role: 'buyer' | 'seller' | 'reviewer' | 'admin'`
  and, only for a reviewer, `storeId`.
- Existing accounts restore as `seller`: that was the only account type the product had.
- An account has **exactly one role**. Buying and selling are different jobs with different
  home screens; a person who needs both creates two accounts. This keeps every screen, menu and
  server guard a function of one field.
- The role is assigned by the API and stored. The PWA never grants itself a role: it uses the
  role to pick a home and a menu, while every privileged route re-checks the stored role.

**One login screen (`/entrar`).**

- Sign-in is the same email + password (and Google) for every role. Sign-up chooses only
  `buyer` or `seller`; `reviewer` and `admin` are provisioned by the operator (seeded demo
  accounts today, an operator tool later).
- After signing in, the PWA sends the account to `ROLE_HOME[role]`: buyer `/`, seller `/alta`,
  reviewer `/staff`, admin `/admin`. A buyer who was sent to the login from a store QR goes back
  to that QR (`volver`), but only to a same-origin path.
- `/alta/acceso` is a legacy alias that redirects to `/entrar`.

**The router and the server both enforce the role.**

- `FeatureDefinition.access` is `public`, `account` or a role. The router redirects a visitor
  without a session to `/entrar?motivo=sesion&volver=…`, and a signed-in account that opens
  another role's screen to that role's home.
- The API checks the stored role on every privileged route: seller routes answer `403` for a
  buyer, reviewer or admin; the admin overview answers `403` for every other role. The PWA guard
  is UX, never the security boundary.

**Reviewer: the same account session, not a second token.**

- `/v1/staff/*` accepts the unified account session when the account is a `reviewer` and has a
  `storeId`; the store's scope comes from the account, never from a request parameter.
- The legacy store code + PIN sign-in and its staff token remain wired as a deprecated fallback
  for a device that has no account, but `/staff` no longer shows the PIN form to a reviewer.
- `GET /v1/staff/session` returns the store name the staff home greets the reviewer with.

**Buyer: the visit belongs to the account.**

- A buyer must sign in before entering a store. `POST /v1/sessions` records the account id on
  the shopping session when the request carries a buyer session; the PWA always signs in first.
  The API still accepts a session without an account for API clients, and refuses a stale or
  non-buyer credential with `401`/`403` instead of silently creating an anonymous visit.

**Admin: read-only.**

- `GET /v1/admin/overview` returns every store with its numbers over one window, the owner, and
  the account count per role. It reuses the seller's metrics read, so the platform view cannot
  drift from the tenant dashboard.
- Admin mutates nothing: no impersonation, no payment changes, no account editing. A future
  account-management surface is a separate decision.

**Demo accounts.** With `SEED_DEMO_SALES` on in the `debug` environment (ADR-0021), the seeded
dataset creates one account per role
with the published password (`al-tiro-demo`): seller `demo@al-tiro.mx`, buyer
`comprador@al-tiro.mx`, reviewer `revisor@al-tiro.mx` (linked to `store-demo`) and admin
`admin@al-tiro.mx`. They are demonstrations of the UI, not claims about real usage.

## Consequences

- **Migration is silent.** A database written before this ADR has no role column; every account
  restores as `seller`, and the seller's existing screens keep working. No session is invalidated.
- **One credential per device.** Signing out clears the account hint, the reviewer's staff hint,
  the device's store record, the open visit and any queued scan, so the next person on a shared
  phone starts clean (#195).
- **A seller cannot shop and a buyer cannot sell** with the same account. That is the cost of a
  single `role` field and a single set of role-specific screens; multi-role would need a role
  switcher and a second authorization dimension everywhere.
- **The menu is role-aware**, but a link to another role's screen is harmless: the router
  redirects and the API refuses.
- **The staff PIN path is deprecated.** Keeping it during the transition avoids stranding a
  counter device that has not been given an account; removing it is a later, small change that
  deletes the PIN form, the staff sign-in route and `StaffSessionDto.token`.
- **Google creates a seller.** A first Google sign-in cannot choose a role (the provider only
  asserts an email), so it keeps the historical seller default; a buyer can sign up with a
  password or be provisioned. A role choice for Google is a later decision.
