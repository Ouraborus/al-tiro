# Evaluation map

Where a reviewer can verify each criterion, and what is still missing. Every row points to
files or links that exist **today**; rows marked *pending* say what is not there yet, on
purpose. Last reviewed: 2026-12-01.

## Use of CoDi and the pey API — 30%

| Claim | Evidence |
|---|---|
| A CoDi Payment Request is created per checkout, into **the merchant's own** pey account | `apps/api/src/adapters/payments/pey-codi-gateway.ts` (`POST /codi/pn`, `POST /codi/qr`), resolved per store by `static-payment-gateway-resolver.ts`; account model in `docs/integrations/pey.md` |
| The webhook is the only thing that can mark a sale paid, and it is signed | `apps/api/src/adapters/payments/pey/standard-webhooks.ts` (Standard Webhooks: `id.timestamp.body`, `whsec_`, 300 s tolerance), `apps/api/src/application/use-cases/payments/handle-payment-webhook.ts`, settlement in `apps/api/src/application/services/payment-settlement.ts` |
| Events are correlated by our checkout id, because pey's push webhook carries no request id | `payment-gateway.ts` (`checkoutId`), `handle-payment-webhook.ts` (`checkoutFor`), documented in `docs/integrations/pey.md` |
| A lost or late webhook does not lose the sale | `apps/api/src/application/use-cases/payments/reconcile-payments.ts` (polls waiting and recently expired checkouts), tests in `apps/api/test/application/use-cases/reconcile-payments.test.ts` |
| The same contract runs against the fake and the real gateways | `apps/api/test/contracts/payment-gateway.contract.ts` and `apps/api/test/adapters/payments/pey/pey-codi-gateway.test.ts`, plus a local HTTP stand-in `apps/api/test/support/fake-pey-server.ts` |
| Real money in production | **One real charge settled** on 2026-12-01 19:31 for MXN 1.00: pey reports `PAID` for `01M8T6177G9W1T1TE7DBQ2Q2NV`, the webhook settled the checkout and Al Tiro issued the receipt — [`docs/evidence/production-test.md`](evidence/production-test.md), screenshot `docs/evidence/charge-1-receipt.jpg`. Pending for #23: two more charges and one expired request |
| A merchant can rotate their key without losing an in-flight payment, and the retired key never charges again | `POST …/payment-account/rotate` (`rotate-payment-account.ts`, [ADR-0010](adr/0010-webhook-secret-rotation.md)), dual-secret verification in `pey-codi-gateway.ts`/`pey-bank-account-updated-parser.ts`, hourly `CleanupRetiredWebhookSecrets`; `apps/api/test/integration/payment-account-rotation.test.ts` proves the pre-rotation charge settles with the old secret, is rejected after 24 h, and that the ref is deleted |

## Impact and relevance — 25%

