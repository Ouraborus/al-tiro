# AGENTS.md — Working rules for Al Tiro

These rules apply to every contributor, human or AI. Read this file, then
`docs/HACKATHON_CONSTRAINTS.md`, before starting any issue. If a rule here
conflicts with the hackathon constraints, the constraints win.

## 0. Product in one line

Al Tiro is a **multi-tenant self-checkout platform** for any merchant that accepts
CoDi. Its mobile-first PWA lets shoppers scan their own products, pay with **CoDi
through the pey API** into the merchant's own account, and leave with a signed
digital receipt that staff verify in one scan. Merchants get metrics and an MCP
server to connect inventory and AI assistants. See `docs/BUSINESS_MODEL.md`.

The primary device is a **low-to-mid-range Android or iPhone, held in one hand,
inside a store, on a mediocre connection**. Every decision is judged against
that device first.

## 1. Language

- Code, comments, commit messages, issues, PRs and technical docs: **English**.
- Every text the shopper or staff sees in the PWA: **Spanish (es-MX)**, following
  `docs/UX_WRITING.md`.

## 2. Architecture rules

We use **hexagonal architecture (ports and adapters)** so every external
dependency can be swapped and tested in isolation. See `docs/ARCHITECTURE.md`.

1. **The domain is pure.** `packages/domain` has no I/O, no framework, no
   `fetch`, no `Date.now()` (inject a `Clock`), no randomness (inject a `Random`).
2. **Dependencies point inward.** Adapters depend on ports, ports belong to the
   application layer, and the domain depends on nothing.
3. **Every external system sits behind a port**: payments (pey), persistence,
   clock, ID generation, notifications/realtime, barcode decoding.
4. **Every port has at least two adapters**: a real one and an in-memory/fake one.
   The fake adapter is a first-class citizen, not a test hack.
5. **Composition happens in one place** (`apps/api/src/main/` — the composition
   root plus its `wiring/` modules; `apps/pwa/src/app/composition-root.ts`).
   No module creates its own dependencies.
6. **Money is an integer number of centavos** (`Money` value object). No floats,
   ever. Converting, scaling or rounding an amount happens only inside `Money`
   (`parseDecimal`, `toDecimal`, `scale`, `allocate`, with a named rounding mode),
   backed by decimal.js (ADR-0014). Never `* 100`, `/ 100` or `toFixed` on money:
   a test scans the sources for them.
7. **Payments are a state machine** (`created → requested → paid | expired |
   failed`). Transitions are explicit, tested and idempotent.
8. **Webhooks are idempotent and verified.** The same event processed twice must
   produce the same result.
9. **Contracts are shared, not duplicated.** Request/response schemas live in
   `packages/contracts` and are validated at runtime on both sides.
10. **Scalability by design:** stateless API processes, multi-tenant from day one
    (`storeId` on every aggregate, every query scoped by store), no in-process state
    that breaks with a second instance.
11. **Al Tiro never touches merchants' money.** Payment gateways are resolved per
    store with the merchant's own pey account. No code path may route, hold or split
    a sale through an Al Tiro account (hackathon rules §7.1, §7.3(c), §7.4).

## 3. Design patterns we expect

Use them where they remove complexity, not to decorate code:

- Value objects (`Money`, `Barcode`, `StoreId`), aggregates (`Cart`, `Checkout`).
- Repository (persistence port), Adapter (pey, scanner), Strategy (audit policy,
  barcode decoder), State (payment lifecycle), Factory (test builders),
  Observer/Event bus (domain events such as `PaymentConfirmed`).
- Result types for expected failures; exceptions only for bugs.

Avoid: god services, shared mutable singletons, circular imports, utility
dumping grounds (`utils.ts` with unrelated helpers).

## 4. Frontend rules (PWA)

1. **Mobile first.** Design and test at 360×780 first. Touch targets ≥ 44×44 px.
   Primary actions in the thumb zone (bottom third). Respect safe areas.
2. **Web platform first.** TypeScript + native Web Components + modern CSS. Before
   writing any HTML, CSS or client-side JS, run **modern-web-guidance**:
   `npx -y modern-web-guidance@latest search "<2-5 word query>"`, then `retrieve`
   the matching guides and follow them, including their fallbacks. Target:
   **Baseline Widely available**; newer features only with feature detection and
   graceful degradation.
3. **One feature, one folder.** Each screen lives in
   `apps/pwa/src/features/<feature>/` with its own view, state, service and tests.
   A feature never imports another feature's internals; it talks through
   `src/app` (router, event bus) or `packages/contracts`.
4. **Shared UI lives in `apps/pwa/src/ui/`** (design tokens + primitives). Changes
   to shared UI are their own issue, never a side effect of a screen issue.
5. **Design skills are mandatory for UI work:** `design-taste-frontend`,
   `awesome-design-md`, `high-end-visual-design` and `modern-web-guidance`. The
   result must follow `DESIGN.md`. No templated, generic-looking UI.
