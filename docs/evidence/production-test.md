# Production test: real CoDi charges

Every charge here moved **real money** through the production deployment
(`https://al-tiro.onrender.com`, `ADAPTERS=production`). Amounts are deliberately small.

> **Today's live store is Kati** (entry code `kati`, registered at `/alta`), which charges real CoDi
> into the **CoDi account provided by the Hackatón** (masked destination `01**5713`). The `demo`
> store is simulated. The earlier `katia` store is archived; the records below stay as they
> happened: charge 1 ran when `demo` was the live store; the five Kati charges ran on 2026-12-11/14,
> and the video records the last one (documented below as Charge 2).

## Charge 1 — 2026-12-01, 19:31 — MXN 1.00 — settled ✅

| | |
|---|---|
| Amount | **MXN 1.00** |
| pey transaction id | `01M8T6177G9W1T1TE7DBQ2Q2NV` |
| Payment method | `CODI`, `API_CODI_PN` (push to the payer's banking app) |
| Created / paid | 19:31:16 / 19:31:43 (America/Mexico_City) — **27 seconds** |
| Our checkout | `MLX6oloWrEslRP7V4KFWRA` (sent as `metadata.externalMetadata.checkoutId`) |
| SPEI tracking key | `2026120140014CODI0000482031610` |
| Account | the team's own account, connected for the demo store then (CLABE `014180********2055`, masked) |
| Result (pey) | `PAID` |
| Result (Al Tiro) | webhook verified, checkout settled, signed receipt issued |

> The pey payload is reproduced verbatim except for the receiving account's CLABE, masked to the
> last four digits in this public repository. The full value is available to the judges on request.

The transaction as pey reports it:

```json
{
  "id": "01M8T6177G9W1T1TE7DBQ2Q2NV",
  "status": "PAID",
  "amount": 1,
  "currency": "MXN",
  "paymentMethod": "CODI",
  "payableType": "API_CODI_PN",
  "description": "Compra en Super Al Tiro Demo",
  "dateCreated": 1796175076,
  "datePaid": 1796175103,
  "metadata": {
    "bankCode": 40014,
    "clabe": "014180********2055",
    "externalMetadata": { "checkoutId": "MLX6oloWrEslRP7V4KFWRA", "storeId": "store-demo" },
    "numRef": "0",
    "trackingKey": "2026120140014CODI0000482031610"
  }
}
```

The shopper's screen after the confirmation — receipt, rotating QR, amount and the item:

![Receipt after the real charge](charge-1-receipt.jpg)

### What this charge proves

1. **CoDi works end to end into the account connected for the store.** The money moved to the
   team's own account connected for the demo store then (`01**2055`), not to Al Tiro (hackathon
   rule §7.1).
2. **The webhook is correctly configured.** The receipt is issued only by `PaymentSettlement`,
   reached only from a verified webhook: the deployed `PEY_WEBHOOK_SECRET` verifies real
   deliveries (it passed the Standard Webhooks check, and `/health` reports `"webhook":"ok"`).
3. **Correlation works without a request id.** pey's push webhook carries no payment request id;
   the checkout was found through `metadata.externalMetadata.checkoutId`.
4. **The flow is fast enough to feel instant.** 27 seconds from request to paid, including the
   payer approving in the bank app.

### What it does not prove

- Staff verification of this receipt: it was not captured. The video verifies charge 2's receipt
  instead (the exit pass rotates every 15 seconds, so it cannot be verified from a screenshot).
- Sub-peso amounts: this was MXN 1.00; the first MXN 0.01 attempt was refused by the payer's bank
  (below).

## Charge 2 — 2026-12-14, 20:04:57 — MXN 0.01 — settled ✅

The charge recorded in the submission video (act 3). It ran on the team's real store **Kati**
(entry code `kati`, live) registered at `/alta`; the money went to the **CoDi account provided by
the Hackatón** (destination `01**5713`), not to Al Tiro.

