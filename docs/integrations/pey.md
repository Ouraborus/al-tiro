# pey / CoDi integration notes

Status: **first pass, from the public docs.** Verified against
<https://docs.pey.mx> on 2026-12-01 (API version `2026-10-20`). The portal account does
not exist yet; the items under [Open questions](#open-questions) need a real MXN 0.01
charge to answer. Owner: the team representative (#1).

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
  MXN 0.01.

## Authentication

Bearer token: `Authorization: Bearer <api-key>`
([CoDi API](https://docs.pey.mx/docs/api/codi-api/#authentication)).

An API key is created in the portal's **Developer** section and linked to a payment
account; each key can be linked to one CoDi account and one Stripe account at a time
([Create an API Key](https://docs.pey.mx/docs/tutorials/getting-started/create-an-api-key/)).

For Al Tiro this is the money-flow guarantee (AGENTS.md §2.11): **each merchant has its
own pey payment account, its own API key and its own webhook**, so charges settle into the
merchant's bank account and never into an Al Tiro account.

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
| `bankAccountId` | string | Optional; defaults to the account linked to the key |
| `metadata` | object, ≤ 50 properties | Keys ≤ 40 chars, values ≤ 500; returned in the webhook |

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
`transactionId` (the payment), `metadata` and `numRef`. The QR webhook additionally carries
`codiQrId`. So Al Tiro sends its own `checkoutId` in the charge metadata and correlates on
it; the provider's request id is a bonus, not the key.

## Mapping to the Al Tiro domain

| pey | Al Tiro |
|---|---|
| `amount` (MXN, number) | `Money.of(round(amount × 100))`; reject non-integer centavos |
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

## Environment variables

| Variable | Purpose |
|---|---|
| `PEY_API_KEY` | Bearer token of the merchant's key (per store in production) |
| `PEY_API_BASE_URL` | `https://api.pey.mx` |
| `PEY_WEBHOOK_SECRET` | `whsec_…` secret shown when the webhook is created |

Secrets live only in `.env` / deploy secrets, never in the client bundle or logs
(AGENTS.md §10). With several merchants the resolver holds one key and one secret **per
store**, not one global pair.

## Open questions

To answer with one real 0.01 charge and the portal, and record the answer here with the
date:

1. Does `amount` accept decimals (`0.01`), and how are they rounded?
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

- [ ] Create the account at <https://portal.pey.mx>
- [ ] Register the immediately-active test account to unblock the 0.01 charge today
- [ ] Register the team's own CLABE in parallel (up to 5 business days)
- [ ] Create the API key linked to that payment account
- [ ] Configure the webhook URL and store the `whsec_…` secret in the deploy secret store
- [ ] Run a real MXN 0.01 charge and capture the webhook payload
- [ ] Answer the open questions above and date the answers
- [ ] Note any hackathon bounties