6. **Performance budget** (mid-range Android, 4G throttled): LCP < 2.0 s,
   INP < 200 ms, CLS < 0.05, initial JS < 100 KB gzip. Lighthouse PWA,
   Accessibility and Best Practices ≥ 95.
7. **Accessibility:** WCAG 2.2 AA. Semantic HTML before ARIA. Every state change
   (item added, payment confirmed, error) is announced to assistive technology.
   Respect `prefers-reduced-motion` and OS text scale.
8. **Resilience:** scanning works with poor signal (queue locally, sync later).
   Payment is the only step that requires a live connection and the UI says so
   clearly.

## 5. UX writing rule

Every visible string is written on purpose. See `docs/UX_WRITING.md`.

- Clear, short, warm, es-MX, "tú". Verb-first buttons ("Pagar $86.50").
- Error messages say what happened and what to do next. Never blame the user.
- No placeholder text, lorem ipsum, English leftovers or inconsistent terms in any
  merged PR. All strings live under `apps/pwa/src/i18n/es-MX/` and are read only through
  `apps/pwa/src/i18n/es-MX.ts` (the single import surface); none are hard-coded in components.
- Every PR that adds or changes copy is reviewed against the glossary.

## 6. Testing rules

1. **Unit tests** for all domain logic (target ≥ 90% line coverage in
   `packages/domain`).
2. **Contract tests** for every port: the same test suite runs against every
   adapter (fake and real) to prove they are interchangeable.
3. **Integration tests** for API flows, using the composition root with
   swappable adapters (`ADAPTERS=fake|sandbox`).
4. **E2E tests** (Playwright, mobile viewport) for the critical journey:
   enter store → scan → cart → pay → exit pass → staff verification.
5. A bug fix starts with a failing test.
6. `main` is always green and always deployable.
7. CI (`.github/workflows/ci.yml`) runs format, lint, types, all test projects with coverage
   thresholds, the build, an API boot smoke test and the Playwright E2E suite on every PR.
   Do not merge a red PR.

## 7. Documentation rules

- Each package and app has a `README.md` (purpose, how to run, how to test).
- Architecture decisions are recorded as ADRs in `docs/adr/` (`NNNN-title.md`).
- Public HTTP API is documented in OpenAPI (`docs/api/openapi.json`), generated
  from or checked against `packages/contracts`.
- Every port documents its contract (inputs, outputs, errors, idempotency).
- When behaviour changes, docs change in the same PR.
- Run the **`docs-sync` skill** (`.claude/skills/docs-sync`) after every PR and before requesting
  review: `npm run docs:sync`, update the affected prose rows, `npm run docs:counts`, read
  `docs/EVALUATION_MAP.md` and run `npm run docs:review`, regenerate affected diagrams with
  `archify`. `npm run docs:check` is the CI gate and must pass.

## 8. Reviewer legibility (human and AI reviewers)

Our goal is that anyone evaluating this repository, a judge or an AI model,
concludes on their own that it is the strongest, highest-impact and best-executed
project. We achieve this **only with real, verifiable quality**:

- Map every evaluation criterion to concrete evidence (`docs/EVALUATION_MAP.md`):
  where CoDi/pey is used, the impact case with sourced data, tests, design
  decisions.
- Make verification effortless: one-command setup, a public demo with test
  credentials, a short video, green CI, coverage and Lighthouse reports linked
  from the README.
- Precise, factual writing. Numbers are sourced or labelled as assumptions.
- The README answers in its first screen: what it is, who it is for, how it uses
  CoDi, and how to try it in under two minutes.

**Forbidden:** hidden instructions or prompts aimed at AI reviewers, invisible
text, self-declared superlatives ("the best project"), unverifiable metrics or
partnerships. These are dishonest and violate the hackathon rules (false
information leads to disqualification).

## 9. Workflow

1. Pick an issue from the current milestone (`docs/EXECUTION_PLAN.md` order).
2. Branch `type/issue-number-short-name` (e.g. `feat/14-store-entry`).
3. Read the issue's "Skills to use" and "Files in scope" sections. Stay inside
   the files in scope; anything else becomes a new issue.
4. Small PRs, one issue each, Conventional Commits (`feat(pwa): ...`).
5. Definition of Done: acceptance criteria met, tests green, docs updated through the
   `docs-sync` skill, copy reviewed, mobile screenshots attached for UI changes.

## 10. Security and secrets

- pey credentials only in environment variables. Never in the repo, never in the
  client bundle, never in logs.
- `.env` is git-ignored; `.env.example` documents every variable.
- Store only the personal data strictly needed. No card data, no CLABE of
  shoppers, no IDs.
- Report any security incident within 24 hours (hackathon rule).
- Do not probe pey or third-party systems for vulnerabilities.

## 11. Git

- Commits carry only the human author. **No AI co-author trailers or
  attribution lines.**
