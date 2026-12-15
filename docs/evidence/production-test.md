# Production test: real CoDi charges

Every charge here moved **real money** through the production deployment
(`https://al-tiro.onrender.com`, `ADAPTERS=production`). Amounts are deliberately small.

> Since 2026-12-02 the real-money demonstration store has been a team member's own store, now
> Kati (entry code `kati`); the earlier `katia` store is archived and `demo` is now always
> simulated. The record below stays as it happened, when `demo` was the live store.

## Charge 1 — 2026-12-01, 19:31 — MXN 1.00 — settled ✅

| | |
|---|---|
| Amount | **MXN 1.00** |
| pey transaction id | `01M8T6177G9W1T1TE7DBQ2Q2NV` |
| Payment method | `CODI`, `API_CODI_PN` (push to the payer's banking app) |
| Created / paid | 19:31:16 / 19:31:43 (America/Mexico_City) — **27 seconds** |
| Our checkout | `MLX6oloWrEslRP7V4KFWRA` (sent as `metadata.externalMetadata.checkoutId`) |
| SPEI tracking key | `2026120140014CODI0000482031610` |
| Account | the demo store's own pey account (CLABE `014180********2055`, masked) |
| Result (pey) | `PAID` |
| Result (Al Tiro) | webhook verified, checkout settled, signed receipt issued |

> The pey payload is reproduced verbatim except for the merchant account's CLABE, masked to the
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

1. **CoDi works end to end into the merchant's own account.** The money moved to the demo store's
   pey account, not to Al Tiro (hackathon rules §7.1, §7.3(c)).
2. **The webhook is correctly configured.** The receipt is issued only by `PaymentSettlement`,
   reached only from a verified webhook: the deployed `PEY_WEBHOOK_SECRET` verifies real
   deliveries (it passed the Standard Webhooks check, and `/health` reports `"webhook":"ok"`).
3. **Correlation works without a request id.** pey's push webhook carries no payment request id;
   the checkout was found through `metadata.externalMetadata.checkoutId`.
4. **The flow is fast enough to feel instant.** 27 seconds from request to paid, including the
   payer approving in the bank app.

### What it does not prove

- Staff verification of this receipt (the exit pass rotates every 15 seconds; it is verified in
  the video capture, not from a screenshot).
- That three charges work: this is charge 1 of the three required by #23.

## Rejected attempt — 2026-12-01, 17:47 — MXN 0.01 — never paid ❌

A QR charge for **one centavo** was created and shown, but the payer's bank (Banamex) refused it
and the bank app displayed code **`0264`** ("VERIFICAR EN MOVTOS. DEL DIA SI LA OPERACION FUE
REALIZADA"). The pey transaction stayed `PENDING` and the request expired.

Conclusion adopted for the rest of the tests: **charge MXN 1.00**, not below. The same code and
account paid MXN 1.00 without trouble three hours later, which points at the amount (or the
issuer's handling of sub-peso values) rather than at the integration. Worth asking pey and
Banamex; recorded in `docs/integrations/pey.md`.

## Remaining for #23

- [ ] Charge 2 and charge 3 (MXN 1.00), ideally one paid with the **QR** channel instead of the
      push to the bank app.
- [ ] One expired request handled correctly in production (screenshot of the shopper's screen and
      the checkout state).
- [ ] Staff verification of a live receipt, captured for the video.
