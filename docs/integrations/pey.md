# pey / CoDi integration notes

Status: **adapter implemented and exercised end to end in production.** One real MXN 1.00 CoDi
push charge was paid on 2026-12-01; **five real MXN 0.01 charges on Kati settled on 2026-12-11
and 2026-12-14** (see [Verified against production](#verified-against-production) and
[`docs/evidence/production-test.md`](../evidence/production-test.md)). A QR-channel charge and the
expired-request capture are still pending for #23; the pey transaction ids of the Kati charges are
`[pendiente]`. Verified against
<https://docs.pey.mx> (API version `2026-10-20`). The portal account and API key exist; the key
lives in the deployment environment, never in the repository. The items under
[Open questions](#open-questions) still need answers. Owner: the team representative (#1).

Everything in this page is either quoted from pey's documentation (source linked inline)
or explicitly marked as an assumption. Do not treat assumptions as facts.

## Environments

| Environment | API | Portal |
|---|---|---|
| Production | `https://api.pey.mx` | <https://portal.pey.mx> |
| Test | *coming soon* ("Próximamente") | — |

pey asks integrators to **test in production with small amounts (MXN 0.01)** and says a
dedicated test environment is coming
([CoDi API](https://docs.pey.mx/docs/api/codi-api/), [home](https://docs.pey.mx/)).

> Consequence for our plan: there is no sandbox *environment*, but there **is** an
> immediately-active test bank account (below), so #8, #11 and #23 can run a real 0.01
> charge the same day. Do not block on "sandbox credentials": register the test account
> now and the team's own account in parallel.

> **Current state (2026-12-15, #417).** Kati, the team's store registered at `/alta`, charges
> real CoDi into the **CoDi account provided by the Hackatón** (destination `01**5713` in the act 3
> charge). The team's own account (`01**2055`) is the payer in the recorded charge and was the
> receiving account of the 2026-12-01 charge. The merchant-owned-account model below is the
> product design and the post-hackathon path.

## The receiving account

The portal step called "connect your CoDi account" creates a **`codi` payment account**:
a Mexican bank account (CLABE) that the merchant already owns and where the CoDi
transfers land. pey registers it with Banxico; it is not a new wallet, it does not give
pey access to the money, and it is exactly the "merchant's own account" of our model.

- Registration takes **up to 5 business days**. The account is created `PENDING` and
  becomes `ACTIVE` when it can receive payments; then its `id` is passed as
  `bankAccountId` when creating the charge
  ([Register Bank Account](https://docs.pey.mx/docs/api/register-bank-account/)).
- While that happens, pey publishes a **test bank account that activates immediately**, so
  the integration can be exercised today. Its CLABE is in the
  [tutorial](https://docs.pey.mx/docs/tutorials/getting-started/create-an-api-key/)
  (§ "Comienza a probar de inmediato"). Payments sent to it are **not refunded**: only
  MXN 0.01. On the public demo, Kati's real charges settle into the **CoDi account provided by
  the Hackatón** (`01**5713` in the act 3 charge).

> **Reading an account needs the key that registered it (#395).** `GET /bank-account/{id}` only
> answers for accounts registered through the API with the same key; an account created in the
> portal answers `404 BANK_ACCOUNT_NOT_FOUND` even when it is linked to the key. pey still charges
> into the account linked to the key when no `bankAccountId` is sent. So a store named explicitly
> in `LIVE_PAYMENT_STORES` may connect with its key alone (CoDi account id left empty) and goes
> live on the verified key; `*` never does.

## Authentication

Bearer token: `Authorization: Bearer <api-key>`
([CoDi API](https://docs.pey.mx/docs/api/codi-api/#authentication)).

An API key is created in the portal's **Developer** section and linked to a payment
account; each key can be linked to one CoDi account and one Stripe account at a time
([Create an API Key](https://docs.pey.mx/docs/tutorials/getting-started/create-an-api-key/)).

For Al Tiro this is the money-flow guarantee (AGENTS.md §2.11): **each merchant has its
own pey payment account, its own API key and its own webhook**, so charges settle into the
merchant's bank account and never into an Al Tiro account. During the hackathon the only live
store, Kati, charges into the CoDi account provided by the Hackatón; the merchant-owned-account
model above is the product design and the post-hackathon path.

## Receiving a payment: CoDi QR

`POST https://api.pey.mx/codi/qr`
([Create QR](https://docs.pey.mx/docs/api/create-qr/), schema from
<https://docs.pey.mx/openapi.json>).

| Field | Type | Notes |
|---|---|---|
| `amount` | number, minimum 0 | MXN pesos, not centavos (webhook docs: "El monto recibido en MXN") |
| `concept` | string | Shown to the payer |
| `expiration` | integer, seconds, default `0` | Semantics of `0` unconfirmed |
| `numRef` | string, `^[0-9]{1,7}$`, max 7 | Reference number sent to Banxico |
| `generateImage` | boolean, default `false` | We render `qrString` ourselves |
| `bankAccountId` | string | Optional; defaults to the account linked to the key. Sent when the store's `PaymentAccount` names one (#98) |
| `metadata` | object, ≤ 50 properties | Keys ≤ 40 chars; **values must be primitives** (string/number/boolean/null). A nested object is rejected with `INVALID_METADATA` |

`201` → `{ id, qrString, qrImage? }`.

Errors are `{ error: { message, type, requestId } }` with `type` in
`INVALID_REQUEST | PEY_CONSISTENCY_ERROR | INVALID_STATE | INVALID_AMOUNT |
INVALID_PARAMETER` (400), `CALL_LIMIT_REACHED` (429), `INTERNAL_SERVER_ERROR` (500),
`SERVICE_UNAVAILABLE | FLAGS_UNAVAILABLE` (503). Log `requestId` on every failure; it is
the only handle pey support has.

A QR **can be paid more than once** until it expires, and each payment produces its own
`transactionId`
([QR webhook](https://docs.pey.mx/docs/webhooks/codi/qr/)). One QR per checkout, with a
short expiration, keeps the mapping 1:1.

`POST /codi/pn` sends a push request to the payer's phone (10-digit number); same webhook
family (`codi.pn.payment_received`). Not used by the shopper flow in v1: the PWA shows the
QR and the shopper pays from their bank app.

## Webhooks

- **One webhook per API key**, tied to the key; the URL and its signing secret are
  configured per key in the portal
  ([Set up webhooks](https://docs.pey.mx/docs/tutorials/getting-started/set-up-webhooks/)).
- Signed with **Standard Webhooks** (not a custom scheme)
  ([Webhooks introduction](https://docs.pey.mx/docs/webhooks/introduction/)): headers
  `webhook-id`, `webhook-timestamp`, `webhook-signature: v1,<base64>`, secret prefixed
  `whsec_`. The signed content is `{webhook-id}.{webhook-timestamp}.{raw body}` and
  `webhook-id` is the idempotency key. Verify against the **raw** body.
- Delivery history lives in the portal (Developer → key → *Webhook Logs*).

### Rotating a key without losing in-flight payments (#109, [ADR-0010](../adr/0010-webhook-secret-rotation.md))

pey signs each delivery with the `whsec_…` that was in force when it was sent, and the URL and
secret are configured **per key**. A merchant rotates their key and secret from `/alta/pagos`
("Cambiar mis llaves"), so a delivery for a charge created before the rotation can arrive after
the new secret is stored. Al Tiro keeps **two** secrets for the overlap window
(`WEBHOOK_SECRET_OVERLAP_MS`, default `86400000` = 24 h):

| Ref | Use |
|---|---|
| `<secretRef>/webhook-secret` | Current secret; always tried first. |
| `<secretRef>/webhook-secret.previous` | Retired secret; tried only while the window is open, logged as `verified-with-previous-secret` when it matches. After the window it is `invalid-signature` and the hourly cleanup deletes the ref. |

Charging always reads `<secretRef>/api-key`, so the retired key never creates another charge. A
delivery authenticated with the retired secret legitimately names the **retired** `apiKeyId`; the
handlers accept that mismatch only in that case (the store URL is what routes it), and every
other cross-account mismatch is still rejected. The merchant configures the **same per-store
webhook URL** for the new key — if the new key id is unknown, the URL is the only routing path,
which is why the connect step shows it explicitly.

Event `codi.qr.payment_received`
([QR webhook](https://docs.pey.mx/docs/webhooks/codi/qr/)):

| Field | Type | Use |
|---|---|---|
| `transactionId` | string (ULID) | The payment's unique id → `providerReference` |
| `codiQrId` | string | Banxico's QR id (IDC) → our payment request id |
| `apiKeyId` | string | Which merchant key received it → store |
| `bankAccountId` | string? | Only when the QR named one |
| `amount` | number | MXN pesos → `Money` in centavos |
| `concept` | string | Shown to the payer |
| `numRef` | string | Banxico reference |
| `datePaid` | number | Unix **seconds** |
| `metadata` | object | Echoes what we sent, including `externalMetadata` |
| `type` | string | `codi.qr.payment_received` |

### What the webhook lets us correlate

pey's **push** webhook (the channel the PWA uses) carries **no request id at all**: only
`transactionId` (the payment), `metadata`, `numRef` and `apiKeyId`, plus `bankAccountId` when the
charge named one. The QR webhook additionally carries `codiQrId`. So Al Tiro sends its own
`checkoutId` in the charge metadata and correlates on it; the provider's request id is a bonus,
not the key. That is what saves a push charge whose create call timed out (#294): the checkout
stores a provisional request id, the webhook names no request at all, and the `checkoutId` is
still enough to confirm the sale and issue the receipt. `apiKeyId` is what lets a store verify
that a delivery belongs to its own key.

`apiKeyId` is also how a delivery finds its store (#96). It is read from the body **before** the
signature is checked, so it is only a routing claim: it selects the store, that store's
`whsec_…` verifies the delivery, and the verified `apiKeyId` must equal the store's key. A forged
claim fails verification with the claimed store's secret. Once a store has a linked key, a
verified delivery **without** `apiKeyId` is refused for it too (pey sends it on every CoDi
payment event, so its absence means the delivery is not from that key). On the
store-independent endpoint, an unknown or missing key answers `401 invalid-webhook`, like a bad
signature, so the endpoint does not reveal which keys are registered. See
`apps/api/src/application/use-cases/payments/handle-payment-webhook.ts`.

## Mapping to the Al Tiro domain

| pey | Al Tiro |
|---|---|
| `amount` (MXN, number) | `Money.parseDecimal(String(amount))`: exact, at most two decimals. Anything else (`86.505`, `1e21`, `0`) is rejected, never rounded: the webhook answers `malformed-payload`, a status check stays `pending` and logs a warning (ADR-0014) |
| `expiration` (s) | `Checkout.expiresAt`, computed with the injected `Clock` |
| `numRef` (≤ 7 digits) | Short numeric reference per checkout, unique per store |
| `metadata.externalMetadata.checkoutId` | The checkout correlation; the push webhook has nothing else |
| `transactionId` | `providerReference` stored on the checkout and the receipt |
| `webhook-id` | Idempotency key, same contract as today's `WebhookEvent.id` |
| `codiQrId` | `PaymentRequestId` returned by `createRequest` |

## Gap with the current fake adapter

`apps/api/src/adapters/payments/webhook-signature.ts` verifies a **hex HMAC-SHA256 of the
body** in `x-fake-signature`. pey uses **Standard Webhooks**: base64 HMAC over
`id.timestamp.body`, a `whsec_` secret, and a timestamp tolerance to reject replays. The
real adapter (#8) needs its own verifier; the fake keeps the simpler scheme so the port
and its contract suite stay unchanged.

## The adapter in this repository

`apps/api/src/adapters/payments/pey-codi-gateway.ts`, wired by `ADAPTERS=production`.

- `push` (`POST /codi/pn`) is the channel the PWA uses; `qr` (`POST /codi/qr`) also works.
  `link` lives on another resource and stays unsupported until a screen needs it.
- `expiration` is raised to 360 s for push (pey rejects anything shorter) and the checkout
  TTL is 360 s too, so our expiry and pey's always agree: a payment pey accepts can never
  arrive after we closed the checkout.
- Every charge carries `metadata.checkoutId` (flat: pey rejects nested values with
  `INVALID_METADATA`) and the webhook echoes it under `metadata.externalMetadata`, which is
  how the event is correlated (next section).
- Amounts: `Money` centavos → MXN pesos with two decimals.
- 400 → `provider-rejected`, logging pey's `type` and `requestId` but never the key. 429 and
  5xx are retried with exponential backoff. A **timeout is not retried**: pey has no
  idempotency header, so a retry could duplicate the charge. `CreateCheckout` therefore treats a
  push timeout as "possibly requested" (#294): the checkout stays `requested` with the
  provisional request id `unconfirmed-<checkoutId>` and the cart stays locked, so the signed
  webhook (which correlates through `metadata.externalMetadata.checkoutId`) or reconciliation
  still settles the sale. Only `qr` and `link` keep failing on a timeout.
- `getStatus` polls QR requests at `/transaction/codi/qr/{id}` (the endpoint is already scoped by
  the request id) and finds push requests in the account-wide `/transaction/api-key` listing
  **only** by our request id (`payableId`, when pey sends one) or by the `checkoutId` pey echoes
  inside `metadata.externalMetadata`. Real transactions carry no `payableId`
  (`docs/evidence/production-test.md`), so a missing id is never a match: treating it as one
  confirmed another sale's payment as this checkout (#290). A **provisional** id
  (`unconfirmed-<checkoutId>`, #294) was never sent to pey, so it is never matched by `payableId`
  either; only the `checkoutId` in the metadata can prove that charge is ours. The query is built
  from the persisted checkout (request id, checkout id, amount, channel), so a restart or another
  instance with an empty in-memory cache can still poll every pending request; `link` is not
  pollable and answers `not-found`.
- pey only sends `paid` webhooks; expiry and failure are detected by reconciliation. The
  contract suite declares that capability explicitly instead of pretending otherwise.

## Environment variables

| Variable | Purpose |
|---|---|
| `PEY_API_KEY` | Bearer token of the merchant's key (per store in production) |
| `PEY_API_BASE_URL` | `https://api.pey.mx` |
| `PEY_WEBHOOK_SECRET` | `whsec_…` secret shown when the webhook is created |

Secrets live only in `.env` / deploy secrets, never in the client bundle or logs
(AGENTS.md §10). With several merchants the resolver holds one key and one secret **per
store**, not one global pair.

## Verified against production

A real MXN 0.01 QR charge on 2026-12-01 confirmed: bearer auth, the `/codi/qr` request shape,
the amount in pesos, the response (`id` is the Banxico IDC that the webhook calls
`codiQrId`) and `GET /transaction/codi/qr/{id}` returning `pending` before payment. The
charge was never paid: the payer's Banamex app refused it with code `0264`.

**A real MXN 1.00 push charge was paid end to end on 2026-12-01 at 19:31**, confirmed by the
signed webhook: `GET /transaction/01M8T6177G9W1T1TE7DBQ2Q2NV` reports `PAID`, `API_CODI_PN`,
`datePaid` 27 seconds after the request, with our `checkoutId` echoed in
`metadata.externalMetadata`. Full evidence in [`docs/evidence/production-test.md`](../evidence/production-test.md).
The practical rule adopted then was **MXN 1.00 or more**; later **five MXN 0.01 charges on Kati
settled** (2026-12-11 and 2026-12-14), so MXN 0.01 works and remains the demo default, with MXN
1.00 as the dashboard fallback. The 2026-12-01 refusal was one payer's bank, not a universal rule.

## Open questions

Answered so far with real charges and the portal (2026-12-01):

1. Does `amount` accept decimals (`0.01`), and how are they rounded? **The API accepts them**
   (the 0.01 QR request was created and returned an IDC); one payer's bank refused the 2026-12-01
   QR payment with Banamex code `0264` while MXN 1.00 settled, but **five later MXN 0.01 charges
   on Kati settled** (2026-12-11 and 14). MXN 0.01 works; keep MXN 1.00 as the fallback.

Still open:
2. What does `expiration: 0` mean — no expiry, or pey's default?
3. Retry schedule and signature tolerance window for webhooks.
4. What happens to a webhook that keeps failing; is there a replay tool in the portal?
5. Rate limits behind `429 CALL_LIMIT_REACHED`.
6. Can a QR be cancelled/voided before it expires?
7. Is there any webhook for expired or failed payments, or is polling
   `GET /transaction/{id}` the only way?
8. Banxico registration takes up to 5 business days (documented). Still unknown: whether
   the account holder's name must match the pey profile, and what happens to a charge sent
   while the account is `PENDING`.
9. Which bounties pey publishes for the hackathon, if any.

## Checklist (#1)

- [x] Create the account at <https://portal.pey.mx>
- [x] Register the immediately-active test account to unblock the 0.01 charge today
- [x] Connect Kati's live account, the CoDi account provided by the Hackatón (destination `01**5713`
      in the act 3 charge), so its real charges settle there
- [x] Register the team's own CLABE (`01**2055`; the 2026-12-01 charge settled into it, and it is
      the payer in the act 3 charge); a merchant's own account follows
      [`MERCHANT_ONBOARDING.md`](../MERCHANT_ONBOARDING.md)
- [x] Create the API key linked to that payment account
- [x] Configure the webhook URL and store the `whsec_…` secret in the deploy secret store
      (verified for the 2026-12-01 MXN 1.00 charge: it settled through the webhook; five Kati
      MXN 0.01 charges also settled on 2026-12-11/14, their webhook log `[pendiente]`)
- [x] Run a real charge and capture the webhook payload (MXN 1.00 on 2026-12-01; five Kati MXN
      0.01 charges were also run, their webhook payloads `[pendiente]`; see
      [`docs/evidence/production-test.md`](../evidence/production-test.md))
- [ ] Answer the open questions above and date the answers
- [ ] Note any hackathon bounties
