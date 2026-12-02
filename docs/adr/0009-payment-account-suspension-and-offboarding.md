# ADR-0009 — Payment-account suspension and offboarding

Status: **accepted** (2026-12-02). Issue: #101 (payment-account lifecycle). Part of #33.
Rotation with an overlap window is **not** part of this decision and lives in #109.

## Context

After #100 a store charges with the **merchant's own** pey key, and the key and `whsec_…` secret
live encrypted in the `SecretStore` ([ADR-0006](0006-secret-store-encryption.md)). That makes the
lifecycle of the credential a product concern, not an implementation detail:

1. pey can revoke or rotate a key at any time. A charge then fails with 401/403 — today the
   shopper sees a payment error, the store keeps its `live` mode, and the next shopper retries
   with the same dead key.
2. pey's `bank.account.updated` webhook reports the CoDi registration state. Today it is
   acknowledged as an unsupported event, so a CoDi account that goes `ERROR` is invisible until
   someone refreshes by hand.
3. A merchant who leaves must be able to revoke Al Tiro's access: deleting the credentials has to
   mean "no more charges through them", not just a flag in a screen.

The goal is that **a broken credential never fails silently** and that no charge is ever
attempted with stale credentials, while the store keeps working for the merchant (its receipts
and audit trail stay valid).

## Decision

### One flag on the account, no new payment mode

`PaymentAccount` gains `suspendedAt` and `suspensionReason: 'key-rejected' | 'account-error' |
'merchant'`, and `Store` gains `suspend(reason, now)` / `resume()`. The existing
`paymentMode: 'demo' | 'live'` does **not** gain a third value:

- `PaymentMode` answers "who receives the money" — the simulated provider or the merchant's
  account. Suspension answers "can we charge at all". They are different questions, and folding
  them together would make every consumer of `paymentMode` handle a state it does not need.
- `suspend()` itself does not invent a mode; the two paths that suspend while charging was
  possible (a rejected key, a CoDi `ERROR`) also save the store as `demo` in the same write, so a
  suspended store never has the live gate open and there is no mode to "restore" on resume.
  `CreateCheckout` checks the store profile before resolving the gateway, and
  `StoreAwarePaymentGatewayResolver` repeats the check, so no code path reaches pey with a
  suspended account.
- Both fields are nullable and `Store.restore` defaults them: snapshots written before #101 (and
  old SQLite databases) restore unchanged. `suspend` on a store with no account throws: it is a
  programming error, not an expected outcome.
- `paymentAccount()` validates that the timestamp and the reason come in pairs
  (`invalid-suspension`), so a half-suspended account cannot exist.

### `bank.account.updated` shares the payment webhook URL

pey allows one webhook per key and both delivery families are signed with the same `whsec_…`, so
the parse/routing split mirrors payments instead of inventing a second endpoint:

- `HandleProviderWebhook` reads the claimed `type` **only to choose the handler**. That claim is
  untrusted, like the `apiKeyId` used for routing payments: the handler authenticates the body
  with the resolved store's own secret before reading any field.
- `HandleBankAccountWebhook` resolves the store by claimed `apiKeyId`
  (`stores.api_key_id`), then by claimed `bankAccountId` (`stores.bank_account_id`, migration 9,
  kept in sync on save and backfilled from the snapshots), then by the store in the URL. A
  verified event must describe the store's own key/account; a mismatch is ignored, exactly like
  a cross-account payment event.
- The parser (`PaymentAccountWebhookParser`, pey + fake adapters with one contract suite) verifies
  Standard Webhooks and accepts every known `codiStatus`. pey's docs currently say the webhook
  only fires on the transition to `ACTIVE`; parsing `ERROR`/`PROCESSING`/`PENDING` anyway costs
  nothing and means a future payload change degrades a store instead of being silently ignored.
- An unknown store or key is logged (ids only) and answered `204`: a retry cannot make it
  decodable, so pey must not keep retrying it forever.

### Status transitions

- `ERROR` → suspend (`account-error`). The account and its identifiers are kept; the merchant
  fixes the bank data in pey.
- `ACTIVE` → clear an `account-error` suspension, **never** flip the store to `live`. The webhook
  proves the account state, not that charging works; `connect`/`refresh` re-verify the key and
  read `GET /bank-account/{id}` before going live. A `key-rejected` suspension is not cleared by
  an `ACTIVE` account: only a new key (reconnect) or a successful refresh can do that.
- A key refused by the provider (401/403, exposed as `key-rejected` and kept distinct from an
  ordinary validation rejection) suspends the account and degrades the store to `demo` both in
  `CreateCheckout` and in `RefreshPaymentAccount`. Refresh clears the suspension when a valid key
  reports `ACTIVE`.

### Offboarding deletes; it does not flag

`DELETE /v1/merchant/stores/{storeId}/payment-account` (`DisconnectPaymentAccount`, merchant
bearer, store ownership enforced with `findOwnedStore`) deletes
`<secretRef>/api-key` and `<secretRef>/webhook-secret` through the `SecretStore` **before**
forgetting the account. A crash in between leaves unreferenced secrets (harmless); the reverse
order would leave a store that could still charge with credentials the merchant asked us to
drop. It also clears the CoDi status and any suspension, sets the store back to `demo` and is
idempotent (no account → success). Receipts stay verifiable: their signature is Al Tiro's, not
pey's.

## Alternatives considered

- **A third `paymentMode` (`suspended` / `blocked`)** was rejected: it would force every consumer
  of the mode (shopper DTOs, store directory, gateway resolver, PWA) to learn a state that only
  the checkout path needs, and a suspended store would still have to remember what mode to
  restore on resume.
- **Deleting the account on key rejection** was rejected: the merchant would lose the
  `bankAccountId`/`apiKeyId`/`webhookUrl` context needed to reconnect, and a transient 401/403
  (misconfigured key at pey) would destroy a working setup. Suspension keeps the context and a
  single reconnect restores charging.
- **Flipping `live` on the `ACTIVE` webhook** was rejected for the same reason `connect` does
  not: the key could still be revoked or the account could have been removed from the key.
  Going live stays an explicit, verified step.
- **A separate webhook URL for account events** was rejected: pey configures one URL per key, so
  the merchant would have to paste two URLs for one key.

## Consequences

- Migration 9 adds `stores.bank_account_id` with a partial index and backfills it from
  `paymentAccount.bankAccountId`; `SqliteStoreRepository.save` keeps it in sync. Existing
  databases upgrade in place.
- `PaymentAccountDto` gains `suspendedAt`/`suspensionReason` (both nullable). The PWA shows a
  "Cobros en pausa" state with the reason and the actions ("Revisar de nuevo", "Actualizar datos
  de cobro", "Dar de baja"), and offboarding is behind a confirmation because the credentials
  cannot be read back.
- The shopper sees `409 store-not-connected` when a suspended store tries to pay, before any
  provider call; the cart stays editable so the shopper can retry when the merchant fixes it.
- Rotating a key without losing an in-flight payment needs the two-secret overlap window; that is
  #109 and is documented as **not** covered here. Until then reconnecting overwrites the same two
  refs and a delivery signed with the previous secret is rejected.
- A scheduled poll of `GET /bank-account/{id}` for every connected store (independent of the
  webhook) and an operator alert for a store that stays suspended are follow-ups.
