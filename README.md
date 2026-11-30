# Al Tiro

> Escanea, paga y sal. Al tiro.

**Al Tiro** is a mobile-first PWA for discount supermarkets: shoppers scan their
own products with their phone, pay with **CoDi through the pey API**, and leave
with a verifiable exit pass instead of queuing at the till.

Built for **Hackatón México 2026** (hackatonmexico.com).

## How it works

1. The shopper scans the store's entry QR → a shopping session starts.
2. Scans products with the phone camera (PWA, nothing to install).
3. Fruits and vegetables are weighed by staff at the packing area and added to
   the cart.
4. Pays with a **CoDi Payment Request** generated through the pey API.
5. pey's webhook confirms the payment → Al Tiro issues an **exit pass**.
6. Staff verify the pass; a risk-based policy decides random quick checks.

## Documentation

| Document | Purpose |
|---|---|
| [`AGENTS.md`](AGENTS.md) | Working rules: architecture, design, testing, writing |
| [`docs/HACKATHON_CONSTRAINTS.md`](docs/HACKATHON_CONSTRAINTS.md) | Official rules, deliverables and compliance checklist |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Hexagonal architecture, ports and adapters, flows |
| [`docs/EXECUTION_PLAN.md`](docs/EXECUTION_PLAN.md) | Milestones, issue order, screen workflow |
| [`docs/UX_WRITING.md`](docs/UX_WRITING.md) | Voice, rules and glossary for PWA copy (es-MX) |
| [`docs/EVALUATION_MAP.md`](docs/EVALUATION_MAP.md) | Evidence for each evaluation criterion |
| [`docs/adr/`](docs/adr/) | Architecture decision records |
| [`DECLARACION.md`](DECLARACION.md) | Prior and third-party components |

## Setup

Requires Node.js 22.12+.

```bash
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
| `npm run test:integration` | API flows through the composition root with fake adapters |
| `npm run test:architecture` | Proves the import boundaries are enforced |
| `npm run lint` / `npm run format:check` | ESLint (with architecture rules) / Prettier |

## Repository layout

```
apps/api            HTTP API — hexagonal (application · adapters · main)
apps/pwa            Mobile-first PWA — one folder per screen
packages/domain     Pure business core, zero dependencies
packages/contracts  Shared API schemas
packages/testing    Builders and port contract suites
tests/architecture  Executable architecture rules
docs/               Architecture, ADRs, plan, constraints
```

## Notice

Al Tiro is an independent proposal designed for discount supermarkets such as
Tiendas 3B, which already accept only cash or CoDi. **It has no relationship or
partnership with Tiendas 3B, pey or Banco de México.** The demo store is
fictional.
