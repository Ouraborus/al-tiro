# ADR-0001: TypeScript monorepo with hexagonal architecture

- Status: accepted
- Date: 2026-11-30
- Issue: #2

## Context

Al Tiro must reach a working CoDi payment flow in production within ten days, while pey
credentials and CLABE validation may arrive late. Judges score technical execution, and the
project must be able to grow from one demo store to a chain with thousands of stores. We need to
build and test the full flow before pey is available, then switch to the real integration
without rewriting features.

## Decision

1. **One repository, npm workspaces**: `apps/api`, `apps/pwa`, `packages/domain`,
   `packages/contracts`, `packages/testing`. One install, one CI, shared tooling.
2. **TypeScript everywhere**, strict mode plus `noUncheckedIndexedAccess` and
   `exactOptionalPropertyTypes`. Packages are built with `tsc --build` (project references);
   during development and tests they resolve to their sources through the `source` export
   condition, so no build step is needed to run tests.
3. **Hexagonal architecture (ports and adapters)** in the API. The domain is pure; use cases
   depend on ports; adapters implement ports; `apps/api/src/main/composition-root.ts` is the only
   place where adapters are chosen (`ADAPTERS=fake|sandbox|production`).
4. **Boundaries are enforced, not just documented**: `eslint-plugin-boundaries` with a
   default-deny policy, plus executable tests in `tests/architecture/`.
5. **Vitest projects**: `unit`, `pwa`, `integration`, `architecture`.

## Consequences

- Every external system (pey, persistence, clock, realtime, camera) gets a fake adapter, so the
  team builds against fakes now and swaps in pey without touching use cases or screens.
- The same contract suites run against fake and real adapters, which proves they are
  interchangeable.
- Slightly more structure up front (ports, composition root). Accepted: it is what lets a small
  team work in parallel without stepping on each other.
- Swapping SQLite for Postgres, or in-memory pub/sub for Redis, is an adapter change.

## Alternatives considered

- **Separate repositories**: duplicated tooling and contracts, harder to review. Rejected.
- **Framework-driven layering (e.g. NestJS)**: heavier runtime and conventions that do not add
  value for a small API. Rejected for now; the ports would survive such a move.
