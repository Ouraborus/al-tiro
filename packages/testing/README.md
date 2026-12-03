# @al-tiro/testing

Shared test toolkit. Any `*.test.ts` file in the monorepo may import it (ESLint allows test
files only); production code may not.

- **Deterministic doubles**: `FixedClock`, `SequentialIds`, `ScriptedRandom`.
- **Domain builders**: `aUnitProduct`, `aWeighedProduct`, `anOpenCart`, `aLockedCart`,
  `aRequestedCheckout`, `aPaidCheckout`, plus `DEMO_STORE`, `OTHER_STORE` and known-valid
  `BARCODES`.

Port contract suites are not in this package: suites for API ports live next to their consumers in
`apps/api/test/contracts/` and import these doubles and builders; suites for ports shared across
apps are added there when needed (see `docs/ARCHITECTURE.md`).
