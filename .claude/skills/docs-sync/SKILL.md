---
name: docs-sync
description: Keep Al Tiro's documentation, diagrams and evidence exactly matching the code after every PR — README, ARCHITECTURE, EVALUATION_MAP, OPERATIONS, PERFORMANCE, ADRs, OpenAPI, environment docs, screenshots and the docs/diagrams HTML. Use after opening or updating a PR, before requesting review, or whenever behaviour, routes, contracts, env vars, migrations, ports, events, flows or measured numbers change.
---

# docs-sync

Al Tiro's documentation is evidence, not decoration: judges, reviewers and future agents read it
instead of the code. `docs/ARCHITECTURE.md`, `docs/EVALUATION_MAP.md`, `docs/OPERATIONS.md`,
`docs/PERFORMANCE.md`, the ADRs, the five `docs/diagrams/*.html` files and every README must match
the merged code **in the same PR** (AGENTS.md §7). This skill is the repeatable routine that keeps
that true.

Run it **after every PR is opened or updated**, before you ask for review, and again after a
review that changes behaviour.

## Non-negotiables

- **Same PR.** Documentation ships with the change, never in a follow-up PR.
- **Never invent numbers.** Test counts, bundle sizes, Lighthouse scores and latencies come from a
  command you ran; record the date and the commit (the scripts below do it for you).
- **Generated files are never hand-edited:** `docs/api/openapi.json`, `.env.example` and the
  environment table in `docs/OPERATIONS.md` (between `<!-- env-docs:start/end -->`).
- **Prose is never auto-regenerated.** You must read the affected rows and rewrite them when the
  code changed; a passing `docs:check` does not mean the prose is true.
- **English** for all technical docs (AGENTS.md §1). Keep the existing voice: short, factual,
  source-backed.

## Workflow

1. **Classify the diff.** From the branch, look at what actually changed:

   ```bash
   git fetch origin main
   git diff --stat origin/main...HEAD
   ```

   Map each changed file to the surfaces it invalidates using the table below. A test-only or
   tooling-only PR may touch no prose at all; say so explicitly instead of skipping silently.

2. **Regenerate what is generated.**

   ```bash
   npm run docs:sync   # openapi + env docs + docs:check
   ```

   This rewrites `docs/api/openapi.json`, `.env.example` and the OPERATIONS env table from their
   sources of truth. Never edit those three by hand.

3. **Update the prose for each affected surface.** Start from the table; the detailed checklist per
   surface is in `references/doc-surfaces.md`. Read the existing rows before editing: the docs state
   what is **verified today**, so remove or relabel claims that are no longer true (e.g. a row that
   said "pending" when the feature just landed, or a "not claimed" bullet that became false).

4. **Re-measure and re-date the evidence.**

   ```bash
   npm run docs:counts   # re-runs Vitest + list Playwright, rewrites the EVALUATION_MAP count sentence
   ```

   Then read `docs/EVALUATION_MAP.md` end to end (it is the map reviewers follow) and update any
   stale evidence, then mark it reviewed:

   ```bash
   npm run docs:review   # sets "Last reviewed: today, source tree <fingerprint>"
   ```

   Stage the change first (`git add`): both fingerprints read the git index. The reviewed marker
   records the blob hashes of `apps/` and `packages/`, not a commit, so a squash merge keeps the
   review it just made valid and only a later source change invalidates it.

   Only run `docs:review` after actually reading the rows; it is a statement that you did.

5. **Diagrams: regenerate only when their subject changed.** The five HTML diagrams under
   `docs/diagrams/` are source-backed and cite the commit they were verified against. If the PR
   changes topology, ports/adapters, the pay-and-leave sequence, the checkout state machine, the
   SQLite schema or webhook routing, regenerate the affected diagram with the **archify** skill
   from the code (do not hand-edit the HTML), update `docs/diagrams/README.md` (provenance
   commit) and the diagrams row in `docs/ARCHITECTURE.md`, add or update the diagram's entry in
   `docs/diagrams/diagrams.json` (bilingual title, summary, alt text), then run:

   ```bash
   npm run docs:diagrams   # re-exports changed HTML to light/dark SVG + rewrites both READMEs
   ```

   That command writes `docs/diagrams/export/` (light/dark SVG + `manifest.json`) and the language
   switch and diagram navigation blocks in `README.md` and `README.es.md`; commit all of them
   together. If the change does not affect a diagram, leave it alone; `docs:check` will only warn
   about the age of the provenance commit.

