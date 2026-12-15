# Architecture

Status: accepted — see [ADR-0001](adr/0001-monorepo-and-hexagonal-architecture.md), [ADR-0002](adr/0002-pwa-on-web-platform.md) and [ADR-0004](adr/0004-pwa-shell-routing-and-offline.md) (PWA shell).

## Diagrams

Source-backed diagrams generated from the code at commit `a361943` (2026-12-07). Each is a
standalone HTML file that cites the files it was verified against.

| Diagram | What it answers |
|---|---|
| [System architecture](diagrams/system-architecture.html) | Components, runtime boundaries, the shopper journey, the webhook return path and SSE |
| [Pay and leave](diagrams/pay-and-leave.html) | Sequence from the checkout request to a verified receipt |
| [Checkout lifecycle](diagrams/checkout-lifecycle.html) | Payment state machine and who may move it |
| [Persistence schema](diagrams/persistence-erd.html) | Every SQLite table, column, key and relationship |
| [Webhook routing](diagrams/webhook-routing.html) | How one signed URL routes payment and bank-account events |

Regenerate them with the `archify` skill after changing the runtime topology, the payment flow or
the schema. `npm run docs:diagrams` re-exports them as light/dark SVG and rewrites the diagram
navigation in both READMEs; `npm run docs:check` fails when a regenerated diagram is not reflected
there.

## Goals

1. **Swappable modules** — every external system behind a port with real and
   fake adapters, so we can run the whole flow without pey, and run the same
   integration tests against fake and real adapters.
2. **Scalable** — stateless API, multi-store data model, horizontal scaling.
3. **Fast on cheap phones** — small PWA built on web platform features.
4. **Easy to review** — clear boundaries, documented contracts, tests as
   executable documentation.

## Monorepo layout

```
al-tiro/
├─ apps/
│  ├─ api/                  Node.js + TypeScript HTTP API
│  │  └─ src/
│  │     ├─ application/    use cases, services and ports (interfaces)
│  │     ├─ adapters/       http, payments, persistence, invoicing, auth,
│  │     │                  secrets, stores, realtime, events, logging, system
│  │     └─ main/           config, composition root, wiring/, server entry, seed
│  ├─ mcp/                  MCP server (stdio, phase 1): resources, prompt, catalog/barcode tools
│  └─ pwa/                  Mobile-first PWA (TypeScript + Web Components)
│     └─ src/
│        ├─ app/            shell, router, app menu, event bus,
│        │                  composition root, service worker
│        ├─ main.ts         entry: imports the feature registry, starts the shell
│        ├─ ui/             design tokens + primitive components (shared)
│        ├─ i18n/           es-MX.ts (all visible strings; namespaces in es-MX/)
│        ├─ services/       API clients, scanners, storage, connectivity
│        └─ features/       one folder per screen (isolated); index.ts lists them
│           ├─ home/, privacy/, store-entry/, scanner/, cart/, checkout/
│           ├─ exit-pass/                 digital receipt (shopper)
│           ├─ staff/shell/, staff/verify-pass/
│           ├─ admin/                     read-only platform overview + account directory
│           ├─ merchant-entry/            seller's read-only entry QR (ADR-0023)
│           └─ merchant-auth/, merchant-onboarding/, merchant-payments/,
│              merchant-metrics/, merchant-products/
├─ packages/
│  ├─ domain/               pure business logic (only decimal.js, inside Money)
│  ├─ contracts/            shared schemas (runtime-validated) + types
│  └─ testing/              deterministic doubles + domain builders
├─ tests/architecture/      executable import-boundary rules
├─ docs/                    architecture, ADRs, API, plan, constraints, diagrams
└─ e2e/                     Playwright tests: built PWA + built API at 360×780
```

