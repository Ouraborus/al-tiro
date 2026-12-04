# ADR-0010 — Rotating a merchant's pey key and webhook secret without losing in-flight payments

Status: **accepted** (2026-12-02). Issue: #109. Builds on [ADR-0009](0009-payment-account-suspension-and-offboarding.md)
(payment-account lifecycle). Part of #33.

## Context

pey signs every webhook delivery with the `whsec_…` secret **in force when the delivery was
sent**, and a webhook URL and its secret are configured **per API key**. A merchant rotates their
key when they suspect a leak, when pey forces it, or on a schedule. Two things must survive that
rotation:

1. **No lost payment.** A delivery for a charge created *before* the rotation can arrive *after*
   the merchant has handed us the new secret. If only one secret is kept, that valid delivery is
   rejected and the sale is settled, if at all, only by reconciliation.
2. **No charge with a dead key.** The old key must stop creating charges as soon as the new one is
   stored.

Until now "rotating" meant reconnecting: `PATCH …/payment-account` overwrites
`<secretRef>/webhook-secret`, so point 1 did not hold. Point 2 already held, because charging
always reads `<secretRef>/api-key` and the reconnect replaces it atomically enough for one
request.

## Decision

### Two webhook secrets and one overlap window

`PaymentAccount` gains two nullable instants: `webhookSecretRotatedAt` (when the current secret
was installed by a rotation) and `previousWebhookSecretRetiredAt` (when the retired one was
retired). The `SecretStore` keeps the pair under two refs:

- `<secretRef>/webhook-secret` — the current secret.
- `<secretRef>/webhook-secret.previous` — the retired secret, valid only for the overlap window.

`WEBHOOK_SECRET_OVERLAP_MS` defaults to **24 hours** and is configurable through the environment
(`WEBHOOK_SECRET_OVERLAP_MS`, 0 disables the overlap). The window is checked against the delivery's
arrival time, not against the timestamp inside the signed payload (Standard Webhooks already
enforces a 300 s freshness window separately). One configured value drives all three consumers —
the webhook parsers, the merchant-facing deadline in `previousWebhookSecretExpiresAt`, and the
cleanup job — so the promise cannot drift from the behaviour. `webhookSecretRotatedAt` is the audit
trail. Both instants are derived from the account snapshot, never stored twice. Two slots are
enough for a 24 h window; the retry schedule is an open question with pey, and the working
assumption is hours, not days (`docs/integrations/pey.md`).

### Rotation is its own use case, not a reconnect

`POST /v1/merchant/stores/{storeId}/payment-account/rotate` (`RotatePaymentAccount`) requires the
store to belong to the signed-in merchant and to have an account (`409 store-not-connected`
otherwise). The order is chosen for crash safety:

1. Verify the **new** API key against pey (`PaymentAccountVerifier`). Nothing is written on
   failure.
2. Re-read `codiStatus` when the CoDi account is known (the request's `bankAccountId`, else the
   one on file), with the new key. A provider failure aborts before any write.
3. **Copy** the current webhook secret to `<secretRef>/webhook-secret.previous` first. A crash
   after this step leaves an unreferenced duplicate, which is harmless; the opposite order could
   lose the only copy of the secret that in-flight deliveries are signed with.
4. Write the new `api-key` and `webhook-secret`, then save the store record with the new
   `apiKeyId` (or `null` when the merchant did not know it, so webhook routing falls back to the
   per-store URL), the resolved `bankAccountId`, the new `codiStatus`, and the two rotation
   instants.

A rotation **resumes** a `key-rejected` suspension, because a key that pey just accepted is the
fix. An `account-error` suspension clears only when the CoDi account reports `ACTIVE`. The store
goes `live` only when `codiStatus` is `ACTIVE`; it stays `demo` when the status is known and not
`ACTIVE`, or while suspended; when the CoDi account is unknown (no `bankAccountId`) it keeps its
current mode, because the verified new key is enough to keep charging.

