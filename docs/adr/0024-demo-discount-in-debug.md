# ADR-0024 — The demo discount: real prices, a real MXN 0.01 charge, debug only

- **Status:** Accepted
- **Date:** 2026-12-09
- **Related:** [ADR-0021](0021-debug-environment-for-demo-data.md) (the debug gate),
  [ADR-0006](0006-secret-store-encryption.md) (the merchant's own pey credentials),
  #329 (the domain discount system), #330 (this decision in the API), #331 (the PWA summary)

## Context

The public demo must show a **complete CoDi charge** to a judge: a shopper scans the store's
real catalogue, pays through the pey API into a real account and leaves with a signed receipt.
Two constraints pull in opposite directions:

- The prices have to be the store's real ones. A catalogue of MXN 0.01 items would make the
  catalogue, the cart math, the receipt and the audit checks look like a toy, and would make the
  store's numbers and the dashboard meaningless.
- A demonstration should not move meaningful money. Every charge in the demo is a real SPEI/CoDi
  transfer through `katia`'s own key (ADR-0006, ADR-0021): it costs the team real money and it
  cannot be refunded automatically. Thousands of test charges at real prices are not acceptable.

A third fact shapes the design: on 2026-12-01 a **real MXN 0.01 CoDi charge was refused by the
payer's bank** (Banamex code `0264`), while MXN 1.00 settled (`docs/integrations/pey.md`,
`docs/evidence/production-test.md`). The charged amount therefore cannot be a constant in code
if the team may need to switch the public demo to MXN 1.00 during the submission window.

The domain already prices a basket with a `DiscountPolicy` (#329): `subtotal` is what the goods
are worth, `discounts` explain what was taken off and `amount` is what the payment request
charges. A `demoDiscount(charge)` policy is pure and tested there. The API only has to choose the
policy for a deployment and expose the priced basket before the shopper pays.

## Decision

**A debug deployment charges a fixed demonstration amount for every basket, shows the real
prices and the discount, and production can never build the policy.**

- `DEMO_DISCOUNT` is on by default in `APP_ENV=debug` and always off in production. Setting it to
  `true` with `APP_ENV=production` is a **boot error** with the `SEED_DEMO_*` wording: a
  misconfigured production deploy must fail loudly instead of discounting real sales.
- `DEMO_DISCOUNT_CHARGE` is the amount charged, parsed with `Money.parseDecimal` (never a float),
  at least MXN 0.01. Default `0.01`; the public demo keeps it editable in the Render dashboard
  (`sync: false`) so it can be raised to `1.00` without a code deploy if a payer's bank refuses
  the smaller amount. The setting is ignored when the discount is off.
- The composition root builds **one** policy per process:
  `config.demoDiscountCharge ? demoDiscount(config.demoDiscountCharge) : noDiscounts`, and injects
  it into `CreateCheckout` (which opens the checkout with it) and `ShopperCart` (which returns the
  priced basket with the cart). No module imports a policy: production builds `noDiscounts`, so no
  code path there can discount.
- The discount applies to **every store of the debug deployment** (`demo`, `katia` and any store
  registered at `/alta`), because it is a deployment setting, not a store setting. Shoppers see
  "Descuento de demostración" and the real prices on the cart, `/pagar`, the receipt and the
  staff verification screen (#331); nothing is hidden.
- `CartDto`, `CheckoutDto`, `ReceiptDto`, `StaffReceiptDto` and the staff verification receipt
  add `discounts` and `subtotalCentavos` (and the cart its `payableCentavos`), additively. The
  charged amount stays `totalCentavos`, so old clients keep validating and keep reading what was
  actually paid.
- **The audit weighs the value of the goods.** `VerifyReceipt` passes `receipt.subtotal` to the
  audit policy, so a MXN 0.01 receipt for MXN 900 of goods still draws a high-value basket. The
  stored check and the merchant metrics keep using the **charged** amount: that is the money the
  merchant actually received, and the two numbers must never be mixed.
- Invoicing splits each receipt on its **net** line totals (`Receipt.netLineTotals`, #329), so a
  global invoice's concepts add up to what the shopper paid, not to the shelf prices. A receipt
  without discounts invoices exactly as before.

## Consequences

- **The demo is real and honest.** The shopper pays with CoDi through pey, the webhook settles,
  the receipt is signed and staff verify it; the only difference from a real sale is the amount,
  and the PWA says why. The video can show a real charge without spending real money.
- **A production deployment cannot discount.** The policy is not built, the boot refuses the flag
  and the cart/checkout/receipt DTOs always carry `discounts: []` there; the E2E and the
  integration suites pin both sides.
- **The bank refusal is a setting, not a redeploy.** `DEMO_DISCOUNT_CHARGE` is `sync: false` in
  the blueprint, so the team can move to MXN 1.00 from the Render dashboard while the demo is
  live. The docs say the 0.01 refusal is observed, not universal.
- **One number changes meaning.** Merchant revenue is the charged amount; the value of the goods
  is the subtotal. The dashboard intentionally shows the former, the staff screen shows both, and
  the audit uses the latter.
- **How to remove it.** The whole feature lives behind one config field
  (`demoDiscountCharge`), one wiring line, the `pricing` contract schema and the PWA summary
  component. After the hackathon: set `DEMO_DISCOUNT=false` everywhere, delete the config row and
  the wiring branch, and drop the demo rows from `render.yaml`; the contracts and the PWA summary
  can stay for any future discount (a promotion) or be removed with the `demo` code.

## Update — 2026-12-15

The 2026-12-01 MXN 0.01 refusal was not universal. **Five real MXN 0.01 charges on Kati settled**
on 2026-12-11 and 2026-12-14 (one of them is the charge in the submission video; see
[`docs/evidence/production-test.md`](../evidence/production-test.md)). The real-money store is
Kati (entry code `kati`, registered at `/alta`), which charges into the CoDi account provided by
the Hackatón; the historical `katia` references above describe the retired row.
`DEMO_DISCOUNT_CHARGE` stays `0.01` by default; the dashboard switch to `1.00` remains the
fallback if a payer's bank refuses the tiny amount.