| | |
|---|---|
| Amount | **MXN 0.01** — the demo discount (ADR-0024); the basket's subtotal was **MXN 303.00** |
| Store | Kati (`kati`, live; CoDi account provided by the Hackatón) |
| Buyer | `comprador@al-tiro.mx` (the published demo buyer account) |
| Payment method | `CODI`, push to the payer's banking app; the bank app shows "Cobro Digital (CoDi®)" |
| Paid | 2026-12-14 **20:04:57** (America/Mexico_City); buyer history `paidAt` `2026-12-15T02:04:57Z`; bank "HORA DE OPERACIÓN" 20:04:57 |
| Our checkout | `z6E__NlCrkCDo0uDMZDuaQ` (buyer history: 8 items, receipt `used`, `simulated: false`) |
| Basket | 3 × Leche deslactosada alpura 1 L (MXN 28.50), 3 × Lala 100 sin lactosa (MXN 32.50), 2 × Queso Cottage Lala 350 g (MXN 60.00); subtotal **MXN 303.00** |
| Bank folios | FOLIO CODI `359e2092f2359e2092f2`, FOLIO OPERACIÓN `100000157`, CLAVE DE RASTREO `2026121440014CODI0000486482030`, reference `0000000` |
| Accounts | origin `01**2055` (the account that received charge 1), destination `01**5713` (the CoDi account provided by the Hackatón) |
| Receipt | "¡Listo, al tiro!" at 20:05:02 (5 s after `paidAt`); buyer history marks the receipt `used` |
| Staff verification | reviewer sees "Puede pasar / Comprobante válido y revisión completa / Tienda Kati / Total $0.01" |
| pey transaction id | **[pendiente]** — not captured in the buyer history or the video; the bank folios, tracking key and checkout id above identify the charge |
| Webhook timestamp | **[pendiente]** — the video does not show the delivery log; the receipt appeared 5 s after `paidAt` |

![Bank app after the Kati charge: CoDi folio, tracking key, 20:04:57 and the destination account](charge-2-kati.jpg)

![Staff verdict for the Kati receipt: Puede pasar, Comprobante válido, Tienda Kati, Total $0.01](charge-2-staff.jpg)

### What charge 2 proves

1. **The live Kati store charges real CoDi end to end in production**, into the CoDi account
   provided by the Hackatón, not to Al Tiro. The payer's bank confirms the CoDi transfer; Al Tiro
   settles the checkout, shows the purchase in the buyer's history and issues the signed receipt.
2. **MXN 0.01 can settle.** The 2026-12-01 refusal was not universal: five Kati charges of
   MXN 0.01 settled on 2026-12-11 and 2026-12-14 (four on 14 December). The shopper sees
   `Subtotal`, `Descuento de demostración` and `Total a pagar` before paying (ADR-0024).
3. **Staff verification of a live receipt works in production.** The team's reviewer account for
   Kati scanned the rotating QR and got "Comprobante válido / Puede pasar"; the receipt is marked
   `used`.
4. **The full journey is on video.** Act 3 of the submission video (1:07–2:04 in the 155.3 s
   master) shows the payment request, the bank approval, the receipt and the staff verification
   for this charge; the bank comprobante is at 1:50 and the staff verdict at 2:02.

### Other real Kati charges (same buyer account)

The published buyer account's history (`GET /v1/buyer/purchases`, read 2026-12-15) lists five real
(`simulated: false`) Kati purchases of MXN 0.01, and `GET /v1/admin/overview` reports 5 real transactions
totalling MXN 0.05 for Kati. The charge in the video is the last one:

