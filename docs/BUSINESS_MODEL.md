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

## Invoicing (CFDI), roadmap

Not part of the hackathon build: the receipt is still a "comprobante de compra", not a CFDI.
Research, sources and the decided path are in #120; the work is split in #121 to #130.

### What it is

The merchant stays the issuer (its own RFC and CSD). Al Tiro builds the CFDI from the receipt and an
authorized PAC stamps it through a multi-issuer API. Al Tiro never stamps, never becomes a PAC and
never invoices in its own name. Sales without a nominative invoice go into the store's global
invoice, issued automatically within 24 hours of the period close (rule 2.7.1.21, RMF 2026).

### Cost model (assumptions, list prices on 2026-12-02, IVA included)

| Input | Value | Kind |
|---|---|---|
| Tickets per store | 100 a day, 3,000 a month | Assumption |
| Shoppers asking for a nominative invoice | 2 % (60 a month) | Assumption |
| Of those, after the day's global invoice (cancel + reissue the global) | Half (30 a month) | Assumption |
| Global invoice periodicity | Daily (30 a month) | Default |
| Stores sharing the platform API account | 50 | Assumption |
| Stamps per store | About 120 a month | Derived |

| Option for the merchant | Monthly cost | Source |
|---|---|---|
| A stand-alone self-invoicing product (Facturapi "E-Receipts y autofactura": MXN 599 per organization + MXN 0.60 per CFDI) | About MXN 671 | [Facturapi pricing](https://www.facturapi.io/pricing) |
| Its own portal on a PAC API (Facturama API: MXN 1,650 a year, 100 folios included, from MXN 0.50 per folio) | Up to about MXN 198 in PAC fees (about MXN 193 counting the 100 included folios), plus development, hosting, maintenance and syncing Al Tiro's sales | [Facturama](https://facturama.mx/) |
| Inside Al Tiro (one platform API account: Facturapi API MXN 299 a month for every RFC + MXN 0.60 per stamp) | About MXN 78 per store: MXN 72 in stamps plus MXN 299 shared (about MXN 6 per store at 50 stores) | [Facturapi pricing](https://www.facturapi.io/pricing) |

The provider is not chosen yet (#121); the numbers only show the order of magnitude.

### Pricing options (undecided)

1. Included in **Sucursal**, add-on for **Tiendita**.
2. A monthly stamp quota per plan, then pass-through per stamp at cost.
3. Pass-through for everyone, no margin on stamps.

No price is final until it is decided and written here.

### Pitch (es-MX, for merchants)

Describes the planned feature, not the hackathon build. Bullets marked "pendiente" depend on the
advisor's answers in #128 and stay out of public material until confirmed.

- **Facturar en el mismo momento de la venta** (pendiente de confirmar con asesor fiscal, #128). El SAT
  pide expedir el CFDI en el mismo acto y lugar de la operación y considera que no basta con mandar al
  cliente a una página de internet (criterio 1/CFF/NV,
  [Anexo 3, 7a RMRMF 2023](https://www.sat.gob.mx/minisitio/NormatividadRMFyRGCE/documentos/rmf/anexos/Anexo_3_7a_RMRMF_2023-18102023.pdf)).
  Con Al Tiro el teléfono del cliente es el punto de venta: pedirá su factura al pagar y la recibirá en
  la misma pantalla.
- **Sin buscar el ticket.** El comprobante ya trae cada producto, impuesto y la referencia del pago
  CoDi.
- **La factura global no se atrasa.** Al Tiro la emitirá sola dentro de las 24 horas del cierre del
  periodo. No expedir un CFDI se multa con MXN 22,300 a 127,530 (art. 83 VII y 84 IV CFF, montos del
  DOF del 28-12-2025, [Praxium](https://praxiumconsultores.com/blog/art-83-y-84-cff-multas-por-contabilidad-y-cfdi),
  consultado el 2026-12-02).
- **Los casos difíciles se resuelven solos.** Si el cliente pide factura de una venta que ya entró a la
  global, Al Tiro aplicará el procedimiento del SAT con motivo 04.
- **Si el PAC deja de operar, sigues facturando.** Cambiamos de proveedor sin que migres nada.
- **Una sola herramienta y menos costo** que una suscripción aparte de autofacturación.


## Beyond the hackathon

- Link each receipt to Banxico's CEP validator when pey exposes the SPEI tracking key.
- After the hackathon, the pey API Terms (clauses 5.2(d), 5.4, Annex C.2) govern production use;
  review them before any commercial launch.
