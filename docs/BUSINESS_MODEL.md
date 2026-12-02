# Business model and sustainability

Status: proposed. Pending confirmation from legal@pey.mx (issue #31). All prices below are
**assumptions** for discussion, not commitments or market data.

## What Al Tiro is

Self-checkout and store-management **software** for any merchant that accepts CoDi. A store
signs up, connects **its own** pey account, prints its entry QR, and every shopper's phone
becomes a till. Discount supermarkets such as Tiendas 3B, which already accept only cash or
CoDi, are the motivating case study; the same flow fits convenience stores, stationery and
hardware shops, campus cafeterias and stadium or museum shops.

## How the money flows

```
Shopper ──CoDi──▶ Merchant's own bank account      (Al Tiro never touches this money)

Merchant ──subscription──▶ Al Tiro                  (separate, flat, for the software)
```

1. **Sales go straight to the merchant.** Each store connects its own pey account, so every
   CoDi Payment Request is created on behalf of, and paid into, the merchant's account. Al Tiro
   never holds funds, never splits payments and never stores a shopper's bank details.
2. **Al Tiro charges the merchant a flat software subscription**, billed separately (it can
   itself be paid with CoDi into Al Tiro's own account). **No commission on sales, no price per
   CoDi charge.**

## What merchants pay for

| Capability | Value for the merchant |
|---|---|
| Self-checkout on the shopper's phone | Shorter queues, fewer walk-outs, staff hours freed for restocking |
| Verifiable digital receipts | Staff confirm in one scan that a purchase was really paid |
| Risk-based random checks | Loss prevention without checking every basket |
| Metrics | Sales, average ticket, peak hours, self-checkout share, check outcomes |
| MCP integration | Sync catalog/inventory and query metrics from AI assistants, no custom integration |

## Pricing (assumptions)

| Plan | Who | Assumed price | Includes |
|---|---|---|---|
| Tiendita | 1 store, small catalog | MXN 199 / month | Self-checkout, receipts, basic metrics |
| Sucursal | Per store in a chain | MXN 499 / month | Everything + MCP integration + full metrics |
| Cadena | 100+ stores | Negotiated | Volume pricing, onboarding support, SLA |

Costs to cover: hosting (stateless API, small database per region), monitoring, support and
development. The architecture keeps per-store cost low: one shared deployment, multi-tenant by
`storeId`, no per-store infrastructure.

## Why this fits the hackathon rules

| Rule (hackatonmexico.com/reglas) | How Al Tiro complies |
|---|---|
| §7.4 — no reselling API access or offering it as a service; POS and management systems are allowed | Al Tiro is POS + management software; merchants use **their own** pey accounts |
| §7.3(c) — no charges to accounts other than the credential holder's | Each store's charges go to that store's own account. During the hackathon only the seeded `katia` store (a team member's own account, with consent) charges real money; the seeded `demo` store and everything registered at `/alta` run on the fake gateway |
| §7.1 — no concentration of other businesses' payments | Al Tiro never receives or splits sales |
| §7.7 — legal@pey.mx answers are binding | Question sent in #31; answer recorded below |

## Answer from legal@pey.mx

_Pending (issue #31)._

## Beyond the hackathon

- CFDI invoicing from the digital receipt (the receipt is a "comprobante de compra", not a
  CFDI today).
- Link each receipt to Banxico's CEP validator when pey exposes the SPEI tracking key.
- After the hackathon, the pey API Terms (clauses 5.2(d), 5.4, Annex C.2) govern production use;
  review them before any commercial launch.
