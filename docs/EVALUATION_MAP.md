# Evaluation map

Where reviewers can verify each hackathon criterion. Filled in progressively;
every row must point to concrete, checkable evidence before submission.

| Criterion (weight) | What we claim | Evidence (link when ready) |
|---|---|---|
| Use of CoDi and the pey API (30%) | CoDi Payment Request generated per checkout into each merchant's own account; webhook is the only trigger for the signed digital receipt; reconciliation fallback; receipt links payment reference | `apps/api/src/adapters/payments/`, webhook handler, production charge in video, integration tests |
| Impact and relevance (25%) | Any CoDi merchant becomes self-service; discount supermarkets that already accept only cash or CoDi (3B case study) lose sales to queues; self-scan frees staff hours; sustainable without commissions | Sourced case study in `docs/IMPACT.md`, savings calculator (assumptions labelled), `docs/BUSINESS_MODEL.md`, merchant metrics |
| Technical execution (15%) | Hexagonal architecture, swappable adapters, contract + integration + E2E tests, green CI | `docs/ARCHITECTURE.md`, ADRs, CI badge, coverage report |
| Experience and design (15%) | Mobile-first PWA, accessible, fast on mid-range phones | `DESIGN.md`, Lighthouse report, mobile screenshots, `docs/UX_WRITING.md` |
| Originality (15%) | Turns the shopper's phone into the merchant's till with CoDi; cryptographically verifiable receipts; risk-based checks instead of checking every basket; MCP server for merchants | Product walkthrough in README, video, `docs/integrations/mcp.md` |
