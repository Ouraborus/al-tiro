# ADR-0005 — Shopper identity and purchase records

Status: **proposed** (2026-12-02). Owner: payments/product. Review: privacy counsel before
production, and the aviso de privacidad must be published first.

## Context

The exit check records differences, and the merchant needs to act on them (evidence) and the policy
needs to raise the check rate for a shopper who keeps showing differences (#82, #85, #86). Both need
a **stable, verified identifier** and a place to keep a shopper's purchase records.

Constraints already decided:

- **No passkeys** for now (owner decision).
- **No biometrics**, no facial recognition.
- Al Tiro never touches money or bank credentials; the shopper's bank data must never reach us.
- CoDi does not expose the payer's account: pey's API has no phone → account lookup, and the webhook
  carries only our own CLABE, the amount, the time and the transaction id.

What we have today: the phone number the shopper types for the CoDi push. It is **not persisted**
(it goes to the gateway and is discarded), and it is **verified by the payment itself**: the push
goes to that number and the bank approves it.

## Decision

1. **The phone number is the identifier**, but it is stored only as
   `HMAC-SHA256(secret, storeId + phone)` with the secret in the deployment environment (never in
   the database). A plain hash is rejected: the 10-digit space is brute-forceable.
2. **The public identifier is an opaque ULID** (`customer_id`), never the digest and never the phone.
   Everything (records, tokens, panels) references `customer_id`.
3. **Records are per store.** A shopper is a customer of a store, not of the platform: the merchant
   sees its own sales and nothing else, and a deletion in one store does not touch another.
4. **The device holds an opaque token** (`sessionStorage`), issued when a purchase is paid. That is
   how a shopper sees their receipts without a password, an email or an SMS.
5. **Minimal data**: purchase lines, amounts, dates, receipt ids. Fiscal data (RFC, razón social,
   régimen, CP) is stored **only** when the shopper requests an invoice, and only for that invoice.
6. **Retention**: the identifier digest lives 90 rolling days; receipts follow the merchant's
   accounting obligation; fiscal data follows the invoice's legal term. Deletion removes the digest
   and the link to the receipts (the merchant keeps its anonymous sales records).

## Data model (proposal)

```
customers(id PK, store_id, created_at, deleted_at)
customer_identifiers(id PK, store_id, kind='phone', digest UNIQUE(store_id, digest),
                     customer_id FK, created_at)
receipts.customer_id  (nullable FK)
invoice_requests(id PK, store_id, customer_id, receipt_id, rfc, legal_name,
                 tax_regime, postal_code, status, created_at)
```

- `digest = HMAC(secret, storeId + phone)`; lookup by `(store_id, digest)`.
- `customers.id`: ULID, opaque, never derived from the phone.
- No column ever holds the raw phone.

## Flow

1. Checkout: the PWA sends the phone (already does). The server computes the digest and finds or
   creates the customer for that store, **without storing the number**.
2. Payment confirmed (webhook): the receipt is linked to `customer_id`; a device token is issued to
   the PWA (opaque, stored in `sessionStorage`).
3. Exit check: the check row references the receipt, so the ladder can count differences per
   customer for that store.
4. Shopper: `GET /v1/customers/me/receipts` with the device token returns their receipts for that
   store.
5. Invoice request: the shopper enters fiscal data; we store a request. **We cannot issue CFDI**
   until a PAC integration exists — the request is a record, not a fiscal document.
6. Deletion: `DELETE /v1/customers/me` deletes the digest and unlinks receipts; the next purchase
   starts at level 0.

## Alternatives rejected

| Alternative | Why not |
|---|---|
| Raw phone number | A breach hands over a list of real numbers; unnecessary risk |
| Plain SHA-256 of the phone | 10^10 candidates; a leaked table is reversible in minutes |
| Bank account (CLABE) or payer identity from CoDi | **pey does not expose it** and the webhook does not carry it; and it is not immutable either |
| Passkey / WebAuthn | Owner decision for now; also the identifier must work without sign-up |
| One global customer across stores | Wider blast radius, and a merchant should not see another merchant's customer |
| Email + password | More PII, more support, and the shopper is standing in a store |

## Consequences

- The ladder covers **push payments only**. A purchase paid through the QR channel has no phone and
  counts as level 0.
- Carrier reassignment, shared numbers and multiple numbers are accepted risks; the ladder only
  changes a check probability, never blocks a purchase.
- The **aviso de privacidad** (`docs/legal/aviso-de-privacidad.md`) becomes a prerequisite for this
  feature; today no identifier is stored, after this change one is.
- Key rotation: store `key_id` alongside the digest so old digests can be retired without breaking
  the lookup for new ones.
- Logs: no phone, no digest, no customer id in error messages.

## Open questions

- The legal entity and privacy contact for the aviso (pending).
- Whether the merchant's accounting obligation requires keeping the receipt even after deletion (yes,
  in principle, but the lawyer must confirm the anonymisation approach).
- CFDI: PAC provider and whether invoice requests stay as records or become documents (#33/#35).
