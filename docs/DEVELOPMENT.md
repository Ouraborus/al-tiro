# Development

How to run, test and document Al Tiro locally. The judge-facing overview lives in the
[README](../README.md); this file is for contributors and operators.

## Setup

Requires Node.js 22.12+.

```bash
# .env.example is generated from the config schema; regenerate with `npm run env:docs`.
cp .env.example .env   # ADAPTERS=fake works without pey credentials
npm install
npm run dev            # API on :3000, PWA on :5173
```

Open `http://localhost:5173`. With `ADAPTERS=fake` there is no pey adapter: a store registered
at `/alta` starts in demo mode and the whole flow runs against the simulated provider, never
against real money (a store named in `LIVE_PAYMENT_STORES` reaches live mode but has no gateway to
charge through, which the E2E suite relies on to prove a live store cannot simulate). `ADAPTERS=fake`
also loads the **test** inventory into the demo stores (a store at `/alta` starts empty unless it
copies the demo catalog). See [`demo/`](demo/README.md).

## Repository layout

```
apps/api            HTTP API — hexagonal (application · adapters · main)
apps/mcp            MCP server (stdio, phase 1) — resources, prompt, catalog/barcode tools
apps/pwa            Mobile-first PWA — one folder per screen
packages/domain     Pure business core (only decimal.js, inside Money)
packages/contracts  Shared API schemas
packages/testing    Deterministic doubles and domain builders
tests/architecture  Executable architecture rules
docs/               Architecture, ADRs, plan, constraints, diagrams, screenshots
```

## Scripts

| Command | What it does |
|---|---|
| `npm run dev` | API + PWA in watch mode |
| `npm run build` | Builds packages, API, MCP and PWA |
| `npm run typecheck` | Type-checks sources and tests |
| `npm test` | All Vitest projects: unit, pwa, integration, architecture |
| `npm run test:coverage` | Same suite with the per-layer coverage floors (#186) |
| `npm run test:unit` | Domain, API unit/contract, MCP and PWA tests only |
| `npm run test:integration` | API flows through the composition root with fake adapters |
| `npm run test:e2e` | Playwright on the built app at 360×780 (run `npm run build` first; `npx playwright install chromium` once) |
| `npm run test:architecture` | Proves the import boundaries are enforced |
| `npm run lint` / `npm run format:check` | ESLint (with architecture rules) / Prettier |
| `npm run env:docs` / `env:docs:check` | Regenerates / verifies `.env.example` and the OPERATIONS env table from the config schema (#193) |
| `npm run docs:diagrams` | Re-exports changed diagrams to light/dark SVG, rewrites the README language switch and diagram navigation, then runs `docs:check`. Needs the **archify** skill (`ARCHIFY_SKILL_DIR`) and Chrome (`ARCHIFY_CHROME`) |
| `npm run docs:readme` | Rewrites only the generated README blocks |
| `npm run docs:check` | Documentation gate: generated docs, ADR numbering, links, diagram inventory and exports, README blocks, documented test counts and the EVALUATION_MAP reviewed marker |
| `npm run docs:sync` | Regenerates OpenAPI, env docs and diagram exports, refreshes the README blocks, then runs `docs:check` |
| `npm run docs:counts` / `docs:review` | Re-runs the suites and rewrites the documented counts / marks `docs/EVALUATION_MAP.md` reviewed (used by the docs-sync skill) |
| `npm run db:backup` | Backs up the SQLite database |
| `npm run demo:catalog` / `demo:barcodes` | Imports the demo catalog / renders the printable barcode sheet |
| `npm run ui:icons` / `pwa:icons` | Regenerates the icon sets |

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

Concurrency is covered by `apps/api/test/contracts/concurrency.test.ts` and
`apps/api/test/integration/concurrency.test.ts`; new two-writer tests should use the
`together`/`gate`/`rendezvous` helpers in `apps/api/test/support/concurrency.ts` instead of
relying on scheduling luck. Playwright is the UI merge gate and runs in CI; locally it needs a
build first (`npm run build && npx playwright install chromium && npm run test:e2e`).

## Documentation workflow

Documentation is part of the Definition of Done (AGENTS.md §7). After every PR, run the
**`docs-sync` skill** (`.claude/skills/docs-sync/SKILL.md`): it maps the diff to the documents that
must change, regenerates `docs/api/openapi.json`, `.env.example`, the OPERATIONS env table, the
diagram exports and the generated README blocks, re-measures the test counts, and keeps the five
source-backed diagrams current. `npm run docs:check` is the CI gate; `npm run docs:sync` is the
fast regeneration; `npm run docs:counts` and `npm run docs:review` re-date the evidence in
`docs/EVALUATION_MAP.md`.

Generated files are never edited by hand: `docs/api/openapi.json`, `.env.example`, the OPERATIONS
env table, `docs/diagrams/export/` and the blocks between the markers in both READMEs.

### Diagrams

The five diagrams in [`diagrams/`](diagrams/README.md) are authored with the **archify** skill from
the repository source and are checked by `archify finalize` (schema, strict provenance, browser
check). Regenerate the affected `.html` when the topology, payments, schema or webhook routing
changes, update its entry in [`diagrams/diagrams.json`](diagrams/diagrams.json), then run
`npm run docs:diagrams`. The interactive viewers are published with GitHub Pages from the `main`
branch's `/docs` folder at <https://ouraborus.github.io/al-tiro/diagrams/>; the static light/dark
exports are what the README embeds.

### Video assets

The README GIF, the video cover and the four stills live in
[`screenshots/video/`](screenshots/video/README.md), with the source render, the exact times and the
`ffmpeg`/Chrome commands used to produce them.

## Deployment

Production runs on Render (single origin, API + built PWA, SQLite on a persistent disk). The
`Deploy` workflow triggers the Render deploy hook after a green CI run on `main`. Secrets and
rollback: [`OPERATIONS.md`](OPERATIONS.md).
