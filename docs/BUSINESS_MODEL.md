# Business model and sustainability

Status: proposed model; the hackathon rules reading is in "Rules decision" below (#31), not legal
advice. All prices below are **assumptions** for discussion, not commitments or market data.

## What Al Tiro is

Self-checkout and store-management **software** for any merchant that accepts CoDi. A store
signs up, connects **its own** pey account, prints its entry QR, and every shopper's phone
becomes a till. Discount supermarkets such as Tiendas 3B, which has publicly tested
cash-and-CoDi-only checkout in some stores, are the motivating case study; the same flow fits convenience stores, stationery and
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

**During the hackathon** the only real-money store is Kati, the team's store registered at
`/alta`; its charges settle into the CoDi account provided by the Hackatón, and the team's own
account is the payer in the recorded charge (`docs/evidence/production-test.md`). The `demo`
store is fictional and simulated. The merchant-owned-account flow above is the product model and
the post-hackathon path.

## What merchants pay for

| Capability | Value for the merchant |
|---|---|
| Self-checkout on the shopper's phone | Shorter queues, fewer walk-outs, staff hours freed for restocking |
| Verifiable digital receipts | Staff confirm in one scan that a purchase was really paid |
| Risk-based random checks | Loss prevention without checking every basket |
| Metrics | Sales, average ticket, peak hours, self-checkout share, check outcomes |
| MCP integration | Phase 1 built: onboarding guide, catalog validation and printable in-store barcodes from AI assistants. Catalog sync and metrics are planned (phases 2 and 3) |

## Pricing (assumptions)

| Plan | Who | Assumed price | Includes |
|---|---|---|---|
| Tiendita | 1 store, small catalog | MXN 199 / month | Self-checkout, receipts, basic metrics |
| Sucursal | Per store in a chain | MXN 499 / month | Everything + MCP integration + full metrics |
| Cadena | 100+ stores | Negotiated | Volume pricing, onboarding support, SLA |

Costs to cover: hosting (stateless API, small database per region), monitoring, support and
development. The architecture keeps per-store cost low: one shared deployment, multi-tenant by
`storeId`, no per-store infrastructure.

## Hackathon rules: what Al Tiro does

| Rule (hackatonmexico.com/reglas) | What Al Tiro does |
|---|---|
| §7.4 — no reselling API access or offering it as a service; POS and management systems are allowed | Al Tiro is POS + management software. In the product each merchant connects its own pey account; during the hackathon Kati's connected account is the CoDi account provided by the Hackatón |
| §7.3(c) — no charges to accounts other than the credential holder's | Each store's charges go to the account connected for that store. During the hackathon only Kati, the team's store registered at `/alta`, charges real money; its charges settle into the CoDi account provided by the Hackatón. No other merchant's account is charged |
| §8.1 — the project uses one adult member's credentials; no sharing outside the team | During the hackathon the only pey credentials used for real charges are those connected for Kati's store; no other merchant's key is sent to pey or stored. Other merchants try the connection in demo mode; their keys are neither sent to pey nor kept <!-- HACKATHON(#31): remove after Hackatón México 2026 --> |
| §7.1 — no concentration of other businesses' payments | Al Tiro never receives or splits sales |
| §7.6 — no implied endorsement | No pey, Banxico or Tiendas 3B branding or partnership claim |
| §7.7 — teams with doubts must consult legal@pey.mx | Not consulted: the team's reading is below (#31); not legal advice |

## Rules decision (#31)

<!-- HACKATHON(#31): remove after Hackatón México 2026 -->
Decided on 2026-12-03 without writing to legal@pey.mx; account facts updated 2026-12-15. §7.7
makes the consultation mandatory only for a team **with doubts**, and §7.2 / §5.6 only for
activities that need pey's authorization (gambling, financial services, pharmacies, regulated
activities), which Al Tiro does not touch. **This is the team's reading of the rules, not legal
advice:**

1. **The project type is explicitly allowed.** §7.4 admits points of sale, management systems,
   e-commerce and reconciliation tools, and any own product that integrates the API. Al Tiro
   is self-checkout (a point of sale) plus store management.
2. **Charging for the software is not reselling the API.** §7.4 forbids reselling API access,
   offering it as one's own service to third parties, or building a CoDi charge interface that
   replaces or competes with pey. Al Tiro sells its own features (self-checkout, verifiable
   receipts, risk-based checks, metrics) for a flat fee: no price per CoDi charge, no
   commission, no endpoint that lets a third party create CoDi charges. The rules do not
   restrict monetization in general.
3. **Only Kati moves real money during the hackathon.** Kati is the team's store registered at
   `/alta`; its charges settle into the CoDi account provided by the Hackatón, and the team's own
   account is the payer in the recorded charge. `LIVE_PAYMENT_STORES` is unset by default (no
   store may charge) and set to Kati's store id on the public demo. Any other store runs in
   **demo mode**: connect, refresh and rotate check the key with the simulated verifier only,
   never call pey with it, never store or log it, and the store keeps charging through the
   simulated provider. The gateway resolver serves such a store the simulated provider anyway,
   and a boot step moves any older `live` record outside the list back to simulated. The merchant
   screen says all this before anything is pasted.
4. **Every real charge goes to the account connected for the store** (§7.3(c)): pey deposits into
   the account linked to the store's key, so the architecture cannot route a sale to an arbitrary
   account. During the hackathon the only real charges are Kati's, into the CoDi account provided
   by the Hackatón; the team's own account is the payer in the recorded charge.
5. **After the hackathon**, each merchant would use its own pey relationship and key under
   pey's API terms, and the list is lifted with `LIVE_PAYMENT_STORES=*`. That is product
   roadmap, not something the hackathon build does.

Consequence for the MCP server (#34): phase 1 is built and only guides onboarding, validates a
catalog and generates in-store labels, with no credentials and no store changes. Phases 2 and 3
(scoped keys, catalog sync and metrics) are planned, not built, and will expose catalog and
metrics only. A tool that creates CoDi charges would turn Al Tiro into charge infrastructure for
third parties (§7.4) and is out of scope.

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
