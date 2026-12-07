# Documentation surfaces — detailed checklist

Companion to `SKILL.md`. Read the section for each surface the PR touched. A surface counts as
"updated" only when the file was opened and the affected rows were checked against the code.

## `docs/ARCHITECTURE.md`

Source of truth for: the monorepo tree, ports and adapters, composition root, the HTTP layer,
domain events, the shopper/staff/merchant flows, the persistence contract, security posture,
scalability notes and the testing strategy.

- Tree/floor plan: does the change add, rename or delete a folder, file or entry point shown in the
  tree?
- Ports table: every new/removed port or adapter; real vs fake adapter; one-adapter exceptions
  listed explicitly.
- Composition root: what is wired where, and any boot guard (secrets, adapters, invoicing).
- Events: new/renamed domain events and who publishes/subscribes.
- Persistence: snapshot fields and derived columns, write guarantees (versioned saves, terminal
  states), migrations mentioned where they change the contract.
- Security: headers, session storage, secret handling, webhook verification, rate limits.
- Scalability: single-instance reality and the phased ADR-0017 plan; update if an assumption moved.
- Every link to `docs/diagrams/*.html` still points at an existing diagram.

## `docs/OPERATIONS.md`

Source of truth for the operator: deploy, env vars, runbooks, limits, rotation, retention, alerts,
rollback and incident procedures.

- Environment table: generated between the markers — run `npm run env:docs`; do not hand-edit.
- New/changed env var: also check `render.yaml` (and any deployment docs) show it or state it is
  set in the dashboard.
- New endpoint/limit/throttle/alert: add or update the relevant table and runbook.
- Behaviour that changes what an operator sees (shutdown drain, health counters/build SHA,
  retention sweep, migration upgrade): add a short, dated note.
- Migration upgrade/rollback: state what runs at boot, what is irreversible, and the backup step.
- Removed features: delete the runbook instead of leaving a procedure nobody can follow.

## `docs/EVALUATION_MAP.md`

Source of truth for judges/reviewers: each criterion, its evidence (paths + tests), what is
pending, and what is deliberately not claimed.

- Re-read every row affected by the change; evidence paths must exist (`docs:check` verifies links,
  ADR numbers and counts, not that a row is *true*).
- Move rows between **pending** → **built** when a feature lands, and add the actual test/E2E file
  that proves it.
- Update the "What is deliberately not claimed" list: remove a bullet only when it is no longer
  true, add one when a claim would now be overstated.
- Re-measure the counts (`npm run docs:counts`) and re-date the reviewed marker
  (`npm run docs:review`) **after** the rows are correct. The marker is a source-tree fingerprint
  (`apps/` + `packages/` blob hashes, not a commit), so it survives squash merges; stage the change
  before running either command.
- Never cite a file, test or metric you did not verify; pending items cite the issue number.

## `docs/PERFORMANCE.md`

- Every number needs: command, device/profile, date and commit.
- Bundle budget: `npm run build` prints the initial-JS gzip total; keep the table/statement aligned.
- Lighthouse: re-run before quoting; if not re-run, say so and date the last run.
- Don't move "not measured" bullets to measured without data.

## `docs/adr/`

- Look for an existing ADR before writing one; supersede rather than rewrite history.
- Next free number; `docs:check` fails on duplicates or a title/filename mismatch.
- Format: `# ADR-NNNN — Title`, status, date, context, decision, alternatives, consequences.
- Link the ADR from `docs/ARCHITECTURE.md` where the decision is described, and from
  `docs/EVALUATION_MAP.md` when the decision is evidence.
- If a decision is reversed, mark the old ADR `superseded by ADR-NNNN` and keep it.

## `docs/diagrams/`

Five self-contained HTML diagrams generated with the **archify** skill from the source:
system architecture, pay-and-leave sequence, checkout lifecycle, SQLite ERD, webhook routing.

- Regenerate the affected diagram with archify from the current code (never hand-edit HTML); verify
  each node against the files/lines it cites.
- Update `docs/diagrams/README.md`: table row (if the diagram's purpose changed) and the provenance
  line `Generated on <date> from commit <sha>`.
- Update the diagrams row in `docs/ARCHITECTURE.md` if the set or the purpose changed.
- Add or update the diagram in `docs/diagrams/diagrams.json`: type, bilingual title, summary and
  alt text.
- Run `npm run docs:diagrams`. It re-exports only the changed HTML to
  `docs/diagrams/export/<slug>-light.svg` / `-dark.svg`, rewrites `export/manifest.json` and
  regenerates the language switch and diagram navigation in `README.md` and `README.es.md`.
  Never hand-edit those exports, the manifest or the README blocks: `docs:check` verifies their
  SHA-256 against the HTML and fails when a diagram changed and the sync was skipped.
- `docs:check` warns when the provenance commit is behind HEAD; decide explicitly whether the
  diagram is affected, and say so in the PR if you leave it.

## READMEs (`README.md`, `README.es.md`, `apps/*/README.md`, `packages/*/README.md`)

- Root README: judge-facing only — first screen (what/for whom/how CoDi/how to try), the
  comparison GIF from `docs/screenshots/video/` with its alt text, how it works, the diagram
  navigation, limitations and an index of the evidence docs. Keep it short: setup, scripts, tests,
  repository layout and tooling belong in `docs/DEVELOPMENT.md`, linked from the README.
- Do not explain implementation tooling in the README (for example which tool generated the
  diagrams); that belongs in the development or diagram docs.
- `README.es.md` mirrors `README.md`: same relative links and images, Spanish alt text. The
  language-switch line and the architecture-diagram navigation are generated — run
  `npm run docs:readme` (or `npm run docs:diagrams`) instead of editing them.
- App/package READMEs: purpose, how to run, how to test, how it is structured; update when a
  command, entry point or folder changes.

## `docs/DEVELOPMENT.md`

- The contributor entry point: setup, repository layout, the full scripts table, the local
  verification loop and coverage floors, the documentation workflow, and where the diagrams and
  video assets are regenerated.
- Update it when a script, setup step, folder entry point, test command or tooling requirement
  changes, and keep the README's single link to it working.
- The scripts table must list any new root script that a contributor is expected to run.

## Screenshots (`docs/screenshots/`)

- Capture at 360×780, light and dark, for changed screens; keep names stable and referenced from
  the docs that use them.
- If a screen is removed, remove its screenshots and the references.

## `docs/integrations/pey.md` and provider docs

- Update when the provider API, webhook shape, signature scheme, idempotency or account model
  changes.
- Keep the mapping table (provider field → domain concept) and the failure semantics accurate.