| Claim | Evidence |
|---|---|
| The problem is sourced, not asserted | `docs/IMPACT.md` §1: 85% of purchases ≤ MXN 500 in cash (ENIF 2024), 22.1 M CoDi accounts vs 1,081 enrolled merchants (Banxico 2025) |
| The merchant value is modelled with every assumption labelled | `docs/IMPACT.md` §3 (3,346 stores, MXN 94.9 ticket, MXN 315.04 minimum wage, 0.9 min per basket) and §4 (what we have **not** measured) |
| The business does not need a commission | `docs/BUSINESS_MODEL.md` |
| Measured merchant value | **Partial (#35/#108)**: `/panel` (`GET /v1/merchant/metrics`) reports the store's real sales, peak hours and exit-check rates from the receipts. The model's 0.9 minutes per basket is still a planning assumption, labelled in `docs/IMPACT.md` §4: no measured saving or conversion yet |

## Technical execution — 15%

| Claim | Evidence |
|---|---|
| Hexagonal architecture, dependencies point inward | `docs/ARCHITECTURE.md`, `docs/adr/0001-monorepo-and-hexagonal-architecture.md`, enforced by executable rules in `tests/architecture/` and `npm run test:architecture` |
| Domain purity (no I/O, clock and randomness injected) | `packages/domain/src/shared/ports.ts`; the audit policy takes an injected `Random` (`packages/domain/src/audit/audit-policy.ts`) |
| Payments are an explicit, idempotent state machine | `packages/domain/src/checkout/checkout.ts` (lifecycle comment and `confirmPayment`), tests in the same package |
| Every port has a real and a fake adapter | pey / fake gateway, SQLite / in-memory repositories, camera / fake scanner, HTTP / in-memory staff API |
| The suite is large and green | 1441 Vitest tests (unit, pwa, integration, architecture) and 40 Playwright specs at 360×780; CI badge in `README.md`; domain coverage floor is 90% (`vitest.config.ts`) |
| A merchant signs in with a verified email without sending email | Google ID-token flow: `apps/api/src/adapters/auth/google-identity-verifier.ts` (JWKS + `node:crypto`, issuer/audience/expiry/`email_verified`), `SignInMerchantWithGoogle` (create/link/sign in), [ADR-0012](adr/0012-google-sign-in.md); tests cover forged audience/issuer/expiry/signature, key rotation and account linking |
| Contracts are shared, not duplicated | `packages/contracts` drives the Express routes, the PWA client and `docs/api/openapi.json` (regenerated in tests) |

## Experience and design — 15%

| Claim | Evidence |
|---|---|
| A design system, followed on every screen | `DESIGN.md`, `apps/pwa/src/ui/` (tokens, primitives, icons) |
| Every screen built at 360×780 first | `docs/screenshots/` (landing page, store entry simulated and real, scanner, cart, checkout, receipt, staff sign-in, staff home, staff verify, merchant onboarding, payments, key rotation form and rotated state, dashboard, store picker and store discovery, last-resort, unknown-address, failed-payment and staff-verification error states; light and dark) |
| Copy written against a glossary | `docs/UX_WRITING.md`, every string in `apps/pwa/src/i18n/es-MX.ts` |
| Navigation: no screen is a dead end | App menu (`apps/pwa/src/app/app-menu.ts`, [ADR-0013](adr/0013-app-navigation-menu.md)): one bottom-sheet menu on every screen with the destinations valid for the current session, `aria-current="page"`, and the current page's `<h1>` focused after every router navigation; `e2e/navigation.spec.ts` walks visitor, merchant and staff journeys from previously dead-end screens. Screenshots: `docs/screenshots/app-menu.png`, `app-menu-dark.png` |
| Accessibility: semantic forms, focus moves, live regions, reduced motion | e.g. `staff-shell-view.ts` (focus to the error and to the new heading), `verify-pass.css` (`prefers-reduced-motion`) |
| Measured performance and accessibility | `docs/PERFORMANCE.md`: Lighthouse 12 mobile, simulated Slow 4G — **99 performance, 100 accessibility, 100 best practices** on `/s/demo`, `/staff` and `/staff/verificar`; LCP 1.8–1.9 s, CLS 0, 24 KB gzip of initial JS. A physical-device pass is still pending (#26) |

## Originality — 15%

| Claim | Evidence |
|---|---|
| The shopper's phone becomes the till, with CoDi straight into the merchant's account | The whole shopper flow: `apps/pwa/src/features/` and `apps/api/src/application/use-cases/shopping/` |
| A merchant can register a store and print its entry QR in two minutes | `/alta` (`apps/pwa/src/features/merchant-onboarding/`), `POST /v1/stores` (`register-store.ts`), demo-mode store (`StoreAwarePaymentGatewayResolver`), E2E `e2e/merchant-onboarding.spec.ts` |
| A returning merchant finds their stores on a phone that never created them | `GET /v1/merchant/stores` (`list-merchant-stores.ts`), `/alta` and `/panel` read it instead of the device record, E2E `e2e/merchant-store-discovery.spec.ts` with a fresh browser context; the tenant boundary is tested in `apps/api/test/integration/merchant-stores.test.ts` |
| Receipts are cryptographically verifiable and rotate, so a screenshot is useless | `packages/domain/src/receipt/receipt.ts`, `apps/api/src/application/services/receipt-qr-service.ts`, `apps/pwa/src/features/exit-pass/` |
| Risk-based checks instead of checking every basket | `packages/domain/src/audit/audit-policy.ts` (strategy with an injected `Random`), decided **server-side** in `apps/api/src/application/use-cases/verify-receipt/verify-receipt.ts`, with per-product flags (`Product.requiresCheck`) and rendered by `apps/pwa/src/features/staff/verify-pass/` |
| An MCP server so merchants connect inventory and AI assistants | **Pending (#34)**: planned, not built. Not claimed in the README until it exists |

## What is deliberately not claimed

- No partnership with Tiendas 3B, pey or Banco de México; 3B is a public case study.
- No measured savings, conversion or lost-sales figure.
- No MCP server yet.
- No CFDI invoicing yet: the receipt is a proof of payment, not a fiscal document. Invoicing is
  roadmap (#120), not a delivered feature.
- No successful real-money CoDi charge yet; when it happens, the receipt and the
  reconciliation of that charge will be linked here.