6. **Verify.**

   ```bash
   npm run docs:check    # the CI gate: generated docs in sync, ADR numbering, links,
                         # diagram inventory/exports, README blocks, documented test counts,
                         # reviewed marker
   npm run lint && npm run format:check
   npm test
   ```

   `docs:check` must pass. Warnings are guidance for you, not noise: resolve the reviewed-marker
   and diagram-provenance warnings in this PR (step 4/5) as applicable.

7. **Put it in the PR.** Add a short `## Docs` section listing what changed and why (`OpenAPI
   regenerated`, `ARCHITECTURE ports table`, `EVALUATION_MAP evidence row #NNN`, `OPERATIONS
   runbook`, `diagram X regenerated`). If a doc was deliberately not touched, say why.

## Change → documentation map

| If the PR changes… | Update |
|---|---|
| HTTP endpoint, request/response contract, error code | `docs/api/openapi.json` (`npm run openapi`), `docs/ARCHITECTURE.md` (ports/endpoints), `docs/EVALUATION_MAP.md` if it is evidence for a criterion, `README.md` if it is user-visible |
| Env var, config default, operator step, deployment | `.env.example` + OPERATIONS env table (generated, `npm run env:docs`), `docs/OPERATIONS.md` prose runs/tables, `render.yaml`, `docs/DEVELOPMENT.md` setup/scripts |
| SQLite migration, table/column/index, retention | `docs/diagrams/persistence-erd.html` (regenerate), `docs/OPERATIONS.md` upgrade/rollback notes, `docs/ARCHITECTURE.md` persistence section |
| Port, adapter, use case, module floor plan | `docs/ARCHITECTURE.md` (tree + ports table), `docs/diagrams/system-architecture.html` (regenerate), the package/app `README.md`, `docs/EVALUATION_MAP.md` "technical execution" rows |
| Domain event, payment/webhook flow, state machine | `docs/diagrams/pay-and-leave.html`, `checkout-lifecycle.html`, `webhook-routing.html` (regenerate as applicable), `docs/ARCHITECTURE.md` events/flow section, `docs/integrations/pey.md` |
| Architecturally significant decision | New `docs/adr/NNNN-title.md` (next free number, no duplicates), link it from `docs/ARCHITECTURE.md` and, when it is evidence, `docs/EVALUATION_MAP.md` |
| Operator-visible behaviour (limits, shutdown, secrets, retention, alerts, security headers) | `docs/OPERATIONS.md` runbooks and tables, `docs/ARCHITECTURE.md` where the guarantee lives, `docs/EVALUATION_MAP.md` if a criterion cites it |
| PWA screen, copy, screenshots, accessibility fix | `docs/screenshots/` captures at 360×780 light/dark, `DESIGN.md`/`docs/UX_WRITING.md` when the system or the copy rules change, app README |
| Measured performance (bundle, Lighthouse, LCP/INP/CLS) | `docs/PERFORMANCE.md` with the command, device profile, date and commit; `docs/EVALUATION_MAP.md` performance row |
| Tests added/removed, coverage floor changed | `npm run docs:counts` (count sentence), `docs/EVALUATION_MAP.md` suite row, `README.md` only if it quotes numbers |
| Roadmap / scope / what is *not* claimed | `docs/EXECUTION_PLAN.md`, the "What is deliberately not claimed" list in `docs/EVALUATION_MAP.md`, `README.md` |

## Do not

- Do not edit `docs/api/openapi.json`, `.env.example` or the generated OPERATIONS env block by hand.
- Do not bump the "Last reviewed" marker or "Counted on" sentence without running the commands.
- Do not regenerate a diagram without verifying every node against the cited source files first.
- Do not "fix" a red `docs:check` by relaxing the checker; fix the docs (or the code's source of truth).
- Do not claim a number you did not measure, or a file you did not open.
