<!-- language:start -->
**English** · [Español](README.es.md)
<!-- language:end -->

# Al Tiro

[![CI](https://github.com/Ouraborus/al-tiro/actions/workflows/ci.yml/badge.svg)](https://github.com/Ouraborus/al-tiro/actions/workflows/ci.yml)

> Escanea, paga y sal. Al tiro.

**Al Tiro is the self-checkout till in the shopper's phone.** Any merchant that accepts CoDi
connects its own pey account and prints an entry QR; shoppers scan their own products, pay with
**CoDi through the pey API** straight into that merchant's account, and leave with a signed
digital receipt that staff verify in one scan instead of queuing at the till. Sales go straight to
each merchant; Al Tiro sells a flat software subscription, never a commission on sales
([business model](docs/BUSINESS_MODEL.md)).

Built for **Hackatón México 2026** (hackatonmexico.com).

**For reviewers:** [live demo](#try-it-in-two-minutes) ·
[test guide](https://al-tiro.onrender.com/#pruebas) ·
[test instructions](docs/submission/instrucciones-de-prueba.md) ·
[evaluation map](docs/EVALUATION_MAP.md) ·
[architecture diagrams](#architecture-diagrams) ·
[real CoDi charge in production](docs/evidence/production-test.md) ·
[third-party components](DECLARACION.md)

![Split-screen animation of the same supermarket: on the left, shoppers queue at the till; on the right, a shopper scans products and pays with CoDi from her phone, shows the receipt and leaves](docs/screenshots/video/comparison.gif)

## Try it in two minutes

<!-- HACKATHON(#31): remove after Hackatón México 2026 -->
**Hackathon note:** the **Demo** store simulates payment; only **Kati** (`kati`, registered at
`/alta` like any merchant's) charges real money, with the CoDi account provided by the Hackatón.
Every other store runs in **demo mode**: simulated payments, and no keys are sent to pey or kept
(`LIVE_PAYMENT_STORES`, [rules decision](docs/BUSINESS_MODEL.md#rules-decision-31)).
<!-- HACKATHON(#31): remove after Hackatón México 2026 -->

On your phone: [al-tiro.onrender.com](https://al-tiro.onrender.com). The root is the public
presentation page: it explains the product and its hero's **Probar la demo** button opens the one
login with the four demo accounts on screen, one tap each to fill it. **Inicio** takes you into the
app. The buyer home is `/tiendas`. Its [test guide](https://al-tiro.onrender.com/#pruebas) walks
through the test paths and the demo catalog without reading the repo.

| Store | Link | How it charges |
|---|---|---|
| **Kati** | [/s/kati](https://al-tiro.onrender.com/s/kati) | Real CoDi into the CoDi account provided by the Hackatón; the team's store, registered at `/alta` |
| **Súper Al Tiro Demo** | [/s/demo](https://al-tiro.onrender.com/s/demo) | Simulated bank: no money moves |

- **One login for every role:** `/entrar` with the same email and password
  (`al-tiro-demo` for all four demo accounts):
  - **Comprador** `comprador@al-tiro.mx` → `/tiendas`, the store list, and `/compras`;
    opening a store's QR goes straight to the scanner.
  - **Vendedor** `demo@al-tiro.mx` → `/alta` and `/panel`; its week of sales is fictional and
    labelled "Datos de demostración" (`SEED_DEMO_SALES`, #108).
  - **Revisor** `revisor@al-tiro.mx` → `/staff`, assigned by the demo seller to the demo store.
  - **Admin** `admin@al-tiro.mx` → `/admin`, the read-only platform view and account directory.
    It is the one admin, created by an operator command (never seeded, ADR-0026), and it shows
    real sellers and reviewers masked (`v•••@example.com`) because its password is public.
- **Demo data is opt-in:** the public demo runs as the debug environment (`APP_ENV=debug`,
  ADR-0021). A production deployment (`APP_ENV=production`) starts empty and never seeds the
  demonstration store or those accounts.
- **One credential at the counter:** staff verify with the reviewer account at `/staff`; there is
  no store code or PIN (ADR-0022). A seller creates its reviewers at `/alta` and assigns each one
  its own stores; a reviewer verifies the stores assigned to it and no other (ADR-0025).
- **Test catalog:** [`docs/demo/barcodes.html`](docs/demo/barcodes.html) is printable.
- **Locally:** `cp .env.example .env && npm install && npm run dev` (API on `:3000`, PWA on
  `:5173`). Setup, scripts and tests: [development guide](docs/DEVELOPMENT.md).

## How it works

1. The shopper signs in once at `/entrar` and scans the store's entry QR → a shopping session
   starts, tied to their account.
2. Scans products with the phone camera (PWA, nothing to install). Weighed produce gets a price
   label from staff at the packing area.
3. Pays with a **CoDi Payment Request** generated through the pey API.
4. pey's webhook confirms the payment → Al Tiro issues a **signed digital receipt**.
5. Staff scan the receipt QR: Al Tiro proves it is genuine and paid, shows what was bought, and a
   risk-based policy decides random quick checks.
6. A merchant registers at `/alta`, prints its entry QR and follows sales, peak hours and exit
   checks in `/panel` ([merchant onboarding](docs/MERCHANT_ONBOARDING.md)); the screen also offers
   the optional [MCP page](https://al-tiro.onrender.com/mcp) for merchants who use an AI assistant.
   After the hackathon its payments go live once its own pey account is `ACTIVE`.

## Architecture diagrams

Source-backed diagrams published on GitHub Pages: each node cites the repository file and line
range it was verified against. Open a diagram for the interactive viewer (light/dark themes,
per-node evidence, SVG export); the static exports under each table are generated from the same
source.

<!-- diagrams:start -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/export/system-architecture-dark.svg">
  <img src="docs/diagrams/export/system-architecture-light.svg" alt="Diagram: the shopper's phone runs the Al Tiro PWA, which calls the HTTP adapters; the application core reads and writes SQLite through repositories and charges through the per-store payment gateways, and the gateways call the pey API. A signed webhook returns from pey to the HTTP adapters; scheduled jobs hold a persisted lease in SQLite and report to /health.">
</picture>

*Generated on 2026-12-08 from commit `8db1087`; every node cites the repository file and line range it was verified against.*

| Diagram | Type | What it answers | Static SVG |
|---|---|---|---|
| [System architecture](https://ouraborus.github.io/al-tiro/diagrams/system-architecture.html) | architecture | Components, runtime boundaries, the shopper journey, the webhook return path and SSE, with leased jobs and delivery claims. | [light](docs/diagrams/export/system-architecture-light.svg) · [dark](docs/diagrams/export/system-architecture-dark.svg) |
| [Pay and leave](https://ouraborus.github.io/al-tiro/diagrams/pay-and-leave.html) | sequence | From the checkout request to a provider-confirmed receipt and the exit check. | [light](docs/diagrams/export/pay-and-leave-light.svg) · [dark](docs/diagrams/export/pay-and-leave-dark.svg) |
| [Checkout and payment lifecycle](https://ouraborus.github.io/al-tiro/diagrams/checkout-lifecycle.html) | lifecycle | Payment state machine and which code path may move it. | [light](docs/diagrams/export/checkout-lifecycle-light.svg) · [dark](docs/diagrams/export/checkout-lifecycle-dark.svg) |
| [SQLite persistence schema](https://ouraborus.github.io/al-tiro/diagrams/persistence-erd.html) | ERD | Every SQLite table, physical column, key and semantic relationship. | [light](docs/diagrams/export/persistence-erd-light.svg) · [dark](docs/diagrams/export/persistence-erd-dark.svg) |
| [Provider webhook routing](https://ouraborus.github.io/al-tiro/diagrams/webhook-routing.html) | workflow | How one signed URL routes payment events and `bank.account.updated`, and de-duplicates deliveries. | [light](docs/diagrams/export/webhook-routing-light.svg) · [dark](docs/diagrams/export/webhook-routing-dark.svg) |
<!-- diagrams:end -->

## Limitations

- **Six real-money CoDi charges so far**: the 2026-12-01 MXN 1.00 charge on the then-live Demo
  store and five MXN 0.01 charges on Kati (Dec 11 and 14, including the one in the video); all were
  push, none QR ([evidence](docs/evidence/production-test.md)). The pey transaction ids for the
  Kati charges are still `[pendiente]`.
- During the hackathon, all other stores run in demo mode (see the note above).
- **No CFDI is issued.** The invoicing backend is tested against a fake PAC only (#132).
- **MCP server is phase 1 only** (#34): an stdio server (`apps/mcp`) with onboarding resources, the `onboarding_checklist` prompt, `validate_catalog` and `generate_barcodes` (in-store EAN-13 labels). It needs no credentials, changes nothing in any store and has no CoDi charge tools. Store-scoped API keys and the catalog/metrics tools of phases 2 and 3 are planned, not built ([MCP integration](docs/integrations/mcp.md)).
- The API runs as a single instance on SQLite; horizontal scaling is planned, not shipped.
- Lighthouse LCP is slightly above the 2 s budget on some screens
  ([performance](docs/PERFORMANCE.md)).

## The market

The figures Al Tiro cites are public, dated and registered, each with its primary source:

- **22.1 million validated CoDi accounts** at 17 November 2025 (Banco de México, codi.org.mx).
- **1,081 enrolled CoDi merchants** at the close of 2025 (Banco de México, Informe Anual 2025, p. 20).
- **85% of people surveyed** use cash most frequently for purchases of MXN 500 or less in 2024 (INEGI and CNBV, ENIF 2024, p. 59).
- **MXN 94.90 average ticket** at Tiendas 3B in 2025 (its 4Q25 SEC filing, 11 March 2026).

The [market study](docs/MARKET_STUDY.md) explains the gap and what is not measured; the
[figure register](docs/evidence/figure-register.md) traces each number to its source and cut-off,
and [market-research-gaps.md](docs/evidence/market-research-gaps.md) lists what could not be
verified. The same tiles are on the landing at [`/#mercado`](https://al-tiro.onrender.com/#mercado).

## Documentation

| Document | What it answers |
|---|---|
| [`docs/EVALUATION_MAP.md`](docs/EVALUATION_MAP.md) | Every evaluation criterion with checkable evidence |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Hexagonal architecture, ports and adapters, flows |
| [`docs/integrations/mcp.md`](docs/integrations/mcp.md) | MCP server phase 1: tools, resources, prompt and boundaries |
| [`docs/IMPACT.md`](docs/IMPACT.md) | The sourced problem and the public Tiendas 3B case study |
| [`docs/MARKET_STUDY.md`](docs/MARKET_STUDY.md) | The opportunity with sourced, dated figures and no market-size estimate |
| [`docs/evidence/figure-register.md`](docs/evidence/figure-register.md) | Every published market figure, its primary source and as-of date |
| [`docs/evidence/market-research-gaps.md`](docs/evidence/market-research-gaps.md) | What could not be verified and the exact URL for the owner |
| [`docs/BUSINESS_MODEL.md`](docs/BUSINESS_MODEL.md) | How Al Tiro sustains itself without touching merchant money |
| [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) | Measured performance and accessibility |
| [`docs/OPERATIONS.md`](docs/OPERATIONS.md) | Deployment, secrets, rollback and monitoring |
| [`docs/HACKATHON_CONSTRAINTS.md`](docs/HACKATHON_CONSTRAINTS.md) | Official rules and the compliance checklist |
| [`/privacidad`](https://al-tiro.onrender.com/privacidad) | Published privacy notice |
| [`/mcp`](https://al-tiro.onrender.com/mcp) | Public MCP page: phase 1, local stdio setup and limits; linked from the landing and the store form |
| [`docs/adr/`](docs/adr/) | Architecture decision records |
| [`DECLARACION.md`](DECLARACION.md) | Prior and third-party components |
| [`docs/DEVELOPMENT.md`](docs/DEVELOPMENT.md) | Setup, scripts, tests and documentation workflow |

## Notice

Al Tiro is an independent proposal. Tiendas 3B is cited only as a public case study of a retailer
that has publicly tested giving up card payments. **It has no relationship or partnership with
Tiendas 3B, pey or Banco de México.** The demo store is fictional.