<!-- HACKATHON(#31): remove after Hackatón México 2026 -->
During the hackathon a store outside `LIVE_PAYMENT_STORES` rotates in demo mode instead (#31):
the new key is checked by the simulated verifier only, nothing is written or copied in the
`SecretStore` (so there is no retired secret and no overlap window), and the store stays `demo`.

### Verification tries current, then retired, and logs which

`PeyCodiGateway.parseWebhook` and `PeyBankAccountUpdatedParser` receive the retired secret and its
retirement instant and try the current secret first. Only when that fails, and only while the
window is open, they try the retired one; a delivery accepted that way is logged as
`verified-with-previous-secret` (ids only). After the window the delivery is `invalid-signature`.

The verified event reports which secret matched (`WebhookSecretMatch`, `current` or `previous` in
the port, optional on the event). The handlers' cross-account guard — "the verified event must
name the store's own key" — would otherwise reject a pre-rotation delivery, because it names the
**retired** key id. They therefore accept an `apiKeyId` mismatch only when `verifiedWith` is
`previous`; any other mismatch is still rejected before it can touch a checkout.
`PeyGatewayFactory` and `PeyPaymentAccountWebhookParsers` read both refs on every resolution, so a
rotation is visible to every process without restarting it; the gateway cache fingerprint includes
the retired secret so a cached gateway never verifies with a stale pair.

### The retired secret is deleted, not kept

A scheduled maintenance job (once at boot and every hour) deletes
`<secretRef>/webhook-secret.previous` and clears `previousWebhookSecretRetiredAt` for every store
past its window, and sweeps the refs left behind by an interrupted rotation (an account with no
retirement instant whose previous ref still exists, #114). It is idempotent and logs the refs it
dropped, never values. Disconnect deletes
all three refs (`api-key`, `webhook-secret`, `webhook-secret.previous`).

A **second rotation inside the window** replaces the previous slot: two slots are what one 24 h
window needs, and pey's retry schedule is assumed to be hours, not days (open question). The
screen always shows the deadline of the secret currently retired.

### The retired key is not routable by id, and that is fine

Webhook routing uses the claimed `apiKeyId` first, then the store in the URL. After a rotation the
store's `apiKeyId` is the new one, so a delivery from the **retired key** that arrives at the
store-independent URL cannot be routed and is rejected as unknown. The URL we hand every merchant
is the per-store one (`webhookUrl`), and pey ties the URL to the key, so the merchant configures
the same per-store URL for the new key and in-flight deliveries keep resolving by path. The
rotation copy tells the merchant exactly that.

## Alternatives considered

- **Keep reconnect as the rotation** (status quo): simple, but a delivery signed with the old
  secret is rejected once the new one overwrites it — the very failure #109 describes.
- **Versioned secrets with a metadata table and N generations**: more machinery for a case pey's
  retry schedule does not produce; two slots plus a 24 h window cover it. Revisit if pey starts
  retrying for days.
- **Never delete the retired secret**: a leaked secret would stay valid forever, which defeats
  the point of rotating it.
- **Reject rotation while checkouts are pending**: the merchant's leak would have to wait for
  every shopper to finish; the overlap window exists precisely so they do not have to.
- **Replay rejected deliveries**: pey exposes delivery logs and a portal, not a replay API we can
  rely on, and accepting the old signature for a bounded time is simpler and verifiable.

## Consequences

- `PaymentAccountDto` gains two required nullable fields (`webhookSecretRotatedAt`,
  `previousWebhookSecretExpiresAt`); the PWA payment screen shows "Cambiar mis llaves", explains
  the window before submitting, and shows the exact deadline afterwards.
- Migration-free: both numbers are fields of the existing JSON snapshot and restore as `null`
  from older snapshots, like the suspension fields of ADR-0009.
- The API gains its first periodic maintenance job besides payment reconciliation; it is wired in
  `main/server.ts`, runs at boot and hourly, and is cleared on shutdown. `WEBHOOK_SECRET_OVERLAP_MS`
  is documented in `.env.example` and the operations runbook.
- Rotation does not re-verify the merchant's ownership of the CoDi account beyond what pey
  answers for the new key; the account id itself is still the merchant's input.
- Automated polling of the CoDi status and operator alerts for a store that stays suspended
  remain follow-ups (#105 area), now with a job loop to hang them on.
