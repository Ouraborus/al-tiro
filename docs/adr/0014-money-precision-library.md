# ADR-0014 — decimal.js behind `Money` for exact decimals and explicit rounding

Status: **accepted** (2026-12-03). Issue: #151.

## Context

`Money` stores an integer number of centavos (AGENTS.md §2.6), and adding amounts was always
exact. The risk was everywhere else amounts **cross a decimal boundary or get scaled**. An audit of
`main` on 2026-12-03 found:

- **pey amounts** were read with `Number(...)` and turned into centavos with
  `Math.round(amount * 100)`. A payload with `86.505` was accepted as 8651 centavos instead of being
  rejected.
- **Tax and weight math** (`taxOn`, `splitTaxIncluded`, `forGrams`) multiplied centavos by factors
  up to 3,000,000. Above roughly MXN 90 million the intermediate product exceeds 2^53 − 1, and
  exactness is no longer guaranteed. `Money` allows up to MXN 1,000,000,000.
- **Display and fake CFDI text** divided centavos by 100.
- The PAC adapter (#132, #134) will need exact decimal text and controlled rounding.

**Amount range in practice.** A CoDi payment is capped at 1,500 UDIS per operation (CNBV rule in
force since 2025-10-01; about MXN 13,437 on 2026-12-03). CoDi started in 2019 with a MXN 8,000 cap.
Real sales are therefore far from 2^53, so arbitrary-size integers are not needed. What is needed is
exact parsing and formatting of decimals and **explicit rounding**.

## Decision

Use **decimal.js** (pinned at 10.6.0, MIT, built-in types), **only inside
`packages/domain/src/money/money.ts`**, behind the `Money` value object:

- `Money` still stores integer centavos. Its public API keeps its existing names and adds:
  - `Money.parseDecimal(text)`: accepts `86`, `86.5` or `86.50` and rejects everything else
    (more than two decimals, signs, exponents, spaces, commas, empty text);
  - `toDecimal()`: always returns `"86.50"`;
  - `scale(numerator, denominator, rounding)`: the one place a ratio is applied to an amount
    (tax ppm, grams/1000);
  - `gramsAt(pricePerKg)`: the weight a price label encodes;
  - `allocate(weights)`: a largest-remainder split that never loses a centavo, for #134.
- **Rounding is always named** (`'half-up' | 'half-even' | 'down' | 'up'`). Tax math keeps
  half-up, as before: the results are identical (proven against a `bigint` reference, below).
- decimal.js is used through a private clone (64 significant digits, no exponent notation), so no
  other code can change its global settings.
- **Formatting without the library.** `centavosToDecimalText` (`money/decimal-text.ts`) builds
  `"86.50"` with string operations only. The PWA formats from that text, since `Intl` reads numeric
  strings exactly (ES2023), with its own copy because the UI layer may not import the domain.
- **The pey adapter** reads amounts with `Money.parseDecimal` (a JSON number goes through
  `String(n)`, so `86.505`, `1e21` and `0.1 + 0.2` are rejected). It sends
  `Number(money.toDecimal())`, whose JSON text is the same two-decimal text.

**Guards**

- ESLint allows `decimal.js` only in `money.ts`; the domain otherwise stays dependency-free. It also
  forbids importing it from `apps/*`, `contracts` and `testing`.
- A test (`money/no-float-money.test.ts`) scans every source file for `* 100`, `/ 100`,
  `.toFixed(` and manual rounding of centavos outside `money/`. Percentages and chart heights are
  on an explicit allow-list.
- `money-precision.test.ts` compares results with exact `bigint` references:
  - `taxOn`: densely at 16 % (every centavo to 200,000, then a stride of 11 to 2,000,000), and with
    20,000 samples at each of six rates, both up to 2,000,000 and up to the `Money` ceiling;
  - `splitTaxIncluded`: for every IVA treatment, on 70,000 amounts (always within one centavo);
  - `scale`: above 2^53 intermediate products;
  - `forGrams`: up to `MAX_CENTAVOS × MAX_GRAMS`.

  It also round-trips `parseDecimal` and `toDecimal` on 20,000 samples across the whole range. The
  existing suite passes with no expected amount changed.
- **pey amounts** that are present but malformed are never replaced by the expected amount: the
  webhook is rejected, and a status check stays `pending` and logs a warning without the amount.

## Options considered

| Option | Why not chosen |
|---|---|
| dinero.js v2 (`bigint` calculator) | Money-specific and has `allocate`, but its main advantage (no 2^53 limit) is unnecessary under the CoDi cap. No release since 2.0.2 (March 2026). |
| big.js 7.0.1 | Smallest, but its types come from a separate `@types` package and it has fewer rounding helpers. |
| bignumber.js 11.1.5 | Like decimal.js; its strength is non-decimal bases, which we do not use. |
| Native `BigInt` only | No dependency, but parsing, formatting and every rounding mode would be ours to write and maintain. |

## Consequences

- The domain has its first runtime dependency. It is confined to one file, is pure computation
  (no I/O, clock or randomness), and is pinned to an exact version.
- **The PWA does not ship decimal.js.** `packages/domain` declares `"sideEffects": false`, so the
  bundler drops domain modules the PWA does not use. Before, `money.ts` was bundled anyway because
  the bundler could not prove it had no side effects. PWA `main` chunk: 34.17 KB gzip before this
  change, 33.96 KB after.
- decimal.js is slower than native arithmetic: one tax split costs a few microseconds, which is
  irrelevant per sale or per global invoice. The exhaustive tests use strides so CI stays fast.
- **Swapping the library** means editing `money.ts` only; the precision tests are the acceptance
  suite for any replacement.
