# Evaluation map

Where reviewers can verify each hackathon criterion. Filled in progressively;
every row must point to concrete, checkable evidence before submission.

| Criterion (weight) | What we claim | Evidence (link when ready) |
|---|---|---|
| Use of CoDi and the pey API (30%) | CoDi Payment Request generated per checkout; webhook drives the exit pass; reconciliation fallback | `apps/api/src/adapters/payments/`, webhook handler, production charge in video, integration tests |
| Impact and relevance (25%) | Discount supermarkets that already accept only cash or CoDi lose sales to queues; self-scan frees staff hours | Sourced case study in `docs/IMPACT.md`, savings calculator (assumptions labelled) |
| Technical execution (15%) | Hexagonal architecture, swappable adapters, contract + integration + E2E tests, green CI | `docs/ARCHITECTURE.md`, ADRs, CI badge, coverage report |
| Experience and design (15%) | Mobile-first PWA, accessible, fast on mid-range phones | `DESIGN.md`, Lighthouse report, mobile screenshots, `docs/UX_WRITING.md` |
| Originality (15%) | Puts the checkout in the shopper's hand using CoDi; risk-based audit instead of checking every basket | Product walkthrough in README, video |
