# ADR-0005 — Shopper identity and purchase records

Status: **proposed, revised** (2026-12-02, v3). Owner: payments/product. Review: privacy counsel
before production, and the aviso de privacidad must be published first.

**Revision (v3):** the customer is global (v2) **and the trust signal is global too** (owner
decision): a shopper who keeps showing differences in one store is checked more often in every
store, so rotating stores does not reset the risk. Two safeguards keep that from becoming one
merchant's bad day leaking onto another: the **evidence and any sanction stay local**, and the global
signal is **capped and decays**.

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

1. **The phone number is the identifier**, but it is stored only as `HMAC-SHA256(secret, phone)` —
   **the same digest in every store** — with the secret in the deployment environment (never in the
   database). A plain hash is rejected: the 10-digit space is brute-forceable. A per-store salt is
   rejected too: it would break the unified account.
2. **One customer, one account.** `customer_id` is an opaque ULID; the shopper's receipts from every
   store belong to it. That is what makes "unified accounts and tickets" possible.
3. **Every store sees a different pseudonym.** `store_customer_ref = HMAC(store_key, customer_id)`
   is the only identifier a merchant ever receives. Two stores cannot tell that the same person
   shops at both, even if they compare notes. The global `customer_id` never leaves the server.
4. **The risk signal is global; the evidence and the sanction are local.** Two separate records:
   - `customer_risk` (global): mismatch points from every store, with a 90-day decay. It only moves
     the **probability** of a check, and its contribution is **capped** (at most +20 points), so a
     single store's incidents cannot dominate.
   - `store_ladder` (per store): the evidence — receipt, amount, date, staff member. This is what the
     merchant's panel shows, what can be reviewed or contested, and the only basis on which a
     merchant may refuse service.
   Rotating stores no longer resets the risk, and no merchant ever inherits another's evidence.
5. **The device holds an opaque token** (`sessionStorage`), issued when a purchase is paid. That is
   how a shopper sees their receipts across stores without a password, an email or an SMS.
6. **Minimal data**: purchase lines, amounts, dates, receipt ids. Fiscal data (RFC, razón social,
   régimen, CP) is stored **only** when the shopper requests an invoice, and only for that invoice.
7. **The customer record is created when the payment settles**, not when a checkout is opened: typing
   a phone number must not create rows, or the checkout becomes a way to test whether a number is
   known.
8. **Retention**: the identifier digest lives 90 rolling days; receipts follow the merchant's
   accounting obligation; fiscal data follows the invoice's legal term. Deletion removes the digest
   and the links to receipts (each merchant keeps its anonymous sales records).

## Data model (proposal)

```
customers(id PK, created_at, deleted_at)                    -- global account

customer_identifiers(id PK, kind='phone', digest UNIQUE, key_id,
                     customer_id FK, created_at)            -- global digest

store_customers(store_id, customer_id, store_ref UNIQUE,
                first_seen_at, last_seen_at,
                PRIMARY KEY (store_id, customer_id))        -- per-store pseudonym

receipts.customer_id  (nullable FK, global)
customer_risk(customer_id PK, points, mismatches_90d, last_event_at)  -- global signal

store_ladder(store_id, customer_id, level, mismatches, last_check_at,
             PRIMARY KEY (store_id, customer_id))           -- local evidence

invoice_requests(id PK, customer_id, store_id, receipt_id, rfc, legal_name,
                 tax_regime, postal_code, status, created_at)
```

- `digest = HMAC(secret, phone)`; lookup by `digest` alone (global).
- `store_ref = HMAC(store_key, customer_id)`; this is what the merchant sees, and it differs for
  every store. A merchant never receives the global id, the global signal or another store's events.
- `customers.id`: ULID, opaque, never derived from the phone.
- No column ever holds the raw phone.

## Flow

1. Checkout: the PWA sends the phone (already does). The server computes the digest **in memory**
   and keeps it on the checkout while it lives; no customer row is created yet.
2. Payment confirmed (webhook): the customer is found or created from the digest, the receipt is
   linked to `customer_id`, the store gets its `store_ref`, and the PWA receives an opaque device
   token (`sessionStorage`).
3. Exit check: the check row references the receipt and the store. A mismatch adds **local
   evidence** and **global points**; the next check at any store reads both, capped and decayed.
4. Shopper: `GET /v1/customers/me/receipts` with the device token returns their receipts **across
   stores** — each receipt still shows the store it belongs to.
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
| One global customer **without** per-store pseudonyms | Merchants could correlate customers across stores by comparing identifiers |
| Email + password | More PII, more support, and the shopper is standing in a store |

## Consequences

- The ladder covers **push payments only**. A purchase paid through the QR channel has no phone and
  counts as level 0.
- The global signal creates a cross-store inference: a store can observe that a shopper is checked
  more often. The mitigation is that it never sees *why* or *where*, and the notice says it out
  loud: a difference at one store can raise checks at another, and never blocks a purchase.
- A false positive at store A costs extra checks at store B. Capping the global contribution and
  decaying it over 90 days bounds that cost; the evidence stays contestable at the store that
  recorded it.
- The digest is global, so the platform can link a person's purchases across stores. Mitigation: the
  global id never leaves the server and each store only ever receives its own `store_ref`; a breach
  of the receipts table reveals store pseudonyms, not the person.
- Deletion now removes the account everywhere: the shopper disappears from every store at once, and
  each merchant keeps only its anonymous sales record.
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
