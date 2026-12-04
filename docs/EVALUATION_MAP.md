# Evaluation map

Where a reviewer can verify each criterion, and what is still missing. Every row points to
files or links that exist **today**; rows marked *pending* or *partial* say what is not there yet,
on purpose. Last reviewed: 2026-12-04, against `main` at `be33ca098af0e6d7df853f059c4d3d49e9036968`.

## Use of CoDi and the pey API — 30%

| Claim | Evidence |
|---|---|
| A CoDi Payment Request is created per checkout, into **the merchant's own** pey account | `apps/api/src/adapters/payments/pey-codi-gateway.ts` (`POST /codi/pn`, `POST /codi/qr`), built per store from that store's own key by `store-aware-payment-gateway-resolver.ts`: there is no deployment-wide account. Account model in `docs/integrations/pey.md` |
| Each merchant connects its own pey account; Al Tiro never holds the money | `/alta` step 2 (`apps/pwa/src/features/merchant-payments/`) shows the webhook URL and takes the merchant's key and webhook secret (`PATCH /v1/merchant/stores/{storeId}/payment-account`, `connect-payment-account.ts`). The store goes `live` only when pey reports the CoDi account `ACTIVE`; until then it stays simulated. Secrets are encrypted at rest (`encrypted-secret-store.ts`, [ADR-0006](adr/0006-secret-store-encryption.md)). Tests: `apps/api/test/integration/two-live-stores.test.ts` (two merchants, each sale on its own key), E2E `e2e/merchant-payments.spec.ts` |
| The webhook is the only thing that can mark a sale paid, and it is signed | `apps/api/src/adapters/payments/pey/standard-webhooks.ts` (Standard Webhooks: `id.timestamp.body`, `whsec_`, 300 s tolerance), `apps/api/src/application/use-cases/payments/handle-payment-webhook.ts`, settlement in `apps/api/src/application/services/payment-settlement.ts` |
| Webhooks reach the right store, and one store's secret cannot settle another store's checkout | Two paths: the shared `POST /v1/webhooks/payments`, routed by the delivery's `apiKeyId`, and the per-store `POST /v1/webhooks/payments/{storeId}` that `/alta` step 2 tells the merchant to paste (`webhookUrlFor` in `apps/api/src/adapters/http/http-support.ts`). On either path a known `apiKeyId` takes precedence over the store in the URL; `handle-payment-webhook.ts` verifies the delivery with **that** store's secret and requires the event to carry that store's key. Tests: `apps/api/test/integration/webhook-routing.test.ts`, `apps/api/test/application/use-cases/handle-payment-webhook-routing.test.ts` |
| Events are correlated by our checkout id, because pey's push webhook carries no request id | `apps/api/src/application/ports/payment-gateway.ts` (`checkoutId`), `handle-payment-webhook.ts` (`checkoutFor`), documented in `docs/integrations/pey.md` |
| A lost or late webhook does not lose the sale | `apps/api/src/application/use-cases/payments/reconcile-payments.ts` (polls waiting and recently expired checkouts), tests in `apps/api/test/application/use-cases/reconcile-payments.test.ts` |
| The same contract runs against the fake and the real gateways | `apps/api/test/contracts/payment-gateway.contract.ts` and `apps/api/test/adapters/payments/pey/pey-codi-gateway.test.ts`, plus a local HTTP stand-in `apps/api/test/support/fake-pey-server.ts` |
| Real money in production | **One real charge settled** on 2026-12-01 19:31 for MXN 1.00: pey reports `PAID` for `01M8T6177G9W1T1TE7DBQ2Q2NV`, the webhook settled the checkout and Al Tiro issued the receipt. Evidence: [`docs/evidence/production-test.md`](evidence/production-test.md), screenshot [`docs/evidence/charge-1-receipt.jpg`](evidence/charge-1-receipt.jpg). It ran on the `demo` store, which was the live store then; since 2026-12-02 the real-money store is `katia` and `demo` is always simulated. **Pending (#23)**: two more charges and one expired request |
| A merchant can rotate their key without losing an in-flight payment, and the retired key never charges again | `POST /v1/merchant/stores/{storeId}/payment-account/rotate` (`rotate-payment-account.ts`, [ADR-0010](adr/0010-webhook-secret-rotation.md)), dual-secret verification in `pey-codi-gateway.ts`/`pey-bank-account-updated-parser.ts`, hourly `CleanupRetiredWebhookSecrets`; `apps/api/test/integration/payment-account-rotation.test.ts` proves the pre-rotation charge settles with the old secret, is rejected after 24 h, and that the ref is deleted |

## Impact and relevance — 25%

| Claim | Evidence |
|---|---|
| The problem is sourced, not asserted | `docs/IMPACT.md` §1: 85% of purchases ≤ MXN 500 in cash (ENIF 2024), 22.1 M CoDi accounts vs 1,081 enrolled merchants (Banxico 2025, as reported by El Economista) |
| The merchant value is modelled with every assumption labelled | `docs/IMPACT.md` §3 (3,346 stores, MXN 94.9 ticket, MXN 315.04 minimum wage, 0.9 min per basket) and §4 (what we have **not** measured) |
| The business does not need a commission | `docs/BUSINESS_MODEL.md` |
| Measured merchant value | **Partial (#35/#108)**: `/panel` (`GET /v1/merchant/metrics`) reports the store's real sales, peak hours and exit-check rates from the receipts. The model's 0.9 minutes per basket is still a planning assumption, labelled in `docs/IMPACT.md` §4: no measured saving or conversion yet |

## Technical execution — 15%

| Claim | Evidence |
|---|---|
| Hexagonal architecture, dependencies point inward | `docs/ARCHITECTURE.md`, `docs/adr/0001-monorepo-and-hexagonal-architecture.md`, enforced by executable rules in `tests/architecture/` and `npm run test:architecture` |
| Domain purity (no I/O, clock and randomness injected) | `packages/domain/src/shared/ports.ts`; the audit policy takes an injected `Random` (`packages/domain/src/audit/audit-policy.ts`) |
| Payments are an explicit, idempotent state machine | `packages/domain/src/checkout/checkout.ts` (lifecycle comment and `confirmPayment`), tests in the same package |
| Money is exact: integer centavos, with decimals and rounding only inside `Money` | `packages/domain/src/money/money.ts` (`parseDecimal`, `toDecimal`, `scale` with a named rounding mode), decimal.js confined to that file ([ADR-0014](adr/0014-money-precision-library.md)). pey amounts are read with `Money.parseDecimal`, so `86.505` is rejected. `money/no-float-money.test.ts` scans the sources for `* 100`, `/ 100` and `.toFixed(`; `money/money-precision.test.ts` checks the tax math against exact `bigint` references |
| Ports have a real and a fake adapter | pey / fake gateway, SQLite / in-memory repositories, encrypted / in-memory secret store, Google JWKS / fake identity verifier, camera / fake scanner, HTTP / in-memory staff API; full table under "Ports" in `docs/ARCHITECTURE.md`. **Exceptions:** `InvoicingGateway` has only the fake PAC until #132; `BankAccountWebhookHint` has one adapter (`BankAccountUpdatedHint`) used in every mode; `PasswordHasher`, `MerchantTokens` and `MerchantAuthenticator` have only their real adapters and are scripted in tests |
| The suite is large and green | Counted on 2026-12-04 at `be33ca098af0e6d7df853f059c4d3d49e9036968`: **1,732 Vitest tests in 181 files**, all passing (`npx vitest run`: unit, pwa, integration, architecture), and **52 Playwright tests in 15 spec files** at 360×780 (`npx playwright test --list`). CI badge in `README.md`; domain coverage floor is 90% (`vitest.config.ts`) |
| Concurrent writers cannot corrupt a sale | Optimistic concurrency: every aggregate snapshot carries a `version`, `save(aggregate, expectedVersion)` rejects a stale write and the money path reloads and retries once (`packages/domain/src/`, `apps/api/src/application/ports/repositories/save-result.ts`); `paid` is terminal at the storage layer (migration 13) and a session owns at most one active checkout (migration 15), with one receipt per checkout. Tests: `apps/api/test/contracts/concurrency.contract.ts`, `apps/api/test/integration/payment-concurrency.test.ts`, `apps/api/test/application/use-cases/shopper-cart-race.test.ts` |
| The API is secure by default and fails fast | CSP/HSTS/COOP/Referrer/Permissions headers on every response, with a zero-violation E2E (`apps/api/src/adapters/http/create-http-app.ts`, `e2e/security-headers.spec.ts`, #179); production boot refuses in-memory merchant secrets without `SECRETS_MASTER_KEY` (#177); anonymous shopper session creation is throttled per IP (#182); staff bearer tokens are revocable hashed records with an audit trail (#191). Tests: `apps/api/test/integration/session-throttle.test.ts`, `apps/api/test/application/use-cases/connect-payment-account.test.ts`, `apps/api/test/integration/staff-audit.test.ts` |
| Operations can trace and reconcile the money path | One structured line per request with `requestId`, route pattern and duration (`apps/api/src/adapters/http/observability.ts`, #187); `/health` reports `build` (git SHA), `startedAt` and counts for checkouts, charges, webhooks, settlements and reconciliations; a rejected settlement is persisted as `Checkout.needsReview` and listed per store (`list-needs-review-payments.ts`, migration 14, `apps/api/test/integration/observability.test.ts`) |
| Supply chain and configuration are gated | Dependabot for npm and Actions, `npm audit --audit-level=high` in CI, SHA-pinned actions and a CycloneDX SBOM per build (#192); every env var is declared once in a zod schema that generates `.env.example` and the OPERATIONS table, with a CI drift check (`apps/api/src/main/config.ts`, `apps/api/src/main/env-docs.ts`, #193) and the docs-sync gate (`npm run docs:check`) |
| A merchant signs in with a verified email without sending email | Google ID-token flow: `apps/api/src/adapters/auth/google-identity-verifier.ts` (JWKS + `node:crypto`, issuer/audience/expiry/`email_verified`), `SignInMerchantWithGoogle` (create/link/sign in), [ADR-0012](adr/0012-google-sign-in.md). Tests cover wrong audience and issuer, expired tokens, bad signatures, key rotation and account linking (`apps/api/test/adapters/auth/google-identity-verifier.test.ts`, `apps/api/test/application/use-cases/merchant-google-sign-in.test.ts`) |
| Contracts are shared, not duplicated | `packages/contracts` drives the Express routes, the PWA client and `docs/api/openapi.json` (kept in sync by `packages/contracts/src/openapi.test.ts`) |
| CFDI invoicing: **backend only, tested against a fake PAC; it issues nothing** | Domain: IVA tax profile (`packages/domain/src/catalog/tax-profile.ts`), tax snapshot on cart lines (`cart/cart.ts`), global invoice periods in the store's time zone (`invoicing/global-period.ts`, `invoicing/global-invoice.ts`, `shared/mexican-time-zone.ts`). API: `InvoicingGateway` port and `FakeInvoicingGateway` ([ADR-0016, CFDI](adr/0016-cfdi-invoicing-through-a-pac.md), status *proposed*), merchant invoicing setup and CSD registration (`/v1/merchant/stores/{storeId}/invoicing`), product tax data (`/v1/merchant/stores/{storeId}/products`), global invoices from the hourly maintenance run (`issue-global-invoices.ts`; the step runs only when a PAC is configured, which today means the fake PAC under `ADAPTERS=fake`); the motive-04 reissue is designed but not implemented (it needs nominative invoicing, #124). Tests: `apps/api/test/contracts/invoicing-gateway.contract.ts`, `apps/api/test/integration/merchant-invoicing.test.ts`. No real PAC is connected (#132), `apps/api/src/main/config.ts` refuses the fake PAC outside `ADAPTERS=fake`, and there is no screen |

## Experience and design — 15%

| Claim | Evidence |
|---|---|
| A design system, followed on every screen | `DESIGN.md`, `apps/pwa/src/ui/` (tokens, primitives, icons) |
| Screens designed at 360×780 first | `docs/screenshots/`: landing page, store entry (simulated and real), scanner, cart, checkout, receipt, staff sign-in, home and verify, merchant onboarding, key rotation form and rotated state, dashboard, store picker, store discovery, the app menu, and the error states (last-resort screen, unknown address, failed payment, staff verification failure); dark variants for most staff, merchant and error screens. Not captured yet: the privacy notice and the Google sign-in button |
| Copy written against a glossary | `docs/UX_WRITING.md`, every string in `apps/pwa/src/i18n/es-MX.ts` |
| A published privacy notice that describes what is stored today | `/privacidad` (`apps/pwa/src/features/privacy/`, text under `privacy` in `es-MX.ts`), linked from the landing page and the merchant account screen; `privacy.test.ts` checks every section, the contact and the absence of placeholder text |
| Navigation: no screen is a dead end | App menu (`apps/pwa/src/app/app-menu.ts`, [ADR-0013, app navigation](adr/0013-app-navigation-menu.md)): one bottom-sheet menu on every screen with the destinations valid for the current session, `aria-current="page"`, and the current page's `<h1>` focused after every router navigation; `e2e/navigation.spec.ts` walks visitor, merchant and staff journeys from previously dead-end screens. Screenshots: `docs/screenshots/app-menu.png`, `app-menu-dark.png` |
| Errors say what happened and what to do next, and support can trace them | One error model and presentation for every screen ([ADR-0015](adr/0015-error-handling.md)): `apps/pwa/src/ui/elements/error-state.ts`, `apps/pwa/src/app/errors/present-error.ts`, with a last-resort screen when a view throws. Each error shows a short reference (`ALT-…`, `apps/pwa/src/app/errors/error-reference.ts`); the API sets an `x-request-id` on every response, repeats it as `requestId` in `ErrorDto` and in every log line of that request (`apps/api/src/adapters/http/create-http-app.ts`, tested in `create-http-app.test.ts`). E2E: `e2e/error-system.spec.ts` and the provider-outage case in `e2e/checkout.spec.ts` |
| Accessibility: semantic forms, focus moves, live regions, reduced motion | e.g. `staff-shell-view.ts` (focus to the error and to the new heading), `verify-pass.css` (`prefers-reduced-motion`) |
| Measured performance and accessibility | `docs/PERFORMANCE.md`: Lighthouse 12, mobile emulation (Moto G Power viewport, 4× CPU slowdown, simulated Slow 4G) — production re-measure on 2026-12-03 against build `8a048da`: **99–100 performance, 100 accessibility, 100 best practices** on `/s/demo`, `/staff` and `/staff/verificar`, LCP 1.4–1.8 s, CLS 0; initial JS **39.9 KB gzip** against the 100 KB budget, enforced by the build gate (#190); API and static responses are compressed with gzip/brotli and the checkout event stream never is. A physical-device pass is still pending (#26) |

## Originality — 15%

| Claim | Evidence |
|---|---|
| The shopper's phone becomes the till, with CoDi straight into the merchant's account | The whole shopper flow: `apps/pwa/src/features/` and `apps/api/src/application/use-cases/shopping/` |
| A merchant registers a store and gets a working entry QR from the phone | `/alta` (`apps/pwa/src/features/merchant-onboarding/`), `POST /v1/stores` (`register-store.ts`, optionally copying the demo catalog), demo-mode store (`StoreAwarePaymentGatewayResolver`), E2E `e2e/merchant-onboarding.spec.ts` |
| A returning merchant finds their stores on a phone that never created them | `GET /v1/merchant/stores` (`list-merchant-stores.ts`), `/alta` and `/panel` read it instead of the device record, E2E `e2e/merchant-store-discovery.spec.ts` with a fresh browser context; the tenant boundary is tested in `apps/api/test/integration/merchant-stores.test.ts` |
| Receipts are signed and the exit QR rotates, so a shared screenshot goes stale | `packages/domain/src/receipt/receipt.ts`, `apps/api/src/application/services/receipt-qr-service.ts` (a new QR every 15 s, each accepted for at most 30 s), `apps/pwa/src/features/exit-pass/`, E2E `e2e/exit-pass.spec.ts` |
| Risk-based checks instead of checking every basket | `packages/domain/src/audit/audit-policy.ts` (strategy with an injected `Random`), decided **server-side** in `apps/api/src/application/use-cases/verify-receipt/verify-receipt.ts`, with per-product flags (`Product.requiresCheck`) and rendered by `apps/pwa/src/features/staff/verify-pass/` |
| An MCP server so merchants connect inventory and AI assistants | **Pending (#34)**: planned, not built. Not claimed in the README until it exists |

## What is deliberately not claimed

- No partnership with Tiendas 3B, pey or Banco de México; 3B is a public case study.
- No measured savings, conversion or lost-sales figure.
- No MCP server yet (#34).
- Horizontal scaling: the API runs as one instance (SQLite on a persistent disk, in-process SSE bus).
  [ADR-0017](adr/0017-multi-instance-scale-out.md) records the phased plan and the invariants
  required before adding replicas.
- No CFDI has ever been issued. The invoicing domain and backend exist and are tested against a
  fake PAC only; no real PAC is connected (#132) and there is no invoicing screen. The receipt is a
  proof of payment, not a fiscal document.
- One real-money CoDi charge so far, not the three that #23 asks for.
- No documented handling of an expired request yet: the one request that expired (the rejected
  MXN 0.01 attempt in `docs/evidence/production-test.md`) is recorded without the shopper's screen
  or the checkout state.
- No physical-device performance pass yet (#26); the Lighthouse figures are lab emulation.
