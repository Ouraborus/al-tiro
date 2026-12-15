# Execution plan

Target: **everything applied and submitted by Dec 15, 23:59** (official close; the original
internal target was Dec 10).

> **Status 2026-12-03:** the shipped code went past this plan. Merchant accounts, the
> payment-account lifecycle, authentication throttling, the HttpOnly merchant cookie, Google
> sign-in and the CFDI invoicing API (simulated PAC) are implemented.
>
> **Update 2026-12-15:** MCP phase 1 (#34) is built in `apps/mcp` (stdio onboarding resources,
> prompt, catalog validation and in-store barcode labels, no credentials and no store changes);
> phases 2 and 3 (scoped keys, catalog sync, metrics) are planned, not built. This file stays as
> the historical order in which the work was planned and executed.
>
> **Update 2026-12-14:** the official calendar moved: Postulación and Entrega close on
> Dec 15, 23:59 and results are announced on Dec 19.

Product scope: multi-tenant self-checkout platform for CoDi merchants (see
`docs/BUSINESS_MODEL.md`). The shopper journey stays the core of the demo; merchant
onboarding, metrics and MCP are added after it works end to end and are the first to
be trimmed if time runs short.
Work the milestones in order. Inside a milestone, follow the order of the table.

## Principles

1. **Vertical foundations first, screens second.** Domain, contracts, payment port and the fake adapter exist before any screen, so every screen can run end to end with fake payments from day one.
2. **Design system before screens.** `DESIGN.md` + tokens + primitives (issue #4) are done before the first screen. Screens compose primitives; they never invent styles.
3. **One screen = one issue = one feature folder = one PR.** A screen issue only touches `apps/pwa/src/features/<feature>/` (plus its line in `apps/pwa/src/features/index.ts`). Shared UI or contract changes become their own small issue and PR, merged first.
4. **Build screens in journey order**, each one finished (all states, copy, a11y, tests, screenshots) before starting the next: entry → scanner → cart → checkout → receipt → staff.
5. **Fake first, real second.** Screens are built against `FakePaymentGateway`; switching to pey is a composition-root change, never a screen change.
6. **Protect the critical path:** pey validation (#1) is started on day 0 because it can take ~5 business days.
7. **Every UI issue runs the design skills and modern-web-guidance before writing code** (see `AGENTS.md` §4).

## Screen workflow (repeat for every screen)

1. Read the issue, `DESIGN.md` and `docs/UX_WRITING.md`.
2. Run `modern-web-guidance` searches for each UI pattern in the screen; retrieve and note the guides in the PR.
3. Sketch the states: default, loading, empty, error, offline, success.
4. Write the copy first in `es-MX.ts`.
5. Implement the view (web component) composing `src/ui` primitives; logic in a separate state module; I/O only through services.
6. Unit-test the state module; add the screen's step to the Playwright journey.
7. Review at 360×780 on a real phone, light and dark; attach screenshots.

## Feature folder template

```
apps/pwa/src/features/<feature>/
├─ index.ts              route + element registration (the only public export)
├─ <feature>-view.ts     web component: rendering and events only
├─ <feature>-state.ts    state + transitions, no DOM
├─ <feature>.css         styles using tokens only
├─ <feature>.service.ts  calls to services/ (API, scanner, storage)
└─ <feature>.test.ts
```

## M0 · Foundations (Nov 30 – Dec 1)

Repo, architecture, CI, design system, pey onboarding.

| Order | Issue | Title |
|---|---|---|
| 1 | #1 | Register on pey, request CoDi account validation and get sandbox credentials |
| 2 | #2 | Restructure the repo into a TypeScript monorepo (apps/ and packages/) |
| 3 | #3 | CI pipeline: lint, typecheck, unit, integration and E2E on every PR |
| 4 | #4 | Design direction, DESIGN.md and design tokens for the mobile PWA |
| 5 | #31 | Merchant-platform model vs the rules (closed without consultation: `LIVE_PAYMENT_STORES` allowlist) |

## M1 · Payments core (Dec 1 – Dec 2)

Domain, ports/adapters, pey CoDi integration, webhook, integration tests.

| Order | Issue | Title |
|---|---|---|
| 1 | #5 | Domain model: Money, Barcode, Product, Cart, ShoppingSession, Checkout, Receipt |
| 2 | #6 | Shared API contracts with runtime validation + OpenAPI document |
| 3 | #7 | PaymentGateway port, FakePaymentGateway adapter and shared contract tests |
| 4 | #32 | Verifiable digital receipt: signed QR tokens and verification use case |
| 5 | #8 | PeyCodiGateway adapter: create CoDi Payment Requests and verify webhooks |
| 6 | #9 | Persistence ports with in-memory and SQLite adapters |
| 7 | #10 | Checkout use cases, HTTP API, idempotent pey webhook and realtime events (SSE) |
| 8 | #11 | Integration test suite with swappable adapters (fake / sandbox) |
| 9 | #12 | Demo store and catalog seed (fictional store as a regular tenant) |

## M2 · Shopper flow (Dec 3 – Dec 5)

Mobile PWA screens for the shopper, one screen per issue.

| Order | Issue | Title |
|---|---|---|
| 1 | #13 | PWA app shell: router, manifest, service worker, install and offline queue |
| 2 | #14 | Screen 1 — Store entry: start a shopping session from the entry QR |
| 3 | #15 | Screen 2 — Scanner: scan products with the camera |
| 4 | #16 | Screen 3 — Cart: review items, quantities and total |
| 5 | #17 | Screen 4 — Checkout: request the CoDi payment and wait for confirmation |
| 6 | #18 | Screen 5 — Digital receipt: verifiable QR after payment |

## M3 · Staff flow (Dec 6 – Dec 7)

Staff tools and merchant onboarding: weighed produce, receipt verification, risk-based checks, store registration.

| Order | Issue | Title |
|---|---|---|
| 1 | #19 | Staff mode: sign-in and staff shell |
| 2 | #20 | Screen 6 (staff) — Add weighed produce to a shopper's cart (delivered as the scanner's help sheet plus weighed barcode/contract support; no separate screen exists) |
| 3 | #21 | Screen 7 (staff) — Verify the digital receipt QR with risk-based random check |
| 4 | #33 | Merchant onboarding: register a store, connect its own pey account, get the entry QR |

## M4 · Production & proof (Dec 8)

Deploy, real-money test, impact evidence, merchant value (metrics, MCP).

| Order | Issue | Title |
|---|---|---|
| 1 | #22 | Deploy production: public demo URL, HTTPS, secrets and monitoring |
| 2 | #23 | Real-money end-to-end test in pey production |
| 3 | #24 | Impact case study and savings / lost-sales calculator |
| 4 | #35 | Merchant metrics: sales, average ticket, peak hours and checks |
| 5 | #34 | Merchant MCP server: catalog/inventory sync and sales metrics for AI assistants |

## M5 · Submission (Dec 9 – Dec 15)

Copy, audits, submission package, video. Apply before Dec 15, 23:59 (original internal target:
Dec 10).

| Order | Issue | Title |
|---|---|---|
| 1 | #25 | UX writing pass over every PWA string (es-MX) |
| 2 | #26 | Accessibility and performance audit on real mobile devices |
| 3 | #27 | Reviewer legibility audit: README, evaluation map and evidence |
| 4 | #28 | Submission package: description, test instructions, declaration, team list |
| 5 | #29 | Demo video (≤ 3 min) showing a complete real CoDi charge |
| 6 | #36 | Business model and sustainability: finalize doc and pitch section |
| 7 | #207 | Judge-facing visuals from the animation: video cover, README GIF and stills |
| 8 | #270 | Bilingual hackathon README with auto-updated diagram navigation |
| 9 | #272 | Host the diagram viewers on GitHub Pages and trim the README for reviewers |

## Dependency highlights

- #1 (pey validation) → #8 (pey adapter) → #23 (real-money test) → #29 (video)
- #4 (design system) → #13 (app shell) → screens #14 → #15 → #16 → #17 → #18
- #5 (domain) → #7 (payment port + fake) → #10 (checkout API) → #17 (checkout screen)
- #5 + #7 → #32 (signed receipt) → #18 (receipt screen) → #21 (staff verification)
- #10 + #19 → #33 (merchant onboarding) → #35 (metrics), #34 (MCP)
- #31 (rules decision) → #36 (business model)

## If time runs short (cut order)

1. #34 MCP server → describe in docs and video instead
2. #35 metrics dashboard → keep the read model, drop the screen
3. #33 onboarding screen → seed a second store instead

Never cut: real CoDi charge in production (#8, #23), receipt verification (#32, #21),
submission deliverables (#28, #29).

## Daily routine

- Start: check pey validation status, pick the next issue in order.
- End: everything merged is green and deployed; update the issue checklist.
