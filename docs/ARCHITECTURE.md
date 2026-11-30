# Architecture

Status: accepted — see [ADR-0001](adr/0001-monorepo-and-hexagonal-architecture.md) and [ADR-0002](adr/0002-pwa-on-web-platform.md).

## Goals

1. **Swappable modules** — every external system behind a port with real and
   fake adapters, so we can run the whole flow without pey, and run the same
   integration tests against fake and real adapters.
2. **Scalable** — stateless API, multi-store data model, horizontal scaling.
3. **Fast on cheap phones** — small PWA built on web platform features.
4. **Easy to review** — clear boundaries, documented contracts, tests as
   executable documentation.

## Monorepo layout (target)

```
al-tiro/
├─ apps/
│  ├─ api/                  Node.js + TypeScript HTTP API
│  │  └─ src/
│  │     ├─ application/    use cases + ports (interfaces)
│  │     ├─ adapters/
│  │     │  ├─ http/        routes, controllers, webhook handler
│  │     │  ├─ payments/    pey-codi-gateway.ts, fake-payment-gateway.ts
│  │     │  ├─ persistence/ sqlite/, in-memory/
│  │     │  └─ realtime/    server-sent events
│  │     └─ main/          config, composition root, server entry
│  └─ pwa/                  Mobile-first PWA (TypeScript + Web Components)
│     └─ src/
│        ├─ app/            entry (main.ts), shell, router, event bus, composition root
│        ├─ ui/             design tokens + primitive components (shared)
│        ├─ i18n/           es-MX.ts (all visible strings)
│        ├─ services/       API client, scanner port + adapters, storage
│        └─ features/       one folder per screen (isolated)
│           ├─ store-entry/
│           ├─ scanner/
│           ├─ cart/
│           ├─ checkout/
│           ├─ exit-pass/
│           └─ staff/ (verify-pass, add-weighed-item, audit)
├─ packages/
│  ├─ domain/               pure business logic, zero dependencies
│  ├─ contracts/            shared schemas (runtime-validated) + types
│  └─ testing/              builders, fixtures, port contract test suites
├─ tests/architecture/      executable import-boundary rules
├─ docs/                    architecture, ADRs, API, plan, constraints
└─ e2e/                     Playwright tests (mobile viewport, issue #13)
```

## Layers and dependency rule

```
adapters (http, pey, sqlite, sse, camera)
        │ depend on
        ▼
application (use cases, ports)
        │ depends on
        ▼
domain (entities, value objects, policies, events)
```

Nothing inside `domain` or `application` imports an adapter.

## Core domain

| Concept | Type | Notes |
|---|---|---|
| `Money` | value object | integer centavos, MXN |
| `Barcode` | value object | EAN-13/EAN-8/UPC-A with checksum; weighed-item labels |
| `Product` | entity | `storeId`, barcode, name, price |
| `Cart` | aggregate | lines, quick-lane item limit, totals; belongs to a shopping session |
| `ShoppingSession` | aggregate | started from a store entry QR |
| `Checkout` | aggregate | payment state machine: `created → requested → paid \| expired \| failed` |
| `ExitPass` | entity | issued only when `Checkout` is `paid`; short-lived signed token |
| `AuditPolicy` | strategy | decides random audits (risk-weighted by history) |

Domain events: `ItemScanned`, `CheckoutRequested`, `PaymentConfirmed`,
`PaymentFailed`, `ExitPassIssued`, `ExitPassVerified`, `AuditRequested`.

## Enforced boundaries

`eslint.config.js` classifies every file into an element type and denies any import not listed
below (`boundaries/dependencies`, default `disallow`). `tests/architecture/` proves the rules bite.

| From | May import |
|---|---|
| `packages/domain` | itself only — no third-party or Node.js modules |
| `packages/contracts` | itself only |
| `packages/testing` | domain, contracts, API application ports |
| `apps/api/src/application` | itself, domain, contracts |
| `apps/api/src/adapters/<name>` | the same adapter, application, domain, contracts |
| `apps/api/src/main` | everything in the API (the composition root) |
| `apps/pwa/src/features/<name>` | the same feature, app, ui, services, i18n, domain, contracts |
| `apps/pwa/src/app` | features, ui, services, i18n, domain, contracts |
| `apps/pwa/src/ui` | itself only (no copy, no features) |
| `apps/pwa/src/services` | itself, domain, contracts |

## Ports

| Port | Real adapter | Fake adapter |
|---|---|---|
| `PaymentGateway` (create CoDi request, parse/verify webhook, get status) | `PeyCodiGateway` | `FakePaymentGateway` (scriptable outcomes) |
| `CartRepository`, `CheckoutRepository`, `CatalogRepository`, `SessionRepository` | SQLite (→ Postgres when scaling) | in-memory |
| `Clock`, `IdGenerator`, `Random` | system | deterministic |
| `RealtimePublisher` | Server-Sent Events | in-memory recorder |
| `TokenSigner` (exit pass) | HMAC with secret | deterministic |
| PWA `BarcodeScanner` | `BarcodeDetector` API | library fallback / manual entry |

Each port has a shared **contract test suite** in `packages/testing` that every
adapter must pass.

## Critical flow: pay and leave

1. PWA `POST /checkouts` → use case validates cart, creates `Checkout`.
2. `PaymentGateway.createRequest()` → pey issues the CoDi Payment Request
   (push to the shopper's phone or link, per pey capabilities).
3. PWA subscribes to `GET /checkouts/:id/events` (SSE).
4. pey calls `POST /webhooks/pey` → signature verified → idempotent transition to
   `paid` → `ExitPass` issued → `PaymentConfirmed` published.
5. PWA receives the event and shows the exit pass.
6. Staff scans the pass → `POST /exit-passes/verify` → `AuditPolicy` decides
   "go" or "quick check".

Fallback: if the webhook is delayed, a reconciliation job polls payment status.

## Scalability notes

- API is stateless; SSE fan-out goes through a pub/sub adapter (in-memory now,
  Redis/Postgres `LISTEN/NOTIFY` later) without touching use cases.
- `storeId` on every aggregate → multi-store and multi-chain ready.
- Repositories are the only persistence boundary; swapping SQLite for Postgres
  is an adapter change.

## Testing strategy

| Level | Scope | Runs |
|---|---|---|
| Unit | domain, use cases with fakes | every commit |
| Contract | each port × each adapter | every commit (fake), nightly/manual (pey sandbox) |
| Integration | HTTP API via composition root, `ADAPTERS=fake\|sandbox` | every PR |
| E2E | Playwright, mobile viewport, fake payments | every PR |
| Production smoke | real CoDi charge of MXN 0.01–1.00 | before submission |
