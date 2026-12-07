<!-- language:start -->
**English** · [Español](README.es.md)
<!-- language:end -->

# Al Tiro

[![CI](https://github.com/Ouraborus/al-tiro/actions/workflows/ci.yml/badge.svg)](https://github.com/Ouraborus/al-tiro/actions/workflows/ci.yml)

> Escanea, paga y sal. Al tiro.

**Al Tiro is the self-checkout till in the shopper's phone.** Any merchant that accepts CoDi
signs up, connects its own pey account and prints an entry QR; shoppers scan their own products,
pay with **CoDi through the pey API** straight into that merchant's account, and leave with a
signed digital receipt that staff verify in one scan instead of queuing at the till.

**Fast links for reviewers:** [live demo](#try-it-in-two-minutes) ·
[test instructions](docs/submission/instrucciones-de-prueba.md) ·
[evaluation map](docs/EVALUATION_MAP.md) ·
[architecture diagrams](#architecture-diagrams) ·
[real CoDi charge in production](docs/evidence/production-test.md) ·
[third-party components](DECLARACION.md)

![Split-screen animation of the same supermarket: on the left, shoppers queue at the till; on the right, a shopper scans products and pays with CoDi from her phone, shows the receipt and leaves](docs/screenshots/video/comparison.gif)

Sales go straight to each merchant's account; Al Tiro is paid by merchants through a
flat software subscription, never a commission
([business model](docs/BUSINESS_MODEL.md)). Discount supermarkets such as Tiendas 3B, which has
publicly tested cash-and-CoDi-only checkout in some stores, are the motivating case study.
Built for **Hackatón México 2026** (hackatonmexico.com).

## Try it in two minutes

<!-- HACKATHON(#31): remove after Hackatón México 2026 -->
**During Hackatón México 2026** only the team's own store (`katia`) charges real money, with
the credential holder's pey key into her own account. Every other store, including any store
registered at `/alta`, runs in **demo mode**: the merchant can try the whole pey connection, but
the keys are not sent to pey or kept, and shoppers pay with the simulated bank
(`LIVE_PAYMENT_STORES`, [rules decision](docs/BUSINESS_MODEL.md#rules-decision-31)).
<!-- HACKATHON(#31): remove after Hackatón México 2026 -->

**On your phone:** [al-tiro.onrender.com](https://al-tiro.onrender.com) offers two stores:

| Store | Link | How it charges |
|---|---|---|
| **Tienda de Katia** | [/s/katia](https://al-tiro.onrender.com/s/katia) | Real CoDi into the store's own account |
| **Súper Al Tiro Demo** | [/s/demo](https://al-tiro.onrender.com/s/demo) | Simulated bank: no money moves |

Both carry the printable test catalog in [`docs/demo/barcodes.html`](docs/demo/barcodes.html).
The service stays awake (Render Starter) and keeps its data on a persistent disk, so stores and
purchases survive deploys. There is no cold start.

**Panel de ventas:** sign in with the published demonstration merchant
**`demo@al-tiro.mx` / `al-tiro-demo`** and open `/panel` to see a week of sales, receipts and exit
checks labelled **"Datos de demostración"**. That week is fictional data loaded for the demo
(`SEED_DEMO_SALES`, #108): it is never real activity, never counts as evidence and the `demo`
store cannot charge real money.

**Locally:**

```bash
cp .env.example .env   # ADAPTERS=fake by default
npm install
npm run dev            # API on :3000, PWA on :5173
```

Open `http://localhost:5173`: the landing page lists both stores. Without pey credentials the
real store falls back to the simulated bank too, and `ADAPTERS=fake` loads the **test** inventory
into both (a store registered at `/alta` starts empty unless it copies it). See
[`docs/demo/`](docs/demo/README.md).

**Staff:** `/staff` with a store code and PIN: `demo` / `4821`, or `katia` / `4822` — published
demo credentials; a real deployment sets `STAFF_PINS` and `STAFF_TOKENS`.

**Merchants:** `/alta` (or the link on the landing page) creates a merchant account — with email
and password, or with **Continuar con Google**, which gives a Google-verified email. The browser
session is an HttpOnly cookie ([ADR-0011](docs/adr/0011-merchant-session-cookie.md)) and sign-in is
rate limited. The merchant registers a store, can copy the demo catalog, and prints its entry QR.
Step 2 shows the exact webhook URL to paste in pey and the API key and webhook secret form
([merchant onboarding](docs/MERCHANT_ONBOARDING.md)). During the hackathon these stores run in
demo mode (`LIVE_PAYMENT_STORES`): the screen says so before anything is pasted, the keys are not
sent to pey or kept, and the account reaches a simulated active state. A floating notice says
"demo" on every shopper screen of a simulated store and on the merchant screens of a store in demo
mode. <!-- HACKATHON(#31): remove after Hackatón México 2026 -->

## How it works

1. The shopper scans the store's entry QR → a shopping session starts.
2. Scans products with the phone camera (PWA, nothing to install).
3. Fruits and vegetables are weighed by staff at the packing area, who stick on a price label
   that the shopper scans like any product.
4. Pays with a **CoDi Payment Request** generated through the pey API.
5. pey's webhook confirms the payment → Al Tiro issues a **signed digital receipt**.
6. Staff scan the receipt QR: Al Tiro proves it is genuine and paid, shows what was
   bought, and a risk-based policy decides random quick checks.
7. A store owner registers at `/alta` and gets an entry QR; if it copies the demo catalog, it can
   be shopped right away. During the hackathon its payments are always simulated (demo mode,
   `LIVE_PAYMENT_STORES`); after it, they go live once its own pey account is `ACTIVE`.
   <!-- HACKATHON(#31): remove after Hackatón México 2026 -->
8. The merchant dashboard (`/panel`) shows real sales, peak hours and exit-check numbers, and
   sign-in works with Google ([ADR-0012](docs/adr/0012-google-sign-in.md)). Next for merchants: the
   **MCP server** to connect inventory and AI assistants (#34, not built yet), and CFDI invoicing:
   its backend is tested against a fake PAC only, no PAC is connected (#132) and no CFDI is issued.

## Architecture diagrams

Five source-backed diagrams, each generated from the code with the `archify` skill: every node
cites the repository file and line range it was verified against. Open a diagram's `.html` file
in a browser for the interactive viewer (light/dark themes, a semantic passport per node and SVG
export); the images below are the static exports, regenerated by `npm run docs:diagrams`.

<!-- diagrams:start -->
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/diagrams/export/system-architecture-dark.svg">
  <img src="docs/diagrams/export/system-architecture-light.svg" alt="Diagram: the shopper's phone runs the Al Tiro PWA, which calls the HTTP adapters; the application core reads and writes SQLite through repositories and charges through the per-store payment gateways, and the gateways call the pey API. A signed webhook returns from pey to the HTTP adapters.">
</picture>

*Generated on 2026-12-07 from commit `629a7c8`; every node cites the repository file and line range it was verified against. Open a `.html` file in [`docs/diagrams/`](docs/diagrams/README.md) for the interactive viewer.*

| Diagram | Type | What it answers | Static SVG |
|---|---|---|---|
| [System architecture](docs/diagrams/system-architecture.html) | architecture | Components, runtime boundaries, the shopper journey, the webhook return path and SSE. | [light](docs/diagrams/export/system-architecture-light.svg) · [dark](docs/diagrams/export/system-architecture-dark.svg) |
| [Pay and leave](docs/diagrams/pay-and-leave.html) | sequence | From the checkout request to a provider-confirmed receipt and the exit check. | [light](docs/diagrams/export/pay-and-leave-light.svg) · [dark](docs/diagrams/export/pay-and-leave-dark.svg) |
| [Checkout and payment lifecycle](docs/diagrams/checkout-lifecycle.html) | lifecycle | Payment state machine and which code path may move it. | [light](docs/diagrams/export/checkout-lifecycle-light.svg) · [dark](docs/diagrams/export/checkout-lifecycle-dark.svg) |
| [SQLite persistence schema](docs/diagrams/persistence-erd.html) | ERD | Every SQLite table, physical column, key and semantic relationship. | [light](docs/diagrams/export/persistence-erd-light.svg) · [dark](docs/diagrams/export/persistence-erd-dark.svg) |
| [Provider webhook routing](docs/diagrams/webhook-routing.html) | workflow | How one signed URL routes payment events and `bank.account.updated`. | [light](docs/diagrams/export/webhook-routing-light.svg) · [dark](docs/diagrams/export/webhook-routing-dark.svg) |
<!-- diagrams:end -->

## Documentation

| Document | Purpose |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Working rules: architecture, design, testing, writing |
| [`DESIGN.md`](DESIGN.md) | Design system: colour, type, layout, motion, components |
| [`docs/HACKATHON_CONSTRAINTS.md`](docs/HACKATHON_CONSTRAINTS.md) | Official rules, deliverables and compliance checklist |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Hexagonal architecture, ports and adapters, flows |
| [`docs/EXECUTION_PLAN.md`](docs/EXECUTION_PLAN.md) | Milestones, issue order, screen workflow |
| [`docs/diagrams/`](docs/diagrams/) | Source-backed architecture diagrams (standalone HTML + SVG exports) |
| [`docs/UX_WRITING.md`](docs/UX_WRITING.md) | Voice, rules and glossary for PWA copy (es-MX) |
| [`docs/EVALUATION_MAP.md`](docs/EVALUATION_MAP.md) | Evidence for each evaluation criterion |
| [`docs/IMPACT.md`](docs/IMPACT.md) | The sourced problem, the modelled merchant value and what we have not measured |
| [`docs/BUSINESS_MODEL.md`](docs/BUSINESS_MODEL.md) | How Al Tiro sustains itself without touching merchants' money |
| [`docs/OPERATIONS.md`](docs/OPERATIONS.md) | Deployment, secrets, rollback and monitoring of the public demo |
| [`docs/PERFORMANCE.md`](docs/PERFORMANCE.md) | Lighthouse results against the performance and accessibility budget |
| [`docs/integrations/pey.md`](docs/integrations/pey.md) | How Al Tiro uses the pey API: CoDi requests, webhooks, per-merchant accounts |
| [`docs/evidence/production-test.md`](docs/evidence/production-test.md) | Real-money CoDi tests in production: one settled charge, with the pey transaction as evidence, and one rejected attempt |
| [`docs/submission/`](docs/submission/) | What the Hackatón México 2026 portal asks for: description, test instructions, team |
| [`/privacidad`](https://al-tiro.onrender.com/privacidad) | Published privacy notice: what Al Tiro keeps today about shoppers and merchants (source: `privacy` in `apps/pwa/src/i18n/es-MX.ts`) |
| [`docs/legal/aviso-de-privacidad.md`](docs/legal/aviso-de-privacidad.md) | Draft notice for the proposed shopper records of ADR-0005 (not in force) |
| [`docs/adr/`](docs/adr/) | Architecture decision records |
| [`DECLARACION.md`](DECLARACION.md) | Prior and third-party components |

## Setup

Requires Node.js 22.12+.

```bash
# .env.example is generated from the config schema; regenerate with `npm run env:docs`.
cp .env.example .env   # ADAPTERS=fake works without pey credentials
npm install
npm run dev            # API on :3000, PWA on :5173
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API + PWA in watch mode |
| `npm run build` | Builds packages, API and PWA |
| `npm run typecheck` | Type-checks sources and tests |
| `npm test` | All Vitest projects: unit, pwa, integration, architecture |
| `npm run test:coverage` | Same suite with the per-layer coverage floors (#186) |
| `npm run test:unit` | Domain, API unit/contract and PWA tests only |
| `npm run test:integration` | API flows through the composition root with fake adapters |
| `npm run test:e2e` | Playwright on the built app at 360×780 (run `npm run build` first; `npx playwright install chromium` once) |
| `npm run test:architecture` | Proves the import boundaries are enforced |
| `npm run lint` / `npm run format:check` | ESLint (with architecture rules) / Prettier |
| `npm run env:docs` / `env:docs:check` | Regenerates / verifies `.env.example` and the OPERATIONS env table from the config schema (#193) |
| `npm run docs:diagrams` | Re-exports changed diagrams to light/dark SVG and rewrites the README language switch and diagram navigation (needs the `archify` skill + Chrome) |
| `npm run docs:check` | Documentation gate: generated docs, ADR numbering, links, diagram inventory and exports, README blocks, documented test counts and the EVALUATION_MAP reviewed marker |
| `npm run docs:sync` | Regenerates OpenAPI, env docs and diagram exports, refreshes the README blocks, then runs `docs:check` |
| `npm run docs:counts` / `docs:review` | Re-runs the suites and rewrites the documented counts / marks `docs/EVALUATION_MAP.md` reviewed (used by the docs-sync skill) |

## Local verification loop

Run the gates CI runs, fastest first. The fast loop takes from seconds to about a minute:

```bash
npx vitest run --changed        # only tests affected by the working-tree changes
npm run typecheck
npm run lint && npm run format:check
npm test                        # all Vitest projects, as the final pre-push check
```

`npm run test:coverage` runs the same suite with the per-layer floors: 90 % for
`packages/domain`, and 85 % statements / 80 % branches for `apps/api/src/application`,
`apps/api/src/adapters` and `packages/contracts`. The floors are a ratchet: raise a value when
coverage rises, never lower it to make a change pass. A few domain suites (money precision,
Mexican time zones) are heavy and can time out when several agents share one machine; rerun one
isolated (`npx vitest run packages/domain/src/money`) and trust CI for the full matrix.

### Documentation

Documentation is part of the Definition of Done (AGENTS.md §7). After every PR, run the
**`docs-sync` skill** (`.claude/skills/docs-sync/SKILL.md`) — it maps the diff to the docs that must
change, regenerates `docs/api/openapi.json`, `.env.example`, the OPERATIONS env table and the
diagram/README blocks, re-measures the test counts, and keeps the five source-backed diagrams
current. `npm run docs:check` is the CI gate; `npm run docs:sync` is the fast regeneration;
`npm run docs:counts` and `npm run docs:review` are the two commands that re-date the evidence in
`docs/EVALUATION_MAP.md`.

Concurrency is covered by `apps/api/test/contracts/concurrency.test.ts` and
`apps/api/test/integration/concurrency.test.ts`; new two-writer tests should use the
`together`/`gate`/`rendezvous` helpers in `apps/api/test/support/concurrency.ts` instead of
relying on scheduling luck. Playwright is the UI merge gate and runs in CI; locally it needs a
build first (`npm run build && npx playwright install chromium && npm run test:e2e`).

## Repository layout

```
apps/api            HTTP API — hexagonal (application · adapters · main)
apps/pwa            Mobile-first PWA — one folder per screen
packages/domain     Pure business core (only decimal.js, inside Money)
packages/contracts  Shared API schemas
packages/testing    Deterministic doubles and domain builders
tests/architecture  Executable architecture rules
docs/               Architecture, ADRs, plan, constraints, diagrams, screenshots
```

## Notice

Al Tiro is an independent proposal. Tiendas 3B is cited only as a public case
study of a retailer that has publicly tested giving up card payments. **It has no
relationship or partnership with Tiendas 3B, pey or Banco de México.** The demo store is
fictional.