| Paid (America/Mexico_City) | Checkout | Items | Receipt |
|---|---|---|---|
| 2026-12-11 20:36:22 | `XRUhPfK8L7-86HFlRxQfQg` | 1 | expired |
| 2026-12-14 19:57:54 | `fxq4J49Nk9HKQVej4GpMRA` | 3 | expired |
| 2026-12-14 20:00:26 | `XC-bs8L49SjF44Bsy62xWQ` | 10 | used |
| 2026-12-14 20:02:50 | `lnJv2xB8az-kNRM9UdELoA` | 11 | expired |
| 2026-12-14 20:04:57 | `z6E__NlCrkCDo0uDMZDuaQ` | 8 | used |

All five used the demo discount and charged MXN 0.01. `GET /v1/admin/overview` (read 2026-12-15,
window 2026-11-15 → 2026-12-15) lists Kati (`E69cMDoPWGuDEwYnkO_uLA`) live with **5 real
transactions / 5 centavos**, 0 simulated and **0 audit checks**; `store-katia` and
`tienda-kati-cdmx` show `archivedAt` 2026-12-11T22:34:27Z. The buyer history also lists purchases
at `Súper Al Tiro Demo` (some `simulated:false` because they predate #397); the admin counts the
demo store as demonstration, never as real merchant money.

## Rejected attempt — 2026-12-01, 17:47 — MXN 0.01 — never paid ❌

A QR charge for **one centavo** was created and shown, but the payer's bank (Banamex) refused it
and the bank app displayed code **`0264`** ("VERIFICAR EN MOVTOS. DEL DIA SI LA OPERACION FUE
REALIZADA"). The pey transaction stayed `PENDING` and the request expired.

Conclusion: **charge MXN 1.00 as the safe fallback; MXN 0.01 depends on the payer's bank.** The
same code and account paid MXN 1.00 without trouble 1 h 44 min later (19:31 vs 17:47). Later, **five Kati charges
of MXN 0.01 settled** (2026-12-11 and 2026-12-14; the recorded charge shows origin `01**2055`,
destination `01**5713`), so the 2026-12-01 refusal was not universal: it was one bank's refusal,
not a rule (ADR-0024 records it as observed, not universal). The demo discount uses MXN 0.01;
recorded in `docs/integrations/pey.md`.

## Identifiers and what is still pending

- **pey transaction id:** not in the repository, the video, the buyer history (`GET /v1/buyer/purchases`
  and its detail) or `GET /v1/admin/overview`. Buyer history returns checkout id, store, `paidAt`,
  total, item count, receipt status and `simulated`; the admin overview returns aggregates. The bank comprobante shows
  Banxico/SPEI identifiers (`FOLIO CODI`, `FOLIO OPERACIÓN`, `CLAVE DE RASTREO`), not pey's
  `transactionId` (a ULID stored as the checkout payment reference and the receipt's
  `paymentReference`). Retrieve it from the pey portal for Kati's key (transaction detail or
  *Webhook Logs*) or from the production database (`Checkout.payment.reference` /
  `Receipt.paymentReference`), then replace **[pendiente]** above. Do not map the bank folios to
  pey's id without checking.
- **Direct webhook log:** the receipt screen first shows 20:05:01 (4 s after `paidAt`) and runs to
  20:05:10; the staff verdict is at 2:02. The app's automatic settlement paths are the verified
  webhook and the 15 s reconciliation; no pey delivery log is captured here. Add one if the pey
  portal has it.
- **QR channel:** all six real charges were CoDi push; the only QR attempt (2026-12-01) expired
  unpaid.

## Remaining for #23

- [x] At least three successful real charges in production: charge 1 (MXN 1.00) and five Kati
      charges (MXN 0.01 each, 2026-12-11/14), with buyer-history and `GET /v1/admin/overview` evidence.
- [x] Staff verification of a live receipt, captured for the video (charge 2; `charge-2-staff.jpg`).
- [x] One real charge captured end to end for the video (charge 2; act 3 and `charge-2-kati.jpg`).
- [ ] One expired request handled correctly in production (screenshot of the shopper's screen and
      the checkout state).
- [ ] Optional: a real charge created through the **QR** channel instead of the push to the bank
      app (the five Kati charges used push).