`apps/mcp` is the phase-1 merchant MCP server (#34): a stdio server with static markdown resources, the `onboarding_checklist` prompt and two read-only tools (`validate_catalog`, `generate_barcodes`). It needs no credentials and changes nothing in any store; phases 2 and 3 are planned, not built.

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
| `Cart` | aggregate | lines and totals, no item limit; belongs to a shopping session |
| `ShoppingSession` | aggregate | started from a store entry QR |
| `Checkout` | aggregate | payment state machine: `created → requested → paid \| expired \| failed`; an `expired` checkout still becomes `paid` on a late confirmation; `subtotal` is the value of the goods and `amount` what the payment request charges, after discounts; the immutable `simulated` flag (#397) is derived by the server from the gateway it resolves for the store, so only a store whose payments are simulated charges the demo bank and a live store always charges real CoDi |
| `Merchant`, `Store` | aggregates | tenant root; each store links its own pey payment account |
| `Receipt` | entity | issued only when `Checkout` is `paid` (webhook); signed, short-lived rotating QR; verification count and the first scan's idempotency key; carries the checkout's `subtotal`, `discounts` and `simulated` mark, and `netLineTotals` spreads the discount so an invoice adds up to what was paid |
| `AuditPolicy` | strategy | decides random audits (risk-weighted by history) |
| `DiscountPolicy` | strategy | pure pricing: `priceBasket` prices a basket and `demoDiscount` charges a fixed amount (wired only in debug deployments, [ADR-0024](adr/0024-demo-discount-in-debug.md), #330); `noDiscounts` is the default (#329) |

Domain events are in-process only: the SSE stream consumes the checkout events
(`CheckoutRequested`, `PaymentConfirmed`, `PaymentExpired`, `PaymentFailed`), and the receipt events
(`ReceiptIssued`, `ReceiptVerified`) are published for future consumers. `PaymentConfirmed` carries
`lateConfirmation`.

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
| `apps/api/src/main` | everything in the API (the composition root and its `wiring/` modules) |
| `apps/mcp/src` | itself, domain, contracts (phase 1 is pure; no API internals or database) |
| `apps/pwa/src/features/<name>` | the same feature, app, ui, services, i18n, domain, contracts |
| `apps/pwa/src/features/index.ts` | feature definitions, app, ui, services, i18n, domain, contracts |
| `apps/pwa/src/main.ts` | the registry, app, ui, services, i18n, domain, contracts |
| `apps/pwa/src/app` | ui, services, i18n, domain, contracts (never a feature, #185) |
| `apps/pwa/src/ui` | itself only (no copy, no features) |
| `apps/pwa/src/services` | itself, domain, contracts |

`eslint.config.js` also classifies the test and tooling trees (`api-test`, `e2e`,
`architecture-test`, `pwa-i18n`, `pwa-dev`); `tests/architecture/import-boundaries.test.ts` proves a
forbidden import is rejected.

## HTTP layer and composition (#184)

`apps/api/src/adapters/http/` is deliberately thin and split by resource so a change to one
endpoint is a small diff: `merchant-routes.ts` is only a composer that mounts one router per area
(`merchant/auth.ts`, `merchant/stores.ts`, `merchant/payment-accounts.ts`, `merchant/metrics.ts`,
`merchant/catalog.ts`, `merchant/invoicing.ts`), each owning its paths, status codes and error
mapping. `shopper-routes.ts`, `staff-routes.ts` and `store-routes.ts` follow the same shape.
Contract paths come from `packages/contracts` (`route(ENDPOINTS.x)`), so the OpenAPI document and
the mounted paths cannot drift; an integration smoke test (`route-mounting.test.ts`) asserts every
documented path answers with something other than the unknown-endpoint fallback.

The **single composition root** is still one module, but it is now a table of contents:
`apps/api/src/main/composition-root.ts` rejects an insecure production boot (#177) and composes
one typed wiring module per area under `apps/api/src/main/wiring/` — `runtime.ts` (clock, ids,
random, logger, counters, event bus, SSE registry), `persistence.ts` (database, repositories,
store directory), `payments.ts` (live-payments policy, store-resolved gateways, secret store,
settlement, webhooks, reconciliation), `auth.ts` (staff and merchant credentials, throttle,
Google identity), `invoicing.ts` (PAC and global invoices), `maintenance.ts`,
`merchant.ts`/`shopper.ts`/`admin.ts` (the dependencies of each router family), `http.ts` (the
Express app) and `seeding.ts` (the demonstration stores). Each module takes typed inputs and
returns a typed object, so one area can be built and exercised without the rest
(`wiring/wiring.test.ts` does that for the runtime, persistence, invoicing and auth modules). No
adapter is instantiated outside `apps/api/src/main/` (AGENTS.md §2.5).

Readability is enforced, not aspirational: ESLint applies `complexity: 25` and
`max-lines-per-function: 140` to `apps/*/src` (tests exempt) with a documented, intentionally
small inline exception list (see `eslint.config.js`). One function remains on it,
`RotatePaymentAccount.execute` (complexity 26, six provider/rollback branches); `composeApp` left
the list when the wiring split landed (#184), and the payments view left it in #194.

## Ports

| Port | Real adapter | Fake adapter |
|---|---|---|
| `PaymentGateway` (create CoDi request, parse/verify webhook, get status) | `PeyCodiGateway` | `FakePaymentGateway` (scriptable outcomes) |
| `CatalogRepository`, `SessionRepository`, `CartRepository`, `CheckoutRepository`, `ReceiptRepository` | SQLite via `node:sqlite`, JSON snapshots ([ADR-0003](adr/0003-persistence-sqlite-snapshots.md)); Postgres when scaling | in-memory |
| `Clock`, `IdGenerator`, `Random` | system | deterministic |
| `StoreRepository` (tenants) | SQLite | in-memory |
| `StoreDirectory` (entry code / id → profile) | `RepositoryStoreDirectory` over the SQLite stores | the same adapter over in-memory repositories |
| `PaymentGatewayResolver` (store → gateway) | `StoreAwarePaymentGatewayResolver`: `live` → `PeyGatewayFactory` builds a `PeyCodiGateway` for that store; `demo` → `FakePaymentGateway`. A `live` store outside `LivePaymentsPolicy` is treated as `demo`, the last guard (#31). Since #397 `forStore` also answers `forCheckout(storeId, simulated)`: a checkout created simulated always gets the simulated provider, so no path can route it to the merchant's pey account. `CreateCheckout` resolves only `forStore` and derives the immutable `simulated` flag from the answer; `forCheckout` is used to **settle** a checkout by its persisted flag | `FakePaymentGateway` for every store |
| `LivePaymentsPolicy` (may this store charge real money through its connected pey account?) | `AllowlistLivePayments` (`LIVE_PAYMENT_STORES`, unset by default; the public demo names Kati), `AllowAllLivePayments` (`*`) | the same two adapters. The exception to the real/fake pair rule: it is a pure configuration policy with no I/O, so there is nothing to fake. <!-- HACKATHON(#31): remove after Hackatón México 2026 --> |
| `ReceiptSigner` | `Ed25519ReceiptSigner` when `RECEIPT_ED25519_PRIVATE_KEY` is set (several public keys, so keys rotate); `HmacReceiptSigner` otherwise. The public Render blueprint signs with HMAC | HMAC signer with a development secret (same implementation) |
| `SecretStore` / `SecretReader` (merchant pey keys and webhook secrets by opaque ref) | `EncryptedSecretStore`: AES-256-GCM, random 96-bit IV, AAD = ref, versioned master keys, ciphertext in SQLite ([ADR-0006](adr/0006-secret-store-encryption.md)) | `InMemorySecretStore` (`durable: false`; production refuses to boot without `SECRETS_MASTER_KEY`, #177) |
| `PaymentAccountVerifier` (is this pey key valid? what is the CoDi status?) | `PeyPaymentAccountVerifier` (`GET /transaction/api-key`, `GET /bank-account/{id}`) | `FakePaymentAccountVerifier` (PENDING by default, scriptable) |
| `PaymentAccountWebhookParser` / `PaymentAccountWebhookParsers` (`bank.account.updated`: authenticate with the store's own webhook secret, then read the CoDi status) | `PeyBankAccountUpdatedParser` (Standard Webhooks, per-store `whsec_…`) | `FakeBankAccountUpdatedParser` (the simulated provider's HMAC) |
| `BankAccountWebhookHint` (pre-verification `apiKeyId`/`bankAccountId` claim: only selects whose secret authenticates the delivery) | `BankAccountUpdatedHint` (pey's documented payload) | same adapter: the simulated provider answers with pey's shape |
| `MerchantRepository`, `MerchantSessionRepository` (merchant accounts and opaque sessions), `ReviewerAssignmentRepository` (which stores each reviewer may verify in, [ADR-0025](adr/0025-sellers-manage-reviewers.md)) | SQLite ([ADR-0008](adr/0008-merchant-auth.md)) | in-memory |
| `MerchantIdentityRepository` (external identities: provider + subject → merchant) | SQLite ([ADR-0012](adr/0012-google-sign-in.md)) | in-memory |
| `GoogleIdentityVerifier` (verify a Google ID token against Google's JWKS) | `GoogleJwksIdentityVerifier` (`node:crypto` + cached JWKS fetch), configured by `GOOGLE_CLIENT_ID` | `FakeGoogleIdentityVerifier` (scriptable, ADAPTERS=fake) |
| `InvoicingGateway` (CFDI 4.0 through an authorized PAC with the merchant's CSD: register issuer, issue, cancel, status) | Pending provider choice (#132) | `FakeInvoicingGateway` (in-memory PAC, SAT cancellation rules, `INVOICING_PROVIDER=fake` with ADAPTERS=fake only) ([ADR-0016](adr/0016-cfdi-invoicing-through-a-pac.md)) |
| `GlobalInvoiceRepository` (global invoice status per store and period: pending, blocked, stamped, empty, cancelled) | SQLite `global_invoices` (migration 12) | in-memory |
| `JobLease` (one instance at a time per scheduled job) | SQLite `job_leases` (migration 12), one atomic upsert per acquire; every job in `startRecurring` acquires one with this process's `instanceId` and a TTL above its longest run (#221) | in-memory (single process) |
| `AuthAttemptStore` (fixed-window authentication failures by hashed identity and client IP) | SQLite `auth_throttle` (migration 10), window expiry index for the maintenance job | in-memory |
| `MetricsRepository` (sales, average ticket, peak hours and exit-check numbers of one store in a window, bucketed in the store's zone) | `SqliteMetricsRepository`: indexed range scan of `receipts` (sales and hourly series, bucketed in application code) and aggregate SQL over `audit_checks` (checks), using the derived columns and indexes of migrations 8 and 26. `read(…, options.includeSimulated)` is the demo-store rule of #397: a demo store's own dashboard counts simulated receipts, a live store's excludes them from every real number and reports them apart | in-memory scan of the same receipts/checks |
| `PasswordHasher`, `MerchantTokens`, `MerchantAuthenticator` | `ScryptPasswordHasher` (N=16384, per-account salt), `HashedMerchantTokens` (SHA-256 digest, 12 h TTL), `SessionMerchantAuthenticator` | scripted in tests |
| `EventPublisher` (domain events) | `InMemoryEventBus` + Server-Sent Events to the PWA | `RecordingEventPublisher` (test double in `@al-tiro/testing`, not app wiring) |
| PWA `ShopperApi` | `HttpShopperApi` (shared `ENDPOINTS`, runtime-validated) | `InMemoryShopperApi` (domain `Cart`) |
| PWA `StaffApi`, `MerchantApi` | HTTP, validated against the shared contracts | in-memory scripted |
| PWA `QrScanner` | rear camera with a QR-only detector | scripted reads |
| PWA `KeyValueStore` (session, cart snapshot, offline scan queue) | `localStorage` | in memory |
| PWA `Connectivity` | `online` / `offline` events | manual switch |
| PWA `CameraPermission` | Permissions API + `getUserMedia` | scripted answer |
| PWA `DemoBank` | development route, only with the simulated provider | in-memory settle |
| PWA `BarcodeScanner` | camera + native `BarcodeDetector`, or ZXing WebAssembly where there is none | scripted reads (`FakeBarcodeScanner`); typing the code is always available |
| PWA `GoogleSignIn` | `GoogleIdentitySignIn` (Google Identity Services, ID token) | `FakeGoogleSignIn` (unavailable unless a client id is configured) |

Not every port has two adapters: `InvoicingGateway` has only the simulated PAC until a real provider is chosen (#132), the internal `StaffCredentials`, `MerchantTokens` and `PasswordHasher` ports have a single production adapter exercised by unit tests, and `StaffAuthenticator` has a repository adapter plus the deprecated environment-token fallback (#191). The remaining application ports (`Logger`, `EventSubscriber`, `AuditCheckRepository`, `WebhookAccountHint`, `BankAccountWebhookHint`) work the same way and live in `apps/api/src/application/ports/`.

Ports with more than one adapter have a **contract test suite** that every adapter must pass.
Suites for API ports live next to their consumers in `apps/api/test/contracts/` (e.g.
`payment-gateway.contract.ts`); the shared helpers (deterministic doubles, builders) live in
`packages/testing`.

## Concurrent writers (#174, #175)

Every aggregate is stored as a JSON snapshot and a save replaces the whole row, so the payment
invariants cannot rely on use-case checks alone: two requests can both read the same state
before either writes. Persistence enforces a write **version** plus the schema-level guards, and
every refusal is a result, never a thrown error, so callers reload and decide instead of
crashing or overwriting.

**Versioned saves (#175).** `Cart`, `Checkout`, `ShoppingSession`, `Receipt` and
`MerchantSession` snapshots carry a monotonic `version`, bumped by every accepted mutation.
`save(aggregate, expectedVersion)` writes only when the stored row still has the version the
caller loaded and answers `stale` otherwise — `INSERT … ON CONFLICT DO UPDATE … WHERE version = ?`
in SQLite, the same check in the in-memory adapter, and migration 15 adds the column with a `0`
backfill. The "read-your-write or conflict" contract runs against both adapters in the shared
repository suite. The money path — `PaymentSettlement` (webhook and reconciliation),
`CreateCheckout` and `ShopperCart` — reloads and retries once on `stale`; a second conflict is
reported as `duplicate` / `needs-review` / `checkout-in-progress`, never overwritten.

**Schema guards, defence in depth (#174).**

- **A stored `paid` checkout is terminal.** The SQLite upsert is guarded
  (`WHERE checkouts.status <> 'paid'`) and the in-memory adapter keeps the settled snapshot. A
  stale writer — typically `ReconcilePayments` that loaded the checkout before the webhook
  confirmed it — answers `duplicate` and publishes no second `PaymentConfirmed` event; a paid
  sale can never revert to `expired` or `failed`.
- **One active checkout per session.** Migration 13 adds the partial unique index
  `checkouts_one_active_per_session` over `created`, `requested` and `paid`; exactly one of two
  concurrent `CreateCheckout` inserts wins, and the loser maps the refusal to the existing
  `checkout-in-progress` 409 instead of a 500.
- **One receipt per checkout.** `receipts.checkout_id` is unique and a conflicting insert is a
  `duplicate` no-op, so a repeated webhook delivery creates one receipt and answers `duplicate`.

**Deferred by design.** Read-modify-write is still unversioned outside the money path:
`Merchant`, `MerchantIdentity`, `Store` and `GlobalInvoice` keep their existing upserts (adding
the version there is mechanical and tracked as a follow-up), and the needs-review mark is a
targeted column update inside `BEGIN IMMEDIATE`, so it is already atomic without a version
argument. `verify-receipt` passes its version and, when the save loses a race, reloads the receipt
and verifies once more, so two simultaneous scans answer exactly one `valid` and one
`already-verified` (#298). New aggregates should use the versioned contract and the concurrency
helpers in `apps/api/test/support/concurrency.ts`.

## Webhook idempotency across instances (#222)

A provider delivers a webhook **at least once**: it retries calls it could not answer and may
deliver the same event to whichever API instance the load balancer picks. `HandlePaymentWebhook`
therefore persists the delivery identity `(store, provider, event id)` in the `provider_events`
table (migration 19), through the `ProviderEventStore` port
(`apps/api/src/application/ports/provider-event-store.ts`):

- Once a delivery is authenticated and matched to one of the store's checkouts, it is **claimed**
  before any effect. The claim is one atomic statement, so of two instances claiming the same
  identity exactly one wins; the loser answers `{ status: 'duplicate' }`, logs once and touches
  nothing.
- A completed identity is never claimed again, so at-least-once delivery yields at-most-once
  effects: one settlement, one receipt, one `PaymentConfirmed`, no matter how many deliveries
  arrive or which instance handles them.
- A claim is a **lease with a TTL** (`PROVIDER_EVENT_CLAIM_TTL_MS`). If a process dies between the
  claim and the completion, the delivery becomes claimable again and the provider's retry can
  finish it; trusting the claim forever would instead silence a real payment. If settlement
  throws, the handler releases the claim immediately for the same reason.
- Identities are store-scoped: the same provider event id in another store, or from another
  provider, is a different delivery, so one tenant's traffic can never suppress another's.
- A delivery that cannot be matched to a checkout (`ignored`) is **not** claimed, so a later retry
  can still process it once the state is visible.
- Completed identities are pruned by the hourly retention sweep after a week
  (`RETENTION_PROVIDER_EVENT_DAYS`, #283), store by store and in bounded batches; `processing`
  claims are never pruned, whatever their age. The rows carry opaque provider ids, no shopper data.

The checkout state machine keeps its guarantees independently of this layer: `paid` is terminal
(#174), there is one receipt per checkout, and versioned saves (#175) make a replay that slips past
a claim (for example after a crash, once the lease expired) a no-op rather than a second charge or
receipt. Bank-account webhooks (`bank.account.updated`) do not use this store yet: that handler is
idempotent on its own (the account status update is an upsert) and was out of scope for #222.

The provider-request side is symmetric. `CreateCheckout` derives the `idempotencyKey` from the
checkout id — deterministic, not process memory — and the one-active-checkout-per-session invariant
(#174, migration 13) means only one instance can create a checkout, and therefore a provider
request, for a session. The `PeyGatewayFactory` cache only saves latency: a restart or a second
instance with an empty cache cannot duplicate a charge, and settlement comes from the verified
webhook or from reconciliation over the stored request id.

## Critical flow: pay and leave

Endpoints are defined in `packages/contracts` (`docs/api/openapi.json`).

1. `POST /v1/sessions/{sessionId}/checkout` → `CreateCheckout` locks the cart, snapshots it
   into a `Checkout` and asks the store's own gateway (`PaymentGatewayResolver`) for a CoDi
   Payment Request (push to the shopper's banking app, link or QR). If the provider fails, the
   checkout is marked failed and the cart unlocked. A **push request that times out** is the
   exception: pey may have created it before the connection dropped, so the checkout stays
   `requested` with a provisional request id (`unconfirmed-<checkoutId>`), the cart stays locked
   and the PWA shows the normal waiting screen until the webhook or reconciliation settles or
   expires it (#294).
2. The PWA subscribes to `GET /v1/sessions/{sessionId}/checkout/events` (Server-Sent Events).
3. The provider calls `POST /v1/webhooks/payments` (raw body; the older
   `/v1/webhooks/payments/{storeId}` still works). The provider account the body claims
   (`apiKeyId`, read through the `WebhookAccountHint` port) selects the store, falling back to
   the store in the path; that store's gateway authenticates the delivery and the verified
   account must be the store's own. Only pey routes by account, so the composition root wires
   `PeyWebhookAccountHint` in every mode; `FakeWebhookAccountHint` is the port's in-memory
   adapter for tests (the simulated provider sends no account unless asked to). The same URL
   also receives `bank.account.updated` (see [Payment-account lifecycle](#payment-account-lifecycle-suspension-and-offboarding)):
   `HandleProviderWebhook` reads the claimed `type` only to route it to `HandleBankAccountWebhook`.
   A delivery matched to one of the store's checkouts claims its identity in the database before
   any effect, so a duplicate — from a provider retry or handled by another instance — is a
   database-backed no-op (see [Webhook idempotency across instances](#webhook-idempotency-across-instances-222)).
   Then `PaymentSettlement` applies the outcome idempotently: `paid` →
   signed `Receipt` issued once and session completed, while the completed session keeps
   answering its receipt and refuses shopper mutations with `visit-completed` (409) instead of
   `session-expired` — a paid visit is not a lost one, so the PWA keeps the session id that is the
   receipt's only credential (#292); `expired` / `failed` → cart unlocked
   for a retry; anything inconsistent (e.g. a different amount) → a persisted `needsReview` mark
   on the checkout plus one `error` line with the stable code `payment-needs-review`, never
   applied (#180). Operations see the mark from `/health` (`payments.needsReview`, a counter) and
   from the staff-scoped `GET /v1/staff/payments/needs-review`; a later accepted outcome clears
   it.
4. The event bus pushes the change to the open SSE stream; the PWA shows the digital receipt
   and fetches its rotating QR from `GET /v1/sessions/{sessionId}/receipt/qr`. Open streams are
   tracked in one registry so a `SIGTERM` can end them before the process closes the database
   ([`OPERATIONS.md`](OPERATIONS.md#what-a-restart-does-to-open-shoppers-178), #178).
5. Staff scan it → `POST /v1/staff/receipts/verify` → verdict + items (see below) →
   `AuditPolicy` decides "go" or "quick check" (#21).
6. The staff home keeps the evidence for every difference the exit found (#85): amount, time and
   receipt, newest first, under the counters. `GET /v1/staff/checks/recent` is store-scoped by the
   staff credential, bounded (`limit`, default 20, max 50) and read inside the evidence retention
   window (`AUDIT_EVIDENCE_RETENTION_DAYS`, 90 days by default); the panel opens the receipt behind
   a row through `GET /v1/staff/receipts/{receiptId}`, which reuses the verify screen's line
   renderer. The check persists the checkout amount when it is recorded, and no shopper
   identifier is stored or returned.

Fallback: `ReconcilePayments` runs every 15 s and asks the provider for the status of checkouts
that have waited more than 20 s, applying the same `PaymentSettlement`. The status query
(`PaymentStatusQuery`) is built from the **persisted checkout** — request id, checkout id, amount
and channel — so polling keeps working after a restart or from another instance with an empty
in-memory cache. A provisional request id (`unconfirmed-<checkoutId>`, #294) marks a push charge
whose create call timed out: it was never sent to the provider, so it can only correlate through
our `checkoutId`, never as pey's `payableId`. With nothing paid at the provider past its
`expiresAt`, reconciliation expires the checkout and unlocks the cart. Adapters may only report a
payment they can tie to that query: pey's push channel
searches the account-wide transaction listing by our request id or by the `checkoutId` in the
charge metadata, never by a missing `payableId`, which is how a key's earlier sale could confirm an
unpaid checkout (#290). A rejected settlement
leaves a queryable mark (`CheckoutRepository.findNeedsReview(storeId)` +
`countNeedsReview()`); the runbook is in `docs/OPERATIONS.md`. A `requested` checkout past its
`paymentRequest.expiresAt` that the provider answers `not-found` for — the simulated bank forgets
its requests on restart — or one whose store resolves no gateway is settled as `expired` by the
same `PaymentSettlement`, which unlocks the cart; before the deadline the sweep only retries.
`expired → paid` stays allowed, so a payment that moved at pey still settles later (#295). One
sweep is bounded (#176): it polls at most 50 checkouts, split `Math.ceil(50 / 2)` between
before-deadline and past-deadline candidates and filled from the other group when one is short, so
a backlog of past-deadline rows drains over several runs without starving the new checkouts. The
split uses only the persisted queue and the clock (no per-process state). `server.ts` schedules
both this job and `RunMaintenance` through
`startRecurring`, so a run that outlasts its interval never starts a second one on top of itself.
Each tick also acquires the job's `JobLease` first (#221): with more than one instance only the
owner runs, and the others report a skip. Each sweep writes one structured
`reconciliation run finished` line with `checked`, `applied`,
`needsReview`, `failed` and `durationMs` — counts only, never checkout contents.

Development: `POST /v1/dev/payments/{paymentRequestId}/settle`
(`{"outcome": "paid" | "expired" | "failed"}`) plays the shopper's bank by delivering a signed
fake webhook, and `POST /v1/dev/sessions/{sessionId}/checkout/settle` does the same for a session's
latest checkout. Both routes exist in every adapter mode, but they only act on a store that
resolves to the simulated gateway (any other store is `not-found`), and they are absent from the
public contract. Settling a request the bank no longer knows (created before a restart) or one
already settled with a different outcome answers `409 checkout-in-progress` — the closest existing
contract code, with a message naming the cause — instead of a 500 (#295). The PWA offers the demo
panel when the store's own `paymentMode` is `demo`, never from deployment state.

## Idempotent scans (#183)

Scanning keeps working with a weak signal (AGENTS.md §4.8), so the PWA queues
`POST /v1/sessions/{sessionId}/cart/items` and retries it later. The request carries a
client-generated `scanId` (UUID v4): the PWA creates it when the shopper scans, writes the
pending scan to its `KeyValueStore` queue *before* the request leaves, and reuses the id for every
retry, including after a reload. A response lost in transit therefore cannot add the unit twice.
`ShopperCart.scan` checks the id against the `appliedScans` list stored in the cart snapshot and,
on a match, answers with the current cart instead of applying the scan again; the id is recorded
in the same `carts.save` as the line, so a crash cannot leave a scan applied but unrecorded. The
list keeps the last `MAX_REMEMBERED_SCANS` (50) ids, enough for any realistic retry window, so the
snapshot stays bounded. Two different ids of the same barcode are two units. `scanId` is optional
in the contract only for clients written before #183: those retries keep the old, non-idempotent
behaviour. The destination URL stays the same; the key is what makes retrying safe.

## User-facing errors

Every failure reaches the shopper through one system ([ADR-0015](adr/0015-error-handling.md)),
never through markup built inside a screen:

- `apps/pwa/src/app/errors/app-error.ts` normalises anything that failed into an `AppError`
  (kind, stable code, source, HTTP status, retryable). The API-code map is exhaustive over
  `ApiErrorCode`, so a new code in `packages/contracts` fails the typecheck until it is
  classified. Expected failures stay `Result` values; `AppError` exists only at the UI edge.
- `present-error.ts` decides the copy (the screen's own, else the fallback for the kind), the
  tone, the actions and the recovery rule: an ended visit goes to the store entry, a locked cart
  to checkout, a sign-in failure to `/entrar`. A screen may override copy and recovery.
- `render-error.ts` builds `<at-error-state>` (`apps/pwa/src/ui`), the only error markup: a
  focusable heading, `role="alert"`, one primary action, the `ALT-XXXXX` reference and "Copiar
  detalles", and `retry-on-online` so an offline failure recovers when the signal returns.
- `diagnostics.ts` produces the copyable block. It is a privacy boundary: reference, instant,
  screen path (no query), code, kind, HTTP status, online state, user agent and the API's opaque
  request id only — no session id, phone, token, cart contents or developer detail.
- `boundary.ts` catches `error`, `unhandledrejection` and screens the router could not render
  and shows the last-resort state (retry, full-page home, copy details). Expected failures never
  reach it.

Server-side correlation (#171): one `x-request-id` per request, generated by a middleware before
any route runs (a well-formed client id is honoured), set on every response and repeated in the
error body as `error.requestId`. `Logger.withContext` carries it through `AsyncLocalStorage`, so
every line the request writes — the `request` completion line, webhook routing, pey failures —
includes it without threading a logger through the ports. The PWA captures the header in its three
HTTP adapters, `apiError` stores it on the `AppError`, the error state shows it next to the client
reference (`Solicitud: …`) and the copied diagnosis includes it. A `429`'s `Retry-After` travels
the same way and the rate-limit copy states the real wait. The error-tracking transport of #77 can
reuse the same id.

## HTTP security headers (#179)

`create-http-app.ts` sets the same headers on every response — API JSON, the PWA shell, hashed
assets, the SPA fallback and error responses:

- **`Content-Security-Policy`** — `default-src 'self'`; `script-src 'self' 'wasm-unsafe-eval'
  https://accounts.google.com`; `style-src 'self' 'unsafe-inline'
  https://accounts.google.com/gsi/style`; `img-src 'self' data:`; `font-src 'self'`;
  `connect-src 'self' https://accounts.google.com https://*.googleapis.com`; `frame-src
  https://accounts.google.com`; `base-uri 'none'`; `form-action 'self'`; `frame-ancestors 'none'`;
  `object-src 'none'`. The PWA is fully self-hosted (bundle, fonts, icons as data-URI CSS masks,
  service worker), so `'self'` covers the app; the only third-party code is Google Identity
  Services (ADR-0012), whose documented allowances are `script-src …/gsi/client`, `frame-src
  …/gsi/`, `connect-src …/gsi/` and `style-src …/gsi/style`. `'wasm-unsafe-eval'` lets the ZXing
  WebAssembly fallback of the barcode scanner compile on phones without the native
  `BarcodeDetector` (Chrome blocks WebAssembly otherwise); it does **not** enable `eval`. Inline
  styles (`'unsafe-inline'` in `style-src` only) are deliberate: when Google's button iframe cannot
  render — Safari's third-party-frame restrictions, a blocked provider — GIS falls back to an HTML
  button that it styles with an inline `<style>` block and inline `style=` attributes. Without the
  allowance that fallback renders as a 350 px logo with the label twice (#274, ADR-0018). Inline
  scripts remain forbidden, and a nonce/hash added to `style-src` later would make `'unsafe-inline'`
  inert and must account for GIS. `e2e/security-headers.spec.ts` serves the built PWA **from the
  API** (the production layout) and asserts zero `securitypolicyviolation` events on the shopper,
  staff and merchant journeys, plus that an inline style and style attribute apply (the Google
  fallback contract).
- **`Strict-Transport-Security: max-age=31536000; includeSubDomains`** — only when the request
  arrived over HTTPS (`trust proxy` reads `x-forwarded-proto` from Render's TLS terminator).
- **`Referrer-Policy: strict-origin-when-cross-origin`** — cross-origin requests carry only the
  origin, never the path: the shopper session token and the visit's routes stay out of third-party
  logs. `no-referrer` is deliberately not used: Google Identity Services identifies the button
  iframe's parent origin through the Referer and answers 400 without one, which also broke its
  popup (`gsi/iframe/select`), see #276 and [ADR-0019](adr/0019-google-popup-security-headers.md).
- **`Permissions-Policy: camera=(self), geolocation=(), microphone=()`** — the shopper scanner and
  the staff QR reader use the camera; nothing needs location or the microphone.
- **`Cross-Origin-Opener-Policy: same-origin-allow-popups`** — cross-origin documents stay isolated
  from this browsing context, but the Google sign-in popup keeps `window.opener` and can hand the ID
  token back. `same-origin` severs the opener, and FedCM is unavailable here
  (`is_fedcm_supported=false`), so Google's documented value is the one used (#276,
  [ADR-0019](adr/0019-google-popup-security-headers.md)).

### Operations (#187)

Operations (#187): the same middleware writes exactly one `request` line per request — `method`,
Express `route` pattern (never the raw path, so ids and query strings stay out of logs),
`status`, `durationMs` and the adapter mode — and `/health` reports `build` (the commit SHA from
`RENDER_GIT_COMMIT`, or `BUILD_SHA` elsewhere), the process `instanceId`, `startedAt`, in-process
money-path counters (checkouts created, charges requested, webhooks
accepted/duplicate/rejected/ignored, settlements `needs-review`, reconciliation sweeps run/failed)
and the last tick of each scheduled job (`jobs`: job and instance ids, outcome
`ran`/`failed`/`skipped`, start/finish instants, duration and one short message, #221). Counts and
timings only, never personal data; they reset on restart, which `startedAt` makes visible.

## Multi-tenancy and money flow

- `Store` is the tenant root; every aggregate carries `storeId`. Tenant-facing use cases resolve
  the caller's store (`findOwnedStore`) and every route scopes to it; scheduled jobs intentionally
  query across tenants (waiting checkouts, unfinished global invoices). Stores are created from `/alta` and owned by a `Merchant`
  aggregate (#99), so a merchant only ever sees and manages their own tenants.
- Each store links **its own** pey account. `PaymentGatewayResolver(storeId)`
  returns the gateway for that store, so CoDi Payment Requests are always created
  for, and paid into, the account connected for that store. Al Tiro never holds, routes or splits
  sales (`docs/BUSINESS_MODEL.md`, hackathon rules §7.1, §7.4). On the public demo, Kati's
  connected account is the CoDi account provided by the Hackatón.
- Payment credentials are **per store** (#98): the store's `PaymentAccount` holds only ids and
  a `secretRef`; its API key and `whsec_…` live in the `SecretStore`, encrypted at rest.
  `PeyGatewayFactory` builds one gateway per store from them; a live store without its own
  credentials is not connected, never charged through another account. A store created from
  `/alta` starts in `demo` and goes live only after its account is connected, and only if
  `LivePaymentsPolicy` allows it. Kati, the team's store registered at `/alta`, is the only live
  store on the public demo; its charges settle into the CoDi account provided by the Hackatón.
- **Hackathon demo mode (#31).** <!-- HACKATHON(#31): remove after Hackatón México 2026 --> During Hackatón México 2026,
  `LIVE_PAYMENT_STORES` (unset by default: no store may charge; on the public demo it names Kati's
  store id) lists the only stores that may charge real money. For any other store, connect,
  refresh and rotate take the demo path
  (`application/use-cases/merchant/hackathon-demo-mode.ts`): the key is checked by the in-memory
  `FakePaymentAccountVerifier` (answers `ACTIVE`), nothing is written to the `SecretStore` (a key
  stored before the policy is deleted), the account keeps no pey ids, and the store stays `demo`.
  The resolver serves any store outside the policy the simulated provider, a boot step
  (`EnforceLivePaymentsPolicy`) moves older `live` records outside it back to `demo`, and
  `HandlePaymentWebhook` does not expect a provider account from a `demo` store's deliveries, so
  its simulated payments settle at once. A pey-signed delivery routed to such a store fails the
  simulated provider's signature and settles nothing.
  The merchant-side process (who owns the pey account and the key) is specified in
  [`MERCHANT_ONBOARDING.md`](MERCHANT_ONBOARDING.md).
- A store whose credentials stop working **never fails silently**: a rejected key or a CoDi
  `ERROR` suspends the account, checkout refuses with `store-not-connected` before calling pey,
  and the merchant reconnects from `/alta/pagos`. Offboarding deletes the secret refs and returns
  the store to `demo` ([ADR-0009](adr/0009-payment-account-suspension-and-offboarding.md)).

## Accounts, roles and store discovery

Accounts are `Merchant` aggregates with email + password (scrypt) and opaque 12 h sessions,
described in [ADR-0008](adr/0008-merchant-auth.md). Since [ADR-0020](adr/0020-roles-and-unified-login.md)
each account also stores exactly one **role** — `buyer`, `seller`, `reviewer` or `admin`; a
reviewer is staff of the seller who created it (`employerId`) and verifies in the stores assigned to
it in `reviewer_store_assignments`, not in a single `storeId`
([ADR-0025](adr/0025-sellers-manage-reviewers.md)); accounts written before roles restore as
`seller`. Every role signs in at the same `/entrar` screen; the PWA picks the home and the menu from
the role, and the API re-checks the stored role on every privileged route (seller routes answer
`403` for other roles, `/v1/admin/*` only answers `admin`). A buyer's paid purchases are served
only to that account (`GET /v1/buyer/purchases` and its detail, #342) and read by `Mis compras`
(`/compras`, #343); the open cart never leaves the device except as the session it belongs to. The browser authenticates with an **HttpOnly session cookie** (`al_tiro_merchant`,
`SameSite=Lax`, `Secure` over HTTPS) so JavaScript cannot read the credential; cookie-authenticated
mutations must also send `x-al-tiro-csrf: 1`, while API clients keep using
`Authorization: Bearer <token>` ([ADR-0011](adr/0011-merchant-session-cookie.md)). Sign-out is a
server call (`POST /v1/merchant/sessions/sign-out`) that revokes the session row and clears the
cookie. A store records its owning `merchantId`; Kati, the team's store registered at `/alta`,
belongs to the team's seller account, while the fictional `demo` store belongs to the published
demo merchant when the demonstration-data seed is on (#108), which is how a judge reaches its
dashboard.

Merchants can also sign in with **Google** ([ADR-0012](adr/0012-google-sign-in.md)): the PWA sends
the Google ID token, the API verifies it against Google's JWKS (issuer, audience, expiry,
`email_verified`) and maps the stable `sub` to a `MerchantIdentity`; first use creates a passwordless
merchant, and a verified email that already belongs to a passwordless account links the identity to
it. A password account is never linked until it verifies its email (#111): the attempt answers
`409 account-requires-password` and the merchant signs in with the password (#173). Email + password
stays the fallback. The feature is optional (`GOOGLE_CLIENT_ID`); without it the button is hidden and
the endpoint answers `503`.

Staff access accepts only the unified account session of a `reviewer`: the cookie is the
credential in the browser, the account bearer token is the credential for API clients, and the
store comes from the account's `storeId`, never from the request (ADR-0020, ADR-0022). There is no
staff PIN and no staff token: the counter has exactly one credential, and the retired token tables
remain only in the migration history.

Anonymous credential endpoints are rate limited (#110): `AuthThrottle` composes a per-identity and
a per-client-IP fixed window on top of `AuthAttemptStore`, merchant sign-in and sign-up and staff
sign-in consult it before running, and a blocked request answers `429 rate-limited` with
`Retry-After`. Only a SHA-256 digest of the email/store code is persisted, never the plaintext, and
the counters live in SQLite so a second instance shares the limit. Email verification (#111) and
password reset (#112) are the remaining gaps of the account model.

`GET /v1/merchant/stores` (`ListMerchantStores`, issue #107) is the list every merchant screen
uses: scoped in the repository by `merchantId`, oldest first, with the payment-account summary
(`connected`, `codiStatus`, `suspendedAt`, `suspensionReason`) and never a credential. It also
reports the deployment's catalog template (`catalogTemplate: { entryCode } | null`, #296): `/alta`
copies it into a new store only while it is non-null (the debug environment's `demo` fixture; none
in production), and the API resolves and authorizes the copy source before saving the store. The
PWA does not depend on the device's `localStorage` record: `/alta` shows the account's stores and
resumes onboarding, and `/panel` resolves the store from that list. The remembered store is a
view preference validated against the API list, never a source of truth. There is no pagination
yet: a chain is a later problem, and listing is the only endpoint that returns more than one
tenant.

## PWA navigation and screens

The PWA entry point is `apps/pwa/src/main.ts`: it imports the feature registry
(`apps/pwa/src/features/index.ts`), composes the services and calls
`startShell({ features })`. The shell (`apps/pwa/src/app/**`) never imports a feature, so the
`app ↔ features` package cycle is gone (#185); features keep importing the shell (router, event
bus, `defineView`), which is the allowed direction. `tests/architecture/import-boundaries.test.ts`
enforces it.

The shell (`apps/pwa/src/app/shell.ts`) owns the frame every screen plugs into: the history
router ([ADR-0004](adr/0004-pwa-shell-routing-and-offline.md)), the toast region, connectivity
feedback and, since #155, the **app menu** ([ADR-0013](adr/0013-app-navigation-menu.md)).
`app/app-menu.ts` builds one bottom sheet with the app destinations (Inicio, Mis tiendas or Para
comercios, Panel de ventas, Revisiones de salida, Administración and Cerrar sesión, chosen by the
signed-in role [ADR-0020](adr/0020-roles-and-unified-login.md)); the
current destination is marked with `aria-current="page"` and the entries are computed when the
sheet opens from the device's session hint (ADR-0011), never from cached permissions. Screens add
only the trigger (`createMenuTrigger(strings, context.openMenu)`) to their top row, so every
screen, including the scanner, the staff verification screen, the 404 and the load-failed
message, can reach the rest of the app. The public leaves (`/privacidad` and `/mcp`) are the
exception: they need no session, are opened from the landing and their wordmark links home. Links
are plain `<a href>` handled by the router, which closes the sheet, swaps the screen with its
directional transition and focuses the new `<h1>`;
the sheet also closes on Escape, light dismiss, its close button and `popstate`.

## Payment-account lifecycle (suspension and offboarding)

Once a store holds the merchant's own pey credentials, a broken credential must never fail
silently (#101):

- `bank.account.updated` arrives on the same webhook URLs as payments. `HandleProviderWebhook`
  peeks at the claimed `type` (routing only) and hands the body to `HandleBankAccountWebhook`,
  which finds the store by the claimed `apiKeyId`, then by the claimed `bankAccountId`
  (migration 9 adds `stores.bank_account_id`), authenticates the delivery with **that store's**
  `whsec_…` through `PaymentAccountWebhookParser`, and updates `paymentAccount.codiStatus`. A
  verified event must name the store's own key/account; a delivery for an unknown store is
  logged, answered `204` and never retried forever.
- `ERROR` degrades the store to `demo` and suspends the account (`account-error`). `ACTIVE`
  clears an account-error suspension but neither flips the store to `live` nor restores it:
  only `connect`/`refresh` go live, from a verified key plus a plain `GET /bank-account/{id}`.
  pey currently documents the webhook as firing only on the transition to `ACTIVE`; the `ERROR`
  branch is forward-compatible and covered by the parser contract and the handler tests.
- `PaymentAccount` gains `suspendedAt`/`suspensionReason` (`key-rejected | account-error |
  merchant`); no third `PaymentMode` exists. `Store.suspend`/`Store.resume` are the only
  transitions, and older snapshots restore without the fields.
- `CreateCheckout` refuses a suspended store with `store-not-connected` before resolving the
  gateway; `StoreAwarePaymentGatewayResolver` repeats the check. When the provider refuses the
  key (401/403 → `key-rejected`), `CreateCheckout` and `RefreshPaymentAccount` suspend the
  account and degrade the store to `demo`, so no later charge uses stale credentials.
- `DELETE /v1/merchant/stores/{storeId}/payment-account` (`DisconnectPaymentAccount`) deletes
  all three secret refs through `SecretStore`, clears the account, the CoDi status and the
  suspension, returns the store to `demo`, and is idempotent. Receipts stay verifiable (they are
  our signature, not pey's).
- Rotation (#109, [ADR-0010](adr/0010-webhook-secret-rotation.md)) replaces the key and webhook
  secret without losing an in-flight payment: `RotatePaymentAccount` verifies the new key, copies
  the current secret to `<secretRef>/webhook-secret.previous`, stores the new pair and records
  `webhookSecretRotatedAt`/`previousWebhookSecretRetiredAt`. Webhook verification tries the current
  secret then the retired one while the overlap window (`WEBHOOK_SECRET_OVERLAP_MS`, 24 h by
  default) is open, and a delivery authenticated that way may name the retired `apiKeyId` (only
  then). Charging always reads `<secretRef>/api-key`, so the retired key never charges again.
  `CleanupRetiredWebhookSecrets` runs at boot and hourly and deletes the retired ref once the
  window closes; the merchant-facing deadline is the same instant.

### Scheduled maintenance

Retention and data hygiene run from one entry point, `RunMaintenance`
(`apps/api/src/application/use-cases/maintenance/`), once at boot and hourly: expired
`merchant_sessions` and `auth_throttle` rows (#113), orphan `<secretRef>/webhook-secret.previous`
refs left by an interrupted rotation (#114), and one stable `error` line per store that has been
suspended for longer than `SUSPENDED_ALERT_AFTER_MS` (#115), so log alerting can page the operator.

The same run is the shopper purchase-data retention sweep (#105). Once per store and in bounded
batches it deletes sessions and carts 24 h after the session expires, checkouts that never
produced a receipt after 7 days, and receipts together with their paid checkouts after 12 months
(`RETENTION_*`; policy in `apps/api/src/application/services/retention-policy.ts`). The four
repository ports expose one scoped `delete…Before(storeId, cutoff, limit)` each; migration 18 adds
`sessions.expires_at` (a copy of the snapshot instant) and the lookup indexes. The receipt
repository deletes the receipt and its paid checkout in one transaction, and the checkout sweep
skips any row a receipt references, so a sweep never orphans either. Counts are logged per store,
never row contents.

Every step is idempotent, isolated from the others, and safe with more than one instance; the
rotation window clean-up of ADR-0010 is the first step of the same run. The whole run is one
leased job (#221): the instance that holds the `maintenance` `JobLease` runs it, and the others
report a skip on `/health`. The operator runbook is `docs/OPERATIONS.md` (Data retention).

## Digital receipt verification

The receipt QR proves three things to the staff member scanning it: the QR was
issued by Al Tiro, the payment was confirmed by pey, and it belongs to this store.

1. **Issue** (only from the pey webhook path): sign `{receiptId, storeId, iat, exp,
   kid}` with Ed25519. The PWA shows a QR derived from it that rotates every few
   seconds, so screenshots go stale.
2. **Verify** (`VerifyReceipt` use case): check signature and `kid` → expiry →
   checkout state is `paid` in our records (set by the webhook, never by the client)
   → `storeId` matches the staff member's store → verification count. The request carries a
   `scanId` per physical scan, so a retried scan answers the same verdict (see below).
3. **Respond** with a verdict (valid, already verified, expired, other store, not
   paid, forged) and, when valid, the items, total, time and payment reference.
4. **Optional:** when pey provides the SPEI tracking key, the receipt links to
   Banxico's CEP validator as independent proof of the transfer.

Implementation (#32): token `AT1.<base64url payload>.<base64url signature>` with payload
`{k: keyId, r: receiptId, s: storeId, w: window, e: expiresAt}`. A new QR every 15 s,
accepted for its window plus 15 s of grace. Token freshness and receipt expiry are separate
checks (#299): a current code is never clipped by the receipt's 30-minute window, so a live QR
on an ended receipt reaches `Receipt.verify` and answers `expired`, never `stale-qr`; the
shopper QR endpoint stops issuing codes on an ended receipt with `receipt-expired` (HTTP 410).
`Ed25519ReceiptSigner` when `RECEIPT_ED25519_PRIVATE_KEY` is configured (several public keys at
once, so keys rotate without breaking live receipts); `HmacReceiptSigner` otherwise and for
development. The public Render blueprint currently signs with HMAC (`render.yaml`). Use case:
`apps/api/src/application/use-cases/verify-receipt/`. Verdicts: `valid`, `already-verified`,
`expired`, `other-store`, `not-paid`, `forged`, `stale-qr`, `not-found`; purchase details are
returned only to staff of the receipt's own store and only when the payment is confirmed.

Verification is idempotent per physical scan (#298): the PWA sends one `scanId` per camera scan
(`VerifyReceiptRequest.scanId`, 1–64 chars) and reuses it when "Intentar de nuevo" retries a
request whose response was lost. `Receipt.verify` treats the same `scanId` within 120 s as a
replay: verdict `valid`, no extra `verificationCount` and the exit decision the audit policy
already stored for that scan, so a retry never looks like a shared screenshot. The decision is
persisted with the first scan in the same versioned write. If the versioned `save` reports
`stale`, the use case reloads the receipt and verifies once more on it, so a concurrent second
scan answers `already-verified` instead of a second `valid`. Snapshots written before #298 have
no `firstScan` field and are restored as never replayed.

## Merchant metrics (analytics read path)

`GET /v1/merchant/metrics?storeId&from&to` (`GetMerchantMetrics`, issue #35) answers the merchant
dashboard: `salesCentavos`, `transactions`, `averageTicketCentavos`, `byHour` (24 buckets),
`checks { total, matched, mismatch }` and `checkRate`. It is **queries over the persisted
database at request time; there is no read model fed by domain events**. Domain events live in
process memory, and a derived store would need a double write plus a reconciliation of its own.
Querying cannot drift from what the checkouts and receipts actually say, which is the acceptance
criterion. The store is resolved from the URL, then checked against the signed-in merchant
(`findOwnedStore`): another merchant's store answers `store-not-found`.

Sources and guarantees:

- Sales, transactions, average ticket and the hourly series come from `receipts` (a receipt
  exists only for a paid purchase). `checkRate` is `checks.total ÷ transactions` as an integer
  percentage (0–100), so no metric is ever a float; money stays integer centavos.
- **Simulated payments never count as real sales (#397).** A checkout carries an immutable
  `simulated` flag derived by the server from the store's gateway (only a store whose payments
  are simulated opens a simulated checkout; a live store always charges real CoDi).
  `receipts.simulated` is the derived copy metrics read. A **live** store's
  `salesCentavos`, `transactions`, `byHour` and `checks` count real receipts only, and
  `simulatedSalesCentavos`/`simulatedTransactions` report the simulated ones apart, so the
  screen can say they do not count as sales. A **demo** store is entirely simulated, so its own
  dashboard keeps its numbers as before (the store-mode rule lives in `GetMerchantMetrics`, not
  in the adapters). Exit checks of simulated receipts are not real-sale evidence.
- Exit checks come from `audit_checks`, the same table the staff verify flow writes.
- The window is half-open `[from, to)` in UTC instants and is capped at **366 days**, the same
  floor as the receipt retention implemented by #105: `RETENTION_RECEIPT_DAYS` cannot be set below
  366, or the dashboard could ask for rows the sweep already deleted. A store with no sales answers
  zeros and 24 empty buckets, never an error.
- Hours are bucketed in **the store's time zone**, the same `InvoicingSetup.timeZone` (#146) that
  cuts its global invoice periods; `America/Mexico_City` when the store never chose one. The
  repository receives the zone and buckets each receipt by its local hour at `issuedAt` with
  `utcOffsetMinutes` (`application/services/metrics-window.ts`), never with one fixed shift: a
  border store changes offset inside a 366-day window (a Tijuana day around the US DST change is
  23 or 25 hours long). The response echoes `timezone`, so the screen can validate that the hours
  and its local-day window were computed in the same zone; the zone travels to the PWA in
  `MerchantStoreDto.timeZone`. Tested at 23:30 local in two zones, on both sides of the US DST
  change, and with the in-memory and SQLite adapters agreeing for every zone.
- Migration 26 adds the derived `simulated` columns (`checkouts.simulated`,
  `receipts.simulated`) with default 0 for existing rows, so the metrics query splits real and
  simulated money without decoding every snapshot and the upgrade needs no data migration.
- Migration 8 adds derived columns (`receipts.issued_at`, `receipts.total_centavos`,
  `checkouts.paid_at`) backfilled from the snapshots and kept in sync on save, plus the indexes
  `(store_id, issued_at)` and `(store_id, status, paid_at)`. The columns are copies, not a second
  source of truth: the snapshot remains authoritative and the query plan is asserted with
  `EXPLAIN QUERY PLAN` in the tests.
- A repository consistency test proves, for the same window, `sum(receipts.total_centavos)`
  equals the sum of paid `checkouts.amount` and the counts match. A paid checkout always has
  exactly one receipt.
- The response carries `demoData`, true only for the fictional store whose week was loaded by the
  demonstration seed (`apps/api/src/main/seed/demo-sales.ts`, #108). It is stored on the `Store`
  snapshot, so it survives restarts and flag changes instead of being inferred from deployment
  state; the screen labels the numbers "Datos de demostración" and a real merchant's store can
  never carry it.
- Phase 3 of MCP (#34, not built) will call `GetMerchantMetrics`; the queries stay in one place.

`apps/pwa/src/features/merchant-metrics/` is the screen: period selector (today, 7 and 30 local
days computed from the store's zone, never a fixed Mexico City offset), totals, a CSS-only bar
chart with an on-demand data table, check results, the demonstration-data banner (#108), and
loading/empty/error/offline states.

`apps/pwa/src/features/merchant-products/` is the seller's catalog screen (#334): scan a barcode
with the shared scanner port or type it, then load the product's name and real price (sent as
integer centavos to the idempotent barcode endpoint), rename/reprice the one already there, or
remove it behind a confirmation (#386). Removal is a soft delete: `removedAt` hides the product
from the list and from scanning while past carts, receipts and metrics keep resolving by id, and
loading the barcode again reactivates it. It keeps
the last 20 loaded products at hand, searches the full catalog client-side, and is seller-only:
the store comes from the API list, never from the address. The camera code stays lazy-loaded with
the screen's chunk; without a camera the manual code path covers the same loop.

## Merchant integrations (MCP)

Phase 1 is implemented in `apps/mcp` (#34): a stdio MCP server built with the official SDK, with
`createServer(deps)` in `apps/mcp/src/server.ts` and composition only in `apps/mcp/src/main.ts`. It
serves read-only static es-MX markdown resources (merchant onboarding, CoDi/pey requirements and
the Al Tiro model), the `onboarding_checklist` prompt and two read-only tools: `validate_catalog`
and `generate_barcodes` (in-store EAN-13 labels). It needs no credentials, makes no network calls,
does not import API internals or the database, and exposes no shopper personal data or CoDi charge
tools; bounds are pinned in `apps/mcp/src/boundaries.test.ts`. Reference:
[`docs/integrations/mcp.md`](integrations/mcp.md).

Phases 2 and 3 are planned, not built: catalog sync and sales metrics tools will call the public
merchant API with a store-scoped API key (`catalog:read`, `catalog:write`, `metrics:read`). That
key does not exist yet and needs an ADR before implementation; the MCP server still holds no
business logic and no database access of its own.

## Scalability notes

The API is deployed as **one instance** today, on purpose: SQLite on a persistent disk with a
single writer and an in-process event bus (ADR-0007). The ports are the seam for scaling: scheduled
work already goes through persisted leases (#221), but persistence and realtime still pin the
replica count. [ADR-0017](adr/0017-multi-instance-scale-out.md) records the phased plan and what
each adapter must guarantee before the count can grow.

- API handlers are stateless: no request state lives in the process.
- SSE fan-out goes through `EventPublisher`/`EventSubscriber`; the in-memory bus is replaced by a
  `LISTEN/NOTIFY` (or Redis) adapter plus an outbox in phase 2, without touching use cases (#220).
- `storeId` on every aggregate → multi-store and multi-chain ready.
- Repositories are the only persistence boundary; swapping SQLite for Postgres is an adapter change
  (#219), and the same contract suite must pass on both.
- Every scheduled job (payment reconciliation and the hourly maintenance run, global invoices
  included) acquires a persisted `JobLease` with this process's `instanceId` and a TTL above its
  longest run (#221); the local overlap guard stays as defence in depth. `/health` reports the last
  tick of each job, so a skip is visible from outside.
- Webhook deliveries are de-duplicated in the database (`provider_events`, migration 19, #222) and
  the provider idempotency key is deterministic, so the in-process gateway cache is a latency
  optimization only. Persistence and the realtime bus are what still wait on the Postgres adapter
  (#219) and the shared bus (#220) before the replica count can grow.

## Testing strategy

| Level | Scope | Runs |
|---|---|---|
| Unit | domain, use cases with fakes | every commit |
| Contract | each port × each adapter | every commit (fake), nightly/manual (pey sandbox) |
| Integration | HTTP API via composition root, `ADAPTERS=fake\|sandbox` | every PR |
| E2E | Playwright, mobile viewport, fake payments | every PR |
| Production smoke | real CoDi charge of MXN 0.01–1.00 | before submission |
