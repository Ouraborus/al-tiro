# @al-tiro/testing

Shared test toolkit. Any `*.test.ts` file in the monorepo may import it (ESLint allows test
files only); production code may not.

- **Deterministic doubles**: `FixedClock`, `SequentialIds`, `ScriptedRandom`.
- **Domain builders**: `aUnitProduct`, `aWeighedProduct`, `anOpenCart`, `aLockedCart`,
  `aRequestedCheckout`, `aPaidCheckout`, plus `DEMO_STORE`, `OTHER_STORE` and known-valid
  `BARCODES`.
- **Port contract suites** (added with their ports): one suite per port, run against every
  adapter (fake and real) to prove they are interchangeable.
