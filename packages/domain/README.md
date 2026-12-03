# @al-tiro/domain

Pure business core of Al Tiro. **One dependency, in one file**: decimal.js inside
`money/money.ts`, for exact decimal arithmetic (ADR-0014). Otherwise no third-party packages, no
Node.js modules, no I/O (ESLint rejects them). Time, ids and randomness arrive through the ports in
`shared/ports.ts`. Expected failures are returned as `Result` values; exceptions mean a bug.

## Module direction (no runtime cycles, #185)

At runtime the folders form one direction: `shared` (result, ids, ports, time-zone) is the base;
`money` builds on it; `events`, `cart`, `catalog`, `checkout`, `receipt`, `session`, `merchant` and
`invoicing` build on those. No folder imports back up that chain at runtime.

Two structural moves keep it that way:

- **Tax data lives in `invoicing`**, not `catalog`: `tax-profile.ts` (types, SAT keys, `taxOn`/IVA
  constants from `fiscal-identity.ts`) is fiscal, so `cart` and `catalog` reach it through
  `invoicing/tax-profile` and the old `catalog ↔ invoicing` package cycle is gone.
- **`events` is its own folder**, not part of `shared`: `shared/events.ts` used to import `Money`
  while `money` imported `shared/result`, which the analyzer reported as a `money ↔ shared` cycle.
  `events/events.ts` keeps the event union and imports `Money`/ids one way.

Cross-folder imports that only need types are written with `import type` (for example
`cart → catalog` for `Product`, `catalog → invoicing` for `TaxProfile`, `invoicing → cart` for
`CartLine`). They are erased at compile time and do not create runtime edges; the type-level graph
is intentionally not a DAG (types are shared across aggregates) and is documented here instead of
being "fixed" by moving every shared type into one dumping-ground module.

## Public API

| Module | Exports | Notes |
|---|---|---|
| `shared/result` | `Result`, `ok`, `err` | Discriminated union for expected failures |
| `shared/ids` | `StoreId`, `ProductId`, `CartId`, `CheckoutId`, `ReceiptId`, ... and factories | Branded strings: ids of different kinds cannot be mixed |
| `shared/ports` | `Clock`, `IdGenerator`, `Random` | Implemented by adapters in the apps |
| `events` | `DomainEvent` | `CheckoutRequested`, `PaymentConfirmed`, `PaymentExpired`, `PaymentFailed`, `ReceiptIssued`, `ReceiptVerified` |
| `money` | `Money`, `MAX_GRAMS`, `RoundingMode`, `centavosToDecimalText` | Integer centavos (MXN). `parseDecimal`, `toDecimal`, `times`, `scale`, `forGrams` (half-up), `gramsAt` and `allocate` use decimal.js with a named rounding mode (ADR-0014) |
| `barcode` | `Barcode`, `gs1CheckDigit`, `parseVariableMeasure` | EAN-13, EAN-8, UPC-A (normalized to EAN-13); in-store scale labels `2X IIIII VVVVV C` |
| `catalog` | `Product`, `createProduct` | Unit products (barcode + price) or weighed (item code + price per kg) |
| `cart` | `Cart`, `CartLine` | Immutable aggregate; store isolation; no item limit (loss prevention is the exit check's job); lock during checkout |
| `session` | `ShoppingSession` | Started from a store's entry QR; expires after 2 h by default |
| `checkout` | `Checkout`, `Transition` | Payment state machine, see below |
| `receipt` | `Receipt`, `ReceiptVerdict` | Digital receipt issued only from a paid checkout; first scan `valid`, later scans `already-verified` |
| `invoicing` | `tax-profile`, `fiscal-identity`, `global-invoice`, `cancellation` | CFDI 4.0: SAT tax profiles (`TaxProfile`, `createTaxProfile`, `splitTaxIncluded`) and fiscal identifiers, global invoices, cancellations |

## Checkout state machine

```
created ──markRequested──▶ requested ──confirmPayment──▶ paid
                              │  └──expire──▶ expired ──confirmPayment (late)──▶ paid
                              └──fail──▶ failed
```

- `paid` is only reachable through `confirmPayment`, which the API calls from the pey webhook.
- Confirmations are idempotent (same request id → unchanged, no event) and must match the
  request id and the exact amount.
- A confirmation after expiry is accepted and flagged `lateConfirmation`, because the
  shopper's money has already moved.
- Every transition returns `{ checkout, event }` so the application layer can persist the new
  state and publish the event.

## Multi-tenancy

Every aggregate carries a `StoreId`. A cart rejects products from another store, and a receipt
reports `other-store` when scanned by staff of a different store.

## Tests

```bash
npm run test:unit
npm run test:coverage   # domain threshold: 90% lines, branches, functions, statements
```
